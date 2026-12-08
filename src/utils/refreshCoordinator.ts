/**
 * Refresh coordination helpers for Phase 1 frontend performance work.
 *
 * Pure, dependency-free primitives shared by `AppContext` and
 * `DriverRideContext` so the concurrency behaviour is unit-testable without
 * React or the network:
 *
 * - `createSingleFlight` — duplicate concurrent refreshes reuse one promise.
 * - generation guard (`bump` / `isCurrent` / `reset`) — a stale poll response
 *   that resolves after a newer confirmed mutation never overwrites it.
 * - `mergeById` / `removeById` — apply the authoritative POST response to
 *   local state so buttons release before background revalidation lands.
 * - `confirmThenRevalidate` — await the mutation (server confirmation first),
 *   patch local state, then revalidate in the background. A background failure
 *   never rejects the already-confirmed mutation.
 * - `createPollLoop` — fixed-cadence polling that never overlaps a tick and
 *   skips work while the tab is hidden.
 */

/** Single-flight refresh runner with a generation counter for staleness. */
export function createSingleFlight() {
  let inFlight: Promise<void> | null = null
  let generation = 0

  return {
    /** True while a refresh task is running. */
    get pending(): boolean {
      return inFlight !== null
    },
    /** The currently running refresh, if any (lets a revalidator chain after it). */
    get current(): Promise<void> | null {
      return inFlight
    },
    /** Current generation; mutations bump it after applying server state. */
    get currentGeneration(): number {
      return generation
    },
    /**
     * Run `task` unless one is already in flight, in which case the existing
     * promise is returned. The task receives the generation captured at start
     * and must check `isCurrent(captured)` before applying state.
     */
    run(task: (capturedGeneration: number) => Promise<void>): Promise<void> {
      if (inFlight) return inFlight
      const captured = generation
      const p: Promise<void> = task(captured).then(
        () => {
          if (inFlight === p) inFlight = null
        },
        (err: unknown) => {
          if (inFlight === p) inFlight = null
          throw err
        },
      )
      inFlight = p
      return p
    },
    /** Mark newer confirmed state so older in-flight refreshes discard. */
    bump(): void {
      generation += 1
    },
    /** True when `captured` is still the latest generation. */
    isCurrent(captured: number): boolean {
      return captured === generation
    },
    /**
     * Invalidate everything: logout, account switch or role change. Drops the
     * in-flight handle so the next refresh starts fresh; the orphaned task
     * still settles but its generation check fails and it applies nothing.
     */
    reset(): void {
      generation += 1
      inFlight = null
    },
  }
}

export type SingleFlight = ReturnType<typeof createSingleFlight>

/** Upsert an entity by `id`, preserving order of the existing list. */
export function mergeById<T extends { id: string }>(list: readonly T[], item: T): T[] {
  const index = list.findIndex((entry) => entry.id === item.id)
  if (index === -1) return [...list, item]
  const next = list.slice()
  next[index] = item
  return next
}

/** Remove an entity by `id`. */
export function removeById<T extends { id: string }>(list: readonly T[], id: string): T[] {
  return list.filter((entry) => entry.id !== id)
}

export interface ConfirmThenRevalidateOptions<T> {
  /** Server mutation. Must resolve only after server confirmation. */
  mutate: () => Promise<T>
  /** Apply the authoritative response to local state. Runs only on success. */
  onConfirmed: (result: T) => void
  /**
   * Background revalidation. Detached: runs after the caller has already
   * received the confirmed result, so it never delays button release. May be
   * synchronous (e.g. enqueueing a coalesced revalidation request).
   */
  revalidate: () => Promise<void> | void
  /** Optional hook so tests can observe swallowed background errors. */
  onBackgroundError?: (err: unknown) => void
}

/**
 * Await the mutation, patch local state from its authoritative response, then
 * revalidate in the background without blocking the caller (button releases).
 * Never resolves before `mutate()` resolves. A background revalidation
 * failure is reported via `onBackgroundError` and never rejects.
 */
export async function confirmThenRevalidate<T>(options: ConfirmThenRevalidateOptions<T>): Promise<T> {
  const result = await options.mutate()
  options.onConfirmed(result)
  void Promise.resolve()
    .then(() => options.revalidate())
    .catch((err: unknown) => {
      options.onBackgroundError?.(err)
    })
  return result
}

