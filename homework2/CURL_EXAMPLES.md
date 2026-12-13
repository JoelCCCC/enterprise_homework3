# Inventory Management API — cURL Reference

Base URL: `http://localhost:8080`

## 1. Health & OpenAPI Docs

```bash
curl -s http://localhost:8080/health/live
curl -s http://localhost:8080/health/ready
curl -s http://localhost:8080/api/v1/openapi.json | head -c 300
```

## 2. Auth, Refresh, API Keys & Audit Logs

```bash
# Login (save access_token & refresh_token)
LOGIN_RESP=$(curl -s -X POST http://localhost:8080/api/v1/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"admin@acme.local","password":"Admin123!"}')
echo "$LOGIN_RESP"

TOKEN=$(echo "$LOGIN_RESP" | python3 -c "import sys,json; print(json.load(sys.stdin)['access_token'])")
REFRESH=$(echo "$LOGIN_RESP" | python3 -c "import sys,json; print(json.load(sys.stdin)['refresh_token'])")

# Current identity
curl -s http://localhost:8080/api/v1/auth/me \
  -H "Authorization: Bearer $TOKEN"

# Refresh JWT
curl -s -X POST http://localhost:8080/api/v1/auth/refresh \
  -H "Content-Type: application/json" \
  -d "{\"refresh_token\":\"$REFRESH\"}"

# Create scoped API key (shown once)
APIKEY_RESP=$(curl -s -X POST http://localhost:8080/api/v1/api-keys \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"erp-sync","scopes":["stock:read","products:read"]}')
echo "$APIKEY_RESP"
APIKEY_ID=$(echo "$APIKEY_RESP" | python3 -c "import sys,json; print(json.load(sys.stdin)['id'])")

# Rotate API key
curl -s -X POST "http://localhost:8080/api/v1/api-keys/$APIKEY_ID/rotate" \
  -H "Authorization: Bearer $TOKEN"

# Audit logs
curl -s "http://localhost:8080/api/v1/audit-logs?limit=20" \
  -H "Authorization: Bearer $TOKEN"
```

## 3. Product Catalog & Bulk Import/Export

```bash
# Create product
PROD_RESP=$(curl -s -X POST http://localhost:8080/api/v1/products \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"sku":"SKU-MON-004","barcode":"890100100004","name":"27in 4K Monitor","category":"electronics","base_uom":"each","unit_cost":320.00,"reorder_point":5}')
echo "$PROD_RESP"
PROD_ID=$(echo "$PROD_RESP" | python3 -c "import sys,json; print(json.load(sys.stdin)['id'])")

# List / search products (supports ?sku=, ?barcode=, ?q=)
curl -s "http://localhost:8080/api/v1/products?q=Monitor" \
  -H "Authorization: Bearer $TOKEN"

# Get single product
curl -s "http://localhost:8080/api/v1/products/$PROD_ID" \
  -H "Authorization: Bearer $TOKEN"

# Update product (optimistic locking with version)
curl -s -X PATCH "http://localhost:8080/api/v1/products/$PROD_ID" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"27in 4K Monitor Pro","unit_cost":349.99,"version":1}'

# Export catalog (JSON or CSV)
curl -s "http://localhost:8080/api/v1/products/export?format=csv" \
  -H "Authorization: Bearer $TOKEN"

# Bulk import products (JSON)
curl -s -X POST http://localhost:8080/api/v1/products/import \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"items":[{"sku":"SKU-IMP-01","barcode":"890999001","name":"Imported Hub","category":"accessories","base_uom":"each","unit_cost":15.5,"reorder_point":10}]}'

# Soft-delete / archive product
curl -s -X DELETE "http://localhost:8080/api/v1/products/$PROD_ID" \
  -H "Authorization: Bearer $TOKEN"
```

## 4. Locations & Suppliers

```bash
# Create location (warehouse -> zone -> aisle -> bin)
LOC_RESP=$(curl -s -X POST http://localhost:8080/api/v1/locations \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"parent_id":"33333333-3333-3333-3333-333333333303","level":"bin","code":"BIN-A1-03","name":"Bin A1-03","capacity":500,"status":"active"}')
echo "$LOC_RESP"
LOC_ID=$(echo "$LOC_RESP" | python3 -c "import sys,json; print(json.load(sys.stdin)['id'])")

# List locations
curl -s http://localhost:8080/api/v1/locations \
  -H "Authorization: Bearer $TOKEN"

# Archive location
curl -s -X DELETE "http://localhost:8080/api/v1/locations/$LOC_ID" \
  -H "Authorization: Bearer $TOKEN"

# Create supplier
curl -s -X POST http://localhost:8080/api/v1/suppliers \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"Global Parts Co","contact_email":"sales@globalparts.example","phone":"+1-555-0199","lead_time_days":7}'

# List suppliers
curl -s http://localhost:8080/api/v1/suppliers \
  -H "Authorization: Bearer $TOKEN"
```

## 5. Stock Levels, Adjustments & Immutable Ledger

Uses seeded `SKU-KB-001` (`44444444-4444-4444-4444-444444444401`) and `BIN-A1-01` (`33333333-3333-3333-3333-333333333304`):

