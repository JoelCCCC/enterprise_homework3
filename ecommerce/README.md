# E-Commerce Storefront & Order API (Go + PostgreSQL)

A Go + PostgreSQL headless E-Commerce API designed for a Next.js frontend and connected directly to the Inventory Management API (`../homework2`).

## Integration Architecture
- **Catalog Sync & Live Stock**: `POST /api/v1/catalog/sync` and `GET /api/v1/catalog/{id}/availability` query `homework2`'s `GET /api/v1/products` and `GET /api/v1/stock`.
- **Checkout Stock Reservations**: `POST /api/v1/orders/checkout` creates TTL soft-locks in `homework2` via `POST /api/v1/reservations` (with automatic compensating `release` if any item fails `INSUFFICIENT_STOCK`).
- **Payment Fulfillment & Cancellation**: `POST /api/v1/orders/{id}/pay` calls `POST /api/v1/reservations/{id}/fulfill` to deduct `on_hand` & `reserved`; `POST /api/v1/orders/{id}/cancel` calls `POST /api/v1/reservations/{id}/release`.
- **HMAC Webhook Sync**: `POST /api/v1/webhooks/inventory` verifies `X-Inventory-Signature` (`sha256=...`) from `homework2` and updates `cached_available` / `low_stock_alert`.

## Quick Start

Ensure the Inventory API (`../homework2`) is running on `http://localhost:8080`, then start E-Commerce:
```bash
docker compose up --build -d
```
Open:
- **Next.js Storefront**: http://localhost:3001/
- **Django Reporting Hub**: http://localhost:8000/ (Sales Report, Orders Pull, System Report)
- **API Root**: http://localhost:8081/
- **OpenAPI Docs**: http://localhost:8081/docs
- **Health**: http://localhost:8081/health/ready

### Running the Next.js Frontend Locally
```bash
cd frontend
cp .env.example .env.local
npm install
npm run dev -- -p 3001
```
Then open http://localhost:3001/.

## Demo Credentials (Seeded Automatically)
- **Admin**: `admin@shop.local` / `Admin123!`
- **Store Manager**: `manager@shop.local` / `Manager123!`
- **Customer**: `customer@shop.local` / `Customer123!`
- **Promo Codes**: `WELCOME10` (10% off orders >= $25), `SAVE20` ($20 off orders >= $150)
