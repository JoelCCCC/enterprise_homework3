"""Comprehensive unit & integration tests for the Django Reporting System."""

from __future__ import annotations

from datetime import timedelta
from unittest.mock import patch
from uuid import uuid4

from django.contrib.auth import get_user_model
from django.test import TestCase
from django.urls import reverse
from django.utils import timezone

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
from reports.services.upstream import UpstreamError


def _sample_upstream_orders():
    now = timezone.now()
    return [
        {
            "id": str(uuid4()),
            "order_number": "ORD-TEST001",
            "user_id": str(uuid4()),
            "customer_name": "Casey Customer",
            "customer_email": "customer@shop.local",
            "status": "fulfilled",
            "promo_code": "WELCOME10",
            "subtotal": 169.98,
            "discount_amount": 17.00,
            "tax_amount": 12.24,
            "shipping_amount": 0.00,
            "total_amount": 165.22,
            "currency": "USD",
            "item_count": 2,
            "units_count": 2,
            "payment_method": "card",
            "payment_last4": "4242",
            "payment_ref": "pay_test001",
            "payment_status": "captured",
            "shipping_address": {"recipient_name": "Casey Customer", "line1": "742 Evergreen Terrace", "city": "Austin", "state": "TX", "postal_code": "78701"},
            "items": [
                {"sku": "SKU-KB-001", "title": "Mechanical Keyboard Pro", "category": "electronics", "unit_price": 119.99, "quantity": 1, "line_total": 119.99},
                {"sku": "SKU-MS-002", "title": "Ergonomic Wireless Mouse", "category": "electronics", "unit_price": 49.99, "quantity": 1, "line_total": 49.99},
            ],
            "created_at": (now - timedelta(days=2)).isoformat(),
            "updated_at": (now - timedelta(days=2)).isoformat(),
        },
        {
            "id": str(uuid4()),
            "order_number": "ORD-TEST002",
            "user_id": str(uuid4()),
            "customer_name": "=Malicious Buyer",
            "customer_email": "buyer2@shop.local",
            "status": "fulfilled",
            "promo_code": "SAVE20",
            "subtotal": 449.99,
            "discount_amount": 20.00,
            "tax_amount": 34.40,
            "shipping_amount": 0.00,
            "total_amount": 464.39,
            "currency": "USD",
            "item_count": 1,
            "units_count": 1,
            "payment_method": "ach",
            "payment_last4": "8812",
            "payment_ref": "pay_test002",
            "payment_status": "captured",
            "shipping_address": {"recipient_name": "Buyer Two", "line1": "100 Congress Ave", "city": "Austin", "state": "TX", "postal_code": "78701"},
            "items": [
                {"sku": "SKU-MN-005", "title": '27" 4K IPS Studio Monitor', "category": "displays", "unit_price": 449.99, "quantity": 1, "line_total": 449.99},
            ],
            "created_at": (now - timedelta(days=1)).isoformat(),
            "updated_at": (now - timedelta(days=1)).isoformat(),
        },
        {
            "id": str(uuid4()),
            "order_number": "ORD-TEST003",
            "user_id": str(uuid4()),
            "customer_name": "Casey Customer",
            "customer_email": "customer@shop.local",
            "status": "pending_payment",
            "promo_code": "",
            "subtotal": 59.99,
            "discount_amount": 0.00,
            "tax_amount": 4.80,
            "shipping_amount": 9.99,
            "total_amount": 74.78,
            "currency": "USD",
            "item_count": 1,
            "units_count": 1,
            "shipping_address": {},
            "items": [
                {"sku": "SKU-ST-007", "title": "CNC Aluminum Laptop Stand", "category": "workspace", "unit_price": 59.99, "quantity": 1, "line_total": 59.99},
            ],
            "created_at": now.isoformat(),
            "updated_at": now.isoformat(),
        },
    ]


class FakeEcomClient:
    def __init__(self, orders=None, healthy=True):
        self._orders = orders if orders is not None else _sample_upstream_orders()
        self._healthy = healthy

    def ping_ready(self):
        if self._healthy:
            return True, 12, {"status": "ready", "db": "up", "inventory_api": "up"}
        return False, 50, {"error": "connection refused"}

    def fetch_all_orders(self, limit=200):
        if not self._healthy:
            raise UpstreamError("E-Commerce API offline")
        return self._orders

    def fetch_system_metrics(self):
        return {
            "service": {"name": "ecommerce-api", "status": "healthy", "uptime_seconds": 1200, "goroutines": 14, "mem_alloc_mb": 18.4},
            "database": {"status": "up", "acquired_conns": 1, "idle_conns": 3, "total_conns": 4, "max_conns": 20},
            "catalog": {"total_listings": 8, "published_listings": 8, "draft_listings": 0, "in_stock_listings": 8, "out_of_stock_listings": 0, "low_stock_listings": 2, "total_cached_units": 369},
            "store_operations": {"total_users": 3, "active_promotions": 2, "promo_redemptions": 3, "active_carts": 1, "idempotency_keys_count": 5},
            "orders_pipeline": {"total": 3, "fulfilled": 2, "paid": 0, "pending_payment": 1, "cancelled": 0, "refunded": 0, "pending_expired": 0, "payments_captured": 2, "payments_refunded": 0},
            "webhooks_and_audit": {"total_webhooks": 4, "valid_signature_webhooks": 4, "invalid_signature_webhooks": 0, "audit_events_24h": 11, "audit_events_7d": 22},
        }

    def fetch_webhook_events(self):
        return []


