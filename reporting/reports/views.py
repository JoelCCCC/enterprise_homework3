"""Views for the Django Reporting Dashboard UI and JSON/CSV Reporting API."""

from __future__ import annotations

from django.contrib import messages
from django.contrib.auth import authenticate, login, logout
from django.contrib.auth.decorators import login_required
from django.db import connection
from django.http import HttpRequest, HttpResponse, JsonResponse
from django.shortcuts import redirect, render
from django.views.decorators.http import require_GET, require_POST

from reports.models import PulledOrder, ReportRun, SystemSnapshot
from reports.services.reporting import (
    build_sales_report,
    build_system_report,
    orders_report_to_csv,
    query_orders_report,
    sales_report_to_csv,
    sync_orders_from_ecommerce,
    system_report_to_csv,
)


def _actor_label(request: HttpRequest) -> str:
    if request.user.is_authenticated:
        return request.user.get_username()
    return "anonymous"


# ---------------------------------------------------------------------------
# Health Probes (unauthenticated for Docker / load balancers)
# ---------------------------------------------------------------------------

@require_GET
def health_live(request: HttpRequest) -> JsonResponse:
    return JsonResponse({"status": "alive", "service": "django-reporting-service"})


@require_GET
def health_ready(request: HttpRequest) -> JsonResponse:
    try:
        with connection.cursor() as cur:
            cur.execute("SELECT 1")
        return JsonResponse({"status": "ready", "db": "up", "service": "django-reporting-service"})
    except Exception as exc:
        return JsonResponse({"status": "not_ready", "db": "down", "detail": str(exc)}, status=503)


# ---------------------------------------------------------------------------
# Authentication Views
# ---------------------------------------------------------------------------

def login_view(request: HttpRequest) -> HttpResponse:
    if request.user.is_authenticated:
        return redirect("reports:dashboard")

    error = ""
    if request.method == "POST":
        username = request.POST.get("username", "").strip()
        password = request.POST.get("password", "")
        user = authenticate(request, username=username, password=password)
        if user is not None and user.is_active:
            login(request, user)
            next_url = request.POST.get("next") or request.GET.get("next") or "/"
            if not next_url.startswith("/"):
                next_url = "/"
            return redirect(next_url)
        error = "Invalid username or password. Verify your reporting staff credentials."

    return render(
        request,
        "reports/login.html",
        {"error": error, "next": request.GET.get("next", "/")},
    )


@require_POST
def logout_view(request: HttpRequest) -> HttpResponse:
    logout(request)
    messages.info(request, "Signed out of the Reporting Portal.")
    return redirect("reports:login")


# ---------------------------------------------------------------------------
# HTML Dashboard Views
# ---------------------------------------------------------------------------

@login_required
@require_GET
def dashboard_view(request: HttpRequest) -> HttpResponse:
    auto_sync = request.GET.get("sync") == "1"
    sales = build_sales_report(period="30d", auto_sync=auto_sync, triggered_by=_actor_label(request))
    system = build_system_report(save_snapshot=False, triggered_by=_actor_label(request))
    recent_orders = list(PulledOrder.objects.order_by("-order_created_at")[:6])
    recent_runs = list(ReportRun.objects.order_by("-created_at")[:8])
    return render(
        request,
        "reports/dashboard.html",
        {
            "active_nav": "dashboard",
            "sales": sales,
            "system": system,
            "recent_orders": recent_orders,
            "recent_runs": recent_runs,
        },
    )


@login_required
@require_GET
def sales_report_view(request: HttpRequest) -> HttpResponse:
    period = request.GET.get("period", "30d")
    from_str = request.GET.get("from", "")
    to_str = request.GET.get("to", "")
    category = request.GET.get("category", "")
    auto_sync = request.GET.get("sync") == "1"

    report = build_sales_report(
        from_str=from_str,
        to_str=to_str,
        period=period,
        category=category,
        auto_sync=auto_sync,
        record_run=auto_sync,
        triggered_by=_actor_label(request),
    )

    if request.GET.get("format") == "csv":
        resp = HttpResponse(sales_report_to_csv(report), content_type="text/csv; charset=utf-8")
        resp["Content-Disposition"] = 'attachment; filename="acme-sales-report.csv"'
        return resp
    if request.GET.get("format") == "json":
        return JsonResponse(report)

    return render(
        request,
        "reports/sales.html",
        {
            "active_nav": "sales",
            "report": report,
            "period": period,
            "from_str": from_str,
            "to_str": to_str,
            "category": category,
        },
    )


@login_required
def orders_report_view(request: HttpRequest) -> HttpResponse:
    if request.method == "POST" and request.POST.get("action") == "pull":
        sync_res = sync_orders_from_ecommerce(triggered_by=_actor_label(request))
        if sync_res["upstream_ok"]:
            messages.success(
                request,
                f"Pulled {sync_res['pulled']} order(s) from Storefront API ({sync_res['created']} new, {sync_res['updated']} updated).",
            )
        else:
            messages.error(request, f"Order pull failed: {sync_res['error']}")
        return redirect("reports:orders")

    q = request.GET.get("q", "")
    status = request.GET.get("status", "")
    promo_code = request.GET.get("promo_code", "")
    from_str = request.GET.get("from", "")
    to_str = request.GET.get("to", "")
    auto_sync = request.GET.get("sync") == "1"

    report = query_orders_report(
        q=q,
        status=status,
        promo_code=promo_code,
        from_str=from_str,
        to_str=to_str,
        limit=200,
        auto_sync=auto_sync,
        triggered_by=_actor_label(request),
    )

    if request.GET.get("format") == "csv":
        resp = HttpResponse(orders_report_to_csv(report), content_type="text/csv; charset=utf-8")
        resp["Content-Disposition"] = 'attachment; filename="acme-orders-report.csv"'
        return resp
    if request.GET.get("format") == "json":
        return JsonResponse(report)

    return render(
        request,
        "reports/orders.html",
        {
            "active_nav": "orders",
            "report": report,
            "q": q,
            "status": status,
            "promo_code": promo_code,
            "from_str": from_str,
            "to_str": to_str,
        },
    )


