"""Core reporting engine: Order Pull, Sales Reports, System Reports, and CSV export."""

from __future__ import annotations

import csv
import io
import platform
import sys
import time
from collections import defaultdict
from datetime import datetime, timedelta
from datetime import timezone as dt_tz
from decimal import Decimal
from typing import Any

from django.db import connection
from django.db.models import Q
from django.utils import timezone
from django.utils.dateparse import parse_date, parse_datetime

from reports.models import PulledOrder, ReportRun, SystemSnapshot
from reports.services.upstream import (
    EcommerceAPIClient,
    InventoryAPIClient,
    UpstreamError,
    ecommerce_client as default_ecom_client,
    inventory_client as default_inv_client,
)

SERVICE_STARTED_AT = timezone.now()


def _safe_csv_cell(value: Any) -> str:
    """Neutralize spreadsheet formula injection characters (=, +, -, @, tab, CR)."""
    s = "" if value is None else str(value)
    if s and s[0] in ("=", "+", "-", "@", "\t", "\r"):
        return "'" + s
    return s


def _to_decimal(val: Any) -> Decimal:
    try:
        return Decimal(str(val or 0)).quantize(Decimal("0.01"))
    except Exception:
        return Decimal("0.00")


def _parse_iso_dt(raw: Any) -> datetime | None:
    if not raw:
        return None
    if isinstance(raw, datetime):
        return raw if timezone.is_aware(raw) else timezone.make_aware(raw, dt_tz.utc)
    dt = parse_datetime(str(raw))
    if dt is not None:
        return dt if timezone.is_aware(dt) else timezone.make_aware(dt, dt_tz.utc)
    return None


def _parse_date_bounds(
    from_str: str = "",
    to_str: str = "",
    period: str = "",
) -> tuple[datetime | None, datetime | None]:
    now = timezone.now()
    start_dt: datetime | None = None
    end_dt: datetime | None = None

    if period in ("7d", "30d", "90d") and not from_str:
        days = int(period[:-1])
        start_dt = (now - timedelta(days=days)).replace(hour=0, minute=0, second=0, microsecond=0)

    if from_str:
        d = parse_date(from_str.strip())
        if d:
            start_dt = datetime(d.year, d.month, d.day, 0, 0, 0, tzinfo=dt_tz.utc)
        else:
            start_dt = _parse_iso_dt(from_str)

    if to_str:
        d = parse_date(to_str.strip())
        if d:
            end_dt = datetime(d.year, d.month, d.day, 23, 59, 59, 999999, tzinfo=dt_tz.utc)
        else:
            end_dt = _parse_iso_dt(to_str)

    return start_dt, end_dt


def sync_orders_from_ecommerce(
    triggered_by: str = "system",
    ecom_client: EcommerceAPIClient | None = None,
) -> dict[str, Any]:
    """Pulls live orders (with items, customer, payment & shipping) from E-Commerce API into Django DB."""
    client = ecom_client or default_ecom_client
    try:
        raw_orders = client.fetch_all_orders()
    except UpstreamError as exc:
        ReportRun.objects.create(
            report_type="orders",
            triggered_by=triggered_by,
            filters={"action": "sync"},
            status="error",
            error_message=str(exc),
        )
        return {
            "upstream_ok": False,
            "error": str(exc),
            "pulled": 0,
            "created": 0,
            "updated": 0,
            "synced_at": timezone.now().isoformat(),
        }

    created_count = 0
    updated_count = 0
    for row in raw_orders:
        ext_id = row.get("id")
        if not ext_id:
            continue
        items = row.get("items") or []
        units_count = int(row.get("units_count") or sum(int(i.get("quantity", 0)) for i in items))
        item_count = int(row.get("item_count") or len(items))
        order_created = _parse_iso_dt(row.get("created_at")) or timezone.now()
        order_updated = _parse_iso_dt(row.get("updated_at")) or order_created
        res_expires = _parse_iso_dt(row.get("reservation_expires_at"))

        defaults = {
            "order_number": row.get("order_number", ""),
            "customer_id": row.get("user_id") or None,
            "customer_name": row.get("customer_name", ""),
            "customer_email": row.get("customer_email", ""),
            "status": row.get("status", "pending_payment"),
            "promo_code": row.get("promo_code", "") or "",
            "subtotal": _to_decimal(row.get("subtotal")),
            "discount_amount": _to_decimal(row.get("discount_amount")),
            "tax_amount": _to_decimal(row.get("tax_amount")),
            "shipping_amount": _to_decimal(row.get("shipping_amount")),
            "total_amount": _to_decimal(row.get("total_amount")),
            "currency": row.get("currency", "USD") or "USD",
            "item_count": item_count,
            "units_count": units_count,
            "payment_method": row.get("payment_method", "") or "",
            "payment_last4": row.get("payment_last4", "") or "",
            "payment_ref": row.get("payment_ref", "") or "",
            "payment_status": row.get("payment_status", "") or "",
            "shipping_address": row.get("shipping_address") or {},
            "items": items,
            "reservation_expires_at": res_expires,
            "order_created_at": order_created,
            "order_updated_at": order_updated,
        }
        _, created = PulledOrder.objects.update_or_create(external_id=ext_id, defaults=defaults)
        if created:
            created_count += 1
        else:
            updated_count += 1

    result = {
        "upstream_ok": True,
        "error": "",
        "pulled": len(raw_orders),
        "created": created_count,
        "updated": updated_count,
        "synced_at": timezone.now().isoformat(),
    }
    ReportRun.objects.create(
        report_type="orders",
        triggered_by=triggered_by,
        filters={"action": "sync"},
        summary=result,
        record_count=len(raw_orders),
        status="success",
    )
    return result


