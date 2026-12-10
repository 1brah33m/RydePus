"""Server-authoritative fare calculation.

The backend is the single source of truth for trip pricing. Fares are fixed
per route (see ``apps.core.locations``): ₦150 per seat by default, ₦200 per
seat on the six Environmental Sciences / SOA special routes. The client only
multiplies these for display and is never trusted to supply a fare.
"""

from __future__ import annotations

import math
from decimal import ROUND_HALF_UP, Decimal

from django.conf import settings

from apps.core.locations import (
    DEFAULT_SEAT_FARE as FALLBACK_DEFAULT_FARE,
)
from apps.core.locations import (
    SPECIAL_SEAT_FARE as FALLBACK_SPECIAL_FARE,
)
from apps.core.locations import (
    is_special_route,
)

EARTH_RADIUS_KM = 6371


def _to_radians(degrees: float) -> float:
    return math.radians(degrees)


def distance_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    """Great-circle distance between two points, in kilometres."""
    d_lat = _to_radians(lat2 - lat1)
    d_lng = _to_radians(lng2 - lng1)
    h = math.sin(d_lat / 2) ** 2 + math.cos(_to_radians(lat1)) * math.cos(_to_radians(lat2)) * math.sin(d_lng / 2) ** 2
    return 2 * EARTH_RADIUS_KM * math.atan2(math.sqrt(h), math.sqrt(1 - h))


def _round_to(value: Decimal, step: Decimal) -> Decimal:
    return (value / step).quantize(Decimal("1"), rounding=ROUND_HALF_UP) * step


def per_seat_fare(
    pickup_lat: float | None,
    pickup_lng: float | None,
    destination_lat: float | None,
    destination_lng: float | None,
    pickup_location: str | None = None,
    destination: str | None = None,
) -> Decimal:
    """Price a single seat for a route.

    Fixed route pricing: ₦200 on Environmental Sciences / SOA special routes,
    ₦150 everywhere else. Location names (or stable ids) decide the fare;
    coordinates are ignored for pricing and kept only for display/legacy use.
    Unknown or missing locations fall back to the default fare.
    """
    if pickup_location is not None or destination is not None:
        if is_special_route(pickup_location, destination):
            return Decimal(str(getattr(settings, "SPECIAL_SEAT_FARE", FALLBACK_SPECIAL_FARE))).quantize(
                Decimal("0.01")
            )
        return Decimal(str(getattr(settings, "DEFAULT_SEAT_FARE", FALLBACK_DEFAULT_FARE))).quantize(
            Decimal("0.01")
        )
    return Decimal(str(getattr(settings, "DEFAULT_SEAT_FARE", FALLBACK_DEFAULT_FARE))).quantize(Decimal("0.01"))


def total_fare(per_seat: Decimal, seats: int) -> Decimal:
    """The amount owed for ``seats`` seats at a per-seat price."""
    if seats < 1:
        raise ValueError("seats must be at least 1")
    return (Decimal(per_seat) * seats).quantize(Decimal("0.01"))
