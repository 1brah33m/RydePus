"""Fixed route pricing: ₦150 default, ₦200 on Env/SOA special routes."""

from decimal import Decimal

import pytest
from rest_framework import status
from rest_framework.test import APIClient

from apps.core.locations import (
    ENV_SCIENCES_SOA_ID,
    SPECIAL_PARTNER_IDS,
    canonical_location_id,
    is_special_route,
    route_per_seat_fare,
)
from apps.core.pricing import per_seat_fare, total_fare
from apps.groups.models import Group
from apps.users.models import User

GROUPS_URL = "/api/v1/groups/"
TRIPS_URL = "/api/v1/trips/"
PAYMENTS_URL = "/api/v1/payments/"

ENV = "Environmental Sciences / SOA"
PARTNERS = [
    "Middle Block (Kudirat's Shop)",
    "Female Hostel Gate",
    "PDS",
    "Admin Block",
    "Downhill Keke Stand",
    "ECE Classroom",
]


def _make_student(email: str) -> User:
    return User.objects.create_user(
        email=email,
        password="StrongPass123!",
        role=User.Role.STUDENT,
    )


def _client_for(user: User) -> APIClient:
    client = APIClient()
    client.force_authenticate(user)
    return client


# --- unit: special routes both directions ------------------------------------


@pytest.mark.parametrize("partner", PARTNERS)
def test_special_routes_cost_200_in_both_directions(partner):
    assert route_per_seat_fare(ENV, partner) == Decimal("200.00")
    assert route_per_seat_fare(partner, ENV) == Decimal("200.00")
    assert is_special_route(ENV, partner) is True
    assert is_special_route(partner, ENV) is True
    assert per_seat_fare(None, None, None, None, pickup_location=ENV, destination=partner) == Decimal("200.00")
    assert per_seat_fare(None, None, None, None, pickup_location=partner, destination=ENV) == Decimal("200.00")


def test_special_set_has_exactly_six_partners():
    assert len(SPECIAL_PARTNER_IDS) == 6
    assert canonical_location_id(ENV) == ENV_SCIENCES_SOA_ID


# --- unit: default pricing ----------------------------------------------------


@pytest.mark.parametrize(
    "pickup,destination",
    [
        ("PDS", "Admin Block"),
        ("Female Hostel Gate", "Downhill Keke Stand"),
        ("Main Gate", "PDS"),
        ("Main Gate", "Mini Mart"),
        ("Main Mosque / ECE Department", "CHE / MECH / ASE Department"),
        ("Main Gate", "Female Hostel Gate"),
        ("Health Centre / Chapel", "Mini Mart"),
        ("Main Gate", "Unknown Stop"),
        ("East Gate", "Library"),
    ],
)
def test_default_routes_cost_150(pickup, destination):
    assert route_per_seat_fare(pickup, destination) == Decimal("150.00")
    assert is_special_route(pickup, destination) is False
    assert per_seat_fare(None, None, None, None, pickup_location=pickup, destination=destination) == Decimal(
        "150.00"
    )


@pytest.mark.parametrize(
    "other",
    ["Main Gate", "Mini Mart", "CHE / MECH / ASE Department", "Health Centre / Chapel", "Main Mosque / ECE Department"],
)
def test_env_to_non_special_costs_150(other):
    assert route_per_seat_fare(ENV, other) == Decimal("150.00")
    assert route_per_seat_fare(other, ENV) == Decimal("150.00")


def test_coordinates_are_ignored_for_pricing():
    # Far-apart coordinates must not inflate the fare: names decide.
    assert per_seat_fare(6.5244, 3.3792, 6.53, 3.39, pickup_location="Main Gate", destination="PDS") == Decimal(
        "150.00"
    )
    assert per_seat_fare(6.5244, 3.3792, 6.53, 3.39) == Decimal("150.00")


# --- unit: multi-seat totals ---------------------------------------------------


@pytest.mark.parametrize(
    "per_seat,seats,expected",
    [
        (Decimal("150.00"), 1, Decimal("150.00")),
        (Decimal("150.00"), 2, Decimal("300.00")),
        (Decimal("150.00"), 3, Decimal("450.00")),
        (Decimal("150.00"), 4, Decimal("600.00")),
        (Decimal("200.00"), 1, Decimal("200.00")),
        (Decimal("200.00"), 2, Decimal("400.00")),
        (Decimal("200.00"), 3, Decimal("600.00")),
        (Decimal("200.00"), 4, Decimal("800.00")),
    ],
)
def test_multi_seat_totals(per_seat, seats, expected):
    assert total_fare(per_seat, seats) == expected


# --- frontend/backend consistency ---------------------------------------------


def test_frontend_pricing_table_matches_backend():
    """The TS pricing table must mirror the backend special-route set."""
    from pathlib import Path

    ts = Path("src/config/pricing.ts").read_text()
    assert "'middle-block-kudirat'" in ts
    assert "'female-hostel-gate'" in ts
    assert "'pds'" in ts
    assert "'admin-block'" in ts
    assert "'downhill-keke-stand'" in ts
    assert "'ece-classroom'" in ts
    assert "environmental-sciences-soa" in ts
    assert "SPECIAL_SEAT_FARE = 200" in ts
    assert "DEFAULT_SEAT_FARE = 150" in ts

    locations_ts = Path("src/config/locations.ts").read_text()
    assert "ECE Classroom" in locations_ts