def query_orders_report(
    *,
    q: str = "",
    status: str = "",
    promo_code: str = "",
    from_str: str = "",
    to_str: str = "",
    limit: int = 100,
    offset: int = 0,
    auto_sync: bool = False,
    triggered_by: str = "system",
    ecom_client: EcommerceAPIClient | None = None,
) -> dict[str, Any]:
    """Queries pulled orders with filters, summary KPIs, and optional live sync."""
    sync_info: dict[str, Any] | None = None
    if auto_sync or not PulledOrder.objects.exists():
        sync_info = sync_orders_from_ecommerce(triggered_by=triggered_by, ecom_client=ecom_client)

    start_dt, end_dt = _parse_date_bounds(from_str, to_str)
    qs = PulledOrder.objects.all()
    if status:
        qs = qs.filter(status=status)
    if promo_code:
        qs = qs.filter(promo_code__iexact=promo_code.strip())
    if start_dt:
        qs = qs.filter(order_created_at__gte=start_dt)
    if end_dt:
        qs = qs.filter(order_created_at__lte=end_dt)

    search = q.strip()
    if search:
        qs = qs.filter(
            Q(order_number__icontains=search)
            | Q(customer_name__icontains=search)
            | Q(customer_email__icontains=search)
            | Q(promo_code__icontains=search)
            | Q(payment_ref__icontains=search)
        )

    all_matching = list(qs.order_by("-order_created_at"))
    total_count = len(all_matching)

    status_counts = {
        "pending_payment": 0,
        "paid": 0,
        "fulfilled": 0,
        "cancelled": 0,
        "refunded": 0,
    }
    gross_revenue = Decimal("0.00")
    net_revenue = Decimal("0.00")
    total_discounts = Decimal("0.00")
    total_tax = Decimal("0.00")
    total_shipping = Decimal("0.00")
    total_units = 0
    paid_like_count = 0

    for o in all_matching:
        status_counts[o.status] = status_counts.get(o.status, 0) + 1
        total_units += o.units_count
        if o.status in ("paid", "fulfilled"):
            paid_like_count += 1
            gross_revenue += o.total_amount
            net_revenue += max(Decimal("0.00"), o.subtotal - o.discount_amount)
            total_discounts += o.discount_amount
            total_tax += o.tax_amount
            total_shipping += o.shipping_amount

    avg_order_value = (gross_revenue / paid_like_count) if paid_like_count > 0 else Decimal("0.00")

    limit = max(1, min(int(limit or 100), 500))
    offset = max(0, int(offset or 0))
    page_rows = all_matching[offset : offset + limit]

    serialized = [
        {
            "id": str(o.external_id),
            "order_number": o.order_number,
            "customer_name": o.customer_name,
            "customer_email": o.customer_email,
            "status": o.status,
            "promo_code": o.promo_code,
            "subtotal": float(o.subtotal),
            "discount_amount": float(o.discount_amount),
            "tax_amount": float(o.tax_amount),
            "shipping_amount": float(o.shipping_amount),
            "total_amount": float(o.total_amount),
            "currency": o.currency,
            "item_count": o.item_count,
            "units_count": o.units_count,
            "payment_method": o.payment_method,
            "payment_last4": o.payment_last4,
            "payment_ref": o.payment_ref,
            "payment_status": o.payment_status,
            "shipping_address": o.shipping_address,
            "items": o.items,
            "reservation_expires_at": o.reservation_expires_at.isoformat() if o.reservation_expires_at else None,
            "created_at": o.order_created_at.isoformat(),
            "pulled_at": o.pulled_at.isoformat(),
        }
        for o in page_rows
    ]

    last_pull = PulledOrder.objects.order_by("-pulled_at").values_list("pulled_at", flat=True).first()

    return {
        "generated_at": timezone.now().isoformat(),
        "last_pulled_at": last_pull.isoformat() if last_pull else None,
        "sync": sync_info,
        "filters": {
            "q": search,
            "status": status,
            "promo_code": promo_code,
            "from": from_str,
            "to": to_str,
        },
        "summary": {
            "matching_orders": total_count,
            "paid_or_fulfilled_orders": paid_like_count,
            "gross_revenue": float(gross_revenue.quantize(Decimal("0.01"))),
            "net_revenue": float(net_revenue.quantize(Decimal("0.01"))),
            "total_discounts": float(total_discounts.quantize(Decimal("0.01"))),
            "total_tax": float(total_tax.quantize(Decimal("0.01"))),
            "total_shipping": float(total_shipping.quantize(Decimal("0.01"))),
            "avg_order_value": float(avg_order_value.quantize(Decimal("0.01"))),
            "total_units": total_units,
            "status_counts": status_counts,
        },
        "total_count": total_count,
        "limit": limit,
        "offset": offset,
        "items": serialized,
    }