export interface RevalidatorOptions {
  /**
   * Return false to suppress follow-ups (logout / account switch / role
   * change). Pending requests are dropped, never executed late.
   */
  isActive?: () => boolean
  /** Observe swallowed background errors. Never throws. */
  onError?: (err: unknown) => void
}

/**
 * Generation-aware post-mutation revalidation.
 *
 * Problem it solves: a mutation confirms while an older poll refresh is still
 * in flight. The poll will discard (stale generation), and a naive detached
 * `refresh()` would merely attach to that same doomed promise — so nothing
 * ever revalidates until the next poll tick.
 *
 * Guarantees:
 * - If no refresh is running, one starts immediately (single-flight).
 * - If a stale refresh is running, exactly the necessary follow-up runs
 *   after it settles, capturing the latest generation (all mutations so far).
 * - Concurrent requests coalesce: N requests during one run → one follow-up.
 * - Follow-ups only ever chain on real new requests — no timers, no
 *   self-scheduling, so no infinite loops.
 * - `isActive() === false` drops pending requests (auth isolation).
 */
export function createRevalidator(
  refresh: () => Promise<void>,
  guard: () => SingleFlight,
  options: RevalidatorOptions = {},
) {
  const isActive = options.isActive ?? (() => true)
  let requested = 0
  let pumping = false

  const pump = async (): Promise<void> => {
    if (pumping) return
    pumping = true
    try {
      while (requested > 0) {
        if (!isActive()) {
          requested = 0
          return
        }
        if (guard().pending) {
          // An older refresh is still running; it will discard on its
          // generation check. Wait for it to settle, then run fresh below.
          try {
            await guard().current
          } catch {
            // Stale or failed: the follow-up below still runs (recovery).
          }
          continue
        }
        requested = 0
        try {
          await refresh()
        } catch (err: unknown) {
          options.onError?.(err)
        }
      }
    } finally {
      pumping = false
    }
  }

  return {
    /**
     * Request background revalidation. Coalesced, detached, never throws and
     * never delays the caller.
     */
    request(): void {
      requested += 1
      void pump()
    },
    /** Outstanding requests (drains as follow-ups run). Test hook. */
    get pendingRequests(): number {
      return requested
    },
  }
}

export type Revalidator = ReturnType<typeof createRevalidator>

export interface PollLoopOptions {
  intervalMs: number
  isHidden?: () => boolean
  setTimeoutFn?: (callback: () => void, ms: number) => ReturnType<typeof setTimeout>
  clearTimeoutFn?: (id: ReturnType<typeof setTimeout>) => void
}

/**
 * Fixed-cadence poll loop. At most one `tick` runs at a time (a tick that is
 * still in flight when the next cadence fires is skipped, never overlapped),
 * ticks are skipped while `isHidden()` is true, and `stop()` cancels the
 * pending timer. Cadence itself is unchanged: callers keep 15s / 10s.
 */
export function createPollLoop(tick: () => Promise<void>, options: PollLoopOptions) {
  const setT = options.setTimeoutFn ?? setTimeout
  const clearT = options.clearTimeoutFn ?? clearTimeout
  const hidden = options.isHidden ?? (() => false)
  let timer: ReturnType<typeof setTimeout> | null = null
  let stopped = true
  let ticking = false

  const loop = (): void => {
    if (stopped) return
    if (!hidden() && !ticking) {
      ticking = true
      void tick()
        .catch(() => {
          // Transient failures retry on the next cadence.
        })
        .finally(() => {
          ticking = false
        })
    }
    if (!stopped) {
      timer = setT(loop, options.intervalMs)
    }
  }

  return {
    start(): void {
      if (!stopped) return
      stopped = false
      timer = setT(loop, options.intervalMs)
    },
    stop(): void {
      stopped = true
      if (timer !== null) {
        clearT(timer)
        timer = null
      }
      ticking = false
    },
    get running(): boolean {
      return !stopped
    },
  }
}

export type PollLoop = ReturnType<typeof createPollLoop>
