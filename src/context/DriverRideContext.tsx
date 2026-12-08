import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { Payment, Trip } from '../types'
import { tripService } from '../services/tripService'
import { paymentService } from '../services/paymentService'
import { driverService } from '../services/driverService'
import type { DriverProfile, PayoutDetails } from '../services/driverService'
import { useAuth } from './AuthContext'
import {
  confirmThenRevalidate,
  createPollLoop,
  createSingleFlight,
  createRevalidator,
  mergeById,
} from '../utils/refreshCoordinator'
import type { Revalidator } from '../utils/refreshCoordinator'
import {
  HOT_POLL_MS,
  WARM_POLL_MS,
  fetchQueue,
  isEligibleForQueue,
  markBusy,
  markOnline,
  needsAvailabilityReconcile,
  queueCleared,
  queueFailed,
  queueSucceeded,
} from '../utils/driverRefresh'
import type { QueueSnapshot } from '../utils/driverRefresh'

const ONLINE_CACHE_KEY = 'rydepus.driver.online.v1'

function readCachedOnline(): boolean {
  try {
    return localStorage.getItem(ONLINE_CACHE_KEY) === '1'
  } catch {
    return false
  }
}

function writeCachedOnline(next: boolean): void {
  try {
    localStorage.setItem(ONLINE_CACHE_KEY, next ? '1' : '0')
  } catch {
    /* storage unavailable */
  }
}

interface DriverRideContextValue {
  profile: DriverProfile | null
  refreshing: boolean
  online: boolean
  requests: Trip[]
  /** Last queue-refresh failure message; requests then hold last-known data. */
  availableError: string | null
  activeTrip: Trip | null
  history: Trip[]
  collectable: Payment[]
  collectedTotal: number
  busy: boolean
  completedTotal: number
  setOnline: (next: boolean) => Promise<void>
  accept: (tripId: string) => Promise<void>
  start: (tripId: string) => Promise<void>
  complete: (tripId: string) => Promise<void>
  savePayoutDetails: (details: PayoutDetails) => Promise<void>
  /** Full refresh (all categories). Kept for compatibility; loops use slices. */
  refresh: () => Promise<void>
  /** Hot slice: queue + assigned. */
  refreshHot: () => Promise<void>
  /** History slice: fetch on page entry / after completion. */
  refreshHistory: () => Promise<void>
  /** Profile slice (shares the warm flight with collectable). */
  refreshProfile: () => Promise<void>
  /** Collectable slice (shares the warm flight with profile). */
  refreshCollectable: () => Promise<void>
}

const DriverRideContext = createContext<DriverRideContextValue | null>(null)

/**
 * Shared driver dashboard state. Mounted once around all driver routes so the
 * online/offline toggle survives page-to-page navigation.
 *
 * Each driver page previously called its own `useDriverRide()` with local
 * `profile = null` state, so `online` read as `false` on every navigation
 * until the profile refetched — the toggle visibly snapped off and back on.
 * A single provider keeps one profile + one poller, and seeds `online` from a
 * local cache so the toggle stays on while the fresh profile loads.
 */