```bash
# Check stock levels (supports ?sku=, ?barcode=, ?location_id=, ?low_stock=true)
curl -s "http://localhost:8080/api/v1/stock?sku=SKU-KB-001" \
  -H "Authorization: Bearer $TOKEN"

# Atomic stock adjustment (requires Idempotency-Key)
curl -s -X POST http://localhost:8080/api/v1/stock/adjust \
  -H "Authorization: Bearer $TOKEN" \
  -H "Idempotency-Key: $(uuidgen)" \
  -H "Content-Type: application/json" \
  -d '{"product_id":"44444444-4444-4444-4444-444444444401","location_id":"33333333-3333-3333-3333-333333333304","quantity_delta":10,"reason_code":"CYCLE_COUNT"}'

# Bulk stock adjustment
curl -s -X POST http://localhost:8080/api/v1/stock/bulk-adjust \
  -H "Authorization: Bearer $TOKEN" \
  -H "Idempotency-Key: $(uuidgen)" \
  -H "Content-Type: application/json" \
  -d '{"adjustments":[{"product_id":"44444444-4444-4444-4444-444444444401","location_id":"33333333-3333-3333-3333-333333333304","quantity_delta":5,"reason_code":"BULK_RECONCILE"}]}'

# Cursor-paginated immutable stock ledger
curl -s "http://localhost:8080/api/v1/stock/ledger?limit=20" \
  -H "Authorization: Bearer $TOKEN"
```

## 6. Inbound Purchase Orders & Receiving

```bash
# Create Purchase Order
PO_RESP=$(curl -s -X POST http://localhost:8080/api/v1/purchase-orders \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"supplier_id":"55555555-5555-5555-5555-555555555501","location_id":"33333333-3333-3333-3333-333333333304","asn_reference":"ASN-9001","items":[{"product_id":"44444444-4444-4444-4444-444444444401","quantity":20}]}')
echo "$PO_RESP"
PO_ID=$(echo "$PO_RESP" | python3 -c "import sys,json; print(json.load(sys.stdin)['id'])")

# List Purchase Orders
curl -s http://localhost:8080/api/v1/purchase-orders \
  -H "Authorization: Bearer $TOKEN"

# Receive PO (with lot number, expiration, inspection status)
curl -s -X POST "http://localhost:8080/api/v1/purchase-orders/$PO_ID/receive" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Idempotency-Key: $(uuidgen)" \
  -H "Content-Type: application/json" \
  -d '{"inspection_status":"passed","partial":false,"items":[{"product_id":"44444444-4444-4444-4444-444444444401","quantity":20,"unit_cost":62.00,"lot_number":"LOT-2026-A","expiration_date":"2028-12-31"}]}'
```

## 7. Outbound Reservations (Soft-Lock + Fulfill/Release)

```bash
# Create reservation (FIFO/FEFO/LIFO)
RES_RESP=$(curl -s -X POST http://localhost:8080/api/v1/reservations \
  -H "Authorization: Bearer $TOKEN" \
  -H "Idempotency-Key: $(uuidgen)" \
  -H "Content-Type: application/json" \
  -d '{"order_reference":"ORD-5001","product_id":"44444444-4444-4444-4444-444444444401","location_id":"33333333-3333-3333-3333-333333333304","quantity":3,"ttl_minutes":15,"allocation_strategy":"FEFO"}')
echo "$RES_RESP"
RES_ID=$(echo "$RES_RESP" | python3 -c "import sys,json; print(json.load(sys.stdin)['id'])")

# List reservations
curl -s http://localhost:8080/api/v1/reservations \
  -H "Authorization: Bearer $TOKEN"

# Fulfill reservation (deducts on_hand & reserved)
curl -s -X POST "http://localhost:8080/api/v1/reservations/$RES_ID/fulfill" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Idempotency-Key: $(uuidgen)"

# Release an active reservation instead of fulfilling
# curl -s -X POST "http://localhost:8080/api/v1/reservations/$RES_ID/release" \
#   -H "Authorization: Bearer $TOKEN"
```

## 8. Inter-Warehouse Transfers

```bash
# Initiate transfer from BIN-A1-01 to WH-EAST
TR_RESP=$(curl -s -X POST http://localhost:8080/api/v1/transfers \
  -H "Authorization: Bearer $TOKEN" \
  -H "Idempotency-Key: $(uuidgen)" \
  -H "Content-Type: application/json" \
  -d '{"from_location_id":"33333333-3333-3333-3333-333333333304","to_location_id":"33333333-3333-3333-3333-333333333306","product_id":"44444444-4444-4444-4444-444444444401","quantity":5,"tracking_number":"TRK-1001"}')
echo "$TR_RESP"
TR_ID=$(echo "$TR_RESP" | python3 -c "import sys,json; print(json.load(sys.stdin)['id'])")

# Complete transfer
curl -s -X POST "http://localhost:8080/api/v1/transfers/$TR_ID/complete" \
  -H "Authorization: Bearer $TOKEN"
```

## 9. Webhooks, Reports & Logout

```bash
# Register webhook
curl -s -X POST http://localhost:8080/api/v1/webhooks \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"url":"https://example.com/webhook","events":["stock.low","stock.updated","order.fulfilled","transfer.completed"]}'

# List webhooks
curl -s http://localhost:8080/api/v1/webhooks \
  -H "Authorization: Bearer $TOKEN"

# Reports
curl -s http://localhost:8080/api/v1/reports/low-stock  -H "Authorization: Bearer $TOKEN"
curl -s http://localhost:8080/api/v1/reports/valuation  -H "Authorization: Bearer $TOKEN"
curl -s http://localhost:8080/api/v1/reports/dead-stock -H "Authorization: Bearer $TOKEN"
curl -s http://localhost:8080/api/v1/reports/turnover   -H "Authorization: Bearer $TOKEN"

# Logout
curl -s -X POST http://localhost:8080/api/v1/auth/logout
```
