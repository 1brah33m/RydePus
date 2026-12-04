from django.db import IntegrityError, transaction
from django.db.models import Count, Exists, IntegerField, OuterRef, Prefetch, Subquery, Sum
from django.db.models.functions import Coalesce
from django.utils import timezone
from rest_framework import serializers, status
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.core.pricing import total_fare
from apps.groups.models import MAX_GROUP_CAPACITY, Group, GroupMember
from apps.payments.models import Payment
from apps.trips.models import Trip
from apps.trips.services import dispatch_group
from apps.users.permissions import IsStudent


class CoordinateField(serializers.DecimalField):
    """Optional WGS84 coordinate validated against its real-world range."""

    def __init__(self, *args, **kwargs):
        kwargs.setdefault("max_digits", 9)
        kwargs.setdefault("decimal_places", 6)
        kwargs.setdefault("required", False)
        kwargs.setdefault("allow_null", True)
        super().__init__(*args, **kwargs)


def validate_coordinate_pair(attrs, prefix: str, errors: dict) -> None:
    """Validate that both halves of a coordinate pair travel together."""
    lat = attrs.get(f"{prefix}_lat")
    lng = attrs.get(f"{prefix}_lng")
    if (lat is None) != (lng is None):
        errors[f"{prefix}_lng"] = "latitude and longitude must be provided together."
    if lat is not None and not (-90 <= lat <= 90):
        errors[f"{prefix}_lat"] = "latitude must be between -90 and 90."
    if lng is not None and not (-180 <= lng <= 180):
        errors[f"{prefix}_lng"] = "longitude must be between -180 and 180."


def _cover_seats(group, user, seats: int, currency=None):
    """Cover ``seats`` total seats for ``user`` as one consolidated charge.

    ``seats`` counts the user's own seat, so ``seats - 1`` empty seats are
    recorded. Used when a creator pays for extra seats up front and when a
    joiner explicitly chooses extra seats in the join prompt; either way the
    group's seat count moves by exactly ``seats``. Priced from the group's own
    coordinates so a client cannot underpay. The count must always come from
    that user's own explicit choice — never copied from another member.
    """
    extra = seats - 1
    if extra <= 0:
        return None
    payment = Payment.objects.create(
        group=group,
        payer=user,
        amount=total_fare(group.fare_per_seat, seats),
        currency=currency or "NGN",
        seats=extra,
        kind=Payment.Kind.GROUP_BUYOUT,
        status=Payment.Status.SUCCESSFUL,
        confirmed_at=timezone.now(),
    )
    group.refresh_status()
    return payment


