from django.db import IntegrityError, transaction
from django.utils import timezone
from rest_framework import serializers, status
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.core.pricing import total_fare
from apps.payments.models import Payment
from apps.trips.models import Trip
from apps.users.permissions import IsDriver, IsStudent

#: Trip states in which a student may settle the fare with the driver.
PAYABLE_TRIP_STATUSES = (Trip.Status.ACCEPTED, Trip.Status.IN_PROGRESS, Trip.Status.COMPLETED)


class PaymentSerializer(serializers.ModelSerializer):
    """Serialize a payment record."""

    payer_name = serializers.SerializerMethodField()
    awaiting_confirmation = serializers.BooleanField(read_only=True)

    class Meta:
        model = Payment
        fields = (
            "id",
            "trip",
            "group",
            "payer",
            "payer_name",
            "amount",
            "currency",
            "seats",
            "kind",
            "method",
            "status",
            "awaiting_confirmation",
            "confirmed_by",
            "confirmed_at",
            "created_at",
            "updated_at",
        )
        read_only_fields = fields

    def get_payer_name(self, obj):
        return obj.payer.full_name


class PaymentCreateSerializer(serializers.ModelSerializer):
    """Record a fare payment (cash or direct bank transfer).

    Any member of the group may pay. The amount is checked against the trip's
    per-seat fare times the number of seats being covered, and the payment is
    settled immediately: a student's declaration that they paid is the source
    of truth, since there is no provider to confirm against.
    """

    method = serializers.ChoiceField(choices=Payment.Method.choices)
    seats = serializers.IntegerField(min_value=1, default=1)

    class Meta:
        model = Payment
        fields = ("trip", "amount", "currency", "method", "seats")

    def validate(self, attrs):
        user = self.context["request"].user
        trip = attrs["trip"]

        if trip is None:
            raise serializers.ValidationError("A trip is required to record a payment.")

        if not trip.group.members.filter(user=user).exists():
            raise serializers.ValidationError("You can only pay for a ride you are part of.")

        # The fare is settled with the driver, so a driver must be on the trip.
        if trip.status not in PAYABLE_TRIP_STATUSES or not trip.driver_id:
            raise serializers.ValidationError("You can only pay once a driver has accepted your ride.")

        # Nobody may pay for more seats than the keke has.
        seats = attrs["seats"]
        if seats > trip.group.capacity:
            raise serializers.ValidationError("You cannot pay for more seats than the group has.")

        expected = total_fare(trip.fare, seats)
        if attrs["amount"] != expected:
            raise serializers.ValidationError(
                f"Payment amount must be {expected} ({seats} seat(s) at {trip.fare} each)."
            )

        if attrs["method"] == Payment.Method.BANK_TRANSFER:
            profile = getattr(trip.driver, "driver_profile", None)
            if not profile or not profile.has_payout_details:
                raise serializers.ValidationError("This driver has not set up bank details yet. Pay with cash instead.")

        # NOTE: no duplicate check here. Whether an active payment already
        # exists is resolved idempotently in PaymentListCreateView.post, where
        # an identical retry returns the existing record (200) and only a
        # conflicting commitment is rejected (409). Rejecting here would turn
        # every legitimate retry (e.g. after a dropped response) into an
        # error before idempotency handling runs.

        # A seat commitment (buyout) reserves seats for the group but is not a
        # payment to the driver: the student still settles the full committed
        # total on the trip. The amount is already constrained to
        # seats x trip.fare above, so a committed student is never blocked.
        return attrs

    def create(self, validated_data):
        user = self.context["request"].user
        return Payment.objects.create(
            payer=user,
            kind=Payment.Kind.TRIP,
            # No provider and no driver verification step: the student's
            # declaration settles it now.
            status=Payment.Status.SUCCESSFUL,
            confirmed_at=timezone.now(),
            **validated_data,
        )


def _active_trip_payment(trip, user):
    """The payer's active fare payment for a trip, if one exists.

    FAILED rows are invisible here on purpose: a genuinely failed payment
    must never block a legitimate retry.
    """
    return Payment.objects.filter(
        trip=trip,
        payer=user,
        kind=Payment.Kind.TRIP,
        status__in=[Payment.Status.PENDING, Payment.Status.SUCCESSFUL],
    ).first()


def _payment_matches(existing: Payment, validated_data: dict) -> bool:
    """Whether validated request data describes the same commitment as ``existing``.

    Decimal comparison is numeric, so ``250`` and ``250.00`` match. Currency
    falls back to the model default exactly as creation does.
    """
    return (
        existing.amount == validated_data.get("amount")
        and existing.seats == validated_data.get("seats")
        and existing.method == validated_data.get("method")
        and existing.currency == (validated_data.get("currency") or "NGN")
    )


def _duplicate_payment_response(existing: Payment):
    """409 body naming the conflicting active payment for reconciliation."""
    return Response(
        {
            "error": {
                "code": "DUPLICATE",
                "message": (
                    f"A payment of {existing.amount} {existing.currency} for "
                    f"{existing.seats} seat(s) is already recorded for this trip "
                    f"(payment {existing.id})."
                ),
            }
        },
        status=status.HTTP_409_CONFLICT,
    )


class PaymentListCreateView(APIView):
    """GET/POST /api/v1/payments/ - list and create payments for a student's own trips."""

    permission_classes = [IsStudent]

    def get(self, request):
        payments = Payment.objects.filter(payer=request.user).select_related("payer").order_by("-created_at")
        return Response(PaymentSerializer(payments, many=True).data)

    def post(self, request):
        with transaction.atomic():
            serializer = PaymentCreateSerializer(data=request.data, context={"request": request})
            serializer.is_valid(raise_exception=True)
            trip = serializer.validated_data["trip"]

            existing = _active_trip_payment(trip, request.user)
            if existing is not None:
                # Authorized retry: identical parameters resolve to the same
                # record (200) instead of an error; conflicting parameters
                # are rejected (409) rather than recorded twice.
                if _payment_matches(existing, serializer.validated_data):
                    return Response(PaymentSerializer(existing).data, status=status.HTTP_200_OK)
                return _duplicate_payment_response(existing)

            try:
                # Nested atomic confines a lost race to a savepoint so the
                # outer transaction survives: exactly one of two simultaneous
                # POSTs commits (partial unique backstop
                # ``payment_unique_active_trip_payment``), the loser falls
                # through to the winner below.
                with transaction.atomic():
                    payment = serializer.save()
            except IntegrityError:
                existing = _active_trip_payment(trip, request.user)
                if existing is None:
                    # Some other constraint fired: not ours to interpret.
                    raise
                if _payment_matches(existing, serializer.validated_data):
                    return Response(PaymentSerializer(existing).data, status=status.HTTP_200_OK)
                return _duplicate_payment_response(existing)
            return Response(PaymentSerializer(payment).data, status=status.HTTP_201_CREATED)


class DriverCollectablePaymentListView(APIView):
    """GET /api/v1/payments/collectable/ - fares collected on the driver's rides.

    Kept as a read-only record for drivers; there is nothing left to confirm.
    """

    permission_classes = [IsDriver]

    def get(self, request):
        payments = (
            Payment.objects.filter(trip__driver=request.user, kind=Payment.Kind.TRIP)
            .select_related("payer", "trip")
            .order_by("-created_at")
        )
        return Response(PaymentSerializer(payments, many=True).data)
