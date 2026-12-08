import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type {
  CampusLocation,
  Driver,
  Group,
  Payment,
  PaymentMethod,
  Student,
  Trip,
  TripStatus,
} from '../types'
import { groupService } from '../services/groupService'
import { tripService } from '../services/tripService'
import { paymentService } from '../services/paymentService'
import {
  confirmThenRevalidate,
  createPollLoop,
  createSingleFlight,
  createRevalidator,
  mergeById,
  removeById,
} from '../utils/refreshCoordinator'
import type { Revalidator } from '../utils/refreshCoordinator'
import { GROUP_SEATS, perSeatFare } from '../config/pricing'
import { decideDispatch } from '../utils/dispatch'
import { useAuth } from './AuthContext'

/**
 * Application state provider.
 *
 * The UI is a pure mirror of the Django API — groups, trips and payments are
 * fetched on mount and refreshed on an interval and after every mutation.
 * No client-side simulation runs: the backend owns capacity, status
 * transitions and rider lifecycle.
 */

interface AppState {
  groups: Group[]
  trips: Trip[]
  payments: Payment[]
  activeGroupId: string | null
  activeTripId: string | null
}

const EMPTY_STATE: AppState = {
  groups: [],
  trips: [],
  payments: [],
  activeGroupId: null,
  activeTripId: null,
}

/* ------------------------------------------------------------------ */
/* Active-selection persistence                                        */
/* ------------------------------------------------------------------ */

const ACTIVE_KEY = 'transitx.active.v1'

export function writeActiveRaw(activeGroupId: string | null, activeTripId: string | null): void {
  try {
    localStorage.setItem(ACTIVE_KEY, JSON.stringify({ activeGroupId, activeTripId }))
  } catch {
    // ignore
  }
}

/* ------------------------------------------------------------------ */
/* Status helpers                                                      */
/* ------------------------------------------------------------------ */

const OPEN_GROUP_STATUSES: ReadonlySet<Group['status']> = new Set([
  'WAITING',
  'FULL',
  'SEARCHING_DRIVER',
  'DRIVER_ASSIGNED',
  'DRIVER_ACCEPTED',
  'IN_TRIP',
])

/** A richer group status derived from the group's linked trip (if any). */
function decorateGroup(group: Group, trip?: Trip): Group {
  if (!trip) return group
  const map: Partial<Record<TripStatus, Group['status']>> = {
    DRIVER_ACCEPTED: 'DRIVER_ACCEPTED',
    IN_PROGRESS: 'IN_TRIP',
    COMPLETED: 'COMPLETED',
    CANCELLED: 'CANCELLED',
    PENDING: group.status === 'FULL' ? 'SEARCHING_DRIVER' : 'WAITING',
  }
  const enriched = map[trip.status] ?? group.status
  return enriched === group.status ? group : { ...group, status: enriched, tripId: trip.id }
}

/** Pick the valid active selection from the current data. */
function deriveSelection(
  groups: Group[],
  trips: Trip[],
  prev: { activeGroupId: string | null; activeTripId: string | null },
  currentMemberId?: string,
): { activeGroupId: string | null; activeTripId: string | null } {
  const isMember = (g: Group) =>
    Boolean(currentMemberId) && g.members.some((m) => m.isCurrentUser)

  let activeGroupId = prev.activeGroupId
  const group = groups.find((g) => g.id === activeGroupId)
  // Only keep the previous selection if the student is still a member of an
  // open group. Otherwise leaving (or being removed) would keep showing the
  // old group as "yours" even though the student is no longer in it.
  if (!group || !OPEN_GROUP_STATUSES.has(group.status) || !isMember(group)) {
    activeGroupId = groups.find((g) => OPEN_GROUP_STATUSES.has(g.status) && isMember(g))?.id ?? null
  }

  let activeTripId: string | null = null
  if (activeGroupId) {
    const openTrip = trips.find(
      (t) => t.groupId === activeGroupId && t.status !== 'COMPLETED' && t.status !== 'CANCELLED',
    )
    activeTripId = openTrip?.id ?? null
  }

  // Nothing in flight. Keep the most recent completed trip of mine selected
  // until it has been rated, so finishing a ride leaves the student on the
  // completion screen rather than dropping them back into the create-a-group
  // flow with no sign the ride ever happened. Unrated is the stopping
  // condition, which also lets settleActivity's dismissal stick.
  if (!activeTripId) {
    const myGroupIds = new Set(groups.filter(isMember).map((g) => g.id))
    const finished = trips
      .filter((t) => t.status === 'COMPLETED' && !t.rating && t.groupId && myGroupIds.has(t.groupId))
      .sort((a, b) => (b.completedAt ?? b.requestedAt).localeCompare(a.completedAt ?? a.requestedAt))
    activeTripId = finished[0]?.id ?? null
  }
  return { activeGroupId, activeTripId }
}