@login_required
def system_report_view(request: HttpRequest) -> HttpResponse:
    save_snap = request.method == "POST" or request.GET.get("snapshot") == "1" or not SystemSnapshot.objects.exists()
    report = build_system_report(save_snapshot=save_snap, triggered_by=_actor_label(request))

    if request.method == "POST":
        messages.success(request, f"Captured new system health snapshot ({report['overall_status']}).")
        return redirect("reports:system")

    if request.GET.get("format") == "csv":
        resp = HttpResponse(system_report_to_csv(report), content_type="text/csv; charset=utf-8")
        resp["Content-Disposition"] = 'attachment; filename="acme-system-report.csv"'
        return resp
    if request.GET.get("format") == "json":
        return JsonResponse(report)

    snapshots = list(SystemSnapshot.objects.order_by("-captured_at")[:10])
    return render(
        request,
        "reports/system.html",
        {
            "active_nav": "system",
            "report": report,
            "snapshots": snapshots,
        },
    )


# ---------------------------------------------------------------------------
# JSON / CSV API Endpoints (Authenticated)
# ---------------------------------------------------------------------------

def _api_auth_error() -> JsonResponse:
    return JsonResponse(
        {"code": "UNAUTHORIZED", "title": "Unauthorized", "detail": "Sign in to access reporting API endpoints."},
        status=401,
    )


@require_GET
def api_sales_report(request: HttpRequest) -> HttpResponse:
    if not request.user.is_authenticated:
        return _api_auth_error()
    report = build_sales_report(
        from_str=request.GET.get("from", ""),
        to_str=request.GET.get("to", ""),
        period=request.GET.get("period", "30d"),
        category=request.GET.get("category", ""),
        auto_sync=request.GET.get("sync", "").lower() in ("1", "true"),
        record_run=True,
        triggered_by=_actor_label(request),
    )
    if request.GET.get("format", "").lower() == "csv":
        resp = HttpResponse(sales_report_to_csv(report), content_type="text/csv; charset=utf-8")
        resp["Content-Disposition"] = 'attachment; filename="acme-sales-report.csv"'
        return resp
    return JsonResponse(report)


@require_GET
def api_orders_report(request: HttpRequest) -> HttpResponse:
    if not request.user.is_authenticated:
        return _api_auth_error()
    report = query_orders_report(
        q=request.GET.get("q", ""),
        status=request.GET.get("status", ""),
        promo_code=request.GET.get("promo_code", ""),
        from_str=request.GET.get("from", ""),
        to_str=request.GET.get("to", ""),
        limit=int(request.GET.get("limit", "100") or 100),
        offset=int(request.GET.get("offset", "0") or 0),
        auto_sync=request.GET.get("sync", "").lower() in ("1", "true"),
        triggered_by=_actor_label(request),
    )
    if request.GET.get("format", "").lower() == "csv":
        resp = HttpResponse(orders_report_to_csv(report), content_type="text/csv; charset=utf-8")
        resp["Content-Disposition"] = 'attachment; filename="acme-orders-report.csv"'
        return resp
    return JsonResponse(report)


@require_POST
def api_pull_orders(request: HttpRequest) -> JsonResponse:
    if not request.user.is_authenticated:
        return _api_auth_error()
    res = sync_orders_from_ecommerce(triggered_by=_actor_label(request))
    status_code = 200 if res["upstream_ok"] else 502
    return JsonResponse(res, status=status_code)


@require_GET
def api_system_report(request: HttpRequest) -> HttpResponse:
    if not request.user.is_authenticated:
        return _api_auth_error()
    save_snap = request.GET.get("snapshot", "true").lower() not in ("0", "false")
    report = build_system_report(save_snapshot=save_snap, triggered_by=_actor_label(request))
    if request.GET.get("format", "").lower() == "csv":
        resp = HttpResponse(system_report_to_csv(report), content_type="text/csv; charset=utf-8")
        resp["Content-Disposition"] = 'attachment; filename="acme-system-report.csv"'
        return resp
    return JsonResponse(report)


@require_GET
def api_report_runs(request: HttpRequest) -> JsonResponse:
    if not request.user.is_authenticated:
        return _api_auth_error()
    runs = list(ReportRun.objects.order_by("-created_at")[:50])
    return JsonResponse({
        "items": [
            {
                "id": r.id,
                "report_type": r.report_type,
                "triggered_by": r.triggered_by,
                "filters": r.filters,
                "summary": r.summary,
                "record_count": r.record_count,
                "status": r.status,
                "error_message": r.error_message,
                "created_at": r.created_at.isoformat(),
            }
            for r in runs
        ]
    })