def build_sales_report(
    *,
    from_str: str = "",
    to_str: str = "",
    period: str = "30d",
    category: str = "",
    auto_sync: bool = False,
    record_run: bool = False,
    triggered_by: str = "system",
    ecom_client: EcommerceAPIClient | None = None,
) -> dict[str, Any]:
    """Builds a comprehensive Sales Report from pulled orders."""
    sync_info: dict[str, Any] | None = None
    if auto_sync or not PulledOrder.objects.exists():
        sync_info = sync_orders_from_ecommerce(triggered_by=triggered_by, ecom_client=ecom_client)

    start_dt, end_dt = _parse_date_bounds(from_str, to_str, period=period if period != "all" else "")
    qs = PulledOrder.objects.all()
    if start_dt:
        qs = qs.filter(order_created_at__gte=start_dt)
    if end_dt:
        qs = qs.filter(order_created_at__lte=end_dt)

    orders = list(qs.order_by("order_created_at"))
    category_filter = category.strip().lower()

    total_orders = 0
    fulfilled_orders = 0
    paid_orders = 0
    pending_orders = 0
    cancelled_orders = 0
    refunded_orders = 0

    gross_revenue = Decimal("0.00")
    net_revenue = Decimal("0.00")
    total_discounts = Decimal("0.00")
    total_tax = Decimal("0.00")
    total_shipping = Decimal("0.00")
    refunded_amount = Decimal("0.00")
    total_units_sold = 0
    unique_customers: set[str] = set()

    by_day: dict[str, dict[str, Any]] = defaultdict(lambda: {"date": "", "orders": 0, "revenue": Decimal("0.00"), "units": 0})
    by_sku: dict[str, dict[str, Any]] = {}
    by_cat: dict[str, dict[str, Any]] = {}
    by_promo: dict[str, dict[str, Any]] = {}
    by_payment: dict[str, dict[str, Any]] = {}
    all_categories: set[str] = set()

    for o in orders:
        items = o.items or []
        for it in items:
            c = str(it.get("category") or "general").lower()
            all_categories.add(c)

        if category_filter:
            matched_items = [it for it in items if str(it.get("category") or "general").lower() == category_filter]
            if not matched_items:
                continue
        else:
            matched_items = items

        total_orders += 1
        if o.customer_email:
            unique_customers.add(o.customer_email.lower())
        elif o.customer_id:
            unique_customers.add(str(o.customer_id))

        if o.status == "fulfilled":
            fulfilled_orders += 1
        elif o.status == "paid":
            paid_orders += 1
        elif o.status == "pending_payment":
            pending_orders += 1
        elif o.status == "cancelled":
            cancelled_orders += 1
        elif o.status == "refunded":
            refunded_orders += 1
            refunded_amount += o.total_amount

        if o.status in ("paid", "fulfilled"):
            if category_filter:
                order_rev = sum((_to_decimal(it.get("line_total")) for it in matched_items), Decimal("0.00"))
                order_units = sum(int(it.get("quantity") or 0) for it in matched_items)
                gross_revenue += order_rev
                net_revenue += order_rev
            else:
                order_rev = o.total_amount
                order_units = o.units_count or sum(int(it.get("quantity") or 0) for it in matched_items)
                gross_revenue += o.total_amount
                net_revenue += max(Decimal("0.00"), o.subtotal - o.discount_amount)
                total_discounts += o.discount_amount
                total_tax += o.tax_amount
                total_shipping += o.shipping_amount

            total_units_sold += order_units

            day_key = o.order_created_at.strftime("%Y-%m-%d")
            day_bucket = by_day[day_key]
            day_bucket["date"] = day_key
            day_bucket["orders"] += 1
            day_bucket["revenue"] += order_rev
            day_bucket["units"] += order_units

            if o.promo_code:
                pb = by_promo.setdefault(
                    o.promo_code,
                    {"promo_code": o.promo_code, "order_count": 0, "total_discount": Decimal("0.00"), "gross_revenue": Decimal("0.00")},
                )
                pb["order_count"] += 1
                pb["total_discount"] += o.discount_amount
                pb["gross_revenue"] += order_rev

            pm_key = o.payment_method or "unrecorded"
            pm = by_payment.setdefault(pm_key, {"method": pm_key, "count": 0, "total_amount": Decimal("0.00")})
            pm["count"] += 1
            pm["total_amount"] += order_rev

            seen_skus: set[str] = set()
            seen_cats: set[str] = set()
            for it in matched_items:
                sku = str(it.get("sku") or "UNKNOWN")
                title = str(it.get("title") or sku)
                cat = str(it.get("category") or "general").lower()
                qty = int(it.get("quantity") or 0)
                line_rev = _to_decimal(it.get("line_total"))

                sb = by_sku.setdefault(
                    sku,
                    {"sku": sku, "title": title, "category": cat, "units_sold": 0, "revenue": Decimal("0.00"), "order_count": 0},
                )
                sb["units_sold"] += qty
                sb["revenue"] += line_rev
                if sku not in seen_skus:
                    sb["order_count"] += 1
                    seen_skus.add(sku)

                cb = by_cat.setdefault(
                    cat,
                    {"category": cat, "units_sold": 0, "revenue": Decimal("0.00"), "order_count": 0},
                )
                cb["units_sold"] += qty
                cb["revenue"] += line_rev
                if cat not in seen_cats:
                    cb["order_count"] += 1
                    seen_cats.add(cat)

    completed_count = fulfilled_orders + paid_orders
    avg_order_value = (gross_revenue / completed_count) if completed_count > 0 else Decimal("0.00")
    conversion_rate = round((completed_count / total_orders) * 100, 1) if total_orders > 0 else 0.0

    daily_series = [
        {
            "date": d["date"],
            "orders": d["orders"],
            "revenue": float(d["revenue"].quantize(Decimal("0.01"))),
            "units": d["units"],
        }
        for _, d in sorted(by_day.items())
    ]
    max_day_rev = max((d["revenue"] for d in daily_series), default=1.0) or 1.0
    for d in daily_series:
        d["bar_pct"] = max(6, round((d["revenue"] / max_day_rev) * 100))

    top_products = sorted(by_sku.values(), key=lambda x: x["revenue"], reverse=True)[:12]
    max_prod_rev = float(top_products[0]["revenue"]) if top_products and top_products[0]["revenue"] > 0 else 1.0
    top_products_out = [
        {
            "sku": p["sku"],
            "title": p["title"],
            "category": p["category"],
            "units_sold": p["units_sold"],
            "order_count": p["order_count"],
            "revenue": float(p["revenue"].quantize(Decimal("0.01"))),
            "bar_pct": max(5, round((float(p["revenue"]) / max_prod_rev) * 100)),
        }
        for p in top_products
    ]

    categories_out = [
        {
            "category": c["category"],
            "units_sold": c["units_sold"],
            "order_count": c["order_count"],
            "revenue": float(c["revenue"].quantize(Decimal("0.01"))),
        }
        for c in sorted(by_cat.values(), key=lambda x: x["revenue"], reverse=True)
    ]

    promos_out = [
        {
            "promo_code": p["promo_code"],
            "order_count": p["order_count"],
            "total_discount": float(p["total_discount"].quantize(Decimal("0.01"))),
            "gross_revenue": float(p["gross_revenue"].quantize(Decimal("0.01"))),
        }
        for p in sorted(by_promo.values(), key=lambda x: x["gross_revenue"], reverse=True)
    ]

    payments_out = [
        {
            "method": p["method"],
            "count": p["count"],
            "total_amount": float(p["total_amount"].quantize(Decimal("0.01"))),
        }
        for p in sorted(by_payment.values(), key=lambda x: x["total_amount"], reverse=True)
    ]

    report = {
        "generated_at": timezone.now().isoformat(),
        "sync": sync_info,
        "filters": {
            "from": from_str,
            "to": to_str,
            "period": period,
            "category": category_filter,
        },
        "available_categories": sorted(all_categories),
        "total_orders": total_orders,
        "fulfilled_orders": fulfilled_orders,
        "paid_orders": paid_orders,
        "completed_orders": completed_count,
        "pending_orders": pending_orders,
        "cancelled_orders": cancelled_orders,
        "refunded_orders": refunded_orders,
        "gross_revenue": float(gross_revenue.quantize(Decimal("0.01"))),
        "net_revenue": float(net_revenue.quantize(Decimal("0.01"))),
        "total_discounts": float(total_discounts.quantize(Decimal("0.01"))),
        "total_tax": float(total_tax.quantize(Decimal("0.01"))),
        "total_shipping": float(total_shipping.quantize(Decimal("0.01"))),
        "refunded_amount": float(refunded_amount.quantize(Decimal("0.01"))),
        "avg_order_value": float(avg_order_value.quantize(Decimal("0.01"))),
        "total_units_sold": total_units_sold,
        "unique_customers": len(unique_customers),
        "conversion_rate": conversion_rate,
        "revenue_by_day": daily_series,
        "top_products": top_products_out,
        "by_category": categories_out,
        "by_promo": promos_out,
        "by_payment_method": payments_out,
    }

    if record_run:
        ReportRun.objects.create(
            report_type="sales",
            triggered_by=triggered_by,
            filters=report["filters"],
            summary={
                "total_orders": total_orders,
                "gross_revenue": report["gross_revenue"],
                "avg_order_value": report["avg_order_value"],
            },
            record_count=total_orders,
            status="success",
        )

    return report


