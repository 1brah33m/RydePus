import type { CampusLocation } from '../types'

/**
 * Campus pickup/drop-off points.
 *
 * This is the single source of truth for route options. The backend stores a
 * location by its display name (free text), so the frontend maps both its own
 * ids AND backend name strings back to a CampusLocation via findLocation().
 */

  
export const CAMPUS_LOCATIONS: CampusLocation[] = [
  { id: 'main-gate', name: 'Main Gate' },
  { id: 'environmental-sciences-soa', name: 'Environmental Sciences / SOA' },
  { id: 'che-mech-ase', name: 'CHE / MECH / ASE Department' },
  { id: 'main-mosque-ece', name: 'Main Mosque / ECE Department' },
  { id: 'health-centre-chapel', name: 'Health Centre / Chapel' },
  { id: 'admin-block', name: 'Admin Block' },
  { id: 'downhill-keke-stand', name: 'Downhill Keke Stand' },
  { id: 'pds', name: 'PDS' },
  { id: 'middle-block-kudirat', name: "Middle Block (Kudirat's Shop)" },
  { id: 'female-hostel-gate', name: 'Female Hostel Gate' },
  { id: 'mini-mart', name: 'Mini Mart' },
  { id: 'ece-classroom', name: 'ECE Classroom' },
]

/** Approximate coordinates so route distances (and fares) can be computed. */
export const LOCATION_COORDS: Record<string, { lat: number; lng: number }> = {
  'main-gate': { lat: 7.7945, lng: 4.5251 },
  'environmental-sciences-soa': { lat: 7.7925, lng: 4.5149 },
  'che-mech-ase': { lat: 7.8022, lng: 4.5191 },
  'main-mosque-ece': { lat: 7.7938, lng: 4.5207 },
  'health-centre-chapel': { lat: 7.791, lng: 4.523 },
  'admin-block': { lat: 7.7975, lng: 4.5225 },
  'downhill-keke-stand': { lat: 7.7895, lng: 4.5275 },
  pds: { lat: 7.796, lng: 4.519 },
  'middle-block-kudirat': { lat: 7.7966, lng: 4.5247 },
  'female-hostel-gate': { lat: 7.7852, lng: 4.5263 },
  'mini-mart': { lat: 7.7878, lng: 4.5248 },
  'ece-classroom': { lat: 7.7995, lng: 4.5185 },
  // Legacy stops (removed from the picker) kept so old trips/groups still price.
  soa: { lat: 7.7899, lng: 4.5189 },
  EVM: { lat: 7.7951, lng: 4.5108 },
  ECE: { lat: 7.8002, lng: 4.518 },
  auditorium: { lat: 7.7937, lng: 4.5216 },
  'middle-block': { lat: 7.7966, lng: 4.5247 },
  hostelFemale: { lat: 7.7852, lng: 4.5263 },
  hostelMale: { lat: 7.7891, lng: 4.5281 },
  library: { lat: 7.7981, lng: 4.5201 },
  'lecture-theatre': { lat: 7.7924, lng: 4.5161 },
  'staff-club': { lat: 7.8001, lng: 4.5222 },
  CHE: { lat: 7.8022, lng: 4.5191 },
  'main-mosque': { lat: 7.7874, lng: 4.5234 },
  'engineering-workshop': { lat: 7.8012, lng: 4.5101 },
  engineering: { lat: 7.7988, lng: 4.5142 },
}

const byId = new Map(CAMPUS_LOCATIONS.map((l) => [l.id, l] as const))

/**
 * Legacy frontend ids / backend display names mapped to their successor stop.
 * Old trips/groups stored these free-text names, so they must keep resolving
 * (and pricing) after the landmark list changes.
 */
const LOCATION_ALIASES: Record<string, string> = {
  soa: 'environmental-sciences-soa',
  schoolofagriculture: 'environmental-sciences-soa',
  evm: 'environmental-sciences-soa',
  facultyofenvironmentalsciences: 'environmental-sciences-soa',
  facultyofenvironmentalservices: 'environmental-sciences-soa',
  environmentalsciences: 'environmental-sciences-soa',
  che: 'che-mech-ase',
  chedepartment: 'che-mech-ase',
  mech: 'che-mech-ase',
  ase: 'che-mech-ase',
  ece: 'main-mosque-ece',
  ecedepartment: 'main-mosque-ece',
  mainmosque: 'main-mosque-ece',
  mainuniversitymosque: 'main-mosque-ece',
  mosqueece: 'main-mosque-ece',
  hostelfemale: 'female-hostel-gate',
  hostelareafemale: 'female-hostel-gate',
  femalehostel: 'female-hostel-gate',
  hostelarea: 'female-hostel-gate',
  hostel: 'female-hostel-gate',
  hostelmale: 'female-hostel-gate',
  hostelaremale: 'female-hostel-gate',
  middleblock: 'middle-block-kudirat',
  kudiratsshop: 'middle-block-kudirat',
  kudiratshop: 'middle-block-kudirat',
  lecturetheatre: 'admin-block',
  lecturetheatrehall: 'admin-block',
  staffclub: 'admin-block',
  library: 'admin-block',
  auditorium: 'admin-block',
  mainauditorium: 'admin-block',
  facultyofengineering: 'che-mech-ase',
  engineering: 'che-mech-ase',
  engineeringworkshop: 'che-mech-ase',
  ececlassroom: 'ece-classroom',
  ececlass: 'ece-classroom',
}

/** Resolve a campus location by its frontend id. */
export function getLocation(id: string): CampusLocation | undefined {
  const key = id.trim()
  return byId.get(key) ?? (LOCATION_ALIASES[normalize(key)] ? byId.get(LOCATION_ALIASES[normalize(key)]) : undefined)
}

function normalize(name: string): string {
  return name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '')
}

/**
 * Resolve a raw string (a frontend id OR a backend display name like
 * "Faculty of Engineering") into a CampusLocation. Falls back to a synthetic
 * location so free-text backend values never crash the UI.
 */
export function findLocation(raw: string): CampusLocation {
  const byIdHit = getLocation(raw.trim())
  if (byIdHit) return byIdHit

  const want = normalize(raw)
  const aliased = LOCATION_ALIASES[want]
  if (aliased) {
    const target = byId.get(aliased)
    if (target) return target
  }
  const byName = CAMPUS_LOCATIONS.find((l) => normalize(l.name) === want)
  if (byName) return byName

  const fallback = { id: `loc-${want || 'unknown'}`, name: raw.trim() || 'Unknown' }
  if (want) {
    // Best-effort substring match (e.g. typo'd names from old seeds).
    const fuzzy = CAMPUS_LOCATIONS.find((l) => normalize(l.name).includes(want) || want.includes(normalize(l.name)))
    if (fuzzy) return fuzzy
  }
  return fallback
}

/** Coordinates for a raw location reference, or null when unknown. */
export function coordsFor(raw: string): { lat: number; lng: number } | null {
  const key = raw.trim()
  // Direct coordinate lookup first so legacy ids price even without an alias.
  if (LOCATION_COORDS[key]) return LOCATION_COORDS[key]
  const aliasTarget = LOCATION_ALIASES[normalize(key)]
  if (aliasTarget && LOCATION_COORDS[aliasTarget]) return LOCATION_COORDS[aliasTarget]
  return LOCATION_COORDS[findLocation(raw).id] ?? null
}