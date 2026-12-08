import type { Trip } from '../types'
import type { DriverProfile } from '../services/driverService'
import { ApiError } from '../services/apiError'

/**
 * Driver queue error handling (Phase 1.2, pure and unit-tested).
 *
 * `GET /trips/available/` has exactly one documented 400 path: the driver is
 * OFFLINE (`apps/trips/views.py: AvailableTripListView`). That response means
 * "no queue for you right now" and is coerced to an empty list. Anything else
 * — network failures, 401s, 5xx — must NOT become an empty queue: the last
 * known requests stay on screen with a stale-data indicator instead.
 */

/** Hot slice cadence: queue + active-ride freshness (unchanged requirement). */
export const HOT_POLL_MS = 10_000
/** Warm slice cadence: profile/ratings + student-paid collectable. */
export const WARM_POLL_MS = 30_000

/** True only for the documented offline-400 of the available-rides endpoint. */
export function isOfflineQueueError(err: unknown): boolean {
  return err instanceof ApiError && err.status === 400
}

export interface QueueSnapshot {
  requests: Trip[]
  /** Non-null when the last refresh failed unexpectedly; data is last-known. */
  availableError: string | null
}

/**
 * Failure message helper (kept separate so both UI paths share wording).
 */
function queueMessage(err: unknown): string {
  return err instanceof Error && err.message ? err.message : 'Could not refresh ride requests.'
}

/** Successful poll: fresh queue, error cleared. */
export function queueSucceeded(requests: Trip[]): QueueSnapshot {
  return { requests, availableError: null }
}

/** Confirmed offline (or logout): queue cleared, no error shown. */
export function queueCleared(): QueueSnapshot {
  return { requests: [], availableError: null }
}

/**
 * Unexpected poll failure: keep the last-known queue and surface a
 * stale-data message. Setting state (not toasting) means repeated failures
 * converge on one identical snapshot — no error-toast storms.
 */
export function queueFailed(previous: QueueSnapshot, message: string): QueueSnapshot {
  return { requests: previous.requests, availableError: message || queueMessage(null) }
}

/**
 * Exact eligibility rule (Phase 1.3): the backend serves the queue only to
 * drivers whose authoritative status is ONLINE — BUSY and OFFLINE (and an
 * as-yet-unloaded profile) must not request available/.
 */
export function isEligibleForQueue(status: string | undefined): boolean {
  return status === 'ONLINE'
}

export type QueueFetchOutcome =
  | { kind: 'skipped' }
  | { kind: 'ok'; requests: Trip[] }
  | { kind: 'offline-empty'; reconcile: true }
  | { kind: 'failed'; message: string }

/**
 * One queue fetch attempt with the eligibility gate built in. Never throws:
 * every outcome is explicit so the caller cannot silently swallow a failure.
 * `offline-empty` always carries `reconcile: true` — reaching the endpoint at
 * all means we believed ourselves eligible, so a 400 means the server
 * disagrees and the profile must be reconciled authoritatively.
 */
export async function fetchQueue(
  eligible: boolean,
  fetchAvailable: () => Promise<Trip[]>,
): Promise<QueueFetchOutcome> {
  if (!eligible) return { kind: 'skipped' }
  try {
    return { kind: 'ok', requests: await fetchAvailable() }
  } catch (err) {
    if (isOfflineQueueError(err)) return { kind: 'offline-empty', reconcile: true }
    return { kind: 'failed', message: queueMessage(err) }
  }
}

/**
 * Server-confirmed transition ONLINE → BUSY (accept commits both atomically
 * on the backend). Null-safe; leaves any other status untouched so an
 * explicit OFFLINE is never overridden by a stale confirmation.
 */
export function markBusy(profile: DriverProfile | null): DriverProfile | null {
  if (profile && profile.availability_status === 'ONLINE') {
    return { ...profile, availability_status: 'BUSY' }
  }
  return profile
}

/**
 * Server-confirmed transition BUSY → ONLINE (completion commits it on the
 * backend). Leaves OFFLINE untouched to respect an explicit offline toggle;
 * the warm poll reconciles any residual drift.
 */
export function markOnline(profile: DriverProfile | null): DriverProfile | null {
  if (profile && profile.availability_status === 'BUSY') {
    return { ...profile, availability_status: 'ONLINE' }
  }
  return profile
}

/**
 * Inconsistency detector (Phase 1.3, item 5): BUSY with zero assigned trips
 * cannot result from this client's own actions (accept merges the trip
 * locally; complete flips to ONLINE), so it signals an external change —
 * e.g. a cancellation from another device — and the profile must be
 * reconciled via the warm slice.
 */
export function needsAvailabilityReconcile(assignedCount: number, status: string | undefined): boolean {
  return assignedCount === 0 && status === 'BUSY'
}