def build_system_report(
    *,
    save_snapshot: bool = True,
    triggered_by: str = "system",
    ecom_client: EcommerceAPIClient | None = None,
    inv_client: InventoryAPIClient | None = None,
) -> dict[str, Any]:
    """Aggregates live system health, operational telemetry, and alerts across all 3 enterprise services."""
    ec = ecom_client or default_ecom_client
    ic = inv_client or default_inv_client
    now = timezone.now()

    # 1. Reporting DB & Django runtime health
    db_ok = True
    db_latency_ms = 0
    try:
        t0 = time.monotonic()
        with connection.cursor() as cur:
            cur.execute("SELECT 1")
        db_latency_ms = int((time.monotonic() - t0) * 1000)
    except Exception:
        db_ok = False

    # 2. E-Commerce API live ping + metrics
    ecom_ready, ecom_latency_ms, ecom_ready_payload = ec.ping_ready()
    ecom_metrics: dict[str, Any] = {}
    ecom_webhooks: list[dict[str, Any]] = []
    ecom_error = ""
    if ecom_ready:
        try:
            ecom_metrics = ec.fetch_system_metrics()
        except UpstreamError as exc:
            ecom_error = str(exc)
        try:
            ecom_webhooks = ec.fetch_webhook_events()[:10]
        except UpstreamError:
            ecom_webhooks = []
    else:
        ecom_error = str(ecom_ready_payload.get("error") or "Storefront API did not report ready")

    # 3. Inventory API live ping + reports
    inv_ready, inv_latency_ms, inv_ready_payload = ic.ping_ready()
    inv_system: dict[str, Any] = {}
    inv_valuation: dict[str, Any] = {"total_valuation": 0, "by_location": []}
    inv_low_stock: list[dict[str, Any]] = []
    inv_dead_stock: list[dict[str, Any]] = []
    inv_turnover: list[dict[str, Any]] = []
    inv_error = ""
    if inv_ready:
        try:
            inv_system = ic.fetch_system_report()
        except UpstreamError as exc:
            inv_error = str(exc)
        try:
            inv_valuation = ic.fetch_valuation()
        except UpstreamError:
            pass
        try:
            inv_low_stock = ic.fetch_low_stock()
        except UpstreamError:
            pass
        try:
            inv_dead_stock = ic.fetch_dead_stock()
        except UpstreamError:
            pass
        try:
            inv_turnover = ic.fetch_turnover()[:10]
        except UpstreamError:
            pass
    else:
        inv_error = str(inv_ready_payload.get("error") or "Inventory API did not report ready")

    # Add percentage bars for valuation chart
    by_loc = inv_valuation.get("by_location") or []
    max_loc_val = max((float(x.get("total_value", 0)) for x in by_loc), default=1.0) or 1.0
    for loc in by_loc:
        loc["bar_pct"] = max(4, round((float(loc.get("total_value", 0)) / max_loc_val) * 100))

    # 4. Compute unified actionable alerts
    alerts: list[dict[str, str]] = []
    if not db_ok:
        alerts.append({
            "severity": "critical",
            "code": "REPORTING_DB_DOWN",
            "title": "Reporting database unreachable",
            "detail": "Django could not execute health query against the reporting database.",
        })
    if not ecom_ready:
        alerts.append({
            "severity": "critical",
            "code": "ECOMMERCE_API_UNREACHABLE",
            "title": "E-Commerce Storefront API unreachable",
            "detail": ecom_error,
        })
    if not inv_ready:
        alerts.append({
            "severity": "critical",
            "code": "INVENTORY_API_UNREACHABLE",
            "title": "Inventory Management API unreachable",
            "detail": inv_error,
        })

    catalog = ecom_metrics.get("catalog") or {}
    pipeline = ecom_metrics.get("orders_pipeline") or {}
    wh_audit = ecom_metrics.get("webhooks_and_audit") or {}

    out_of_stock = int(catalog.get("out_of_stock_listings") or 0)
    if out_of_stock > 0:
        alerts.append({
            "severity": "warning",
            "code": "STOREFRONT_OUT_OF_STOCK",
            "title": f"{out_of_stock} published storefront listing(s) out of stock",
            "detail": "Restock via Purchase Orders in Inventory Control Plane or unpublish unavailable items.",
        })
    if len(inv_low_stock) > 0:
        alerts.append({
            "severity": "warning",
            "code": "INVENTORY_LOW_STOCK",
            "title": f"{len(inv_low_stock)} warehouse SKU(s) at or below reorder point",
            "detail": "Review Low Stock SKUs below and initiate supplier replenishment.",
        })
    pending_expired = int(pipeline.get("pending_expired") or 0)
    if pending_expired > 0:
        alerts.append({
            "severity": "warning",
            "code": "EXPIRED_PENDING_ORDERS",
            "title": f"{pending_expired} pending order(s) have expired stock reservations",
            "detail": "Cancel stale pending orders so customers receive clear order states.",
        })
    invalid_wh = int(wh_audit.get("invalid_signature_webhooks") or 0)
    if invalid_wh > 0:
        alerts.append({
            "severity": "warning",
            "code": "INVALID_WEBHOOK_SIGNATURES",
            "title": f"{invalid_wh} inbound webhook(s) failed HMAC verification",
            "detail": "Verify INVENTORY_WEBHOOK_SECRET matches the registered Inventory webhook secret.",
        })
    if len(inv_dead_stock) > 0:
        alerts.append({
            "severity": "info",
            "code": "DEAD_STOCK_DETECTED",
            "title": f"{len(inv_dead_stock)} warehouse SKU(s) had no outbound movement in 90+ days",
            "detail": "Consider creating a storefront promo code to move stagnant inventory.",
        })

    critical_count = sum(1 for a in alerts if a["severity"] == "critical")
    warning_count = sum(1 for a in alerts if a["severity"] == "warning")
    overall_status = "degraded" if critical_count > 0 else ("attention" if warning_count > 0 else "healthy")

    pulled_count = PulledOrder.objects.count()
    last_pull = PulledOrder.objects.order_by("-pulled_at").values_list("pulled_at", flat=True).first()

    report = {
        "generated_at": now.isoformat(),
        "overall_status": overall_status,
        "reporting_service": {
            "name": "django-reporting-service",
            "status": "healthy" if db_ok else "degraded",
            "uptime_seconds": int((now - SERVICE_STARTED_AT).total_seconds()),
            "python_version": platform.python_version(),
            "django_version": _django_version(),
            "database_engine": connection.vendor,
            "database_status": "up" if db_ok else "down",
            "database_latency_ms": db_latency_ms,
            "cached_orders_count": pulled_count,
            "last_order_pull_at": last_pull.isoformat() if last_pull else None,
            "snapshots_count": SystemSnapshot.objects.count(),
        },
        "ecommerce": {
            "status": "up" if ecom_ready else "unreachable",
            "latency_ms": ecom_latency_ms,
            "error": ecom_error,
            "ready_payload": ecom_ready_payload,
            "metrics": ecom_metrics,
            "recent_webhooks": ecom_webhooks,
        },
        "inventory": {
            "status": "up" if inv_ready else "unreachable",
            "latency_ms": inv_latency_ms,
            "error": inv_error,
            "ready_payload": inv_ready_payload,
            "system": inv_system,
            "valuation": inv_valuation,
            "low_stock": inv_low_stock,
            "dead_stock": inv_dead_stock,
            "turnover": inv_turnover,
        },
        "alerts": alerts,
        "alerts_summary": {
            "total": len(alerts),
            "critical": critical_count,
            "warning": warning_count,
            "info": len(alerts) - critical_count - warning_count,
        },
    }

    if save_snapshot:
        SystemSnapshot.objects.create(
            overall_status=overall_status,
            ecommerce_status="up" if ecom_ready else "unreachable",
            ecommerce_latency_ms=ecom_latency_ms,
            inventory_status="up" if inv_ready else "unreachable",
            inventory_latency_ms=inv_latency_ms,
            alerts_count=len(alerts),
            critical_alerts_count=critical_count,
            payload={
                "overall_status": overall_status,
                "alerts_summary": report["alerts_summary"],
                "ecommerce_orders_total": (ecom_metrics.get("orders_pipeline") or {}).get("total", 0),
                "inventory_valuation": inv_valuation.get("total_valuation", 0),
                "low_stock_count": len(inv_low_stock),
            },
        )
        ReportRun.objects.create(
            report_type="system",
            triggered_by=triggered_by,
            summary={
                "overall_status": overall_status,
                "ecommerce_status": report["ecommerce"]["status"],
                "inventory_status": report["inventory"]["status"],
                "alerts_count": len(alerts),
            },
            record_count=len(alerts),
            status="success",
        )

    return report


