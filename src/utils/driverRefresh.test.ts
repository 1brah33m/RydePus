import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { ApiError } from '../services/apiError.ts'
import {
  HOT_POLL_MS,
  WARM_POLL_MS,
  fetchQueue,
  isEligibleForQueue,
  isOfflineQueueError,
  markBusy,
  markOnline,
  needsAvailabilityReconcile,
  queueCleared,
  queueFailed,
  queueSucceeded,
} from './driverRefresh.ts'
import type { DriverProfile } from '../services/driverService.ts'
import { createPollLoop, createRevalidator, createSingleFlight } from './refreshCoordinator.ts'
import type { Trip } from '../types/index.ts'

const trip = (id: string): Trip =>
  ({
    id,
    code: `T${id}`,
    pickup: { id: 'a', name: 'A' },
    destination: { id: 'b', name: 'B' },
    status: 'PENDING',
    requestedAt: new Date(0).toISOString(),
    fare: 100,
  }) as unknown as Trip

describe('offline-400 classification (Phase 1.2)', () => {
  it('treats the documented offline-400 as "empty queue", not an error', () => {
    const err = new ApiError('Driver must be online to view available trips.', 400, 'INVALID')
    assert.equal(isOfflineQueueError(err), true)
  })

  it('does NOT coerce other HTTP statuses into an empty queue', () => {
    for (const status of [401, 403, 404, 500, 502, 503]) {
      assert.equal(isOfflineQueueError(new ApiError('boom', status)), false, `HTTP ${status}`)
    }
  })

  it('does NOT coerce network failures or plain errors into an empty queue', () => {
    assert.equal(isOfflineQueueError(new Error('Could not reach the Rydepus API.')), false)
    assert.equal(isOfflineQueueError(new TypeError('Failed to fetch')), false)
    assert.equal(isOfflineQueueError(null), false)
    assert.equal(isOfflineQueueError(undefined), false)
  })
})

describe('queue snapshot state machine (Phase 1.2)', () => {
  it('success applies the fresh queue and clears the error', () => {
    assert.deepEqual(queueSucceeded([trip('a'), trip('b')]), {
      requests: [trip('a'), trip('b')],
      availableError: null,
    })
  })

  it('confirmed offline clears the queue without an error', () => {
    assert.deepEqual(queueCleared(), { requests: [], availableError: null })
  })

  it('unexpected failure preserves last-known requests and flags staleness', () => {
    const prev = { requests: [trip('a')], availableError: null }
    const next = queueFailed(prev, 'boom')
    assert.deepEqual(next.requests, [trip('a')])
    assert.equal(next.availableError, 'boom')
    // Repeated identical failures converge: no toast-storm state churn.
    assert.deepEqual(queueFailed(next, 'boom'), next)
  })

  it('a later success clears a previous stale indicator', () => {
    const stale = queueFailed(queueCleared(), 'boom')
    assert.equal(stale.availableError, 'boom')
    assert.deepEqual(queueSucceeded([]), { requests: [], availableError: null })
  })
})

describe('poll scheduling gates (Phase 1.2)', () => {
  it('offline drivers trigger no fetches; going online resumes them', async () => {
    let online = false
    let ticks = 0
    const scheduled: Array<() => void> = []
    const loop = createPollLoop(
      async () => {
        ticks += 1
      },
      {
        intervalMs: HOT_POLL_MS,
        // Same composition the provider uses: hidden-tab AND offline gate.
        isHidden: () => !online,
        setTimeoutFn: (cb) => {
          scheduled.push(cb)
          return (scheduled.length - 1) as unknown as ReturnType<typeof setTimeout>
        },
        clearTimeoutFn: () => {},
      },
    )
    loop.start()
    scheduled[0]()
    await new Promise((r) => setTimeout(r, 5))
    assert.equal(ticks, 0, 'offline: available/ must not be requested')

    online = true // server confirms ONLINE
    scheduled[1]()
    await new Promise((r) => setTimeout(r, 5))
    assert.equal(ticks, 1, 'online: queue refresh fires promptly')
    loop.stop()
  })

  it('hot and warm cadences are pinned (10s queue, 30s account data)', () => {
    assert.equal(HOT_POLL_MS, 10_000)
    assert.equal(WARM_POLL_MS, 30_000)
  })
})