class GroupSerializer(serializers.ModelSerializer):
    """Serialize a group with its current membership and creator details."""

    member_count = serializers.SerializerMethodField()
    created_by_name = serializers.SerializerMethodField()
    members = serializers.SerializerMethodField()
    my_membership = serializers.SerializerMethodField()
    bought_seats = serializers.SerializerMethodField()
    seats_filled = serializers.SerializerMethodField()
    #: Authoritative per-seat price and the full-ride total for this route.
    fare_per_seat = serializers.DecimalField(max_digits=10, decimal_places=2, read_only=True)
    fare_total = serializers.DecimalField(max_digits=10, decimal_places=2, read_only=True)
    remaining_seats = serializers.SerializerMethodField()
    #: Whether the requesting member has already covered their own seat (a
    #: buyout charges the student's own seat only once per group).
    own_seat_paid = serializers.SerializerMethodField()

    class Meta:
        model = Group
        fields = (
            "id",
            "name",
            "pickup_location",
            "destination",
            "pickup_lat",
            "pickup_lng",
            "destination_lat",
            "destination_lng",
            "capacity",
            "status",
            "member_count",
            "bought_seats",
            "seats_filled",
            "remaining_seats",
            "own_seat_paid",
            "fare_per_seat",
            "fare_total",
            "created_by",
            "created_by_name",
            "members",
            "my_membership",
            "created_at",
            "updated_at",
        )
        read_only_fields = (
            "id",
            "status",
            "member_count",
            "bought_seats",
            "seats_filled",
            "remaining_seats",
            "own_seat_paid",
            "fare_per_seat",
            "fare_total",
            "created_by",
            "created_by_name",
            "members",
            "my_membership",
            "created_at",
            "updated_at",
        )

    def get_member_count(self, obj):
        # Prefer the annotation supplied by list views so the list endpoint stays
        # a fixed number of queries instead of one COUNT per group.
        annotated = getattr(obj, "annotated_member_count", None)
        if annotated is not None:
            return annotated
        return obj.member_count

    def get_bought_seats(self, obj):
        annotated = getattr(obj, "annotated_bought_seats", None)
        if annotated is not None:
            return annotated
        return obj.bought_seats

    def get_seats_filled(self, obj):
        return min(obj.capacity, self.get_member_count(obj) + self.get_bought_seats(obj))

    def get_remaining_seats(self, obj):
        # Derived from the annotated counts rather than the model property so
        # the list endpoint keeps its fixed query count.
        return max(0, obj.capacity - self.get_seats_filled(obj))

    def get_created_by_name(self, obj):
        return obj.created_by.full_name

    def get_members(self, obj):
        """Members with the seats each is accountable for (own + bought-out).

        The per-payer buyout map travels in the serializer context for list
        views (one query for all groups); detail views fall back to a single
        grouped query for that group.
        """
        extras = self._buyout_seats_by_payer(obj)
        return [
            {
                "id": m.user_id,
                "name": m.user.full_name,
                "is_creator": m.user_id == obj.created_by_id,
                "seats": 1 + extras.get(m.user_id, 0),
            }
            for m in obj.members.all()
        ]

    def _buyout_seats_by_payer(self, obj) -> dict:
        """Extra (bought-out) seats committed by each payer in this group."""
        by_group = self.context.get("buyouts_by_group")
        if by_group is not None:
            return by_group.get(obj.id, {})
        totals = (
            obj.payments.filter(
                kind=Payment.Kind.GROUP_BUYOUT,
                status__in=[Payment.Status.PENDING, Payment.Status.SUCCESSFUL],
            )
            .values("payer_id")
            .annotate(total=Coalesce(Sum("seats"), 0))
        )
        return {row["payer_id"]: row["total"] for row in totals}

    def get_my_membership(self, obj):
        request = self.context.get("request")
        user = request.user if request else None
        if not user:
            return False
        memberships = self.context.get("my_group_ids")
        if memberships is not None:
            return obj.id in memberships
        return bool(obj.members.filter(user=user).exists())

    def get_own_seat_paid(self, obj):
        """Whether this user has already covered their own seat via a buyout."""
        request = self.context.get("request")
        user = request.user if request else None
        if not user:
            return False
        annotated = getattr(obj, "annotated_own_seat_paid", None)
        if annotated is not None:
            return annotated
        return obj.payments.filter(
            payer=user,
            kind=Payment.Kind.GROUP_BUYOUT,
            status__in=[Payment.Status.PENDING, Payment.Status.SUCCESSFUL],
        ).exists()


