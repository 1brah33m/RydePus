"""Concurrency and race-condition tests.

A real ``SELECT ... FOR UPDATE`` backstop only works on a row-locking backend,
so these tests carry the ``concurrency`` marker and the CI integration job runs
them against PostgreSQL. On SQLite they are skipped with an explicit reason.

``test_duplicate_join_rejected`` runs everywhere: the unique
``(group, user)`` and ``(group, seat)`` database constraints are race-proof
regardless of backend, so it guards the same invariant on SQLite.
"""

import threading

import pytest
from django.conf import settings
from django.contrib.auth import get_user_model
from rest_framework import status
from rest_framework.test import APIClient

from apps.drivers.models import DriverProfile
from apps.groups.models import Group
from apps.payments.models import Payment
from apps.trips.models import Trip

TRIPS_URL = "/api/v1/trips/"
GROUPS_URL = "/api/v1/groups/"
PAYMENTS_URL = "/api/v1/payments/"

SQLITE = "sqlite" in settings.DATABASES["default"]["ENGINE"]
needs_row_locking = pytest.mark.skipif(
    SQLITE,
    reason="select_for_update is a no-op on SQLite; run with a PostgreSQL-backed suite.",
)


def _client(user) -> APIClient:
    client = APIClient()
    client.force_authenticate(user)
    return client


def _two_online_drivers(driver_user, logged_in_driver_2):
    DriverProfile.objects.update_or_create(
        user=driver_user,
        defaults={"availability_status": DriverProfile.AvailabilityStatus.ONLINE},
    )
    DriverProfile.objects.update_or_create(
        user=logged_in_driver_2,
        defaults={"availability_status": DriverProfile.AvailabilityStatus.ONLINE},
    )


def _pending_trip(student_user):
    group = Group.objects.create(
        name="Racial Trip",
        pickup_location="Gate",
        destination="Market",
        capacity=4,
        created_by=student_user,
    )
    return Trip.objects.create(
        group=group,
        created_by=student_user,
        pickup_location="Gate",
        destination="Market",
        fare=150,
        status=Trip.Status.PENDING,
    )


@needs_row_locking
@pytest.mark.concurrency
@pytest.mark.django_db
def test_only_one_driver_can_accept_a_trip(driver_user, student_user):
    """Two drivers race to accept the same trip; exactly one wins."""
    User = get_user_model()
    driver2 = User.objects.create_user(
        email="driver2@example.com",
        password="StrongPass123!",
        role=User.Role.DRIVER,
    )
    _two_online_drivers(driver_user, driver2)
    trip = _pending_trip(student_user)

    results: list = []
    barrier = threading.Barrier(2)

    def accept(user):
        barrier.wait()
        client = _client(user)
        response = client.post(f"{TRIPS_URL}{trip.id}/accept/", format="json")
        results.append(response.status_code)

    thread_a = threading.Thread(target=accept, args=(driver_user,))
    thread_b = threading.Thread(target=accept, args=(driver2,))
    thread_a.start()
    thread_b.start()
    thread_a.join()
    thread_b.join()

    accepted = [code for code in results if code == status.HTTP_200_OK]
    rejected = [code for code in results if code == status.HTTP_400_BAD_REQUEST]
    assert accepted == [status.HTTP_200_OK]
    assert rejected == [status.HTTP_400_BAD_REQUEST]

    trip.refresh_from_db()
    assert trip.status == Trip.Status.ACCEPTED
    assert trip.driver_id in {driver_user.id, driver2.id}
    # Whichever driver won flips to BUSY; the loser stays ONLINE.
    busy = DriverProfile.objects.filter(user__in=[driver_user.id, driver2.id], availability_status="BUSY").count()
    assert busy == 1


@needs_row_locking
@pytest.mark.concurrency
@pytest.mark.django_db
def test_concurrent_join_preserves_capacity(driver_user, student_user):
    """Many students join a small group under concurrency; capacity holds."""
    group = Group.objects.create(
        name="Race Join",
        pickup_location="Gate",
        destination="Market",
        capacity=2,
        created_by=student_user,
    )
    User = get_user_model()
    students = [
        User.objects.create_user(
            email=f"racer{i}@example.com",
            password="StrongPass123!",
            role=User.Role.STUDENT,
        )
        for i in range(4)
    ]

    results: list = []
    barrier = threading.Barrier(len(students))

    def join(student):
        barrier.wait()
        client = _client(student)
        response = client.post(f"{GROUPS_URL}{group.id}/join/", format="json")
        results.append(response.status_code)

    threads = [threading.Thread(target=join, args=(student,)) for student in students]
    for t in threads:
        t.start()
    for t in threads:
        t.join()

    ok = sum(1 for code in results if code == status.HTTP_200_OK)
    assert ok == 2
    assert group.member_count == 2
    assert group.members.count() == 2