# --- API: group pricing --------------------------------------------------------


@pytest.mark.django_db
@pytest.mark.parametrize("partner", PARTNERS)
def test_group_creation_prices_special_routes_at_200(student_client, partner):
    response = student_client.post(
        GROUPS_URL,
        {
            "name": "Special",
            "pickup_location": ENV,
            "destination": partner,
            "capacity": 4,
        },
        format="json",
    )
    assert response.status_code == status.HTTP_201_CREATED
    assert Decimal(str(response.json()["fare_per_seat"])) == Decimal("200.00")


@pytest.mark.django_db
def test_group_creation_prices_default_routes_at_150(student_client):
    response = student_client.post(
        GROUPS_URL,
        {
            "name": "Default",
            "pickup_location": "PDS",
            "destination": "Admin Block",
            "capacity": 4,
        },
        format="json",
    )
    assert response.status_code == status.HTTP_201_CREATED
    assert Decimal(str(response.json()["fare_per_seat"])) == Decimal("150.00")


@pytest.mark.django_db
def test_group_model_fare_per_seat_uses_location_names(student_user):
    special = Group.objects.create(
        name="S",
        pickup_location=ENV,
        destination="PDS",
        capacity=4,
        created_by=student_user,
    )
    assert special.fare_per_seat == Decimal("200.00")

    default = Group.objects.create(
        name="D",
        pickup_location="PDS",
        destination="Admin Block",
        capacity=4,
        created_by=student_user,
    )
    assert default.fare_per_seat == Decimal("150.00")


# --- API: manipulated fares are rejected ----------------------------------------


@pytest.mark.django_db
def test_trip_create_rejects_manipulated_fare(student_user):
    creator = student_user
    group = Group.objects.create(
        name="Full",
        pickup_location=ENV,
        destination="PDS",
        capacity=4,
        created_by=creator,
    )
    for i in range(3):
        member = _make_student(f"full{i}@example.com")
        group.members.create(user=member)
    group.refresh_status()
    assert group.is_dispatchable

    client = _client_for(creator)
    bad = client.post(
        TRIPS_URL,
        {"group": group.id, "pickup_location": ENV, "destination": "PDS", "fare": "150.00"},
        format="json",
    )
    assert bad.status_code == status.HTTP_400_BAD_REQUEST

    good = client.post(
        TRIPS_URL,
        {"group": group.id, "pickup_location": ENV, "destination": "PDS", "fare": "200.00"},
        format="json",
    )
    assert good.status_code == status.HTTP_201_CREATED
    assert Decimal(str(good.json()["fare"])) == Decimal("200.00")


@pytest.mark.django_db
def test_trip_payment_rejects_wrong_amount(student_user):
    from apps.trips.services import dispatch_group

    group = Group.objects.create(
        name="Pay",
        pickup_location=ENV,
        destination="PDS",
        capacity=4,
        created_by=student_user,
    )
    for i in range(3):
        group.members.create(user=_make_student(f"pay{i}@example.com"))
    group.refresh_status()
    trip = dispatch_group(group)
    assert trip is not None
    trip.driver = _make_student("driverx@example.com")
    trip.status = "ACCEPTED"
    trip.save()

    client = _client_for(student_user)
    bad = client.post(
        PAYMENTS_URL,
        {"trip": trip.id, "amount": "150.00", "currency": "NGN", "method": "CASH", "seats": 1},
        format="json",
    )
    assert bad.status_code == status.HTTP_400_BAD_REQUEST

    good = client.post(
        PAYMENTS_URL,
        {"trip": trip.id, "amount": "200.00", "currency": "NGN", "method": "CASH", "seats": 1},
        format="json",
    )
    assert good.status_code == status.HTTP_201_CREATED


# --- API: booking flows preserved ----------------------------------------------


@pytest.mark.django_db
def test_buyout_uses_correct_route_fare(student_client, student_user):
    created = student_client.post(
        GROUPS_URL,
        {"name": "Buyout Fare", "pickup_location": ENV, "destination": "PDS", "capacity": 4, "seats": 2},
        format="json",
    )
    assert created.status_code == status.HTTP_201_CREATED
    group = Group.objects.get(pk=created.json()["id"])
    assert group.fare_per_seat == Decimal("200.00")
    # Own seat + 1 extra at ₦200 each.
    assert group.payments.get().amount == Decimal("400.00")


@pytest.mark.django_db
def test_existing_bookings_keep_stored_fare(student_user):
    group = Group.objects.create(
        name="Legacy",
        pickup_location="Gate",
        destination="Hostel",
        capacity=4,
        created_by=student_user,
    )
    trip = group.trip_set.create(
        created_by=student_user,
        pickup_location="Gate",
        destination="Hostel",
        fare=Decimal("999.00"),
        status="COMPLETED",
    )
    trip.refresh_from_db()
    assert trip.fare == Decimal("999.00")