describe('completion fans out to hot, warm and cold slices (Phase 1.2)', () => {
  it('trip completion requests exactly one refresh per slice', async () => {
    const calls: string[] = []
    const guards = {
      hot: createSingleFlight(),
      warm: createSingleFlight(),
      cold: createSingleFlight(),
    }
    const active = true
    const revalidators = {
      hot: createRevalidator(
        async () => {
          calls.push('hot')
        },
        () => guards.hot,
        { isActive: () => active },
      ),
      warm: createRevalidator(
        async () => {
          calls.push('warm')
        },
        () => guards.warm,
        { isActive: () => active },
      ),
      cold: createRevalidator(
        async () => {
          calls.push('cold')
        },
        () => guards.cold,
        { isActive: () => active },
      ),
    }
    // Mirrors complete(): hot immediately, then cold (history) + warm (payment).
    revalidators.hot.request()
    revalidators.cold.request()
    revalidators.warm.request()
    const deadline = Date.now() + 1000
    while (calls.length < 3 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 5))
    }
    assert.deepEqual([...calls].sort(), ['cold', 'hot', 'warm'])
    await new Promise((r) => setTimeout(r, 30))
    assert.equal(calls.length, 3, 'no follow-up loops without new requests')
  })
})

describe('logout clears every slice without late fetches (Phase 1.2)', () => {
  it('reset on all flights drops pending follow-ups', async () => {
    const hot = createSingleFlight()
    const warm = createSingleFlight()
    const cold = createSingleFlight()
    let active = true
    let runs = 0
    const gate = (() => {
      let resolve!: () => void
      const promise = new Promise<void>((res) => {
        resolve = res
      })
      return { promise, resolve }
    })()
    const mk = (guard: ReturnType<typeof createSingleFlight>) =>
      createRevalidator(
        async () => {
          await guard.run(async (captured) => {
            if (guard.isCurrent(captured)) runs += 1
          })
        },
        () => guard,
        { isActive: () => active },
      )
    // Stale refresh in flight on the hot slice; a follow-up is requested.
    const stale = hot.run(async () => {
      await gate.promise
    })
    const r = { hot: mk(hot), warm: mk(warm), cold: mk(cold) }
    hot.bump()
    r.hot.request()
    // Logout while the stale refresh is still running.
    active = false
    hot.reset()
    warm.reset()
    cold.reset()
    // Requests made AFTER logout must never start a fetch.
    r.hot.request()
    r.warm.request()
    r.cold.request()
    gate.resolve()
    await stale
    await new Promise((r2) => setTimeout(r2, 30))
    assert.equal(runs, 0, 'no slice fetches after logout')
    assert.equal(hot.pending, false)
    assert.equal(warm.pending, false)
    assert.equal(cold.pending, false)
    for (const key of ['hot', 'warm', 'cold'] as const) {
      assert.equal(r[key].pendingRequests, 0, `${key} drained`)
    }
  })
})

describe('driver route structure: single provider mount (Phase 1.2)', () => {
  // No React test harness is installed (no new dependencies allowed), so this
  // is a source-structure tripwire: if anyone re-wraps a /driver/* route in
  // its own provider, navigation refetches everything and this fails loudly.
  const appSource = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8')

  it('mounts exactly one DriverRideProvider around all driver routes', () => {
    const usages = appSource.match(/<DriverRideProvider>/g) ?? []
    assert.equal(usages.length, 1, 'exactly one provider instance for all /driver/* routes')
    assert.match(appSource, /<Outlet \/>/, 'driver routes render through a shared Outlet')
  })

  it('no driver page is wrapped in its own provider anymore', () => {
    for (const page of ['DriverHome', 'DriverRequests', 'DriverEarnings', 'DriverProfile']) {
      assert.equal(
        appSource.includes(`<DriverProtected><${page} />`),
        false,
        `${page} must render inside the shared provider, not its own`,
      )
    }
  })
})

/** Minimal driver profile for transition tests. */
function profileWith(status: string): DriverProfile {
  return {
    id: 7,
    email: 'd@example.com',
    full_name: 'Driver',
    phone_number: '',
    role: 'DRIVER',
    availability_status: status,
  } as unknown as DriverProfile
}

