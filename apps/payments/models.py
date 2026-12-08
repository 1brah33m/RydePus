from django.conf import settings
from django.db import models

from apps.trips.models import Trip


class Payment(models.Model):
    """A payment record for a completed trip or a group buyout.

    Rides are paid by hand: the student hands over cash or transfers directly
    to the driver. There is no provider to query and no driver verification
    step, so a student's declaration settles the payment immediately and the
    record is created ``SUCCESSFUL``.

    ``PENDING`` and ``FAILED`` remain valid states for records written before
    this flow, and for a future provider-backed reconciliation.
    """

    class Kind(models.TextChoices):
        TRIP = "TRIP", "Trip"
        GROUP_BUYOUT = "GROUP_BUYOUT", "Group buyout"

    class Status(models.TextChoices):
        PENDING = "PENDING", "Pending"
        SUCCESSFUL = "SUCCESSFUL", "Successful"
        FAILED = "FAILED", "Failed"

    class Method(models.TextChoices):
        CASH = "CASH", "Cash"
        BANK_TRANSFER = "BANK_TRANSFER", "Bank transfer"

    trip = models.ForeignKey(Trip, on_delete=models.CASCADE, null=True, blank=True, related_name="payments")
    group = models.ForeignKey(
        "groups.Group",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="payments",
    )
    payer = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="payments_made")
    amount = models.DecimalField(max_digits=10, decimal_places=2)
    currency = models.CharField(max_length=10, default="NGN")
    seats = models.PositiveIntegerField(default=1)
    kind = models.CharField(max_length=20, choices=Kind.choices, default=Kind.TRIP)
    method = models.CharField(max_length=20, choices=Method.choices, default=Method.CASH)
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.SUCCESSFUL)
    # When the money was recorded as settled. Kept for the audit trail; the
    # student declaring the payment sets this, not a driver.
    confirmed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="payments_confirmed",
    )
    confirmed_at = models.DateTimeField(null=True, blank=True)
    # Reconciliation trail. These stay empty for hand-delivered cash and bank
    # transfers, which have no provider to settle against. Kept because a
    # provider integration may be wired up later.
    idempotency_key = models.CharField(max_length=255, blank=True, default="")
    provider_reference = models.CharField(max_length=255, blank=True, default="")
    settlement_reference = models.CharField(max_length=255, blank=True, default="")
    provider_event = models.CharField(max_length=80, blank=True, default="")
    reconciled_at = models.DateTimeField(null=True, blank=True)
    refunded_amount = models.DecimalField(max_digits=10, decimal_places=2, default=0)
    refunded_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    @property
    def awaiting_confirmation(self):
        """Always False: nothing waits on a driver to confirm a payment.

        Kept so the API shape does not break existing clients.
        """
        return False

    class Meta:
        ordering = ("-created_at",)
        constraints = [
            models.CheckConstraint(
                condition=(
                    models.Q(trip__isnull=False, group__isnull=True) | models.Q(trip__isnull=True, group__isnull=False)
                ),
                name="payment_has_one_target",
            ),
            models.UniqueConstraint(
                condition=~models.Q(idempotency_key=""),
                fields=("payer", "idempotency_key"),
                name="payment_unique_payer_idempotency_key",
            ),
            # One active fare payment per rider per trip. The check-then-insert
            # in the create endpoint cannot serialize concurrent requests, so
            # this partial index is the race backstop: exactly one of two
            # simultaneous POSTs commits, the loser gets IntegrityError and is
            # reconciled to the winner (200 identical / 409 conflicting).
            # FAILED is intentionally excluded so a genuinely failed payment
            # never blocks a legitimate retry. GROUP_BUYOUT rows are excluded:
            # top-ups are legitimate and carry their own idempotency keys.
            models.UniqueConstraint(
                condition=models.Q(kind="TRIP", status__in=["PENDING", "SUCCESSFUL"]),
                fields=("trip", "payer"),
                name="payment_unique_active_trip_payment",
            ),
            models.CheckConstraint(condition=models.Q(amount__gt=0), name="payment_amount_positive"),
            models.CheckConstraint(condition=models.Q(seats__gte=1), name="payment_seats_positive"),
            models.CheckConstraint(
                condition=models.Q(refunded_amount__gte=0, refunded_amount__lte=models.F("amount")),
                name="payment_refunded_amount_bounded",
            ),
        ]
        indexes = [
            models.Index(fields=("status", "provider_reference"), name="pay_status_provref_idx"),
            models.Index(fields=("payer", "-created_at"), name="pay_payer_created_idx"),
            models.Index(fields=("group", "kind", "status"), name="pay_group_kind_status_idx"),
        ]

    def __str__(self) -> str:
        return f"Payment {self.id} - {self.amount} {self.currency} ({self.method})"


class Refund(models.Model):
    """A single refund against a successful payment."""

    class Status(models.TextChoices):
        PENDING = "PENDING", "Pending"
        SUCCESSFUL = "SUCCESSFUL", "Successful"
        FAILED = "FAILED", "Failed"

    payment = models.ForeignKey(Payment, on_delete=models.CASCADE, related_name="refunds")
    initiated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, related_name="initiated_refunds"
    )
    amount = models.DecimalField(max_digits=10, decimal_places=2)
    reason = models.CharField(max_length=255, blank=True, default="")
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.PENDING)
    provider_reference = models.CharField(max_length=255, blank=True, default="")
    failure_reason = models.CharField(max_length=500, blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ("-created_at",)
        constraints = [
            models.CheckConstraint(condition=models.Q(amount__gt=0), name="refund_amount_positive"),
        ]

    def __str__(self) -> str:
        return f"Refund {self.id} for payment {self.payment_id} - {self.amount}"
