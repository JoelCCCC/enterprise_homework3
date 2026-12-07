# E-Commerce Storefront API — cURL Reference

Base URL: `http://localhost:8081` (connects to Inventory API at `http://localhost:8080`)

## 1. Health & Docs

```bash
curl -s http://localhost:8081/health/live
curl -s http://localhost:8081/health/ready
curl -s http://localhost:8081/api/v1/openapi.json | head -c 300
```

## 2. Auth, Registration, API Keys & Addresses

```bash
# Register new customer (optional)
curl -s -X POST http://localhost:8081/api/v1/auth/register \
  -H "Content-Type: application/json" \
  -d '{"email":"newbuyer@shop.local","password":"BuyerPass123!","full_name":"New Buyer"}'

# Login as Admin (or customer@shop.local / Customer123!)
LOGIN_RESP=$(curl -s -X POST http://localhost:8081/api/v1/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"admin@shop.local","password":"Admin123!"}')
echo "$LOGIN_RESP"

TOKEN=$(echo "$LOGIN_RESP" | python3 -c "import sys,json; print(json.load(sys.stdin)['access_token'])")
REFRESH=$(echo "$LOGIN_RESP" | python3 -c "import sys,json; print(json.load(sys.stdin)['refresh_token'])")

# Current identity & refresh
curl -s http://localhost:8081/api/v1/auth/me -H "Authorization: Bearer $TOKEN"
curl -s -X POST http://localhost:8081/api/v1/auth/refresh \
  -H "Content-Type: application/json" \
  -d "{\"refresh_token\":\"$REFRESH\"}"

# Create & rotate API key
APIKEY_RESP=$(curl -s -X POST http://localhost:8081/api/v1/api-keys \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"mobile-app","scopes":["catalog:read","orders:read"]}')
echo "$APIKEY_RESP"
APIKEY_ID=$(echo "$APIKEY_RESP" | python3 -c "import sys,json; print(json.load(sys.stdin)['id'])")
curl -s -X POST "http://localhost:8081/api/v1/api-keys/$APIKEY_ID/rotate" -H "Authorization: Bearer $TOKEN"

# Customer shipping addresses
curl -s http://localhost:8081/api/v1/customers/addresses -H "Authorization: Bearer $TOKEN"
curl -s -X POST http://localhost:8081/api/v1/customers/addresses \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"label":"office","recipient_name":"Shop Admin","line1":"100 Congress Ave","city":"Austin","state":"TX","postal_code":"78701"}'
```

## 3. Storefront Catalog & Live Inventory Sync

```bash
# List public catalog
CATALOG_RESP=$(curl -s "http://localhost:8081/api/v1/catalog?in_stock=true")
echo "$CATALOG_RESP"
LISTING_ID=$(echo "$CATALOG_RESP" | python3 -c "import sys,json; print(json.load(sys.stdin)['items'][0]['id'])")

# Live stock availability check against Inventory API (localhost:8080)
curl -s "http://localhost:8081/api/v1/catalog/$LISTING_ID/availability"

# Sync all products & stock from Inventory API (admin/store_manager)
curl -s -X POST http://localhost:8081/api/v1/catalog/sync \
  -H "Authorization: Bearer $TOKEN"

# Update listing price (optimistic locking)
curl -s -X PATCH "http://localhost:8081/api/v1/catalog/$LISTING_ID" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"price":124.99,"version":1}'
```

## 4. Promotions, Cart, Checkout, Payment & Cancellation

```bash
# List & create promotions
curl -s http://localhost:8081/api/v1/promotions -H "Authorization: Bearer $TOKEN"
curl -s -X POST http://localhost:8081/api/v1/promotions \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"code":"VIP20","discount_type":"fixed","discount_value":20.00,"min_subtotal":100.00}'

# Add item to cart (checks live stock on Inventory API)
curl -s -X POST http://localhost:8081/api/v1/cart/items \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"listing_id\":\"$LISTING_ID\",\"quantity\":2}"

curl -s http://localhost:8081/api/v1/cart -H "Authorization: Bearer $TOKEN"

# Checkout cart -> creates TTL stock reservation on Inventory API
ORDER_RESP=$(curl -s -X POST http://localhost:8081/api/v1/orders/checkout \
  -H "Authorization: Bearer $TOKEN" \
  -H "Idempotency-Key: $(uuidgen)" \
  -H "Content-Type: application/json" \
  -d '{"promo_code":"WELCOME10","allocation_strategy":"FIFO"}')
echo "$ORDER_RESP"
ORDER_ID=$(echo "$ORDER_RESP" | python3 -c "import sys,json; print(json.load(sys.stdin)['id'])")

# Pay order -> captures payment & fulfills reservation in Inventory API
curl -s -X POST "http://localhost:8081/api/v1/orders/$ORDER_ID/pay" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Idempotency-Key: $(uuidgen)" \
  -H "Content-Type: application/json" \
  -d '{"method":"card","last4":"4242"}'

# List & inspect orders
curl -s http://localhost:8081/api/v1/orders -H "Authorization: Bearer $TOKEN"
curl -s "http://localhost:8081/api/v1/orders/$ORDER_ID" -H "Authorization: Bearer $TOKEN"

# Cancel / refund order
curl -s -X POST "http://localhost:8081/api/v1/orders/$ORDER_ID/cancel" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Idempotency-Key: $(uuidgen)"
```

## 5. Sales Reports, Webhooks & Audit Logs

```bash
curl -s http://localhost:8081/api/v1/reports/sales -H "Authorization: Bearer $TOKEN"
curl -s http://localhost:8081/api/v1/webhooks/inventory/events -H "Authorization: Bearer $TOKEN"
curl -s http://localhost:8081/api/v1/audit-logs -H "Authorization: Bearer $TOKEN"
```
