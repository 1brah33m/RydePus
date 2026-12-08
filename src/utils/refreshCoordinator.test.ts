import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  confirmThenRevalidate,
  createPollLoop,
  createRevalidator,
  createSingleFlight,
  mergeById,
  removeById,
} from './refreshCoordinator.ts'

const deferred = <T>() => {
  let resolve!: (value: T) => void
  let reject!: (err: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('createSingleFlight duplicate suppression', () => {
  it('reuses one promise for concurrent refresh calls', async () => {
    const guard = createSingleFlight()
    let calls = 0
    const gate = deferred<void>()
    const task = async () => {
      calls += 1
      await gate.promise
    }
    const a = guard.run(task)
    const b = guard.run(task)
    assert.equal(a, b, 'concurrent run() must return the same promise')
    assert.equal(calls, 1)
    gate.resolve()
    await a
    assert.equal(guard.pending, false)
  })

  it('starts a new task after the previous one settles', async () => {
    const guard = createSingleFlight()
    let calls = 0
    await guard.run(async () => {
      calls += 1
    })
    await guard.run(async () => {
      calls += 1
    })
    assert.equal(calls, 2)
  })

  it('clears the slot on failure so the next refresh retries', async () => {
    const guard = createSingleFlight()
    await assert.rejects(
      guard.run(async () => {
        throw new Error('network down')
      }),
      /network down/,
    )
    assert.equal(guard.pending, false)
    let retried = false
    await guard.run(async () => {
      retried = true
    })
    assert.equal(retried, true)
  })
})

describe('generation guard against stale responses', () => {
  it('older refresh discards when a mutation bumped the generation', async () => {
    const guard = createSingleFlight()
    const gate = deferred<void>()
    let applied: string | null = null

    const stale = guard.run(async (captured) => {
      await gate.promise
      if (guard.isCurrent(captured)) applied = 'stale'
    })
    // Confirmed mutation lands while the poll is in flight.
    guard.bump()
    applied = 'mutation'
    gate.resolve()
    await stale
    assert.equal(applied, 'mutation', 'stale poll must not overwrite confirmed mutation')
  })

  it('reset() invalidates in-flight work on logout / account switch', async () => {
    const guard = createSingleFlight()
    const gate = deferred<void>()
    let applied = false
    const flight = guard.run(async (captured) => {
      await gate.promise
      if (guard.isCurrent(captured)) applied = true
    })
    guard.reset()
    gate.resolve()
    await flight
    assert.equal(applied, false)
    assert.equal(guard.pending, false)
  })
})

describe('mergeById / removeById local patching', () => {
  it('upserts without duplicating and preserves order', () => {
    const list = [
      { id: 'a', v: 1 },
      { id: 'b', v: 1 },
    ]
    const updated = mergeById(list, { id: 'b', v: 2 })
    assert.deepEqual(updated, [
      { id: 'a', v: 1 },
      { id: 'b', v: 2 },
    ])
    assert.deepEqual(mergeById(list, { id: 'c', v: 3 }).map((e) => e.id), ['a', 'b', 'c'])
  })

  it('removes by id', () => {
    assert.deepEqual(removeById([{ id: 'a' }, { id: 'b' }], 'a'), [{ id: 'b' }])
  })
})

describe('confirmThenRevalidate mutation loading semantics', () => {
  it('resolves after server confirmation, before background revalidation', async () => {
    const order: string[] = []
    const revalidateGate = deferred<void>()
    const result = await confirmThenRevalidate({
      mutate: async () => {
        order.push('mutate')
        return 'PAYMENT-1'
      },
      onConfirmed: () => {
        order.push('patch')
      },
      revalidate: async () => {
        order.push('revalidate-start')
        await revalidateGate.promise
        order.push('revalidate-end')
      },
    })
    assert.equal(result, 'PAYMENT-1')
    assert.deepEqual(order, ['mutate', 'patch', 'revalidate-start'],
      'must return right after patch, without awaiting revalidation')
    revalidateGate.resolve()
    await new Promise((r) => setTimeout(r, 10))
    assert.deepEqual(order, ['mutate', 'patch', 'revalidate-start', 'revalidate-end'])
  })

  it('never patches or resolves before server confirmation', async () => {
    const gate = deferred<string>()
    let patched = false
    let settled = false
    const pending = confirmThenRevalidate({
      mutate: () => gate.promise,
      onConfirmed: () => {
        patched = true
      },
      revalidate: async () => {},
    }).then(
      (v) => {
        settled = true
        return v
      },
    )
    await new Promise((r) => setTimeout(r, 10))
    assert.equal(patched, false, 'no success UI before server confirmation')
    assert.equal(settled, false)
    gate.resolve('BOOKING-1')
    assert.equal(await pending, 'BOOKING-1')
    assert.equal(patched, true)
  })

  it('background revalidation failure never fails the confirmed mutation', async () => {
    let observed: unknown = null
    const result = await confirmThenRevalidate({
      mutate: async () => 'TRIP-9',
      onConfirmed: () => {},
      revalidate: async () => {
        throw new Error('poll failed')
      },
      onBackgroundError: (err) => {
        observed = err
      },
    })
    assert.equal(result, 'TRIP-9')
    await new Promise((r) => setTimeout(r, 10))
    assert.match((observed as Error).message, /poll failed/)
  })

  it('mutation failure propagates and never patches', async () => {
    let patched = false
    let revalidated = false
    await assert.rejects(
      confirmThenRevalidate({
        mutate: async () => {
          throw new Error('seat taken')
        },
        onConfirmed: () => {
          patched = true
        },
        revalidate: async () => {
          revalidated = true
        },
      }),
      /seat taken/,
    )
    assert.equal(patched, false)
    assert.equal(revalidated, false)
  })
})

describe('createPollLoop lifecycle', () => {
  it('skips ticks while hidden and resumes when visible', async () => {
    let hidden = true
    let ticks = 0
    const scheduled: Array<() => void> = []
    const loop = createPollLoop(
      async () => {
        ticks += 1
      },
      {
        intervalMs: 15_000,
        isHidden: () => hidden,
        setTimeoutFn: (cb) => {
          scheduled.push(cb)
          return (scheduled.length - 1) as unknown as ReturnType<typeof setTimeout>
        },
        clearTimeoutFn: () => {},
      },
    )
    loop.start()
    assert.equal(scheduled.length, 1)
    scheduled[0]()
    assert.equal(ticks, 0, 'hidden tab must not fetch')
    hidden = false
    scheduled[1]()
    assert.equal(ticks, 1, 'visible tab revalidates')
    loop.stop()
  })

  it('never overlaps a slow tick', async () => {
    const gate = deferred<void>()
    let concurrent = 0
    let maxConcurrent = 0
    let ticks = 0
    const scheduled: Array<() => void> = []
    const loop = createPollLoop(
      async () => {
        ticks += 1
        concurrent += 1
        maxConcurrent = Math.max(maxConcurrent, concurrent)
        await gate.promise
        concurrent -= 1
      },
      {
        intervalMs: 10,
        setTimeoutFn: (cb) => {
          scheduled.push(cb)
          return (scheduled.length - 1) as unknown as ReturnType<typeof setTimeout>
        },
        clearTimeoutFn: () => {},
      },
    )
    loop.start()
    scheduled[0]()
    scheduled[1]()
    scheduled[2]()
    assert.equal(ticks, 1, 'only one tick may run at a time')
    gate.resolve()
    await new Promise((r) => setTimeout(r, 10))
    assert.equal(maxConcurrent, 1)
    loop.stop()
  })

  it('stop() prevents further ticks', async () => {
    let ticks = 0
    let cleared = 0
    const scheduled: Array<() => void> = []
    const loop = createPollLoop(
      async () => {
        ticks += 1
      },
      {
        intervalMs: 10,
        setTimeoutFn: (cb) => {
          scheduled.push(cb)
          return (scheduled.length - 1) as unknown as ReturnType<typeof setTimeout>
        },
        clearTimeoutFn: () => {
          cleared += 1
        },
      },
    )
    loop.start()
    assert.equal(loop.running, true)
    loop.stop()
    assert.equal(loop.running, false)
    assert.equal(cleared, 1)
    assert.equal(ticks, 0)
  })
})

/** Wait until `cond()` is true or fail after `ms`. */
async function waitFor(cond: () => boolean, ms = 1000): Promise<void> {
  const deadline = Date.now() + ms
  while (!cond()) {
    if (Date.now() > deadline) throw new Error('timed out waiting for condition')
    await new Promise((r) => setTimeout(r, 5))
  }
}

describe('createRevalidator generation-aware follow-ups (Phase 1.1)', () => {
  it('runs exactly one follow-up after a stale in-flight refresh settles', async () => {
    const guard = createSingleFlight()
    const gate = deferred<void>()
    const applied: number[] = []
    let refreshes = 0

    // Older poll refresh, started before the mutation confirmed.
    const stale = guard.run(async (captured) => {
      await gate.promise
      if (guard.isCurrent(captured)) applied.push(captured)
    })

    const revalidator = createRevalidator(
      async () => {
        refreshes += 1
        await guard.run(async (captured) => {
          if (guard.isCurrent(captured)) applied.push(captured)
        })
      },
      () => guard,
    )

    guard.bump() // confirmed mutation lands mid-poll
    revalidator.request()
    revalidator.request()
    revalidator.request() // concurrent duplicates must coalesce
    gate.resolve()
    await stale
    await waitFor(() => refreshes >= 1)

    assert.equal(refreshes, 1, 'concurrent requests coalesce to exactly one follow-up')
    assert.deepEqual(applied, [1], 'follow-up captures the latest generation, stale poll discards')

    await new Promise((r) => setTimeout(r, 30))
    assert.equal(refreshes, 1, 'no follow-up loop without new requests')
  })

  it('covers several mutations that confirm while one refresh is stale', async () => {
    const guard = createSingleFlight()
    const gate = deferred<void>()
    const applied: number[] = []
    let refreshes = 0

    const stale = guard.run(async (captured) => {
      await gate.promise
      if (guard.isCurrent(captured)) applied.push(captured)
    })

    const revalidator = createRevalidator(
      async () => {
        refreshes += 1
        await guard.run(async (captured) => {
          if (guard.isCurrent(captured)) applied.push(captured)
        })
      },
      () => guard,
    )

    guard.bump()
    revalidator.request()
    guard.bump()
    revalidator.request() // second mutation before the first follow-up runs
    gate.resolve()
    await stale
    await waitFor(() => refreshes >= 1)

    assert.equal(refreshes, 1, 'one follow-up covers every confirmed mutation')
    assert.deepEqual(applied, [2], 'follow-up observes the newest generation')
  })

  it('recovers when the stale refresh fails instead of succeeding', async () => {
    const guard = createSingleFlight()
    const gate = deferred<void>()
    const errors: unknown[] = []
    let refreshes = 0

    const stale = guard.run(async () => {
      await gate.promise
      throw new Error('stale poll failed')
    })
    // Attach rejection handling so the test runner sees no unhandled rejection.
    const settled = stale.then(
      () => 'resolved',
      () => 'rejected',
    )

    const revalidator = createRevalidator(
      async () => {
        refreshes += 1
      },
      () => guard,
      { onError: (err) => errors.push(err) },
    )

    guard.bump()
    revalidator.request()
    gate.resolve()
    assert.equal(await settled, 'rejected')
    await waitFor(() => refreshes >= 1)
    assert.equal(refreshes, 1, 'follow-up still runs after stale failure')
    assert.deepEqual(errors, [], 'successful follow-up reports no error')

    await new Promise((r) => setTimeout(r, 20))
    assert.equal(refreshes, 1, 'no retry storm after recovery')
  })

  it('reports follow-up failure without throwing and stays usable', async () => {
    const guard = createSingleFlight()
    const errors: unknown[] = []
    const revalidator = createRevalidator(
      async () => {
        throw new Error('follow-up failed')
      },
      () => guard,
      { onError: (err) => errors.push(err) },
    )

    revalidator.request() // must not throw
    await waitFor(() => errors.length >= 1)
    assert.match((errors[0] as Error).message, /follow-up failed/)

    let recovered = false
    const healthy = createRevalidator(
      async () => {
        recovered = true
      },
      () => guard,
    )
    healthy.request()
    await waitFor(() => recovered)
    assert.equal(recovered, true)
  })

  it('drops pending follow-ups on logout / account switch', async () => {
    const guard = createSingleFlight()
    const gate = deferred<void>()
    let active = true
    let refreshes = 0

    const stale = guard.run(async () => {
      await gate.promise
    })

    const revalidator = createRevalidator(
      async () => {
        refreshes += 1
      },
      () => guard,
      { isActive: () => active },
    )

    guard.bump()
    revalidator.request()
    active = false // logout while the stale refresh is still in flight
    guard.reset()
    gate.resolve()
    await stale
    await new Promise((r) => setTimeout(r, 30))
    assert.equal(refreshes, 0, 'no fetch after logout')
    assert.equal(revalidator.pendingRequests, 0, 'pending requests drained')
  })

  it('mutation buttons are not delayed by the follow-up chain', async () => {
    const guard = createSingleFlight()
    const gate = deferred<void>()
    const refreshStarted: string[] = []

    const stale = guard.run(async () => {
      await gate.promise
    })

    const revalidator = createRevalidator(
      async () => {
        refreshStarted.push('follow-up')
        await guard.run(async () => {
          await gate.promise
        })
      },
      () => guard,
    )

    guard.bump()
    const order: string[] = []
    // Mimics confirmThenRevalidate: resolve first, revalidate detached.
    order.push('resolved')
    revalidator.request()
    assert.deepEqual(order, ['resolved'])
    assert.deepEqual(refreshStarted, [], 'no refresh runs before the stale one settles')
    gate.resolve()
    await stale
    await waitFor(() => refreshStarted.length >= 1)
    assert.deepEqual(refreshStarted, ['follow-up'])
  })
})

describe('confirmThenRevalidate with synchronous revalidation', () => {
  it('accepts a void revalidate (coalesced request) without delaying the caller', async () => {
    let requested = 0
    let patched = false
    const result = await confirmThenRevalidate({
      mutate: async () => 'GROUP-1',
      onConfirmed: () => {
        patched = true
      },
      revalidate: () => {
        requested += 1
      },
    })
    assert.equal(result, 'GROUP-1')
    assert.equal(patched, true)
    assert.equal(requested, 1)
  })
})

describe('payment failure reconciliation pattern (GET-only, never re-POST)', () => {
  it('propagates the failure, attempts exactly one POST, surfaces a committed payment via GET', async () => {
    let posts = 0
    let serverHasPayment = false
    const committed = { id: 'pay-9', amount: '500.00' }

    const fakePost = async (): Promise<typeof committed> => {
      posts += 1
      // The server commits, then the connection drops before the response.
      serverHasPayment = true
      throw new Error('socket hang up')
    }
    const fakeGet = async (): Promise<Array<typeof committed>> =>
      serverHasPayment ? [committed] : []

    let patched: unknown = null
    await assert.rejects(
      confirmThenRevalidate({
        mutate: fakePost,
        onConfirmed: (payment) => {
          patched = payment
        },
        revalidate: () => {},
      }),
      /socket hang up/,
    )
    assert.equal(patched, null, 'no success reported without server confirmation')
    assert.equal(posts, 1, 'exactly one POST attempt — never retried')

    // Context catch-block behaviour: safe GET-only reconciliation.
    const reconciled = await fakeGet()
    assert.deepEqual(reconciled, [committed], 'committed payment surfaces via GET')
  })

  it('reconciliation is a no-op when nothing committed', async () => {
    let posts = 0
    await assert.rejects(
      confirmThenRevalidate({
        mutate: async (): Promise<string> => {
          posts += 1
          throw new Error('You can only pay once a driver has accepted your ride.')
        },
        onConfirmed: () => {},
        revalidate: () => {},
      }),
      /accepted your ride/,
    )
    assert.equal(posts, 1)
  })
})
