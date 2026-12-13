from django.db import models


class PulledOrder(models.Model):
    """Cached snapshot of an order pulled from the E-Commerce Storefront API."""

    STATUS_CHOICES = [
        ("pending_payment", "Pending Payment"),
        ("paid", "Paid"),
        ("fulfilled", "Fulfilled"),
        ("cancelled", "Cancelled"),
        ("refunded", "Refunded"),
    ]

    external_id = models.UUIDField(unique=True, db_index=True)
    order_number = models.CharField(max_length=64, db_index=True)
    customer_id = models.UUIDField(null=True, blank=True)
    customer_name = models.CharField(max_length=200, blank=True, default="")
    customer_email = models.EmailField(blank=True, default="", db_index=True)
    status = models.CharField(max_length=32, choices=STATUS_CHOICES, db_index=True)
    promo_code = models.CharField(max_length=64, blank=True, default="", db_index=True)
    subtotal = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    discount_amount = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    tax_amount = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    shipping_amount = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    total_amount = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    currency = models.CharField(max_length=10, default="USD")
    item_count = models.PositiveIntegerField(default=0)
    units_count = models.PositiveIntegerField(default=0)
    payment_method = models.CharField(max_length=32, blank=True, default="")
    payment_last4 = models.CharField(max_length=8, blank=True, default="")
    payment_ref = models.CharField(max_length=128, blank=True, default="")
    payment_status = models.CharField(max_length=32, blank=True, default="")
    shipping_address = models.JSONField(default=dict, blank=True)
    items = models.JSONField(default=list, blank=True)
    reservation_expires_at = models.DateTimeField(null=True, blank=True)
    order_created_at = models.DateTimeField(db_index=True)
    order_updated_at = models.DateTimeField(null=True, blank=True)
    pulled_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-order_created_at"]
        indexes = [
            models.Index(fields=["status", "order_created_at"]),
        ]

    def __str__(self) -> str:
        return f"{self.order_number} ({self.status}) - ${self.total_amount}"


class SystemSnapshot(models.Model):
    """Persisted point-in-time system health report across Storefront, Inventory, and Reporting."""

    captured_at = models.DateTimeField(auto_now_add=True, db_index=True)
    overall_status = models.CharField(max_length=32, default="healthy")
    ecommerce_status = models.CharField(max_length=32, default="unknown")
    ecommerce_latency_ms = models.IntegerField(default=0)
    inventory_status = models.CharField(max_length=32, default="unknown")
    inventory_latency_ms = models.IntegerField(default=0)
    alerts_count = models.PositiveIntegerField(default=0)
    critical_alerts_count = models.PositiveIntegerField(default=0)
    payload = models.JSONField(default=dict)

    class Meta:
        ordering = ["-captured_at"]

    def __str__(self) -> str:
        return f"SystemSnapshot({self.overall_status} @ {self.captured_at:%Y-%m-%d %H:%M:%S})"


class ReportRun(models.Model):
    """Audit log of report generations and order pull runs."""

    TYPE_CHOICES = [
        ("sales", "Sales Report"),
        ("orders", "Orders Pull / Report"),
        ("system", "System Report"),
    ]

    report_type = models.CharField(max_length=24, choices=TYPE_CHOICES, db_index=True)
    triggered_by = models.CharField(max_length=150, default="system")
    filters = models.JSONField(default=dict, blank=True)
    summary = models.JSONField(default=dict, blank=True)
    record_count = models.PositiveIntegerField(default=0)
    status = models.CharField(max_length=24, default="success")
    error_message = models.TextField(blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self) -> str:
        return f"{self.report_type} ({self.status}) by {self.triggered_by}"