class FakeInvClient:
    def __init__(self, healthy=True):
        self._healthy = healthy

    def ping_ready(self):
        if self._healthy:
            return True, 9, {"status": "ready", "db": "up"}
        return False, 60, {"error": "inventory timeout"}

    def fetch_system_report(self):
        return {
            "service": {"name": "inventory-api", "status": "healthy", "uptime_seconds": 1205, "goroutines": 11, "mem_alloc_mb": 14.2},
            "database": {"status": "up", "acquired_conns": 1, "idle_conns": 2, "total_conns": 3, "max_conns": 20},
            "inventory": {"total_products": 8, "total_locations": 6, "total_valuation": 15200.50, "low_stock_count": 2, "dead_stock_count": 0},
        }

    def fetch_valuation(self):
        return {
            "total_valuation": 15200.50,
            "by_location": [
                {"location_code": "BIN-A1-01", "location_name": "Bin A1-01", "total_units": 69, "total_value": 6405.00},
                {"location_code": "WH-MAIN", "location_name": "Main DC", "total_units": 9, "total_value": 2340.00},
            ],
        }

    def fetch_low_stock(self):
        return [{"product_id": str(uuid4()), "sku": "SKU-MS-002", "name": "Ergonomic Wireless Mouse", "reorder_point": 25, "total_available": 16}]

    def fetch_dead_stock(self):
        return []

    def fetch_turnover(self):
        return []


class ReportingServiceTests(TestCase):
    def setUp(self):
        self.orders_data = _sample_upstream_orders()
        self.ecom = FakeEcomClient(orders=self.orders_data, healthy=True)
        self.inv = FakeInvClient(healthy=True)

    def test_sync_orders_idempotent_upsert(self):
        res1 = sync_orders_from_ecommerce(triggered_by="tester", ecom_client=self.ecom)
        self.assertTrue(res1["upstream_ok"])
        self.assertEqual(res1["pulled"], 3)
        self.assertEqual(res1["created"], 3)
        self.assertEqual(res1["updated"], 0)
        self.assertEqual(PulledOrder.objects.count(), 3)

        # Second sync updates existing records without duplicating
        res2 = sync_orders_from_ecommerce(triggered_by="tester", ecom_client=self.ecom)
        self.assertEqual(res2["created"], 0)
        self.assertEqual(res2["updated"], 3)
        self.assertEqual(PulledOrder.objects.count(), 3)
        self.assertEqual(ReportRun.objects.filter(report_type="orders").count(), 2)

    def test_sales_report_aggregation_and_category_filter(self):
        sync_orders_from_ecommerce(triggered_by="tester", ecom_client=self.ecom)
        rep = build_sales_report(period="30d", record_run=True, triggered_by="tester", ecom_client=self.ecom)
        self.assertEqual(rep["total_orders"], 3)
        self.assertEqual(rep["fulfilled_orders"], 2)
        self.assertEqual(rep["pending_orders"], 1)
        self.assertAlmostEqual(rep["gross_revenue"], 629.61, places=2)
        self.assertAlmostEqual(rep["total_discounts"], 37.00, places=2)
        self.assertEqual(rep["total_units_sold"], 3)
        self.assertEqual(rep["unique_customers"], 2)
        self.assertEqual(len(rep["top_products"]), 3)
        self.assertEqual(rep["top_products"][0]["sku"], "SKU-MN-005")
        self.assertEqual(len(rep["by_promo"]), 2)
        self.assertEqual(len(rep["by_payment_method"]), 2)

        # Category filter narrows to displays only
        disp = build_sales_report(period="30d", category="displays", ecom_client=self.ecom)
        self.assertEqual(disp["total_orders"], 1)
        self.assertAlmostEqual(disp["gross_revenue"], 449.99, places=2)

        # CSV export works
        csv_text = sales_report_to_csv(rep)
        self.assertIn("gross_revenue", csv_text)
        self.assertIn("SKU-MN-005", csv_text)

    def test_orders_report_filters_and_csv_formula_escaping(self):
        sync_orders_from_ecommerce(triggered_by="tester", ecom_client=self.ecom)
        rep = query_orders_report(status="fulfilled", ecom_client=self.ecom)
        self.assertEqual(rep["total_count"], 2)
        self.assertAlmostEqual(rep["summary"]["gross_revenue"], 629.61, places=2)

        search_rep = query_orders_report(q="ORD-TEST002", ecom_client=self.ecom)
        self.assertEqual(search_rep["total_count"], 1)
        self.assertEqual(search_rep["items"][0]["order_number"], "ORD-TEST002")

        csv_text = orders_report_to_csv(search_rep)
        # Leading '=' neutralized with single quote
        self.assertIn("'=Malicious Buyer", csv_text)
        self.assertIn("SKU-MN-005x1", csv_text)

    def test_system_report_healthy_and_degraded_modes(self):
        rep = build_system_report(save_snapshot=True, triggered_by="tester", ecom_client=self.ecom, inv_client=self.inv)
        self.assertEqual(rep["overall_status"], "attention")  # 1 low-stock warning
        self.assertEqual(rep["ecommerce"]["status"], "up")
        self.assertEqual(rep["inventory"]["status"], "up")
        self.assertEqual(SystemSnapshot.objects.count(), 1)
        self.assertIn("INVENTORY_LOW_STOCK", [a["code"] for a in rep["alerts"]])

        csv_text = system_report_to_csv(rep)
        self.assertIn("ecommerce_api,status,up", csv_text)

        # Degraded when Inventory API is unreachable
        bad_inv = FakeInvClient(healthy=False)
        deg = build_system_report(save_snapshot=True, triggered_by="tester", ecom_client=self.ecom, inv_client=bad_inv)
        self.assertEqual(deg["overall_status"], "degraded")
        self.assertEqual(deg["alerts_summary"]["critical"], 1)
        self.assertIn("INVENTORY_API_UNREACHABLE", [a["code"] for a in deg["alerts"]])


