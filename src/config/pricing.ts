import { coordsFor, findLocation, getLocation } from './locations'

/**
 * Fixed route pricing — mirrors the backend (`apps/core/locations.py`,
 * `apps/core/pricing.py`), which is the single source of truth.
 *
 * - Default: ₦150 per seat for every valid route.
 * - Special: ₦200 per seat when one endpoint is Environmental Sciences / SOA
 *   and the other is a special partner, in either direction.
 *
 * Coordinates are kept only for distance display (km/mins); they never
 * decide the fare.
 */

export const CURRENCY = 'NGN'

/** A keke always leaves with four seats, and a group is always a 4-seat request. */
export const MAX_GROUP_SIZE = 4
export const GROUP_SEATS = MAX_GROUP_SIZE

export const DEFAULT_SEAT_FARE = 150
export const SPECIAL_SEAT_FARE = 200

const ENV_SCIENCES_SOA_ID = 'environmental-sciences-soa'

const SPECIAL_PARTNER_IDS: ReadonlySet<string> = new Set([
  'middle-block-kudirat',
  'female-hostel-gate',
  'pds',
  'admin-block',
  'downhill-keke-stand',
  'ece-classroom',
])

/** Canonical id for a frontend id or backend display name. */
function canonicalId(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  const direct = getLocation(trimmed)
  if (direct) return direct.id
  return findLocation(trimmed).id ?? null
}

/** True when the pair is hub <-> special partner (either direction). */
export function isSpecialRoute(pickupIdOrName: string, destinationIdOrName: string): boolean {
  const a = canonicalId(pickupIdOrName)
  const b = canonicalId(destinationIdOrName)
  if (!a || !b) return false
  return (
    (a === ENV_SCIENCES_SOA_ID && SPECIAL_PARTNER_IDS.has(b)) ||
    (b === ENV_SCIENCES_SOA_ID && SPECIAL_PARTNER_IDS.has(a))
  )
}

const EARTH_RADIUS_KM = 6371

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180
}

/** Straight-line distance between two campus points, in kilometres (display only). */
export function distanceKm(pickupId: string, destinationId: string): number | null {
  const a = coordsFor(pickupId)
  const b = coordsFor(destinationId)
  if (!a || !b) return null

  const dLat = toRadians(b.lat - a.lat)
  const dLng = toRadians(b.lng - a.lng)
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(a.lat)) * Math.cos(toRadians(b.lat)) * Math.sin(dLng / 2) ** 2

  return 2 * EARTH_RADIUS_KM * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h))
}

/**
 * Fare per seat for a route. Fixed table: ₦200 on the six
 * Environmental Sciences / SOA special routes, ₦150 everywhere else.
 */
export function perSeatFare(pickupId: string, destinationId: string): number {
  return isSpecialRoute(pickupId, destinationId) ? SPECIAL_SEAT_FARE : DEFAULT_SEAT_FARE
}

/**
 * Total fare for a ride. Always four seats, since a group only reaches the
 * driver queue when all four slots are taken or paid for.
 */
export function groupFare(pickupId: string, destinationId: string): number {
  return perSeatFare(pickupId, destinationId) * GROUP_SEATS
}

/** Fare breakdown object for payment/review screens. */
export function fareQuote(pickupId: string, destinationId: string) {
  const perSeat = perSeatFare(pickupId, destinationId)
  return {
    perSeat,
    distanceKm: distanceKm(pickupId, destinationId),
    groupOfFour: perSeat * GROUP_SEATS,
  }
}

/** Convenience: fare for a route given two CampusLocation-ish ids. */
export function fareForRoute(pickupIdOrName: string, destinationIdOrName: string): number {
  const pickup = getLocation(pickupIdOrName)?.id ?? pickupIdOrName
  const destination = getLocation(destinationIdOrName)?.id ?? destinationIdOrName
  return perSeatFare(pickup, destination)
}
