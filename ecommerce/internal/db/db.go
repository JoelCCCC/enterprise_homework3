package db

import (
	"context"
	"fmt"
	"time"

	"ecommerce-api/internal/uuid"
	"ecommerce-api/migrations"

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

// Seed populates demo store, users, promo code, and storefront listings mapped to homework2's seeded inventory.
func Seed(ctx context.Context, pool *pgxpool.Pool) error {
	var count int
	if err := pool.QueryRow(ctx, `SELECT COUNT(*) FROM stores`).Scan(&count); err != nil {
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

	storeID := uuid.MustParse("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa")
	if _, err := tx.Exec(ctx, `INSERT INTO stores (id, name, slug, currency, tax_rate) VALUES ($1, $2, $3, 'USD', 0.0800)`,
		storeID, "Acme Storefront", "acme-shop"); err != nil {
		return err
	}

	users := []struct {
		id, email, pass, name, role string
	}{
		{"bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbb01", "admin@shop.local", "Admin123!", "Shop Admin", "admin"},
		{"bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbb02", "manager@shop.local", "Manager123!", "Store Manager", "store_manager"},
		{"bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbb03", "customer@shop.local", "Customer123!", "Casey Customer", "customer"},
	}
	for _, u := range users {
		hash, err := bcrypt.GenerateFromPassword([]byte(u.pass), bcrypt.DefaultCost)
		if err != nil {
			return err
		}
		if _, err := tx.Exec(ctx,
			`INSERT INTO users (id, store_id, email, password_hash, full_name, role) VALUES ($1, $2, $3, $4, $5, $6)`,
			uuid.MustParse(u.id), storeID, u.email, string(hash), u.name, u.role); err != nil {
			return err
		}
	}

	// Default customer address
	if _, err := tx.Exec(ctx, `
		INSERT INTO customer_addresses (store_id, user_id, label, recipient_name, line1, city, state, postal_code, country, is_default)
		VALUES ($1, $2, 'home', 'Casey Customer', '742 Evergreen Terrace', 'Austin', 'TX', '78701', 'US', TRUE)
	`, storeID, uuid.MustParse("bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbb03")); err != nil {
		return err
	}

	// Storefront listings linked 1:1 to homework2's seeded inventory products and locations
	list1 := uuid.MustParse("cccccccc-cccc-cccc-cccc-cccccccccc01")
	list2 := uuid.MustParse("cccccccc-cccc-cccc-cccc-cccccccccc02")
	list3 := uuid.MustParse("cccccccc-cccc-cccc-cccc-cccccccccc03")
	list4 := uuid.MustParse("cccccccc-cccc-cccc-cccc-cccccccccc04")
	list5 := uuid.MustParse("cccccccc-cccc-cccc-cccc-cccccccccc05")
	list6 := uuid.MustParse("cccccccc-cccc-cccc-cccc-cccccccccc06")
	list7 := uuid.MustParse("cccccccc-cccc-cccc-cccc-cccccccccc07")
	list8 := uuid.MustParse("cccccccc-cccc-cccc-cccc-cccccccccc08")

	if _, err := tx.Exec(ctx, `
		INSERT INTO storefront_listings (id, store_id, inventory_product_id, default_location_id, sku, slug, title, description, category, price, compare_at_price, image_url, cached_available, low_stock_alert, last_synced_at)
		VALUES
		($2, $1, '44444444-4444-4444-4444-444444444401', '33333333-3333-3333-3333-333333333304', 'SKU-KB-001', 'mechanical-keyboard-pro', 'Mechanical Keyboard Pro', 'Hot-swappable 75% mechanical keyboard with tactile switches and CNC aluminum frame.', 'electronics', 119.99, 139.99, '/images/products/keyboard.webp', 40, FALSE, NOW()),
		($3, $1, '44444444-4444-4444-4444-444444444402', '33333333-3333-3333-3333-333333333305', 'SKU-MS-002', 'ergonomic-wireless-mouse', 'Ergonomic Wireless Mouse', 'USB-C rechargeable ergonomic mouse in graphite with dual-mode wireless connectivity.', 'electronics', 49.99, 59.99, '/images/products/mouse.webp', 16, TRUE, NOW()),
		($4, $1, '44444444-4444-4444-4444-444444444403', '33333333-3333-3333-3333-333333333306', 'SKU-CB-003', 'braided-usb-c-cable-2m', 'Braided USB-C Cable 2m', '100W Power Delivery braided USB-C cable (2 meter) with reinforced aluminum shells.', 'accessories', 14.99, NULL, '/images/products/cable.webp', 120, FALSE, NOW()),
		($5, $1, '44444444-4444-4444-4444-444444444404', '33333333-3333-3333-3333-333333333304', 'SKU-DK-004', 'thunderbolt-4-pro-dock', 'Thunderbolt 4 Pro Dock', '12-in-1 dual 4K display docking station with 96W host charging and 2.5Gb Ethernet.', 'electronics', 249.99, 289.99, '/images/products/dock.webp', 24, FALSE, NOW()),
		($6, $1, '44444444-4444-4444-4444-444444444405', '33333333-3333-3333-3333-333333333301', 'SKU-MN-005', '27-4k-ips-studio-monitor', '27" 4K IPS Studio Monitor', 'Factory-calibrated UHD IPS display with 99% sRGB coverage and single-cable USB-C power.', 'displays', 449.99, 499.99, '/images/products/monitor.webp', 8, TRUE, NOW()),
		($7, $1, '44444444-4444-4444-4444-444444444406', '33333333-3333-3333-3333-333333333305', 'SKU-HD-006', 'studio-anc-wireless-headset', 'Studio ANC Wireless Headset', 'Active noise-cancelling headset with multipoint Bluetooth and 40-hour battery life.', 'audio', 189.99, 219.99, '/images/products/headset.webp', 32, FALSE, NOW()),
		($8, $1, '44444444-4444-4444-4444-444444444407', '33333333-3333-3333-3333-333333333306', 'SKU-ST-007', 'cnc-aluminum-laptop-stand', 'CNC Aluminum Laptop Stand', 'Precision-machined adjustable laptop riser with open thermal airflow channel.', 'workspace', 59.99, 69.99, '/images/products/stand.webp', 54, FALSE, NOW()),
		($9, $1, '44444444-4444-4444-4444-444444444408', '33333333-3333-3333-3333-333333333306', 'SKU-DM-008', 'merino-wool-desk-mat-xl', 'Merino Wool Desk Mat XL', '900x400mm acoustic wool felt desk mat with anti-slip natural cork underside.', 'workspace', 39.99, NULL, '/images/products/deskmat.webp', 75, FALSE, NOW())
	`, storeID, list1, list2, list3, list4, list5, list6, list7, list8); err != nil {
		return err
	}

	// Sample Promo Codes
	if _, err := tx.Exec(ctx, `
		INSERT INTO promotions (store_id, code, discount_type, discount_value, min_subtotal, max_uses, used_count, is_active)
		VALUES
		($1, 'WELCOME10', 'percent', 10.00, 25.00, 1000, 2, TRUE),
		($1, 'SAVE20', 'fixed', 20.00, 150.00, 500, 1, TRUE)
	`, storeID); err != nil {
		return err
	}

	// Seed realistic historical orders so Sales Reports, Orders Pull, and Storefront Orders look authentic on startup
	custID := uuid.MustParse("bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbb03")
	ord1 := uuid.MustParse("dddddddd-dddd-dddd-dddd-dddddddddd01")
	ord2 := uuid.MustParse("dddddddd-dddd-dddd-dddd-dddddddddd02")
	ord3 := uuid.MustParse("dddddddd-dddd-dddd-dddd-dddddddddd03")

	shipJSON := `{"recipient_name":"Casey Customer","line1":"742 Evergreen Terrace","city":"Austin","state":"TX","postal_code":"78701","country":"US"}`
	if _, err := tx.Exec(ctx, `
		INSERT INTO orders (id, store_id, order_number, user_id, status, promo_code, subtotal, discount_amount, tax_amount, shipping_amount, total_amount, currency, shipping_address, created_at, updated_at)
		VALUES
		($2, $1, 'ORD-SEED1001', $5, 'fulfilled', 'WELCOME10', 169.98, 17.00, 12.24, 0.00, 165.22, 'USD', $6::jsonb, NOW() - INTERVAL '4 days', NOW() - INTERVAL '4 days'),
		($3, $1, 'ORD-SEED1002', $5, 'fulfilled', 'SAVE20', 449.99, 20.00, 34.40, 0.00, 464.39, 'USD', $6::jsonb, NOW() - INTERVAL '2 days', NOW() - INTERVAL '2 days'),
		($4, $1, 'ORD-SEED1003', $5, 'fulfilled', 'WELCOME10', 289.97, 29.00, 20.88, 0.00, 281.85, 'USD', $6::jsonb, NOW() - INTERVAL '1 day', NOW() - INTERVAL '1 day')
	`, storeID, ord1, ord2, ord3, custID, shipJSON); err != nil {
		return err
	}

	if _, err := tx.Exec(ctx, `
		INSERT INTO order_items (order_id, listing_id, inventory_product_id, location_id, sku, title, unit_price, quantity, line_total)
		VALUES
		($1, $4, '44444444-4444-4444-4444-444444444401', '33333333-3333-3333-3333-333333333304', 'SKU-KB-001', 'Mechanical Keyboard Pro', 119.99, 1, 119.99),
		($1, $5, '44444444-4444-4444-4444-444444444402', '33333333-3333-3333-3333-333333333305', 'SKU-MS-002', 'Ergonomic Wireless Mouse', 49.99, 1, 49.99),
		($2, $6, '44444444-4444-4444-4444-444444444405', '33333333-3333-3333-3333-333333333301', 'SKU-MN-005', '27" 4K IPS Studio Monitor', 449.99, 1, 449.99),
		($3, $7, '44444444-4444-4444-4444-444444444406', '33333333-3333-3333-3333-333333333305', 'SKU-HD-006', 'Studio ANC Wireless Headset', 189.99, 1, 189.99),
		($3, $8, '44444444-4444-4444-4444-444444444407', '33333333-3333-3333-3333-333333333306', 'SKU-ST-007', 'CNC Aluminum Laptop Stand', 59.99, 1, 59.99),
		($3, $9, '44444444-4444-4444-4444-444444444408', '33333333-3333-3333-3333-333333333306', 'SKU-DM-008', 'Merino Wool Desk Mat XL', 39.99, 1, 39.99)
	`, ord1, ord2, ord3, list1, list2, list5, list6, list7, list8); err != nil {
		return err
	}

	if _, err := tx.Exec(ctx, `
		INSERT INTO payments (store_id, order_id, method, provider_ref, last4, amount, currency, status, created_at)
		VALUES
		($1, $2, 'card', 'pay_seed1001captured', '4242', 165.22, 'USD', 'captured', NOW() - INTERVAL '4 days'),
		($1, $3, 'card', 'pay_seed1002captured', '4242', 464.39, 'USD', 'captured', NOW() - INTERVAL '2 days'),
		($1, $4, 'ach',  'pay_seed1003captured', '8812', 281.85, 'USD', 'captured', NOW() - INTERVAL '1 day')
	`, storeID, ord1, ord2, ord3); err != nil {
		return err
	}

	if _, err := tx.Exec(ctx, `
		INSERT INTO order_events (order_id, event_type, actor_id, created_at)
		VALUES
		($1, 'order.created_and_reserved', $4, NOW() - INTERVAL '4 days'),
		($1, 'order.paid_and_fulfilled', $4, NOW() - INTERVAL '4 days' + INTERVAL '2 minutes'),
		($2, 'order.created_and_reserved', $4, NOW() - INTERVAL '2 days'),
		($2, 'order.paid_and_fulfilled', $4, NOW() - INTERVAL '2 days' + INTERVAL '3 minutes'),
		($3, 'order.created_and_reserved', $4, NOW() - INTERVAL '1 day'),
		($3, 'order.paid_and_fulfilled', $4, NOW() - INTERVAL '1 day' + INTERVAL '1 minute')
	`, ord1, ord2, ord3, custID.String()); err != nil {
		return err
	}

	return tx.Commit(ctx)
}