export function DriverRideProvider({ children }: { children: ReactNode }) {
  const { status } = useAuth()
  const authenticated = status === 'authenticated'

  const [profile, setProfile] = useState<DriverProfile | null>(null)
  const [queue, setQueue] = useState<QueueSnapshot>({ requests: [], availableError: null })
  const [assigned, setAssigned] = useState<Trip[]>([])
  const [history, setHistory] = useState<Trip[]>([])
  const [collectable, setCollectable] = useState<Payment[]>([])
  const [refreshing, setRefreshing] = useState(true)
  const [busy, setBusy] = useState(false)
  const [cachedOnline, setCachedOnline] = useState<boolean>(() => readCachedOnline())

  /* ------------------------------------------------------------------ */
  /* Refresh architecture (Phase 1.2): hot / warm / cold slices.         */
  /*                                                                     */
  /* - Hot (10s, hidden-tab aware): available/ + assigned/. available/   */
  /*   is skipped entirely while confirmed offline; the documented       */
  /*   offline-400 coerces to an empty queue while genuine failures keep  */
  /*   last-known data with a stale indicator (never a silent empty).    */
  /* - Warm (30s): profile + collectable/. Ratings change when students  */
  /*   rate; payments land when students pay — neither is driver-only.    */
  /* - Cold (on demand): history/. Past trips never change by themselves; */
  /*   refreshed on initial load, relevant page entry and completion.    */
  /* Each slice is single-flight + generation-guarded; one shared bump   */
  /* across all flights keeps mutations newer than any in-flight slice.  */
  /* ------------------------------------------------------------------ */

  const hotFlightRef = useRef(createSingleFlight())
  const warmFlightRef = useRef(createSingleFlight())
  const coldFlightRef = useRef(createSingleFlight())

  /** Mark newer confirmed state across every slice. */
  const bumpAll = useCallback((): void => {
    hotFlightRef.current.bump()
    warmFlightRef.current.bump()
    coldFlightRef.current.bump()
  }, [])

  /** Invalidate everything: logout / account switch / role change. */
  const resetAll = useCallback((): void => {
    hotFlightRef.current.reset()
    warmFlightRef.current.reset()
    coldFlightRef.current.reset()
  }, [])

  // Live-session mirror so follow-ups scheduled before logout never fetch late.
  const activeRef = useRef(authenticated)
  useEffect(() => {
    activeRef.current = authenticated
  }, [authenticated])

  interface CategoryRevalidators {
    hot: Revalidator
    warm: Revalidator
    cold: Revalidator
  }

  /**
   * Generation-aware background revalidation per slice (Phase 1.1): coalesces
   * concurrent requests, chains exactly one follow-up after a stale refresh,
   * never loops, and drops requests after logout. Never blocks buttons.
   *
   * Declared before the refresh callbacks (which list it as a dependency);
   * the factories only read refs, so nothing executes during render.
   */
  const revalidatorsRef = useRef<CategoryRevalidators | null>(null)
  const getRevalidators = useCallback((): CategoryRevalidators => {
    if (revalidatorsRef.current === null) {
      const isActive = () => activeRef.current
      revalidatorsRef.current = {
        hot: createRevalidator(
          () => refreshHotRef.current(),
          () => hotFlightRef.current,
          { isActive },
        ),
        warm: createRevalidator(
          () => refreshWarmRef.current(),
          () => warmFlightRef.current,
          { isActive },
        ),
        cold: createRevalidator(
          () => refreshColdRef.current(),
          () => coldFlightRef.current,
          { isActive },
        ),
      }
    }
    return revalidatorsRef.current
  }, [])

  /** Detached hot revalidation for use after confirmed queue mutations. */
  const scheduleHotRefresh = useCallback((): void => {
    getRevalidators().hot.request()
  }, [getRevalidators])

  // Authoritative profile mirror for fetch gating. The queue is fetched only
  // when the *exact* status is ONLINE (the backend's own rule) — and never
  // before the profile has loaded at all.
  const profileRef = useRef<DriverProfile | null>(null)
  const online = profile ? profile.availability_status !== 'OFFLINE' : cachedOnline
  useEffect(() => {
    profileRef.current = profile
  }, [profile])

  const hotRefresh = useCallback(() => {
    const flight = hotFlightRef.current
    return flight.run(async (captured) => {
      // NOTE: no setRefreshing(true) here. The flag means "initial load"
      // only; background polls must not flash loading UI.
      const outcome = await fetchQueue(
        isEligibleForQueue(profileRef.current?.availability_status),
        () => tripService.getAvailableTrips(),
      )
      if (!flight.isCurrent(captured)) return
      if (outcome.kind === 'ok') {
        setQueue(queueSucceeded(outcome.requests))
      } else if (outcome.kind === 'offline-empty') {
        // Documented availability-400: the queue is empty for us right now.
        // Because we only request while eligible, a 400 means the server
        // disagrees with our status — reconcile the profile authoritatively
        // instead of repeating the rejected request blindly.
        setQueue(queueCleared())
        getRevalidators().warm.request()
      } else if (outcome.kind === 'failed') {
        // Genuine failure: keep last-known requests, flag staleness.
        // State (not toast) converges — no error-toast storms.
        setQueue((prev) => queueFailed(prev, outcome.message))
      }
      // 'skipped' (OFFLINE / BUSY / profile not yet loaded): leave the queue
      // untouched here — it is cleared explicitly on confirmed offline, and
      // on confirmed acceptance.
      const assignedTrips = await tripService.getAssignedTrips()
      if (!flight.isCurrent(captured)) return
      setAssigned(assignedTrips)
      if (needsAvailabilityReconcile(assignedTrips.length, profileRef.current?.availability_status)) {
        // BUSY with no assigned trips cannot come from this client's own
        // actions — reconcile (e.g. external cancellation) via warm slice.
        getRevalidators().warm.request()
      }
    })
  }, [getRevalidators])

  const warmRefresh = useCallback(() => {
    const flight = warmFlightRef.current
    return flight.run(async (captured) => {
      // Partial application: a collectable hiccup must not blank the profile
      // (or vice versa); previous values are preserved on failure.
      const [profileRes, payRes] = await Promise.allSettled([
        driverService.getProfile(),
        paymentService.getCollectablePayments(),
      ])
      if (!flight.isCurrent(captured)) return
      if (profileRes.status === 'fulfilled') {
        const p = profileRes.value
        setProfile(p)
        const isOnline = p.availability_status !== 'OFFLINE'
        setCachedOnline(isOnline)
        writeCachedOnline(isOnline)
      }
      if (payRes.status === 'fulfilled') {
        setCollectable(payRes.value)
      }
    })
  }, [])

  const coldRefresh = useCallback(() => {
    const flight = coldFlightRef.current
    return flight.run(async (captured) => {
      const hist = await tripService.getDriverHistory()
      if (!flight.isCurrent(captured)) return
      setHistory(hist)
    })
  }, [])

  /** Compatibility full refresh: every slice, failures contained per slice. */
  const refresh = useCallback(async () => {
    await Promise.allSettled([hotRefresh(), warmRefresh(), coldRefresh()])
  }, [hotRefresh, warmRefresh, coldRefresh])

  // Latest-callback mirrors for the revalidators below. hot/warm/cold are
  // referentially stable (their dependency chains terminate in empty dep
  // arrays), so capturing them once is sufficient — no sync effects needed.
  // If a dependency is ever added to one of these callbacks, reintroduce a
  // sync effect or the revalidator will keep calling a stale closure.
  const refreshHotRef = useRef(hotRefresh)
  const refreshWarmRef = useRef(warmRefresh)
  const refreshColdRef = useRef(coldRefresh)

  useEffect(() => {
    if (!authenticated) {
      // Invalidate in-flight work so it cannot leak across logout / account
      // switches, then clear locally.
      resetAll()
      setProfile(null)
      setQueue(queueCleared())
      setAssigned([])
      setHistory([])
      setCollectable([])
      setCachedOnline(false)
      setRefreshing(false)
      return
    }

    let cancelled = false
    setRefreshing(true)
    // Profile first: hot eligibility requires the authoritative status, so
    // available/ is never requested before the profile has loaded (item 7).
    void warmRefresh()
      .catch(() => {
        // Initial load failure keeps previous (empty) state; loops retry.
      })
      .finally(() => {
        if (cancelled) return
        void Promise.allSettled([hotRefresh(), coldRefresh()]).finally(() => {
          if (!cancelled) setRefreshing(false)
        })
      })
    // Hot cadence (unchanged requirement): queue + active-ride freshness.
    const hotLoop = createPollLoop(() => hotRefresh(), {
      intervalMs: HOT_POLL_MS,
      isHidden: () => typeof document !== 'undefined' && document.hidden,
    })
    // Warm cadence: profile/ratings + student-paid collectable.
    // History is cold (on demand) — see refreshHistory.
    const warmLoop = createPollLoop(() => warmRefresh(), {
      intervalMs: WARM_POLL_MS,
      isHidden: () => typeof document !== 'undefined' && document.hidden,
    })
    hotLoop.start()
    warmLoop.start()
    const handleVisible = (): void => {
      if (typeof document !== 'undefined' && !document.hidden && !cancelled) {
        // Immediate revalidation on return; history stays on demand.
        void hotRefresh().catch(() => {
          // keep polling
        })
        void warmRefresh().catch(() => {
          // keep polling
        })
      }
    }
    document.addEventListener('visibilitychange', handleVisible)
    return () => {
      cancelled = true
      hotLoop.stop()
      warmLoop.stop()
      document.removeEventListener('visibilitychange', handleVisible)
    }
  }, [authenticated, hotRefresh, warmRefresh, coldRefresh, resetAll])

  // Authoritative once the profile has loaded; cached while it (re)loads so
  // navigating Home -> Earnings never flashes the toggle off.
  // (The `online` const is declared above, next to onlineRef, for fetch gating.)

  const setOnline = useCallback(
    async (next: boolean) => {
      const prevCached = readCachedOnline()
      // Optimistic: keep the toggle on across pages even before refresh lands.
      setCachedOnline(next)
      writeCachedOnline(next)
      setProfile((prev) =>
        prev ? { ...prev, availability_status: next ? 'ONLINE' : 'OFFLINE' } : prev,
      )
      try {
        const updated = await driverService.updateAvailability({
          availability_status: next ? 'ONLINE' : 'OFFLINE',
        })
        // Server confirmation wins over the optimistic flip.
        bumpAll()
        setProfile(updated)
        const confirmed = updated.availability_status !== 'OFFLINE'
        setCachedOnline(confirmed)
        writeCachedOnline(confirmed)
        if (!confirmed) {
          // Confirmed offline: clear the queue at once (no available/ calls
          // while offline) rather than waiting for the next hot tick.
          setQueue(queueCleared())
        }
      } catch {
        // Roll back the optimistic flip so a failed request never leaves the
        // toggle stuck in the wrong state; refresh then confirms authority.
        setCachedOnline(prevCached)
        writeCachedOnline(prevCached)
        scheduleHotRefresh()
        throw new Error('Could not update availability. Please try again.')
      }
      // Release the toggle after server confirmation; going ONLINE triggers an
      // immediate hot refresh so the queue populates without waiting for the
      // next 10s tick. Going OFFLINE needs no fetch (queue cleared above).
      scheduleHotRefresh()
    },
    [scheduleHotRefresh, bumpAll],
  )

  const accept = useCallback(
    async (tripId: string) => {
      // No pre-POST optimistic move — the ride appears as accepted only after
      // the server confirms. The button releases then; hot revalidation
      // continues in the background.
      setBusy(true)
      try {
        await confirmThenRevalidate({
          mutate: () => tripService.acceptTrip(tripId),
          onConfirmed: (serverTrip) => {
            bumpAll()
            // Server-confirmed transition ONLINE → BUSY (atomic with the
            // assignment on the backend): stop queue polling from this
            // moment and clear the queue at once.
            setProfile((prev) => markBusy(prev))
            setQueue(queueCleared())
            setAssigned((prev) =>
              prev.some((t) => t.id === tripId) ? mergeById(prev, serverTrip) : [...prev, serverTrip],
            )
          },
          revalidate: scheduleHotRefresh,
        })
      } catch (err) {
        // Reconcile against server truth, then surface the failure.
        scheduleHotRefresh()
        throw new Error(err instanceof Error ? err.message : 'Could not accept this ride. Please try again.')
      } finally {
        setBusy(false)
      }
    },
    [scheduleHotRefresh, bumpAll],
  )

  const start = useCallback(
    async (tripId: string) => {
      setBusy(true)
      try {
        await confirmThenRevalidate({
          mutate: () => tripService.updateTripStatus(tripId, 'start'),
          onConfirmed: (serverTrip) => {
            bumpAll()
            setAssigned((prev) => mergeById(prev, serverTrip))
          },
          revalidate: scheduleHotRefresh,
        })
      } finally {
        setBusy(false)
      }
    },
    [scheduleHotRefresh, bumpAll],
  )

  const complete = useCallback(
    async (tripId: string) => {
      setBusy(true)
      try {
        await confirmThenRevalidate({
          mutate: () => tripService.updateTripStatus(tripId, 'complete'),
          onConfirmed: (t) => {
            bumpAll()
            // Server-confirmed transition BUSY → ONLINE (committed with the
            // completion on the backend): resume queue fetching immediately
            // instead of waiting for the next warm poll.
            setProfile((prev) => markOnline(prev))
            setAssigned((prev) => mergeById(prev, t))
          },
          revalidate: () => {
            scheduleHotRefresh()
          },
        })
        // Completion reshapes history (cold) and can precede student payment
        // (warm collectable): revalidate both in the background.
        getRevalidators().cold.request()
        getRevalidators().warm.request()
      } finally {
        setBusy(false)
      }
    },
    [scheduleHotRefresh, bumpAll, getRevalidators],
  )

  const savePayoutDetails = useCallback(
    async (details: PayoutDetails) => {
      const updated = await driverService.updatePayoutDetails(details)
      // Server-confirmed profile applies immediately; warm slice revalidates.
      bumpAll()
      setProfile(updated)
      getRevalidators().warm.request()
    },
    [bumpAll, getRevalidators],
  )

  const activeTrip: Trip | null =
    assigned.find((t) => t.status === 'DRIVER_ACCEPTED' || t.status === 'IN_PROGRESS') ?? null

  const completedTotal = history
    .filter((t) => t.status === 'COMPLETED')
    .reduce((sum, t) => sum + (t.fareTotal ?? t.fare * (t.passengerCount ?? 1)), 0)

  const collectedTotal = collectable
    .filter((p) => p.status === 'SUCCESS')
    .reduce((sum, p) => sum + p.amount, 0)

  const value = useMemo<DriverRideContextValue>(
    () => ({
      profile,
      refreshing,
      online,
      requests: queue.requests,
      availableError: queue.availableError,
      activeTrip,
      history,
      collectable,
      collectedTotal,
      busy,
      completedTotal,
      setOnline,
      accept,
      start,
      complete,
      savePayoutDetails,
      refresh,
      refreshHot: hotRefresh,
      refreshHistory: coldRefresh,
      // Profile and collectable share the warm flight by design.
      refreshProfile: warmRefresh,
      refreshCollectable: warmRefresh,
    }),
    [
      profile,
      refreshing,
      online,
      queue,
      activeTrip,
      history,
      collectable,
      collectedTotal,
      busy,
      completedTotal,
      setOnline,
      accept,
      start,
      complete,
      savePayoutDetails,
      refresh,
      hotRefresh,
      coldRefresh,
      warmRefresh,
    ],
  )

  return <DriverRideContext.Provider value={value}>{children}</DriverRideContext.Provider>
}

// eslint-disable-next-line react-refresh/only-export-components -- context hook export by design
export function useDriverRideContext(): DriverRideContextValue {
  const ctx = useContext(DriverRideContext)
  if (!ctx) throw new Error('useDriverRideContext must be used within a DriverRideProvider')
  return ctx
}