def _django_version() -> str:
    import django
    return django.get_version()


def sales_report_to_csv(report: dict[str, Any]) -> str:
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["section", "metric_or_sku", "label", "count_or_units", "amount_usd"])
    summary_rows = [
        ("summary", "total_orders", "Total Orders", report["total_orders"], ""),
        ("summary", "completed_orders", "Paid & Fulfilled Orders", report["completed_orders"], ""),
        ("summary", "pending_orders", "Pending Payment Orders", report["pending_orders"], ""),
        ("summary", "cancelled_orders", "Cancelled Orders", report["cancelled_orders"], ""),
        ("summary", "refunded_orders", "Refunded Orders", report["refunded_orders"], f"{report['refunded_amount']:.2f}"),
        ("summary", "gross_revenue", "Gross Revenue", "", f"{report['gross_revenue']:.2f}"),
        ("summary", "net_revenue", "Net Revenue (excl. tax/shipping)", "", f"{report['net_revenue']:.2f}"),
        ("summary", "total_discounts", "Promo Discounts", "", f"{report['total_discounts']:.2f}"),
        ("summary", "total_tax", "Tax Collected", "", f"{report['total_tax']:.2f}"),
        ("summary", "total_shipping", "Shipping Collected", "", f"{report['total_shipping']:.2f}"),
        ("summary", "avg_order_value", "Average Order Value", "", f"{report['avg_order_value']:.2f}"),
        ("summary", "total_units_sold", "Total Units Sold", report["total_units_sold"], ""),
    ]
    for r in summary_rows:
        w.writerow([_safe_csv_cell(x) for x in r])
    for p in report.get("top_products") or []:
        w.writerow([
            "top_product",
            _safe_csv_cell(p["sku"]),
            _safe_csv_cell(p["title"]),
            p["units_sold"],
            f"{p['revenue']:.2f}",
        ])
    for d in report.get("revenue_by_day") or []:
        w.writerow([
            "daily_revenue",
            _safe_csv_cell(d["date"]),
            f"{d['orders']} orders",
            d["units"],
            f"{d['revenue']:.2f}",
        ])
    return buf.getvalue()


