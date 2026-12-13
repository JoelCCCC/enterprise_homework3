package handlers

import (
	"net/http"
)

const openAPISpec = `{
  "openapi": "3.0.3",
  "info": {
    "title": "Enterprise Inventory Management API",
    "version": "1.0.0",
    "description": "Production-ready Go + PostgreSQL Inventory API with ACID stock reservations, immutable ledger, RBAC, idempotency, and webhooks."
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
    "/auth/login": {"post": {"summary": "Authenticate user & issue JWT + HttpOnly refresh cookie", "security": []}},
    "/auth/refresh": {"post": {"summary": "Rotate refresh token & issue new 15m JWT", "security": []}},
    "/auth/me": {"get": {"summary": "Return current authenticated identity"}},
    "/api-keys": {"post": {"summary": "Create scoped M2M API key (shown once)"}},
    "/api-keys/{id}/rotate": {"post": {"summary": "Rotate an existing API key"}},
    "/products": {"get": {"summary": "List products (supports ?sku, ?barcode, ?q)"}, "post": {"summary": "Create product"}},
    "/products/{id}": {"get": {"summary": "Get product"}, "patch": {"summary": "Update product (optimistic locking)"}, "delete": {"summary": "Soft-delete/archive product"}},
    "/products/export": {"get": {"summary": "Export catalog as JSON or CSV (?format=csv)"}},
    "/products/import": {"post": {"summary": "Bulk import products (JSON or CSV)"}},
    "/locations": {"get": {"summary": "List Warehouse->Zone->Aisle->Bin hierarchy"}, "post": {"summary": "Create location"}},
    "/locations/{id}": {"delete": {"summary": "Soft-delete/archive location"}},
    "/suppliers": {"get": {"summary": "List suppliers"}, "post": {"summary": "Create supplier"}},
    "/stock": {"get": {"summary": "Check real-time On-Hand, Reserved, and Available stock levels"}},
    "/stock/ledger": {"get": {"summary": "Cursor-paginated immutable stock movement ledger"}},
    "/stock/adjust": {"post": {"summary": "Adjust stock atomically (requires Idempotency-Key)"}},
    "/stock/bulk-adjust": {"post": {"summary": "Bulk adjust stock (requires Idempotency-Key)"}},
    "/purchase-orders": {"get": {"summary": "List purchase orders"}, "post": {"summary": "Create purchase order"}},
    "/purchase-orders/{id}/receive": {"post": {"summary": "Receive PO (partial/full, inspection, lot/serial, put-away)"}},
    "/reservations": {"get": {"summary": "List reservations"}, "post": {"summary": "Reserve stock with TTL & FIFO/FEFO/LIFO"}},
    "/reservations/{id}/fulfill": {"post": {"summary": "Fulfill reservation & deduct stock"}},
    "/reservations/{id}/release": {"post": {"summary": "Release reservation back to available"}},
    "/transfers": {"post": {"summary": "Initiate inter-warehouse transfer"}},
    "/transfers/{id}/complete": {"post": {"summary": "Complete in-transit transfer"}},
    "/webhooks": {"get": {"summary": "List webhook endpoints"}, "post": {"summary": "Register HMAC-signed webhook endpoint"}},
    "/reports/low-stock": {"get": {"summary": "Low-stock / reorder point alerts (?format=csv)"}},
    "/reports/valuation": {"get": {"summary": "Inventory valuation report (?format=csv)"}},
    "/reports/dead-stock": {"get": {"summary": "Dead-stock detection (90+ days idle, ?format=csv)"}},
    "/reports/turnover": {"get": {"summary": "30-day inventory turnover analytics (?format=csv)"}},
    "/reports/system": {"get": {"summary": "System health, DB pool, runtime, webhook & alert diagnostics (?format=csv)"}},
    "/reports/orders": {"get": {"summary": "Pull outbound reservation orders with filters (?status, ?q, ?format=csv)"}},
    "/audit-logs": {"get": {"summary": "View immutable security & stock audit trail"}}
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
  <title>Inventory API Docs</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; max-width: 960px; margin: 2rem auto; padding: 0 1rem; background: #0f172a; color: #e2e8f0; }
    h1 { color: #38bdf8; }
    .ep { background: #1e293b; border: 1px solid #334155; border-radius: 8px; padding: 0.75rem 1rem; margin: 0.5rem 0; display: flex; gap: 1rem; align-items: center; }
    .m { font-weight: 700; min-width: 72px; text-align: center; padding: 0.2rem 0.5rem; border-radius: 4px; font-size: 0.8rem; }
    .GET { background: #0369a1; } .POST { background: #15803d; } .PATCH { background: #b45309; } .DELETE { background: #b91c1c; }
    code { color: #93c5fd; }
    a { color: #38bdf8; }
  </style>
</head>
<body>
  <h1>Inventory Management API — OpenAPI Reference</h1>
  <p>Raw OpenAPI 3.0.3 JSON: <a href="/api/v1/openapi.json">/api/v1/openapi.json</a> | <a href="/">Back to Web UI</a></p>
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
