"""Database query-count baselines + regression budgets (Phase 2).

Each test builds datasets of several sizes, hits one endpoint and asserts the
query count is FLAT across sizes (no per-record queries) and under an absolute
ceiling. Flatness is the N+1 guard; ceilings catch gross regressions. Both
are backend-agnostic (same ORM calls on SQLite and PostgreSQL).

Engine note: the local suite runs SQLite; counts transfer to PostgreSQL
(fixed query shapes), wall-clock times do not — SQLite timings are printed
for information only.
"""

import time

import pytest
from django.contrib.auth import get_user_model
from django.db import connection
from django.test.utils import CaptureQueriesContext
from rest_framework import status
from rest_framework.test import APIClient

from apps.drivers.models import DriverProfile
from apps.groups.models import Group, GroupMember
from apps.payments.models import Payment
from apps.trips.models import Rating, Trip

User = get_user_model()

GROUPS_URL = "/api/v1/groups/"
TRIPS_URL = "/api/v1/trips/"
PAYMENTS_URL = "/api/v1/payments/"
AVAILABLE_URL = "/api/v1/trips/available/"
ASSIGNED_URL = "/api/v1/trips/assigned/"
HISTORY_URL = "/api/v1/trips/history/"
COLLECTABLE_URL = "/api/v1/payments/collectable/"
DRIVER_ME_URL = "/api/v1/drivers/me/"
AUTH_ME_URL = "/api/v1/auth/me/"

SIZES = [1, 10, 50]


def _client(user) -> APIClient:
    client = APIClient()
    client.force_authenticate(user)
    return client


def _student(email="query.student@example.com"):
    return User.objects.create_user(email=email, password="StrongPass123!", role=User.Role.STUDENT)


def _driver(email="query.driver@example.com", online=True):
    user = User.objects.create_user(email=email, password="StrongPass123!", role=User.Role.DRIVER)
    DriverProfile.objects.update_or_create(
        user=user,
        defaults={
            "availability_status": (
                DriverProfile.AvailabilityStatus.ONLINE if online else DriverProfile.AvailabilityStatus.OFFLINE
            )
        },
    )
    return user


def _full_group(student, name, extra_members=2, buyout_seats=1):
    """A dispatchable 4-seat group owned by the student, with members + buyout."""
    group = Group.objects.create(
        name=name, pickup_location="Gate", destination="Market", capacity=4, created_by=student
    )
    others = [
        User.objects.create_user(email=f"{name}-{i}@example.com", password="StrongPass123!", role=User.Role.STUDENT)
        for i in range(extra_members)
    ]
    GroupMember.objects.bulk_create([GroupMember(group=group, user=u) for u in others])
    if buyout_seats:
        Payment.objects.create(
            group=group,
            payer=student,
            amount=250 * (buyout_seats + 1),
            kind=Payment.Kind.GROUP_BUYOUT,
            method=Payment.Method.CASH,
            status=Payment.Status.SUCCESSFUL,
            seats=buyout_seats,
        )
    return group


def _trip(student, driver, name, trip_status=Trip.Status.ACCEPTED, with_rating=False):
    group = _full_group(student, name)
    trip = Trip.objects.create(
        group=group,
        created_by=student,
        driver=driver,
        pickup_location="Gate",
        destination="Market",
        fare=250,
        status=trip_status,
    )
    if with_rating and trip_status == Trip.Status.COMPLETED:
        Rating.objects.create(trip=trip, user=student, stars=5, comment="Great ride")
    return trip


def _get(client, url):
    with CaptureQueriesContext(connection) as ctx:
        start = time.perf_counter()
        response = client.get(url, format="json")
        elapsed_ms = (time.perf_counter() - start) * 1000
    print(f"\n[query-count] GET {url} -> queries={len(ctx)} time={elapsed_ms:.1f}ms")
    return response, len(ctx)


def _assert_flat(counts: dict, ceiling: int, label: str):
    """Same query count at every dataset size (no N+1) and under the ceiling."""
    assert len(set(counts.values())) == 1, f"{label}: query count grows with data: {counts}"
    assert max(counts.values()) <= ceiling, f"{label}: {counts} exceeds budget {ceiling}"


@pytest.mark.django_db
def test_groups_list_query_count_flat():
    student = _student()
    counts = {}
    made = 0
    for size in SIZES:
        for i in range(size - made):
            _full_group(student, f"grp-{size}-{i}")
        made = size
        response, count = _get(_client(student), GROUPS_URL)
        assert response.status_code == status.HTTP_200_OK
        counts[size] = count
    _assert_flat(counts, ceiling=6, label="GET groups/")


@pytest.mark.django_db
def test_student_trips_list_query_count_flat():
    student = _student()
    driver = _driver()
    counts = {}
    made = 0
    for size in SIZES:
        for i in range(size - made):
            _trip(student, driver, f"trip-{size}-{i}", trip_status=Trip.Status.COMPLETED, with_rating=True)
        made = size
        response, count = _get(_client(student), TRIPS_URL)
        assert response.status_code == status.HTTP_200_OK
        counts[size] = count
    _assert_flat(counts, ceiling=8, label="GET trips/")


@pytest.mark.django_db
def test_payments_list_query_count_flat():
    student = _student()
    driver = _driver()
    counts = {}
    made = 0
    for size in SIZES:
        for i in range(size - made):
            trip = _trip(student, driver, f"pay-{size}-{i}")
            Payment.objects.create(
                trip=trip,
                payer=student,
                amount=250,
                kind=Payment.Kind.TRIP,
                method=Payment.Method.CASH,
                status=Payment.Status.SUCCESSFUL,
            )
        made = size
        response, count = _get(_client(student), PAYMENTS_URL)
        assert response.status_code == status.HTTP_200_OK
        counts[size] = count
    _assert_flat(counts, ceiling=3, label="GET payments/")


