from django.contrib import admin

from .models import PulledOrder, ReportRun, SystemSnapshot


@admin.register(PulledOrder)
class PulledOrderAdmin(admin.ModelAdmin):
    list_display = (
        "order_number",
        "customer_email",
        "status",
        "total_amount",
        "units_count",
        "promo_code",
        "order_created_at",
        "pulled_at",
    )
    list_filter = ("status", "promo_code", "payment_method")
    search_fields = ("order_number", "customer_name", "customer_email", "payment_ref")
    readonly_fields = ("external_id", "pulled_at")


@admin.register(SystemSnapshot)
class SystemSnapshotAdmin(admin.ModelAdmin):
    list_display = (
        "captured_at",
        "overall_status",
        "ecommerce_status",
        "ecommerce_latency_ms",
        "inventory_status",
        "inventory_latency_ms",
        "alerts_count",
        "critical_alerts_count",
    )
    list_filter = ("overall_status", "ecommerce_status", "inventory_status")
    readonly_fields = ("captured_at",)


@admin.register(ReportRun)
class ReportRunAdmin(admin.ModelAdmin):
    list_display = ("report_type", "triggered_by", "status", "record_count", "created_at")
    list_filter = ("report_type", "status")
    search_fields = ("triggered_by", "error_message")
    readonly_fields = ("created_at",)