def orders_report_to_csv(report: dict[str, Any]) -> str:
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow([
        "order_number",
        "created_at",
        "status",
        "customer_name",
        "customer_email",
        "item_count",
        "units_count",
        "promo_code",
        "subtotal",
        "discount_amount",
        "tax_amount",
        "shipping_amount",
        "total_amount",
        "currency",
        "payment_method",
        "payment_last4",
        "payment_ref",
        "skus",
    ])
    for o in report.get("items") or []:
        skus = "; ".join(f"{it.get('sku')}x{it.get('quantity')}" for it in (o.get("items") or []))
        w.writerow([
            _safe_csv_cell(o["order_number"]),
            _safe_csv_cell(o["created_at"]),
            _safe_csv_cell(o["status"]),
            _safe_csv_cell(o["customer_name"]),
            _safe_csv_cell(o["customer_email"]),
            o["item_count"],
            o["units_count"],
            _safe_csv_cell(o["promo_code"]),
            f"{o['subtotal']:.2f}",
            f"{o['discount_amount']:.2f}",
            f"{o['tax_amount']:.2f}",
            f"{o['shipping_amount']:.2f}",
            f"{o['total_amount']:.2f}",
            _safe_csv_cell(o["currency"]),
            _safe_csv_cell(o["payment_method"]),
            _safe_csv_cell(o["payment_last4"]),
            _safe_csv_cell(o["payment_ref"]),
            _safe_csv_cell(skus),
        ])
    return buf.getvalue()