class GroupCreateSerializer(serializers.ModelSerializer):
    """Create a 4-seat group and add the creator as the first member.

    The creator may also declare how many seats they are paying for. The extra
    seats are bought out in the same request (see ``GroupListView.post``) so
    creation and payment are one atomic step — the client never has to issue a
    follow-up partial buyout that a stricter server would reject.
    """

    pickup_lat = CoordinateField()
    pickup_lng = CoordinateField()
    destination_lat = CoordinateField()
    destination_lng = CoordinateField()
    capacity = serializers.IntegerField(
        default=MAX_GROUP_CAPACITY, min_value=MAX_GROUP_CAPACITY, max_value=MAX_GROUP_CAPACITY
    )
    #: Seats the creator is covering, including their own (1..4).
    seats = serializers.IntegerField(default=1, min_value=1, max_value=MAX_GROUP_CAPACITY, write_only=True)
    #: Accepted for client compatibility; the server prices the seats itself.
    amount = serializers.DecimalField(max_digits=10, decimal_places=2, required=False, write_only=True)

    class Meta:
        model = Group
        fields = (
            "name",
            "pickup_location",
            "destination",
            "pickup_lat",
            "pickup_lng",
            "destination_lat",
            "destination_lng",
            "capacity",
            "seats",
            "amount",
        )

    def validate(self, attrs):
        errors: dict = {}
        validate_coordinate_pair(attrs, "pickup", errors)
        validate_coordinate_pair(attrs, "destination", errors)
        if errors:
            raise serializers.ValidationError(errors)
        return attrs

    def model_fields(self, validated_data):
        """``validated_data`` without the request-only seats/amount keys."""
        return {key: value for key, value in validated_data.items() if key not in ("seats", "amount")}

    def create(self, validated_data):
        user = self.context["request"].user
        return Group.objects.create(created_by=user, **self.model_fields(validated_data))

    @property
    def requested_seats(self) -> int:
        """Seat count the creator asked to pay for (defaults to just their own)."""
        return int(self.validated_data.get("seats", 1))


class GroupListView(APIView):
    """GET/POST /api/v1/groups/ - list groups or create one as a student."""

    permission_classes = [IsStudent]

    def get(self, request):
        # One query for the groups, one for their members, one for this user's
        # memberships and the buyout totals: no per-group queries.
        #
        # NOTE: the buyout total MUST be a subquery, not Sum() over the joined
        # members+payments tables: the join repeats every payment row once per
        # member, so a plain Sum would count one bought seat N times for N
        # members (e.g. 2 members + 1 bought seat read as 4/4 full).
        bought_subquery = (
            Payment.objects.filter(
                group=OuterRef("pk"),
                kind=Payment.Kind.GROUP_BUYOUT,
                status__in=[Payment.Status.PENDING, Payment.Status.SUCCESSFUL],
            )
            .order_by()
            .values("group")
            .annotate(total=Coalesce(Sum("seats"), 0))
            .values("total")
        )
        groups = (
            Group.objects.all()
            .select_related("created_by")
            .prefetch_related(Prefetch("members", queryset=GroupMember.objects.select_related("user")))
            .annotate(
                annotated_member_count=Count("members", distinct=True),
                annotated_bought_seats=Coalesce(Subquery(bought_subquery, output_field=IntegerField()), 0),
                # Per-user, so the buyout quote does not charge the own seat
                # twice. An Exists annotation keeps the endpoint at a fixed
                # query count.
                annotated_own_seat_paid=Exists(
                    Payment.objects.filter(
                        group=OuterRef("pk"),
                        payer=request.user,
                        kind=Payment.Kind.GROUP_BUYOUT,
                        status__in=[Payment.Status.PENDING, Payment.Status.SUCCESSFUL],
                    )
                ),
            )
        )
        my_group_ids = set(request.user.group_memberships.values_list("group_id", flat=True))
        # Per-payer buyout totals for every listed group in one query, so the
        # per-member seat counts do not cost a query per group.
        buyouts_by_group: dict = {}
        for row in (
            Payment.objects.filter(
                group__in=groups,
                kind=Payment.Kind.GROUP_BUYOUT,
                status__in=[Payment.Status.PENDING, Payment.Status.SUCCESSFUL],
            )
            .values("group_id", "payer_id")
            .annotate(total=Coalesce(Sum("seats"), 0))
        ):
            buyouts_by_group.setdefault(row["group_id"], {})[row["payer_id"]] = row["total"]
        serializer = GroupSerializer(
            groups,
            many=True,
            context={"request": request, "my_group_ids": my_group_ids, "buyouts_by_group": buyouts_by_group},
        )
        return Response(serializer.data)

    def post(self, request):
        serializer = GroupCreateSerializer(data=request.data, context={"request": request})
        serializer.is_valid(raise_exception=True)
        with transaction.atomic():
            group = serializer.save()
            _cover_seats(group, request.user, serializer.requested_seats, request.data.get("currency"))
            # A creator who pays for every seat fills the keke on creation.
            dispatch_group(group)
        return Response(GroupSerializer(group, context={"request": request}).data, status=status.HTTP_201_CREATED)