interface AppContextValue {
  state: AppState
  activeGroup: Group | null
  activeTrip: Trip | null
  payments: Payment[]
  groupsByRoute: (pickupId: string, destinationId: string) => Group[]
  pendingGroups: Group[]
  allPendingGroups: Group[]
  getDriverById: (driverId: string) => Driver | null
  createGroup: (
    pickup: CampusLocation,
    destination: CampusLocation,
    /** How many seats to pay for, including the creator's own. Defaults to 1. */
    seats?: number,
  ) => Promise<Group>
  joinGroup: (groupId: string, seats?: number) => Promise<Group>
  cancelGroup: (groupId: string) => Promise<void>
  leaveGroup: (groupId: string) => Promise<void>
  /**
   * Pay for every empty seat in a group so it can leave immediately.
   * Resolves with the total charged.
   */
  /** Buy seats for a group; defaults to all empty seats. Returns the amount charged. */
  buyOutGroup: (groupId: string, seats?: number, idempotencyKey?: string) => Promise<number>
  cancelTrip: (tripId: string) => Promise<Trip>
  submitRating: (tripId: string, rating: number, comment?: string) => Promise<void>
  /**
   * Seats the signed-in student is accountable for on a trip: their own seat
   * plus any empty seats they bought out. Shown as their full total due to the
   * driver.
   */
  myTripSeats: (tripId: string) => number
  payForTrip: (tripId: string, method: PaymentMethod) => Promise<Payment>
  settleActivity: () => void
}

const AppContext = createContext<AppContextValue | null>(null)