def system_report_to_csv(report: dict[str, Any]) -> str:
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["subsystem", "metric", "value"])
    rs = report.get("reporting_service") or {}
    ec = report.get("ecommerce") or {}
    inv = report.get("inventory") or {}
    rows = [
        ("overall", "status", report.get("overall_status")),
        ("overall", "generated_at", report.get("generated_at")),
        ("reporting_service", "status", rs.get("status")),
        ("reporting_service", "database_status", rs.get("database_status")),
        ("reporting_service", "database_latency_ms", rs.get("database_latency_ms")),
        ("reporting_service", "cached_orders_count", rs.get("cached_orders_count")),
        ("ecommerce_api", "status", ec.get("status")),
        ("ecommerce_api", "latency_ms", ec.get("latency_ms")),
        ("ecommerce_api", "published_listings", (ec.get("metrics") or {}).get("catalog", {}).get("published_listings", "")),
        ("ecommerce_api", "out_of_stock_listings", (ec.get("metrics") or {}).get("catalog", {}).get("out_of_stock_listings", "")),
        ("ecommerce_api", "total_orders", (ec.get("metrics") or {}).get("orders_pipeline", {}).get("total", "")),
        ("inventory_api", "status", inv.get("status")),
        ("inventory_api", "latency_ms", inv.get("latency_ms")),
        ("inventory_api", "total_valuation", (inv.get("valuation") or {}).get("total_valuation", 0)),
        ("inventory_api", "low_stock_count", len(inv.get("low_stock") or [])),
        ("inventory_api", "dead_stock_count", len(inv.get("dead_stock") or [])),
    ]
    for sub, k, v in rows:
        w.writerow([_safe_csv_cell(sub), _safe_csv_cell(k), _safe_csv_cell(v)])
    for alert in report.get("alerts") or []:
        w.writerow(["alert_" + _safe_csv_cell(alert["severity"]), _safe_csv_cell(alert["code"]), _safe_csv_cell(alert["title"])])
    return buf.getvalue()