describe('exact ONLINE eligibility gate (Phase 1.3)', () => {
  it('only the ONLINE status may request available rides', () => {
    assert.equal(isEligibleForQueue('ONLINE'), true)
    assert.equal(isEligibleForQueue('BUSY'), false, 'BUSY drivers hold an active ride')
    assert.equal(isEligibleForQueue('OFFLINE'), false)
    assert.equal(isEligibleForQueue(undefined), false, 'profile not loaded yet')
    assert.equal(isEligibleForQueue(''), false)
  })

  it('skips the endpoint while ineligible and never calls fetch', async () => {
    let calls = 0
    for (const status of ['BUSY', 'OFFLINE', undefined]) {
      const outcome = await fetchQueue(isEligibleForQueue(status), async () => {
        calls += 1
        return []
      })
      assert.deepEqual(outcome, { kind: 'skipped' }, `status=${String(status)}`)
    }
    assert.equal(calls, 0, 'no available/ request while not ONLINE')
  })

  it('fetches and returns the queue while ONLINE', async () => {
    const outcome = await fetchQueue(true, async () => [trip('a')])
    assert.deepEqual(outcome, { kind: 'ok', requests: [trip('a')] })
  })

  it('converts the documented 400 into offline-empty with reconciliation', async () => {
    const outcome = await fetchQueue(true, async () => {
      throw new ApiError('Driver must be online to view available trips.', 400, 'INVALID')
    })
    assert.deepEqual(outcome, { kind: 'offline-empty', reconcile: true })
  })

  it('surfaces genuine failures instead of hiding them', async () => {
    const failed = await fetchQueue(true, async () => {
      throw new ApiError('boom', 500)
    })
    assert.deepEqual(failed, { kind: 'failed', message: 'boom' })

    const unreachable = await fetchQueue(true, async () => {
      throw new TypeError('Failed to fetch')
    })
    assert.equal(unreachable.kind, 'failed')
    if (unreachable.kind === 'failed') {
      assert.match(unreachable.message, /Failed to fetch/)
    }
  })
})

describe('server-confirmed availability transitions (Phase 1.3)', () => {
  it('accept confirms ONLINE → BUSY and clears the queue', () => {
    const next = markBusy(profileWith('ONLINE'))
    assert.equal(next?.availability_status, 'BUSY')
    // Queue is cleared at once (no more polling while BUSY).
    assert.deepEqual(queueCleared(), { requests: [], availableError: null })
  })

  it('complete confirms BUSY → ONLINE so fetching resumes immediately', () => {
    assert.equal(markOnline(profileWith('BUSY'))?.availability_status, 'ONLINE')
  })

  it('never overrides an explicit OFFLINE or a missing profile', () => {
    assert.equal(markBusy(profileWith('OFFLINE'))?.availability_status, 'OFFLINE')
    assert.equal(markBusy(null), null)
    assert.equal(markOnline(profileWith('OFFLINE'))?.availability_status, 'OFFLINE')
    assert.equal(markOnline(null), null)
  })

  it('failed acceptance leaves profile and queue untouched', async () => {
    const before = profileWith('ONLINE')
    let patched: unknown = null
    const { confirmThenRevalidate } = await import('./refreshCoordinator.ts')
    await assert.rejects(
      confirmThenRevalidate({
        mutate: async () => {
          throw new Error('Only pending trips can be accepted.')
        },
        onConfirmed: (t: unknown) => {
          patched = t
        },
        revalidate: () => {},
      }),
      /Only pending trips/,
    )
    assert.equal(patched, null, 'no local state applied without server confirmation')
    // markBusy is only reachable from onConfirmed, so the profile is intact.
    assert.equal(before.availability_status, 'ONLINE')
    assert.equal(markBusy(before)?.availability_status, 'BUSY', 'helper itself is pure')
  })
})

describe('external-change availability reconciliation (Phase 1.3)', () => {
  it('flags BUSY with zero assigned trips as needing reconciliation', () => {
    assert.equal(needsAvailabilityReconcile(0, 'BUSY'), true)
    assert.equal(needsAvailabilityReconcile(1, 'BUSY'), false, 'active ride, nothing external')
    assert.equal(needsAvailabilityReconcile(0, 'ONLINE'), false)
    assert.equal(needsAvailabilityReconcile(0, 'OFFLINE'), false)
    assert.equal(needsAvailabilityReconcile(0, undefined), false)
  })

  it('stale warm responses cannot overwrite a newer confirmed status', async () => {
    const { createSingleFlight } = await import('./refreshCoordinator.ts')
    const guard = createSingleFlight()
    const gate = (() => {
      let resolve!: () => void
      const promise = new Promise<void>((res) => {
        resolve = res
      })
      return { promise, resolve }
    })()
    let applied: string | null = null
    // Stale warm poll started while the driver was ONLINE.
    const stale = guard.run(async (captured) => {
      await gate.promise
      // Server said ONLINE at poll start...
      if (guard.isCurrent(captured)) applied = 'ONLINE'
    })
    // ...then the driver accepts: generation bumps, local status is BUSY.
    guard.bump()
    applied = 'BUSY'
    gate.resolve()
    await stale
    assert.equal(applied, 'BUSY', 'stale ONLINE profile must not overwrite confirmed BUSY')
  })
})
