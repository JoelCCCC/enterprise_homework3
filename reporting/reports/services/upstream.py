"""Authenticated HTTP clients for pulling live data from E-Commerce API and Inventory API."""

from __future__ import annotations

import threading
import time
from typing import Any

import requests
from django.conf import settings


class UpstreamError(Exception):
    """Raised when an upstream API cannot be reached or returns an error."""


class BaseJWTClient:
    """Thread-safe JWT-authenticating REST client with automatic refresh on 401."""

    def __init__(self, base_url: str, email: str, password: str, timeout: float | None = None):
        self.base_url = base_url.rstrip("/")
        self.email = email
        self.password = password
        self.timeout = timeout or settings.UPSTREAM_TIMEOUT_SECONDS
        self._lock = threading.Lock()
        self._token: str = ""
        self._expires_at: float = 0.0
        self._session = requests.Session()

    def _authenticate(self, force: bool = False) -> str:
        with self._lock:
            now = time.monotonic()
            if not force and self._token and now < self._expires_at:
                return self._token

            url = f"{self.base_url}/api/v1/auth/login"
            try:
                resp = self._session.post(
                    url,
                    json={"email": self.email, "password": self.password},
                    timeout=self.timeout,
                )
            except requests.RequestException as exc:
                raise UpstreamError(f"Unable to reach {url}: {exc}") from exc

            if resp.status_code != 200:
                raise UpstreamError(f"Authentication failed at {url}: HTTP {resp.status_code}")

            data = resp.json()
            token = data.get("access_token", "")
            if not token:
                raise UpstreamError(f"Missing access_token in login response from {url}")

            ttl = max(int(data.get("expires_in", 900)) - 60, 60)
            self._token = token
            self._expires_at = now + ttl
            return token

    def ping_ready(self) -> tuple[bool, int, dict[str, Any]]:
        url = f"{self.base_url}/health/ready"
        start = time.monotonic()
        try:
            resp = self._session.get(url, timeout=self.timeout)
            latency_ms = int((time.monotonic() - start) * 1000)
            payload = resp.json() if resp.headers.get("content-type", "").startswith("application/json") else {}
            return (resp.status_code == 200), latency_ms, payload
        except Exception as exc:
            latency_ms = int((time.monotonic() - start) * 1000)
            return False, latency_ms, {"error": str(exc)}

    def get_json(self, path: str, params: dict[str, Any] | None = None, auth_required: bool = True) -> dict[str, Any]:
        url = f"{self.base_url}{path}"
        for attempt in range(2):
            headers = {"Accept": "application/json"}
            if auth_required:
                token = self._authenticate(force=(attempt > 0))
                headers["Authorization"] = f"Bearer {token}"
            try:
                resp = self._session.get(url, params=params, headers=headers, timeout=self.timeout)
            except requests.RequestException as exc:
                raise UpstreamError(f"Request to {url} failed: {exc}") from exc

            if resp.status_code == 401 and auth_required and attempt == 0:
                continue
            if 200 <= resp.status_code < 300:
                return resp.json()
            raise UpstreamError(f"GET {path} returned HTTP {resp.status_code}: {resp.text[:240]}")

        raise UpstreamError(f"Authentication retry exhausted for GET {path}")


class EcommerceAPIClient(BaseJWTClient):
    """Pulls orders, catalog, sales, webhooks, and system metrics from the E-Commerce Go API."""

    def __init__(self):
        super().__init__(
            base_url=settings.ECOMMERCE_API_URL,
            email=settings.ECOMMERCE_EMAIL,
            password=settings.ECOMMERCE_PASSWORD,
        )

    def fetch_all_orders(self, limit: int = 200) -> list[dict[str, Any]]:
        orders: list[dict[str, Any]] = []
        offset = 0
        while True:
            page = self.get_json(
                "/api/v1/orders",
                params={"include_items": "true", "limit": limit, "offset": offset},
            )
            items = page.get("items") or []
            orders.extend(items)
            total_count = int(page.get("total_count", len(orders)))
            if len(items) < limit or len(orders) >= total_count or len(orders) >= 2000:
                break
            offset += limit
        return orders

    def fetch_catalog(self) -> list[dict[str, Any]]:
        data = self.get_json("/api/v1/catalog", params={"include_unpublished": "true", "limit": 100})
        return data.get("items") or []

    def fetch_system_metrics(self) -> dict[str, Any]:
        return self.get_json("/api/v1/system/metrics")

    def fetch_webhook_events(self) -> list[dict[str, Any]]:
        data = self.get_json("/api/v1/webhooks/inventory/events")
        return data.get("items") or []

    def fetch_audit_logs(self, limit: int = 25) -> list[dict[str, Any]]:
        data = self.get_json("/api/v1/audit-logs", params={"limit": limit})
        return data.get("items") or []


class InventoryAPIClient(BaseJWTClient):
    """Pulls warehouse system diagnostics, valuation, low-stock, dead-stock, turnover & reservations."""

    def __init__(self):
        super().__init__(
            base_url=settings.INVENTORY_API_URL,
            email=settings.INVENTORY_EMAIL,
            password=settings.INVENTORY_PASSWORD,
        )

    def fetch_system_report(self) -> dict[str, Any]:
        return self.get_json("/api/v1/reports/system")

    def fetch_valuation(self) -> dict[str, Any]:
        return self.get_json("/api/v1/reports/valuation")

    def fetch_low_stock(self) -> list[dict[str, Any]]:
        data = self.get_json("/api/v1/reports/low-stock")
        return data.get("items") or []

    def fetch_dead_stock(self) -> list[dict[str, Any]]:
        data = self.get_json("/api/v1/reports/dead-stock")
        return data.get("items") or []

    def fetch_turnover(self) -> list[dict[str, Any]]:
        data = self.get_json("/api/v1/reports/turnover")
        return data.get("items") or []

    def fetch_reservations(self, limit: int = 100) -> list[dict[str, Any]]:
        data = self.get_json("/api/v1/reservations", params={"limit": limit})
        return data.get("items") or []


ecommerce_client = EcommerceAPIClient()
inventory_client = InventoryAPIClient()