@pytest.mark.django_db
def test_duplicate_join_rejected(db, student_user):
    """A user cannot double-join; the unique (group, user) constraint is the backstop."""
    User = get_user_model()
    joiner = User.objects.create_user(
        email="joiner@example.com",
        password="StrongPass123!",
        role=User.Role.STUDENT,
    )
    group = Group.objects.create(
        name="One Member",
        pickup_location="Gate",
        destination="Market",
        capacity=4,
        created_by=student_user,
    )
    client = _client(joiner)

    first = client.post(f"{GROUPS_URL}{group.id}/join/", format="json")
    assert first.status_code == status.HTTP_200_OK

    second = client.post(f"{GROUPS_URL}{group.id}/join/", format="json")
    assert second.status_code == status.HTTP_400_BAD_REQUEST

    assert group.members.count() == 2  # creator + joiner, no duplicates


def _payable_trip(student, driver, fare=250):
    """A driver-assigned trip ready to be paid; created inside the test so
    threaded transactional tests see committed rows on every connection."""
    group = Group.objects.create(
        name="Fare Race",
        pickup_location="Gate",
        destination="Market",
        capacity=4,
        created_by=student,
    )
    return Trip.objects.create(
        group=group,
        created_by=student,
        driver=driver,
        pickup_location="Gate",
        destination="Market",
        fare=fare,
        status=Trip.Status.ACCEPTED,
    )


def _race_payment(user, trip_id, payload, results, barrier):
    barrier.wait()
    client = _client(user)
    try:
        response = client.post(PAYMENTS_URL, payload, format="json")
        body = response.data if isinstance(response.data, dict) else {}
        results.append((response.status_code, body.get("id")))
    except Exception as exc:  # pragma: no cover - surfaced as a failure below
        results.append(("ERROR", repr(exc)))


def _run_payment_race(user, trip, payloads):
    results: list = []
    barrier = threading.Barrier(len(payloads))
    threads = [
        threading.Thread(target=_race_payment, args=(user, trip.id, payload, results, barrier)) for payload in payloads
    ]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    return results


@needs_row_locking
@pytest.mark.concurrency
@pytest.mark.django_db(transaction=True)
def test_concurrent_identical_payments_create_exactly_one_record():
    """Four simultaneous identical POSTs: one 201, three 200s to the same record."""
    User = get_user_model()
    student = User.objects.create_user(email="payer@example.com", password="StrongPass123!", role=User.Role.STUDENT)
    driver = User.objects.create_user(email="driver-pay@example.com", password="StrongPass123!", role=User.Role.DRIVER)
    trip = _payable_trip(student, driver)
    payload = {"trip": trip.id, "amount": 250, "currency": "NGN", "method": "CASH"}

    results = _run_payment_race(student, trip, [dict(payload) for _ in range(4)])

    assert Payment.objects.filter(trip=trip, payer=student, kind=Payment.Kind.TRIP).count() == 1
    assert sum(1 for code, _ in results if code == status.HTTP_201_CREATED) == 1
    assert sum(1 for code, _ in results if code == status.HTTP_200_OK) == 3
    assert len({payment_id for _, payment_id in results}) == 1


@needs_row_locking
@pytest.mark.concurrency
@pytest.mark.django_db(transaction=True)
def test_concurrent_conflicting_payments_create_exactly_one_record():
    """Same trip, different valid commitments racing: one wins, the rest get 409."""
    User = get_user_model()
    student = User.objects.create_user(email="payer2@example.com", password="StrongPass123!", role=User.Role.STUDENT)
    driver = User.objects.create_user(email="driver-pay2@example.com", password="StrongPass123!", role=User.Role.DRIVER)
    trip = _payable_trip(student, driver)
    one_seat = {"trip": trip.id, "amount": 250, "currency": "NGN", "method": "CASH"}
    two_seats = {"trip": trip.id, "amount": 500, "currency": "NGN", "method": "CASH", "seats": 2}

    results = _run_payment_race(student, trip, [dict(one_seat), dict(two_seats), dict(one_seat), dict(two_seats)])

    assert Payment.objects.filter(trip=trip, payer=student, kind=Payment.Kind.TRIP).count() == 1
    assert sum(1 for code, _ in results if code == status.HTTP_201_CREATED) == 1
    assert sum(1 for code, _ in results if code == status.HTTP_409_CONFLICT) == 3