export function AppProvider({ children }: { children: ReactNode }) {
  const { status: authStatus, role, student } = useAuth()
  const authenticated = authStatus === 'authenticated' && role === 'student'

  const [state, setState] = useState<AppState>(EMPTY_STATE)

  const currentMemberId = student?.id

  /* ------------------------------------------------------------------ */
  /* Dispatch                                                            */
  /* ------------------------------------------------------------------ */

  /**
   * Send a group's ride request to the driver queue, but only once all four
   * seats are accounted for by members or by a buyout. Safe to call
   * repeatedly: an existing trip is reused, and see decideDispatch for why a
   * group that already rode is left alone.
   */
  const dispatchGroup = useCallback(async (group: Group, knownTrips: Trip[]): Promise<Trip | null> => {
    const decision = decideDispatch(group, knownTrips)
    if (decision.kind === 'skip') return null
    if (decision.kind === 'reuse') return decision.trip

    try {
      return await tripService.createTrip({
        groupId: group.id,
        pickup: group.pickup,
        destination: group.destination,
        fare: group.farePerSeat,
      })
    } catch {
      // Another member dispatched first, or the group changed underneath us.
      return null
    }
  }, [])

  /* ------------------------------------------------------------------ */
  /* Refresh from the API                                                */
  /*                                                                     */
  /* Phase 1: single-flight + generation-guarded + visibility-aware.     */
  /* - Concurrent refresh() calls reuse one promise (no duplicate GET    */
  /*   triplets when a poll tick lands mid-mutation).                    */
  /* - Mutations bump the generation after applying the authoritative    */
  /*   POST response, so a stale poll that resolves later discards       */
  /*   instead of overwriting confirmed state.                           */
  /* - Polling runs on a fixed 15s cadence via chained setTimeout (never */
  /*   overlapping), pauses while the tab is hidden, and revalidates on  */
  /*   return to visible.                                                */
  /* ------------------------------------------------------------------ */

  const flightRef = useRef(createSingleFlight())
  const memberIdRef = useRef<string | undefined>(undefined)

  const refresh = useCallback(() => {
    const flight = flightRef.current
    // Identity switch (logout / account change) while a refresh is running:
    // start fresh instead of reusing the previous identity's promise.
    if (flight.pending && memberIdRef.current !== currentMemberId) {
      flight.reset()
    }
    memberIdRef.current = currentMemberId
    return flight.run(async (captured) => {
      const [groups, trips, payments] = await Promise.all([
        groupService.getGroups(currentMemberId),
        tripService.getTrips(),
        paymentService.getPayments(),
      ])

      // A confirmed mutation landed while this refresh was in flight; its
      // local patch is newer than this response, so discard instead of
      // overwriting (stale-response protection).
      if (!flight.isCurrent(captured)) return

      // Safety net: a group of mine that is full (4/4, or bought out) but has no
      // ride request yet — e.g. whoever closed the last seat went offline.
      const undispatched = groups.filter(
        (g) => g.isDispatchable && g.members.some((m) => m.isCurrentUser),
      )
      const dispatched = await Promise.all(undispatched.map((g) => dispatchGroup(g, trips)))
      if (!flight.isCurrent(captured)) return
      const finalTrips = dispatched.some(Boolean) ? await tripService.getTrips() : trips
      if (!flight.isCurrent(captured)) return

      const decorated = groups.map((g) => decorateGroup(g, finalTrips.find((t) => t.groupId === g.id)))

      setState((prev) => {
        const prevSelection = { activeGroupId: prev.activeGroupId, activeTripId: prev.activeTripId }
        const next = deriveSelection(decorated, finalTrips, prevSelection, currentMemberId)
        writeActiveRaw(next.activeGroupId, next.activeTripId)
        return { groups: decorated, trips: finalTrips, payments, ...next }
      })
    })
  }, [currentMemberId, dispatchGroup])

  const refreshRef = useRef(refresh)
  useEffect(() => {
    refreshRef.current = refresh
  }, [refresh])

  // Whether this provider instance is still the live session. Read by the
  // revalidator (and reconciliation) so a follow-up scheduled before logout
  // never fetches or applies after it.
  const activeRef = useRef(authenticated)
  useEffect(() => {
    activeRef.current = authenticated
  }, [authenticated])

  /**
   * Generation-aware background revalidation (Phase 1.1). If a mutation
   * confirms while an older refresh is in flight, the stale refresh discards
   * and exactly one follow-up runs after it settles. Concurrent requests
   * coalesce; follow-ups chain only on real new requests (no loops).
   *
   * Created lazily on first use (post-render) so no ref is read during render.
   */
  const revalidatorRef = useRef<Revalidator | null>(null)
  const getRevalidator = useCallback((): Revalidator => {
    if (revalidatorRef.current === null) {
      revalidatorRef.current = createRevalidator(
        () => refreshRef.current(),
        () => flightRef.current,
        { isActive: () => activeRef.current },
      )
    }
    return revalidatorRef.current
  }, [])

  /** Detached revalidation entry point for all mutations. Never blocks. */
  const requestRevalidation = useCallback((): void => {
    getRevalidator().request()
  }, [getRevalidator])

  useEffect(() => {
    if (!authenticated) {
      // Invalidate any in-flight refresh so it cannot leak state across
      // logout / account switches / role changes, then clear locally.
      flightRef.current.reset()
      const frame = requestAnimationFrame(() => {
        setState(EMPTY_STATE)
        writeActiveRaw(null, null)
      })
      return () => cancelAnimationFrame(frame)
    }

    let cancelled = false
    void refresh().catch(() => {
      if (!cancelled) setState(EMPTY_STATE)
    })
    // Fixed 15s cadence (freshness requirement unchanged); chained timeout
    // prevents overlapping cycles and pauses while the tab is hidden.
    const loop = createPollLoop(() => refresh(),
      {
        intervalMs: 15_000,
        isHidden: () => typeof document !== 'undefined' && document.hidden,
      },
    )
    loop.start()
    const handleVisible = (): void => {
      if (typeof document !== 'undefined' && !document.hidden && !cancelled) {
        void refresh().catch(() => {
          // transient network issues are fine; the next tick retries
        })
      }
    }
    document.addEventListener('visibilitychange', handleVisible)
    return () => {
      cancelled = true
      loop.stop()
      document.removeEventListener('visibilitychange', handleVisible)
    }
  }, [authenticated, refresh])

  /* ------------------------------------------------------------------ */
  /* Exposed API                                                         */
  /* ------------------------------------------------------------------ */

  const requireStudent = useCallback((): Student => {
    if (!student || role !== 'student') throw new Error('You must be signed in as a student to do that.')
    return student
  }, [student, role])

  /**
   * Create a group and, when the student selected more than one seat on
   * FindRide, cover those seats in the same request.
   *
   * The seat count travels in the creation payload so the server creates the
   * group, adds the creator and buys their extra seats atomically. That keeps
   * "I am paying for N seats" true without a follow-up partial buyout, which a
   * stricter server would reject as "must cover all remaining seats".
   *
   * Phase 1: resolves after the server confirms (POST response applied to
   * local state), then revalidates in the background without blocking the
   * button. A background failure never fails this confirmed creation.
   */
  const createGroup = useCallback(
    async (pickup: CampusLocation, destination: CampusLocation, seats = 1): Promise<Group> => {
      requireStudent()
      if (state.activeGroupId) {
        const active = state.groups.find((g) => g.id === state.activeGroupId)
        throw new Error(
          `You are already part of an active group (${active?.code ?? 'open'}). You must leave your current group before creating a new one.`,
        )
      }

      const wanted = Math.max(1, Math.min(GROUP_SEATS, Math.trunc(seats)))
      return confirmThenRevalidate({
        mutate: () => groupService.createGroup({ pickup, destination, seats: wanted }, currentMemberId),
        onConfirmed: (group) => {
          flightRef.current.bump()
          setState((prev) => {
            const decorated = decorateGroup(group, prev.trips.find((t) => t.groupId === group.id))
            const groups = mergeById(prev.groups, decorated)
            const next = deriveSelection(
              groups,
              prev.trips,
              { activeGroupId: group.id, activeTripId: prev.activeTripId },
              currentMemberId,
            )
            writeActiveRaw(next.activeGroupId, next.activeTripId)
            return { ...prev, groups, ...next }
          })
        },
        revalidate: requestRevalidation,
      })
    },
    [requireStudent, state.activeGroupId, state.groups, currentMemberId, requestRevalidation],
  )

  const joinGroup = useCallback(
    async (groupId: string, seats = 1): Promise<Group> => {
      requireStudent()
      if (state.activeGroupId && state.activeGroupId !== groupId) {
        const active = state.groups.find((g) => g.id === state.activeGroupId)
        throw new Error(
          `You are already part of an active group (${active?.code ?? 'open'}). You must leave your current group before joining a new one.`,
        )
      }
      const { group } = await confirmThenRevalidate({
        mutate: async () => {
          const joined = await groupService.joinGroup(groupId, currentMemberId, seats)
          // The group may have just filled up with this join, in which case
          // the ride request goes out right away (server-confirmed before we
          // resolve).
          const trip = joined.isDispatchable ? await dispatchGroup(joined, state.trips) : null
          return { group: joined, trip }
        },
        onConfirmed: ({ group, trip }) => {
          flightRef.current.bump()
          setState((prev) => {
            const decorated = decorateGroup(group, trip ?? prev.trips.find((t) => t.groupId === group.id))
            const groups = mergeById(prev.groups, decorated)
            const trips = trip ? mergeById(prev.trips, trip) : prev.trips
            const next = deriveSelection(
              groups,
              trips,
              { activeGroupId: group.id, activeTripId: prev.activeTripId },
              currentMemberId,
            )
            writeActiveRaw(next.activeGroupId, next.activeTripId)
            return { ...prev, groups, trips, ...next }
          })
        },
        revalidate: requestRevalidation,
      })
      return group
    },
    [requireStudent, state.activeGroupId, state.groups, state.trips, currentMemberId, requestRevalidation, dispatchGroup],
  )

  const cancelGroup = useCallback(
    async (groupId: string): Promise<void> => {
      await confirmThenRevalidate({
        mutate: () => groupService.cancelGroup(groupId),
        onConfirmed: () => {
          flightRef.current.bump()
          setState((prev) => {
            const groups = removeById(prev.groups, groupId)
            const next = deriveSelection(
              groups,
              prev.trips,
              { activeGroupId: null, activeTripId: prev.activeTripId },
              currentMemberId,
            )
            writeActiveRaw(next.activeGroupId, next.activeTripId)
            return { ...prev, groups, ...next }
          })
        },
        revalidate: requestRevalidation,
      })
    },
    [requestRevalidation, currentMemberId],
  )

  const leaveGroup = useCallback(
    async (groupId: string): Promise<void> => {
      await confirmThenRevalidate({
        mutate: () => groupService.leaveGroup(groupId),
        onConfirmed: () => {
          flightRef.current.bump()
          setState((prev) => {
            const groups = removeById(prev.groups, groupId)
            const next = deriveSelection(
              groups,
              prev.trips,
              { activeGroupId: null, activeTripId: prev.activeTripId },
              currentMemberId,
            )
            writeActiveRaw(next.activeGroupId, next.activeTripId)
            return { ...prev, groups, ...next }
          })
        },
        revalidate: requestRevalidation,
      })
    },
    [requestRevalidation, currentMemberId],
  )

  /**
   * Pay for a group's empty seats. Defaults to filling every remaining seat so
   * the group can leave immediately; `seats` lets a student pay for only the
   * ones they intend to ride in. `idempotencyKey` identifies one user tap so a
   * retried tap never records the seats twice.
   *
   * The backend prices the seats, so the returned amount comes from the server
   * and not from a local calculation.
   */
  const buyOutGroup = useCallback(
    async (groupId: string, seats?: number, idempotencyKey?: string): Promise<number> => {
      requireStudent()
      const group = state.groups.find((g) => g.id === groupId)
      if (!group) throw new Error('We could not find this group.')
      if (!group.members.some((m) => m.isCurrentUser)) {
        throw new Error('You must be in the group to fill its empty seats.')
      }

      const remaining = group.remainingSeats
      if (remaining <= 0) throw new Error('This group already has all of its seats taken.')

      const wanted = seats ?? remaining
      if (!Number.isInteger(wanted) || wanted < 1 || wanted > remaining) {
        throw new Error(`Choose between 1 and ${remaining} seat(s).`)
      }

      // A buyout is one consolidated amount for the whole share: the student's
      // own seat (billed once) plus the empty seats they are filling. Displayed
      // and submitted from the server's price when available; otherwise fall
      // back to the shared pricing table. The server still reprices, so this
      // figure only mirrors what will be charged.
      const perSeat =
        group.farePerSeat > 0 ? group.farePerSeat : perSeatFare(group.pickup.id, group.destination.id)
      const chargedSeats = wanted + (group.ownSeatPaid ? 0 : 1)
      const amount = perSeat * chargedSeats
      // Phase 1: the button releases after the buyout POST plus one targeted,
      // related GET for this group's authoritative seat counts — not after a
      // full groups+trips+payments refresh (which continues in background).
      // The targeted GET is required for booking consistency: only the server
      // knows the post-buyout dispatchable state.
      await confirmThenRevalidate({
        mutate: async () => {
          await groupService.buyOutSeats(group.id, wanted, amount, idempotencyKey)
          const updated = await groupService.getGroups(currentMemberId)
          const freshGroup = updated.find((g) => g.id === groupId) ?? null
          const trip =
            freshGroup?.isDispatchable ? await dispatchGroup(freshGroup, state.trips) : null
          return { fresh: freshGroup, trip }
        },
        onConfirmed: ({ fresh: freshGroup, trip }) => {
          flightRef.current.bump()
          setState((prev) => {
            const groups =
              freshGroup == null
                ? prev.groups
                : mergeById(
                    prev.groups,
                    decorateGroup(freshGroup, trip ?? prev.trips.find((t) => t.groupId === groupId)),
                  )
            const trips = trip ? mergeById(prev.trips, trip) : prev.trips
            const next = deriveSelection(
              groups,
              trips,
              { activeGroupId: groupId, activeTripId: prev.activeTripId },
              currentMemberId,
            )
            writeActiveRaw(next.activeGroupId, next.activeTripId)
            return { ...prev, groups, trips, ...next }
          })
        },
        revalidate: requestRevalidation,
      })
      return amount
    },
    [requireStudent, state.groups, state.trips, currentMemberId, requestRevalidation, dispatchGroup],
  )

  const cancelTrip = useCallback(
    async (tripId: string): Promise<Trip> => {
      return confirmThenRevalidate({
        mutate: () => tripService.cancelTrip(tripId),
        onConfirmed: (trip) => {
          flightRef.current.bump()
          setState((prev) => {
            const trips = mergeById(prev.trips, trip)
            const next = deriveSelection(
              prev.groups,
              trips,
              { activeGroupId: null, activeTripId: prev.activeTripId },
              currentMemberId,
            )
            writeActiveRaw(next.activeGroupId, next.activeTripId)
            return { ...prev, trips, ...next }
          })
        },
        revalidate: requestRevalidation,
      })
    },
    [requestRevalidation, currentMemberId],
  )

  const submitRating = useCallback(
    async (tripId: string, rating: number, comment?: string): Promise<void> => {
      await confirmThenRevalidate({
        mutate: () => tripService.submitRating(tripId, rating, comment),
        onConfirmed: () => {
          flightRef.current.bump()
          setState((prev) => ({
            ...prev,
            trips: prev.trips.map((t) =>
              t.id === tripId ? { ...t, rating, comment: comment ?? t.comment } : t,
            ),
          }))
        },
        revalidate: requestRevalidation,
      })
    },
    [requestRevalidation],
  )

  /**
   * Seats the signed-in student is accountable for on a trip: their own seat
   * plus any empty seats they bought out. The buyout only reserves seats — the
   * student still settles this full total with the driver — so this never
   * returns zero for a passenger. Prefers the server's authoritative
   * `mySeats`, falling back to the student's own buyout records.
   */
  const myTripSeats = useCallback(
    (tripId: string): number => {
      const trip = state.trips.find((t) => t.id === tripId)
      if (!trip) return 1
      if (trip.mySeats !== undefined && trip.mySeats !== null) return trip.mySeats
      const extraSeats = state.payments
        .filter((p) => p.groupId && p.groupId === trip.groupId && !p.tripId)
        .reduce((sum, p) => sum + p.seats, 0)
      return 1 + extraSeats
    },
    [state.trips, state.payments],
  )

  /**
   * GET-only payment reconciliation for the response-loss window: the POST may
   * have committed server-side while its response never arrived. Fetching the
   * authoritative list (never re-POSTing) surfaces a committed payment without
   * any duplicate risk. Bumps the generation so an older in-flight refresh
   * cannot overwrite the reconciled list, then requests a follow-up refresh
   * through the revalidator (coalesced, auth-guarded).
   */
  const reconcilePayments = useCallback(async (): Promise<void> => {
    const payments = await paymentService.getPayments()
    if (!activeRef.current) return
    flightRef.current.bump()
    setState((prev) => ({ ...prev, payments }))
    getRevalidator().request()
  }, [getRevalidator])

  const payForTrip = useCallback(
    async (tripId: string, method: PaymentMethod): Promise<Payment> => {
      const trip = state.trips.find((t) => t.id === tripId)
      if (!trip) throw new Error('We could not find this trip.')
      const seats = myTripSeats(tripId)
      if (seats < 1) throw new Error('You are not a passenger on this ride.')
      // Phase 1: the "I've paid" button releases as soon as the server
      // confirms the payment (201 + authoritative record applied locally).
      // The full groups+trips+payments refresh continues in the background;
      // its failure never marks this confirmed payment as failed.
      try {
        return await confirmThenRevalidate({
          mutate: () =>
            paymentService.processPayment({
              tripId,
              amount: trip.fare * seats,
              seats,
              method,
            }),
          onConfirmed: (payment) => {
            flightRef.current.bump()
            setState((prev) => ({ ...prev, payments: mergeById(prev.payments, payment) }))
          },
          revalidate: requestRevalidation,
        })
      } catch (err) {
        // The POST may have committed server-side while its response was lost
        // (timeout, dropped connection). Reconcile with a safe GET-only fetch
        // — never a re-POST, which could duplicate the charge record — so a
        // committed payment surfaces instead of vanishing. The original error
        // still propagates: success is never reported without confirmation.
        void reconcilePayments().catch(() => {
          // Reconciliation itself is best-effort; the next poll retries.
        })
        throw err
      }
    },
    [state.trips, requestRevalidation, myTripSeats, reconcilePayments],
  )

  const settleActivity = useCallback(() => {
    writeActiveRaw(null, null)
    setState((prev) => ({ ...prev, activeGroupId: null, activeTripId: null }))
  }, [])

  /* ------------------------------------------------------------------ */
  /* Derived values                                                      */
  /* ------------------------------------------------------------------ */

  const activeGroup = useMemo(
    () => state.groups.find((g) => g.id === state.activeGroupId) ?? null,
    [state.activeGroupId, state.groups],
  )
  const activeTrip = useMemo(
    () => state.trips.find((t) => t.id === state.activeTripId) ?? null,
    [state.activeTripId, state.trips],
  )

  const groupsByRoute = useCallback(
    (pickupId: string, destinationId: string): Group[] =>
      state.groups.filter(
        (g) =>
          g.id !== state.activeGroupId &&
          OPEN_GROUP_STATUSES.has(g.status) &&
          g.pickup.id === pickupId &&
          g.destination.id === destinationId,
      ),
    [state.activeGroupId, state.groups],
  )

  const pendingGroups = useMemo(
    () =>
      state.groups
        .filter((g) => g.id !== state.activeGroupId && OPEN_GROUP_STATUSES.has(g.status))
        .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())
        .slice(0, 4),
    [state.activeGroupId, state.groups],
  )

  const allPendingGroups = useMemo(
    () =>
      state.groups
        .filter((g) => g.id !== state.activeGroupId && OPEN_GROUP_STATUSES.has(g.status))
        .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()),
    [state.activeGroupId, state.groups],
  )

  const getDriverById = useCallback(
    (driverId: string): Driver | null => {
      for (const trip of state.trips) {
        if (trip.driver?.id === driverId) return trip.driver
      }
      return null
    },
    [state.trips],
  )

  const value = useMemo<AppContextValue>(
    () => ({
      state,
      activeGroup,
      activeTrip,
      payments: state.payments,
      groupsByRoute,
      pendingGroups,
      allPendingGroups,
      getDriverById,
      createGroup,
      joinGroup,
      cancelGroup,
      leaveGroup,
      buyOutGroup,
      cancelTrip,
      submitRating,
      myTripSeats,
      payForTrip,
      settleActivity,
    }),
    [
      state,
      activeGroup,
      activeTrip,
      groupsByRoute,
      pendingGroups,
      allPendingGroups,
      getDriverById,
      createGroup,
      joinGroup,
      cancelGroup,
      leaveGroup,
      buyOutGroup,
      cancelTrip,
      submitRating,
      myTripSeats,
      payForTrip,
      settleActivity,
    ],
  )

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>
}

// eslint-disable-next-line react-refresh/only-export-components -- context hook export by design
export function useApp(): AppContextValue {
  const ctx = useContext(AppContext)
  if (!ctx) throw new Error('useApp must be used within an AppProvider')
  return ctx
}