class ReportingViewsAndAPITests(TestCase):
    def setUp(self):
        User = get_user_model()
        self.user = User.objects.create_superuser("admin", "admin@shop.local", "Admin123!")
        self.fake_ecom = FakeEcomClient(healthy=True)
        self.fake_inv = FakeInvClient(healthy=True)

    def test_health_endpoints_unauthenticated(self):
        live = self.client.get(reverse("reports:health_live"))
        self.assertEqual(live.status_code, 200)
        self.assertEqual(live.json()["status"], "alive")

        ready = self.client.get(reverse("reports:health_ready"))
        self.assertEqual(ready.status_code, 200)
        self.assertEqual(ready.json()["status"], "ready")

    def test_auth_required_on_views_and_apis(self):
        resp = self.client.get(reverse("reports:dashboard"))
        self.assertEqual(resp.status_code, 302)
        self.assertIn("/login/", resp["Location"])

        api_resp = self.client.get(reverse("reports:api_sales"))
        self.assertEqual(api_resp.status_code, 401)

    @patch("reports.services.reporting.default_ecom_client")
    @patch("reports.services.reporting.default_inv_client")
    def test_authenticated_dashboard_pages_and_apis(self, mock_inv, mock_ecom):
        mock_ecom.ping_ready.side_effect = self.fake_ecom.ping_ready
        mock_ecom.fetch_all_orders.side_effect = self.fake_ecom.fetch_all_orders
        mock_ecom.fetch_system_metrics.side_effect = self.fake_ecom.fetch_system_metrics
        mock_ecom.fetch_webhook_events.side_effect = self.fake_ecom.fetch_webhook_events

        mock_inv.ping_ready.side_effect = self.fake_inv.ping_ready
        mock_inv.fetch_system_report.side_effect = self.fake_inv.fetch_system_report
        mock_inv.fetch_valuation.side_effect = self.fake_inv.fetch_valuation
        mock_inv.fetch_low_stock.side_effect = self.fake_inv.fetch_low_stock
        mock_inv.fetch_dead_stock.side_effect = self.fake_inv.fetch_dead_stock
        mock_inv.fetch_turnover.side_effect = self.fake_inv.fetch_turnover

        self.client.force_login(self.user)

        for name in ("reports:dashboard", "reports:sales", "reports:orders", "reports:system"):
            res = self.client.get(reverse(name))
            self.assertEqual(res.status_code, 200, f"View {name} failed")

        # Pull orders via API POST
        pull_res = self.client.post(reverse("reports:api_pull_orders"))
        self.assertEqual(pull_res.status_code, 200)
        self.assertEqual(pull_res.json()["pulled"], 3)

        # JSON & CSV APIs
        sales_json = self.client.get(reverse("reports:api_sales"))
        self.assertEqual(sales_json.status_code, 200)
        self.assertEqual(sales_json.json()["fulfilled_orders"], 2)

        orders_csv = self.client.get(reverse("reports:api_orders") + "?format=csv")
        self.assertEqual(orders_csv.status_code, 200)
        self.assertIn("text/csv", orders_csv["Content-Type"])
        self.assertIn("ORD-TEST001", orders_csv.content.decode())

        sys_json = self.client.get(reverse("reports:api_system"))
        self.assertEqual(sys_json.status_code, 200)
        self.assertEqual(sys_json.json()["ecommerce"]["status"], "up")

        runs_json = self.client.get(reverse("reports:api_runs"))
        self.assertEqual(runs_json.status_code, 200)
        self.assertGreaterEqual(len(runs_json.json()["items"]), 1)
