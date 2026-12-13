package db

import (
	"context"
	"fmt"
	"time"

	"inventory-api/migrations"

	"inventory-api/internal/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"golang.org/x/crypto/bcrypt"
)

// Connect creates a configured PostgreSQL connection pool.
func Connect(ctx context.Context, databaseURL string) (*pgxpool.Pool, error) {
	cfg, err := pgxpool.ParseConfig(databaseURL)
	if err != nil {
		return nil, fmt.Errorf("parse database url: %w", err)
	}
	cfg.MaxConns = 20
	cfg.MinConns = 2
	cfg.MaxConnLifetime = 30 * time.Minute

	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		return nil, fmt.Errorf("connect postgres: %w", err)
	}
	if err := pool.Ping(ctx); err != nil {
		pool.Close()
		return nil, fmt.Errorf("ping postgres: %w", err)
	}
	return pool, nil
}

// Migrate executes the embedded schema SQL idempotently.
func Migrate(ctx context.Context, pool *pgxpool.Pool) error {
	_, err := pool.Exec(ctx, migrations.InitSQL)
	if err != nil {
		return fmt.Errorf("run migrations: %w", err)
	}
	return nil
}

// Seed populates demo data if no organizations exist yet.
func Seed(ctx context.Context, pool *pgxpool.Pool) error {
	var count int
	if err := pool.QueryRow(ctx, `SELECT COUNT(*) FROM organizations`).Scan(&count); err != nil {
		return err
	}
	if count > 0 {
		return nil
	}

	tx, err := pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)

	orgID := uuid.MustParse("11111111-1111-1111-1111-111111111111")
	if _, err := tx.Exec(ctx, `INSERT INTO organizations (id, name, slug) VALUES ($1, $2, $3)`,
		orgID, "Acme Logistics", "acme"); err != nil {
		return err
	}

	// Demo users
	users := []struct {
		id, email, pass, name, role string
	}{
		{"22222222-2222-2222-2222-222222222201", "admin@acme.local", "Admin123!", "Alex Admin", "admin"},
		{"22222222-2222-2222-2222-222222222202", "manager@acme.local", "Manager123!", "Morgan Manager", "inventory_manager"},
		{"22222222-2222-2222-2222-222222222203", "picker@acme.local", "Picker123!", "Pat Picker", "warehouse_picker"},
		{"22222222-2222-2222-2222-222222222204", "auditor@acme.local", "Auditor123!", "Avery Auditor", "auditor"},
	}
	for _, u := range users {
		hash, err := bcrypt.GenerateFromPassword([]byte(u.pass), bcrypt.DefaultCost)
		if err != nil {
			return err
		}
		if _, err := tx.Exec(ctx,
			`INSERT INTO users (id, organization_id, email, password_hash, full_name, role) VALUES ($1, $2, $3, $4, $5, $6)`,
			uuid.MustParse(u.id), orgID, u.email, string(hash), u.name, u.role); err != nil {
			return err
		}
	}

	// Warehouse -> Zone -> Aisle -> Bin hierarchy
	whMain := uuid.MustParse("33333333-3333-3333-3333-333333333301")
	zoneA := uuid.MustParse("33333333-3333-3333-3333-333333333302")
	aisle1 := uuid.MustParse("33333333-3333-3333-3333-333333333303")
	binA1 := uuid.MustParse("33333333-3333-3333-3333-333333333304")
	binA2 := uuid.MustParse("33333333-3333-3333-3333-333333333305")
	whEast := uuid.MustParse("33333333-3333-3333-3333-333333333306")

	locs := []struct {
		id     uuid.UUID
		parent *uuid.UUID
		level  string
		code   string
		name   string
		cap    int
	}{
		{whMain, nil, "warehouse", "WH-MAIN", "Main Distribution Center", 50000},
		{zoneA, &whMain, "zone", "WH-MAIN-ZA", "Zone A - Fast Movers", 15000},
		{aisle1, &zoneA, "aisle", "WH-MAIN-ZA-A1", "Aisle 01", 5000},
		{binA1, &aisle1, "bin", "BIN-A1-01", "Bin A1-01", 1000},
		{binA2, &aisle1, "bin", "BIN-A1-02", "Bin A1-02", 1000},
		{whEast, nil, "warehouse", "WH-EAST", "East Coast Hub", 25000},
	}
	for _, l := range locs {
		if _, err := tx.Exec(ctx,
			`INSERT INTO locations (id, organization_id, parent_id, level, code, name, capacity, status) VALUES ($1, $2, $3, $4, $5, $6, $7, 'active')`,
			l.id, orgID, l.parent, l.level, l.code, l.name, l.cap); err != nil {
			return err
		}
	}

	// Sample Products
	prod1 := uuid.MustParse("44444444-4444-4444-4444-444444444401")
	prod2 := uuid.MustParse("44444444-4444-4444-4444-444444444402")
	prod3 := uuid.MustParse("44444444-4444-4444-4444-444444444403")
	prod4 := uuid.MustParse("44444444-4444-4444-4444-444444444404")
	prod5 := uuid.MustParse("44444444-4444-4444-4444-444444444405")
	prod6 := uuid.MustParse("44444444-4444-4444-4444-444444444406")
	prod7 := uuid.MustParse("44444444-4444-4444-4444-444444444407")
	prod8 := uuid.MustParse("44444444-4444-4444-4444-444444444408")

	if _, err := tx.Exec(ctx, `
		INSERT INTO products (id, organization_id, sku, barcode, name, description, category, base_uom, uom_conversions, variants, unit_cost, reorder_point)
		VALUES
		($1, $9, 'SKU-KB-001', '890100100001', 'Mechanical Keyboard Pro', 'Hot-swappable 75% mechanical keyboard with tactile switches and aluminum frame', 'electronics', 'each', '{"box": 10, "pallet": 200}'::jsonb, '[{"color":"black","switch":"tactile"}]'::jsonb, 65.00, 20),
		($2, $9, 'SKU-MS-002', '890100100002', 'Ergonomic Wireless Mouse', 'USB-C rechargeable ergonomic mouse in graphite with dual-mode Bluetooth', 'electronics', 'each', '{"box": 20}'::jsonb, '[{"color":"graphite"}]'::jsonb, 28.50, 25),
		($3, $9, 'SKU-CB-003', '890100100003', 'Braided USB-C Cable 2m', '100W PD braided USB-C cable (2 meter) with reinforced aluminum connectors', 'accessories', 'each', '{"pack": 5, "carton": 50}'::jsonb, '[{"length":"2m"}]'::jsonb, 6.25, 50),
		($4, $9, 'SKU-DK-004', '890100100004', 'Thunderbolt 4 Pro Dock', '12-in-1 dual 4K display docking station with 96W host charging and 2.5GbE', 'electronics', 'each', '{"box": 8}'::jsonb, '[{"color":"space-gray"}]'::jsonb, 145.00, 12),
		($5, $9, 'SKU-MN-005', '890100100005', '27" 4K IPS Studio Monitor', 'Factory-calibrated UHD IPS monitor with 99% sRGB and USB-C single-cable power', 'displays', 'each', '{"pallet": 24}'::jsonb, '[{"size":"27in","panel":"IPS"}]'::jsonb, 260.00, 10),
		($6, $9, 'SKU-HD-006', '890100100006', 'Studio ANC Wireless Headset', 'Active noise-cancelling headset with multipoint Bluetooth and 40-hour battery', 'audio', 'each', '{"box": 12}'::jsonb, '[{"color":"matte-black"}]'::jsonb, 110.00, 15),
		($7, $9, 'SKU-ST-007', '890100100007', 'CNC Aluminum Laptop Stand', 'Precision-machined adjustable laptop riser with open airflow channel', 'workspace', 'each', '{"box": 15}'::jsonb, '[{"finish":"silver"}]'::jsonb, 32.00, 20),
		($8, $9, 'SKU-DM-008', '890100100008', 'Merino Wool Desk Mat XL', '900x400mm acoustic wool felt desk mat with anti-slip natural cork base', 'workspace', 'each', '{"box": 25}'::jsonb, '[{"color":"charcoal"}]'::jsonb, 19.50, 30)
	`, prod1, prod2, prod3, prod4, prod5, prod6, prod7, prod8, orgID); err != nil {
		return err
	}

	// Sample Supplier
	sup1 := uuid.MustParse("55555555-5555-5555-5555-555555555501")
	if _, err := tx.Exec(ctx, `
		INSERT INTO suppliers (id, organization_id, name, contact_email, phone, lead_time_days)
		VALUES ($1, $2, 'Apex Peripherals Mfg', 'orders@apexperipherals.example', '+1-555-0140', 5)
	`, sup1, orgID); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `
		INSERT INTO supplier_products (organization_id, supplier_id, product_id, supplier_sku, unit_cost, moq, lead_time_days)
		VALUES
		($1, $2, $3, 'APEX-KB-75', 62.00, 10, 5),
		($1, $2, $4, 'APEX-MS-ERG', 27.00, 20, 4),
		($1, $2, $5, 'APEX-TB4-12', 140.00, 5, 7)
	`, orgID, sup1, prod1, prod2, prod4); err != nil {
		return err
	}

	// Initial Stock Levels + Ledger
	stocks := []struct {
		prod uuid.UUID
		loc  uuid.UUID
		qty  int
		res  int
		cost float64
	}{
		{prod1, binA1, 45, 5, 65.00},
		{prod2, binA2, 18, 2, 28.50}, // low stock (available=16 < reorder_point=25)
		{prod3, whEast, 120, 0, 6.25},
		{prod4, binA1, 24, 0, 145.00},
		{prod5, whMain, 9, 1, 260.00}, // low stock (available=8 <= reorder_point=10)
		{prod6, binA2, 32, 0, 110.00},
		{prod7, whEast, 54, 0, 32.00},
		{prod8, whEast, 75, 0, 19.50},
	}
	for _, s := range stocks {
		if _, err := tx.Exec(ctx, `
			INSERT INTO stock_levels (organization_id, product_id, location_id, on_hand, reserved)
			VALUES ($1, $2, $3, $4, $5)
		`, orgID, s.prod, s.loc, s.qty, s.res); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `
			INSERT INTO stock_ledger (organization_id, product_id, location_id, movement_type, quantity_delta, reserved_delta, balance_after, unit_cost, reason_code, reference_type, actor_id)
			VALUES ($1, $2, $3, 'initial_seed', $4, $5, $4, $6, 'SEED', 'system', 'system')
		`, orgID, s.prod, s.loc, s.qty, s.res, s.cost); err != nil {
			return err
		}
	}

	return tx.Commit(ctx)
}