class GroupJoinSerializer(serializers.Serializer):
    """Request body for joining a group with an explicitly chosen seat count."""

    #: Seats the joiner is claiming, including their own (1..remaining). This
    #: count must come from an explicit seat picker in the UI — never inferred
    #: silently — so extra seats are only ever covered by choice.
    seats = serializers.IntegerField(default=1, min_value=1, write_only=True)
    #: Accepted for client compatibility; the server prices the seats itself.
    currency = serializers.CharField(required=False, allow_blank=True, write_only=True)


class GroupJoinView(APIView):
    """POST /api/v1/groups/{id}/join/ - join a group as a student.

    The joiner claims exactly the seats they explicitly chose (defaulting to
    just their own). Extra seats are recorded like a buyout so the group's
    remaining count drops by the full amount. The frontend must prompt for
    this count — it must never be inferred from another member's choice.
    """

    permission_classes = [IsStudent]

    def post(self, request, group_id):
        with transaction.atomic():
            try:
                group = Group.objects.select_for_update().get(pk=group_id)
            except Group.DoesNotExist:
                return Response(
                    {"error": {"code": "NOT_FOUND", "message": "Group not found."}}, status=status.HTTP_404_NOT_FOUND
                )

            if group.members.filter(user=request.user).exists():
                return Response(
                    {"error": {"code": "INVALID", "message": "You already joined this group."}},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            if not group.joinable:
                return Response(
                    {"error": {"code": "INVALID", "message": "This group is already at capacity."}},
                    status=status.HTTP_400_BAD_REQUEST,
                )

            # The joiner claims exactly the seats they explicitly chose
            # (defaulting to just their own). Extra seats are a seat
            # commitment recorded like a buyout, so the group's remaining
            # count drops by the full amount and can never overflow capacity.
            body = GroupJoinSerializer(data=request.data)
            body.is_valid(raise_exception=True)
            seats = body.validated_data["seats"]
            remaining = group.remaining_seats
            if seats > remaining:
                return Response(
                    {
                        "error": {
                            "code": "INVALID",
                            "message": f"Choose between 1 and {remaining} seat(s); this group has {remaining} empty.",
                        }
                    },
                    status=status.HTTP_400_BAD_REQUEST,
                )

            GroupMember.objects.create(group=group, user=request.user)
            _cover_seats(group, request.user, seats, body.validated_data.get("currency"))
            group.refresh_status()
            # Filling the last seat turns the group into a ride request at once,
            # so the driver queue sees it without waiting on the student's client.
            dispatch_group(group)

        return Response(GroupSerializer(group, context={"request": request}).data)


class GroupLeaveView(APIView):
    """POST /api/v1/groups/{id}/leave/ - leave an uncommitted group."""

    permission_classes = [IsStudent]

    def post(self, request, group_id):
        with transaction.atomic():
            try:
                group = Group.objects.select_for_update().get(pk=group_id)
            except Group.DoesNotExist:
                return Response(
                    {"error": {"code": "NOT_FOUND", "message": "Group not found."}}, status=status.HTTP_404_NOT_FOUND
                )

            if group.trip_set.filter(
                status__in=[Trip.Status.ACCEPTED, Trip.Status.IN_PROGRESS, Trip.Status.COMPLETED]
            ).exists():
                return Response(
                    {"error": {"code": "INVALID", "message": "You cannot leave a group with a committed trip."}},
                    status=status.HTTP_400_BAD_REQUEST,
                )

            membership = group.members.filter(user=request.user).first()
            if membership is None:
                return Response(
                    {"error": {"code": "INVALID", "message": "You are not a member of this group."}},
                    status=status.HTTP_400_BAD_REQUEST,
                )

            # Seats this member was covering leave with them. Without this,
            # a leaver's GROUP_BUYOUT rows would keep counting as filled
            # seats forever: ghost seats nobody owns and nobody can free,
            # since only members can buy out or leave.
            group.payments.filter(
                payer=request.user,
                kind=Payment.Kind.GROUP_BUYOUT,
                status__in=[Payment.Status.PENDING, Payment.Status.SUCCESSFUL],
            ).delete()

            membership.delete()
            if not group.members.exists():
                group.delete()
                return Response(status=status.HTTP_204_NO_CONTENT)

            group.refresh_status()
            # A trip that is still searching must stop being dispatched once the
            # group is no longer full (4/4 or bought out).
            if not group.is_dispatchable:
                group.trip_set.filter(status=Trip.Status.PENDING).update(
                    status=Trip.Status.CANCELLED, updated_at=timezone.now()
                )
            return Response(GroupSerializer(group, context={"request": request}).data)


class GroupCancelView(APIView):
    """POST /api/v1/groups/{id}/cancel/ - creator cancels an uncommitted group."""

    permission_classes = [IsStudent]

    def post(self, request, group_id):
        with transaction.atomic():
            try:
                group = Group.objects.select_for_update().get(pk=group_id)
            except Group.DoesNotExist:
                return Response(
                    {"error": {"code": "NOT_FOUND", "message": "Group not found."}}, status=status.HTTP_404_NOT_FOUND
                )

            if group.created_by_id != request.user.id:
                return Response(
                    {
                        "error": {
                            "code": "PERMISSION_DENIED",
                            "message": "Only the group creator can cancel this request. If you joined this group, use Leave Group instead.",
                        }
                    },
                    status=status.HTTP_403_FORBIDDEN,
                )

            if group.trip_set.filter(
                status__in=[Trip.Status.ACCEPTED, Trip.Status.IN_PROGRESS, Trip.Status.COMPLETED]
            ).exists():
                return Response(
                    {"error": {"code": "INVALID", "message": "A group with a committed trip cannot be cancelled."}},
                    status=status.HTTP_400_BAD_REQUEST,
                )

            group.trip_set.filter(status=Trip.Status.PENDING).update(status=Trip.Status.CANCELLED)
            group.delete()

        return Response(status=status.HTTP_204_NO_CONTENT)


class GroupBuyoutView(APIView):
    """POST /api/v1/groups/{id}/buyout/ - take empty seats at the server's price.

    A student may buy any number of the group's empty seats (1..remaining).
    Buying every remaining seat fills the keke and makes it dispatchable; buying
    fewer leaves those seats open for other passengers.

    One payment covers the whole share: the student's own seat (charged once)
    plus the empty seats they are filling.

    Retries are idempotent: pass the same ``idempotency_key`` the client
    generated for the tap and a duplicate delivery returns the original
    payment (200) instead of recording the seats twice. Without a key each
    POST is a new commitment, so rapid double-taps must carry the same key.
    """

    permission_classes = [IsStudent]

    def post(self, request, group_id):
        with transaction.atomic():
            try:
                group = Group.objects.select_for_update().get(pk=group_id)
            except Group.DoesNotExist:
                return Response(
                    {"error": {"code": "NOT_FOUND", "message": "Group not found."}}, status=status.HTTP_404_NOT_FOUND
                )

            if not group.members.filter(user=request.user).exists():
                return Response(
                    {"error": {"code": "INVALID", "message": "You must be a group member to buy out remaining seats."}},
                    status=status.HTTP_400_BAD_REQUEST,
                )

            if group.trip_set.filter(
                status__in=[Trip.Status.ACCEPTED, Trip.Status.IN_PROGRESS, Trip.Status.COMPLETED]
            ).exists():
                return Response(
                    {"error": {"code": "INVALID", "message": "A group with a committed trip cannot be bought out."}},
                    status=status.HTTP_400_BAD_REQUEST,
                )

            from apps.payments.views import PaymentSerializer

            # Idempotent retry: the same tap delivered twice (double-tap,
            # retry after a dropped response) must not record the seats
            # twice. Look this up before the capacity checks so a retry that
            # arrives after the group filled still resolves to the original
            # payment instead of an "already taken" error.
            idempotency_key = str(request.data.get("idempotency_key") or "").strip()
            if idempotency_key:
                existing = Payment.objects.filter(
                    payer=request.user,
                    idempotency_key=idempotency_key,
                    group=group,
                    kind=Payment.Kind.GROUP_BUYOUT,
                ).first()
                if existing is not None:
                    return Response(PaymentSerializer(existing).data, status=status.HTTP_200_OK)

            remaining = group.capacity - group.seats_filled
            if remaining <= 0:
                return Response(
                    {"error": {"code": "INVALID", "message": "This group already has all of its seats taken."}},
                    status=status.HTTP_400_BAD_REQUEST,
                )

            # A buyout is billed as one consolidated amount covering the
            # student's own seat plus every empty seat they are filling. The own
            # seat is charged only on the student's first buyout in this group,
            # so topping up later never bills it twice.
            own_seat_pending = not group.payments.filter(
                payer=request.user,
                kind=Payment.Kind.GROUP_BUYOUT,
                status__in=[Payment.Status.PENDING, Payment.Status.SUCCESSFUL],
            ).exists()

            try:
                seats = int(request.data.get("seats", 0))
            except (TypeError, ValueError):
                return Response(
                    {"error": {"code": "INVALID", "message": "seats is required."}},
                    status=status.HTTP_400_BAD_REQUEST,
                )

            if seats < 1 or seats > remaining:
                return Response(
                    {
                        "error": {
                            "code": "INVALID",
                            "message": f"Buy between 1 and {remaining} seat(s); this group has {remaining} empty.",
                        }
                    },
                    status=status.HTTP_400_BAD_REQUEST,
                )

            # Priced from the coordinates stored on the group, so a client
            # cannot underpay by sending a smaller amount. ``seats`` stays the
            # number of empty seats covered (used for dispatch accounting), while
            # the amount also includes the student's own seat when it is due.
            charge_seats = seats + (1 if own_seat_pending else 0)
            amount = total_fare(group.fare_per_seat, charge_seats)

            try:
                with transaction.atomic():
                    payment = Payment.objects.create(
                        group=group,
                        payer=request.user,
                        amount=amount,
                        currency=request.data.get("currency", "NGN"),
                        seats=seats,
                        kind=Payment.Kind.GROUP_BUYOUT,
                        # Settled on declaration: there is no provider to confirm against.
                        status=Payment.Status.SUCCESSFUL,
                        confirmed_at=timezone.now(),
                        idempotency_key=idempotency_key,
                    )
            except IntegrityError:
                # Lost the race with an identical retry delivering at the same
                # moment (unique payer+key backstop): return the winner instead
                # of a second commitment. The nested atomic above confines the
                # rollback to a savepoint so the outer transaction survives.
                existing = Payment.objects.filter(
                    payer=request.user,
                    idempotency_key=idempotency_key,
                    group=group,
                    kind=Payment.Kind.GROUP_BUYOUT,
                ).first()
                if existing is None:
                    raise
                return Response(PaymentSerializer(existing).data, status=status.HTTP_200_OK)
            group.refresh_status()
            # A buyout that covers every remaining seat fills the keke and
            # becomes a ride request for the driver queue right away.
            dispatch_group(group)

        return Response(PaymentSerializer(payment).data, status=status.HTTP_201_CREATED)


class StudentOnlyPingView(APIView):
    """Backwards-compatible student-only endpoint for role checks."""

    permission_classes = [IsStudent]

    def get(self, request):
        return Response({"message": "Student-only endpoint works.", "role": request.user.role})
