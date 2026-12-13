# Acme Enterprise Reporting System (Django)

A Django 6 + PostgreSQL reporting service integrated with both the E-Commerce Storefront API (`../ecommerce`) and the Inventory Management API (`../homework2`).

## Capabilities
- **System Reports (`/system/`, `/api/reports/system/`)**: Live service health, latency, DB pool & runtime metrics across Storefront API, Inventory API, and Django Reporting DB, plus warehouse valuation, low-stock & dead-stock diagnostics, actionable alerts, and persisted `SystemSnapshot` history.
- **Sales Reports (`/sales/`, `/api/reports/sales/`)**: Gross & net revenue, discounts, tax, shipping, AOV, conversion rate, daily revenue trends, top-selling SKUs, category mix, promo code performance, and payment method breakdown with date-range & category filters.
- **Orders Pull & Reporting (`/orders/`, `/api/reports/orders/`, `POST /api/reports/orders/pull/`)**: Pulls live orders (with line items, customer details, payment receipt, and shipping address) from the Storefront API into Django's `PulledOrder` store with search, status/promo/date filters, and expandable line-item inspection.
- **CSV & JSON Exports**: Append `?format=csv` or `?format=json` to Sales, Orders, and System report endpoints (CSV outputs neutralize spreadsheet formula injection).

## Running Locally
```bash
cd reporting
python3 manage.py migrate
python3 manage.py seed_reporting --sync
python3 manage.py runserver 0.0.0.0:8000
```

Open:
- **Reporting Dashboard**: http://localhost:8000/
- **Django Admin**: http://localhost:8000/admin/
- **Health**: http://localhost:8000/health/ready

## Default Staff Credentials (Seeded Automatically)
- **Username**: `admin`
- **Password**: `Admin123!` (override via `REPORTING_ADMIN_PASSWORD`)
