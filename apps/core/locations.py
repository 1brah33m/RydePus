"""Canonical campus landmarks and fixed route pricing.

The backend is the single source of truth for trip pricing. Locations are
stored as free-text display names, so every lookup normalizes ids and names
(legacy spellings included) to a canonical location id before pricing.

Pricing rule:
- Default: ₦150 per seat for every valid route.
- Special: ₦200 per seat when one endpoint is Environmental Sciences / SOA
  and the other is one of the six partner stops, in either direction.
"""

from __future__ import annotations

from decimal import Decimal

#: Canonical id -> display name. Mirrors ``src/config/locations.ts``.
CAMPUS_LOCATIONS: dict[str, str] = {
    "main-gate": "Main Gate",
    "environmental-sciences-soa": "Environmental Sciences / SOA",
    "che-mech-ase": "CHE / MECH / ASE Department",
    "main-mosque-ece": "Main Mosque / ECE Department",
    "health-centre-chapel": "Health Centre / Chapel",
    "admin-block": "Admin Block",
    "downhill-keke-stand": "Downhill Keke Stand",
    "pds": "PDS",
    "middle-block-kudirat": "Middle Block (Kudirat's Shop)",
    "female-hostel-gate": "Female Hostel Gate",
    "mini-mart": "Mini Mart",
    "ece-classroom": "ECE Classroom",
}

#: The hub of the special ₦200 rule.
ENV_SCIENCES_SOA_ID = "environmental-sciences-soa"

#: Partners that cost ₦200 per seat when paired with the hub (either direction).
SPECIAL_PARTNER_IDS = frozenset(
    {
        "middle-block-kudirat",
        "female-hostel-gate",
        "pds",
        "admin-block",
        "downhill-keke-stand",
        "ece-classroom",
    }
)

DEFAULT_SEAT_FARE = Decimal("150.00")
SPECIAL_SEAT_FARE = Decimal("200.00")


def _normalize(value: str | None) -> str:
    """Collapse to lowercase alphanumerics so ids and names compare equally."""
    if not value:
        return ""
    return "".join(ch for ch in str(value).strip().lower() if ch.isalnum())


#: Normalized legacy ids / display names -> canonical id.
_LOCATION_ALIASES: dict[str, str] = {
    "soa": "environmental-sciences-soa",
    "schoolofagriculture": "environmental-sciences-soa",
    "evm": "environmental-sciences-soa",
    "facultyofenvironmentalsciences": "environmental-sciences-soa",
    "facultyofenvironmentalservices": "environmental-sciences-soa",
    "environmentalsciences": "environmental-sciences-soa",
    "che": "che-mech-ase",
    "chedepartment": "che-mech-ase",
    "mech": "che-mech-ase",
    "ase": "che-mech-ase",
    "ece": "main-mosque-ece",
    "ecedepartment": "main-mosque-ece",
    "mainmosque": "main-mosque-ece",
    "mainuniversitymosque": "main-mosque-ece",
    "mosqueece": "main-mosque-ece",
    "hostelfemale": "female-hostel-gate",
    "hostelareafemale": "female-hostel-gate",
    "femalehostel": "female-hostel-gate",
    "femalehostelgate": "female-hostel-gate",
    "hostelarea": "female-hostel-gate",
    "hostel": "female-hostel-gate",
    "hostelmale": "female-hostel-gate",
    "hostelaremale": "female-hostel-gate",
    "middleblock": "middle-block-kudirat",
    "kudiratsshop": "middle-block-kudirat",
    "kudiratshop": "middle-block-kudirat",
    "middleblockkudiratsshop": "middle-block-kudirat",
    "lecturetheatre": "admin-block",
    "lecturetheatrehall": "admin-block",
    "staffclub": "admin-block",
    "library": "admin-block",
    "auditorium": "admin-block",
    "mainauditorium": "admin-block",
    "facultyofengineering": "che-mech-ase",
    "engineering": "che-mech-ase",
    "engineeringworkshop": "che-mech-ase",
    "healthcentre": "health-centre-chapel",
    "healthcentrechapel": "health-centre-chapel",
    "chapel": "health-centre-chapel",
    "downhill": "downhill-keke-stand",
    "downhillkekestand": "downhill-keke-stand",
    "minimart": "mini-mart",
    "ececlassroom": "ece-classroom",
    "ececlass": "ece-classroom",
    "classroom": "ece-classroom",
}

# Canonical names/ids folded in so exact current values resolve without aliases.
for _cid, _name in CAMPUS_LOCATIONS.items():
    _LOCATION_ALIASES.setdefault(_normalize(_cid), _cid)
    _LOCATION_ALIASES.setdefault(_normalize(_name), _cid)


def canonical_location_id(raw: str | None) -> str | None:
    """Map a frontend id or backend display name to its canonical id."""
    want = _normalize(raw)
    if not want:
        return None
    return _LOCATION_ALIASES.get(want)


def is_special_route(pickup: str | None, destination: str | None) -> bool:
    """True when the pair is hub <-> special partner (either direction)."""
    a = canonical_location_id(pickup)
    b = canonical_location_id(destination)
    if a is None or b is None:
        return False
    return (a == ENV_SCIENCES_SOA_ID and b in SPECIAL_PARTNER_IDS) or (
        b == ENV_SCIENCES_SOA_ID and a in SPECIAL_PARTNER_IDS
    )


def route_per_seat_fare(pickup: str | None, destination: str | None) -> Decimal:
    """Fixed per-seat fare for a route: ₦200 special, ₦150 default."""
    if is_special_route(pickup, destination):
        return SPECIAL_SEAT_FARE
    return DEFAULT_SEAT_FARE