@pytest.mark.django_db
def test_driver_history_query_count_flat():
    student = _student()
    driver = _driver()
    counts = {}
    made = 0
    for size in SIZES:
        for i in range(size - made):
            _trip(student, driver, f"hist-{size}-{i}", trip_status=Trip.Status.COMPLETED, with_rating=True)
        made = size
        response, count = _get(_client(driver), HISTORY_URL)
        assert response.status_code == status.HTTP_200_OK
        counts[size] = count
    _assert_flat(counts, ceiling=8, label="GET trips/history/")


@pytest.mark.django_db
def test_driver_assigned_query_count_flat():
    student = _student()
    driver = _driver()
    counts = {}
    made = 0
    for size in SIZES:
        for i in range(size - made):
            _trip(student, driver, f"ass-{size}-{i}", trip_status=Trip.Status.ACCEPTED)
        made = size
        response, count = _get(_client(driver), ASSIGNED_URL)
        assert response.status_code == status.HTTP_200_OK
        counts[size] = count
    _assert_flat(counts, ceiling=8, label="GET trips/assigned/")


@pytest.mark.django_db
def test_collectable_query_count_flat():
    student = _student()
    driver = _driver()
    counts = {}
    made = 0
    for size in SIZES:
        for i in range(size - made):
            trip = _trip(student, driver, f"coll-{size}-{i}")
            Payment.objects.create(
                trip=trip,
                payer=student,
                amount=250,
                kind=Payment.Kind.TRIP,
                method=Payment.Method.CASH,
                status=Payment.Status.SUCCESSFUL,
            )
        made = size
        response, count = _get(_client(driver), COLLECTABLE_URL)
        assert response.status_code == status.HTTP_200_OK
        counts[size] = count
    _assert_flat(counts, ceiling=6, label="GET payments/collectable/")


@pytest.mark.django_db
def test_available_trips_query_count_flat():
    student = _student()
    driver = _driver()
    counts = {}
    for size in [1, 10]:
        for i in range(size):
            group = _full_group(student, f"avail-{size}-{i}", extra_members=3, buyout_seats=0)
            Trip.objects.create(
                group=group,
                created_by=student,
                driver=None,
                pickup_location="Gate",
                destination="Market",
                fare=250,
                status=Trip.Status.PENDING,
            )
        response, count = _get(_client(driver), AVAILABLE_URL)
        assert response.status_code == status.HTTP_200_OK
        counts[size] = count
    assert counts[10] <= counts[1] + 2, f"available/ grows too fast: {counts}"
    assert max(counts.values()) <= 10, f"available/ exceeds budget: {counts}"


@pytest.mark.django_db
def test_single_trip_mutation_query_budgets():
    student = _student()
    driver = _driver()
    trip = _trip(student, driver, "mut-accept", trip_status=Trip.Status.PENDING)
    # PENDING trips need a full group without a driver; rebuild as pending.
    trip.driver = None
    trip.save(update_fields=["driver", "updated_at"])
    dclient = _client(driver)

    with CaptureQueriesContext(connection) as ctx:
        response = dclient.post(f"{TRIPS_URL}{trip.id}/accept/", format="json")
    assert response.status_code == status.HTTP_200_OK
    print(f"\n[query-count] POST accept -> queries={len(ctx)}")
    assert len(ctx) <= 22, f"accept regressed: {len(ctx)} queries"

    with CaptureQueriesContext(connection) as ctx:
        response = dclient.post(f"{TRIPS_URL}{trip.id}/start/", format="json")
    assert response.status_code == status.HTTP_200_OK
    print(f"[query-count] POST start -> queries={len(ctx)}")
    assert len(ctx) <= 18, f"start regressed: {len(ctx)} queries"

    with CaptureQueriesContext(connection) as ctx:
        response = dclient.post(f"{TRIPS_URL}{trip.id}/complete/", format="json")
    assert response.status_code == status.HTTP_200_OK
    print(f"[query-count] POST complete -> queries={len(ctx)}")
    assert len(ctx) <= 20, f"complete regressed: {len(ctx)} queries"


@pytest.mark.django_db
def test_trip_create_query_budget():
    student = _student()
    group = _full_group(student, "create-budget", extra_members=3, buyout_seats=0)
    client = _client(student)
    with CaptureQueriesContext(connection) as ctx:
        response = client.post(
            TRIPS_URL,
            {
                "group": group.id,
                "pickup_location": "Gate",
                "destination": "Market",
                "fare": "250.00",
            },
            format="json",
        )
    assert response.status_code == status.HTTP_201_CREATED
    print(f"\n[query-count] POST trips/ -> queries={len(ctx)}")
    assert len(ctx) <= 25, f"trip create regressed: {len(ctx)} queries"


@pytest.mark.django_db
def test_profile_endpoints_query_budgets():
    student = _student()
    driver = _driver()
    sresponse, scount = _get(_client(student), AUTH_ME_URL)
    assert sresponse.status_code == status.HTTP_200_OK
    assert scount <= 2, f"auth/me regressed: {scount} queries"
    dresponse, dcount = _get(_client(driver), DRIVER_ME_URL)
    assert dresponse.status_code == status.HTTP_200_OK
    assert dcount <= 4, f"drivers/me regressed: {dcount} queries"
