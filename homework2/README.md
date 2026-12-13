# Inventory Management API & Web UI (Go + PostgreSQL)

A Go + PostgreSQL Inventory Management system with transactional stock integrity (`SELECT ... FOR UPDATE` + optimistic locking), an append-only immutable stock ledger, RBAC + location-scoped authorization, idempotency keys, HMAC-signed webhooks, OpenAPI docs, and an embedded Web UI.

## Quick Start

### Using Docker Compose
```bash
docker compose up --build
```
Then open:
- **Next.js Frontend**: http://localhost:3000/
- **Legacy Embedded UI**: http://localhost:8080/
- **OpenAPI Docs**: http://localhost:8080/docs
- **Health**: http://localhost:8080/health/ready

### Running the Next.js Frontend Locally
```bash
cd frontend
cp .env.example .env.local
npm install
npm run dev
```
Then open http://localhost:3000/.

### Running Locally
```bash
export DATABASE_URL="postgres://postgres:postgres@localhost:5432/inventory?sslmode=disable"
export JWT_SECRET="replace-with-32-byte-secret"
go run ./cmd/server
```

## Demo Credentials (Seeded Automatically)
- **Admin**: `admin@acme.local` / `Admin123!`
- **Inventory Manager**: `manager@acme.local` / `Manager123!`
- **Warehouse Picker**: `picker@acme.local` / `Picker123!`
- **Auditor**: `auditor@acme.local` / `Auditor123!`
