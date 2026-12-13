package handlers

import (
	"net/http"
)

const openAPISpec = `{
  "openapi": "3.0.3",
  "info": {
    "title": "Enterprise E-Commerce Storefront & Order API",
    "version": "1.0.0",
    "description": "Go + PostgreSQL E-Commerce API integrated with the Inventory Management API for real-time stock checks, TTL checkout reservations, payment fulfillment, and HMAC webhook sync."
  },
  "servers": [{"url": "/api/v1"}],
  "components": {
    "securitySchemes": {
      "bearerAuth": {"type": "http", "scheme": "bearer", "bearerFormat": "JWT"},
      "apiKeyAuth": {"type": "apiKey", "in": "header", "name": "X-API-Key"}
    }
  },
  "security": [{"bearerAuth": []}, {"apiKeyAuth": []}],
  "paths": {
    "/store": {"get": {"summary": "Get store metadata, tax rate, shipping thresholds & active categories", "security": []}},
    "/auth/register": {"post": {"summary": "Register new customer account", "security": []}},
    "/auth/login": {"post": {"summary": "Authenticate user & issue 15m JWT + HttpOnly refresh cookie", "security": []}},
    "/auth/refresh": {"post": {"summary": "Rotate refresh token & issue new 15m JWT", "security": []}},
    "/auth/me": {"get": {"summary": "Return current authenticated identity & profile"}},
    "/api-keys": {"post": {"summary": "Create scoped M2M API key (shown once)"}},
    "/api-keys/{id}/rotate": {"post": {"summary": "Rotate an existing API key"}},
    "/customers/addresses": {"get": {"summary": "List customer shipping addresses"}, "post": {"summary": "Add shipping address"}},
    "/catalog": {"get": {"summary": "Browse storefront listings (?category, ?q, ?in_stock=true, ?sort, ?include_unpublished=true)", "security": []}, "post": {"summary": "Publish/map inventory SKU to storefront"}},
    "/catalog/sync": {"post": {"summary": "Sync products & live stock levels from Inventory Service"}},
    "/catalog/{id}": {"get": {"summary": "Get listing details", "security": []}, "patch": {"summary": "Update listing price/metadata/publish state (optimistic lock)"}, "delete": {"summary": "Soft-delete listing"}},
    "/catalog/{id}/availability": {"get": {"summary": "Real-time availability check against Inventory Service", "security": []}},
    "/promotions": {"get": {"summary": "List promo codes"}, "post": {"summary": "Create promo code"}},
    "/promotions/{id}": {"patch": {"summary": "Update or toggle promo code active status"}},
    "/promotions/validate": {"post": {"summary": "Validate promo code & preview discount/tax/shipping totals"}},
    "/cart": {"get": {"summary": "Get active shopping cart"}, "delete": {"summary": "Clear cart"}},
    "/cart/items": {"post": {"summary": "Add/update cart item (verifies live inventory stock)"}},
    "/cart/items/{listing_id}": {"delete": {"summary": "Remove item from cart"}},
    "/orders/checkout": {"post": {"summary": "Checkout cart/items, reserve stock in Inventory Service (requires Idempotency-Key)"}},
    "/orders": {"get": {"summary": "List orders with filters (?status, ?q, ?from, ?to, ?include_items=true)"}},
    "/orders/{id}": {"get": {"summary": "Get order with items, payment receipt & timeline events"}},
    "/orders/{id}/pay": {"post": {"summary": "Capture payment & fulfill Inventory reservations (requires Idempotency-Key)"}},
    "/orders/{id}/cancel": {"post": {"summary": "Cancel order, release reservations or refund payment (requires Idempotency-Key)"}},
    "/webhooks/inventory": {"post": {"summary": "Receive HMAC-SHA256 signed stock.updated / stock.low webhooks from Inventory Service", "security": []}},
    "/webhooks/inventory/events": {"get": {"summary": "List received Inventory webhook events"}},
    "/reports/sales": {"get": {"summary": "Sales revenue, order status breakdown & top SKUs"}},
    "/system/metrics": {"get": {"summary": "Live storefront service, DB pool, catalog, order pipeline & audit metrics"}},
    "/audit-logs": {"get": {"summary": "View immutable security & order audit trail"}}
  }
}`

func ServeOpenAPI(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	_, _ = w.Write([]byte(openAPISpec))
}

func ServeDocs(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	_, _ = w.Write([]byte(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>E-Commerce API Docs</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; max-width: 960px; margin: 2rem auto; padding: 0 1rem; background: #0f172a; color: #e2e8f0; }
    h1 { color: #a78bfa; }
    .ep { background: #1e293b; border: 1px solid #334155; border-radius: 8px; padding: 0.75rem 1rem; margin: 0.5rem 0; display: flex; gap: 1rem; align-items: center; }
    .m { font-weight: 700; min-width: 72px; text-align: center; padding: 0.2rem 0.5rem; border-radius: 4px; font-size: 0.8rem; }
    .GET { background: #0369a1; } .POST { background: #15803d; } .PATCH { background: #b45309; } .DELETE { background: #b91c1c; }
    code { color: #c4b5fd; }
    a { color: #a78bfa; }
  </style>
</head>
<body>
  <h1>E-Commerce Storefront API — OpenAPI Reference</h1>
  <p>Raw OpenAPI 3.0.3 JSON: <a href="/api/v1/openapi.json">/api/v1/openapi.json</a> | <a href="/">Back to Storefront UI</a></p>
  <div id="list"></div>
  <script>
    fetch('/api/v1/openapi.json').then(r => r.json()).then(spec => {
      const el = document.getElementById('list');
      for (const [path, methods] of Object.entries(spec.paths)) {
        for (const [method, info] of Object.entries(methods)) {
          const m = method.toUpperCase();
          el.innerHTML += '<div class="ep"><span class="m ' + m + '">' + m + '</span><code>/api/v1' + path + '</code><span>' + (info.summary || '') + '</span></div>';
        }
      }
    });
  </script>
</body>
</html>`))
}
