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
	if _, err := tx.Exec(ctx, `
		INSERT INTO storefront_listings (store_id, inventory_product_id, default_location_id, sku, slug, title, description, category, price, compare_at_price, cached_available)
		VALUES
		($1, '44444444-4444-4444-4444-444444444401', '33333333-3333-3333-3333-333333333304', 'SKU-KB-001', 'mechanical-keyboard-pro', 'Mechanical Keyboard Pro', 'Hot-swappable 75% mechanical keyboard with tactile switches', 'electronics', 119.99, 139.99, 40),
		($1, '44444444-4444-4444-4444-444444444402', '33333333-3333-3333-3333-333333333305', 'SKU-MS-002', 'ergonomic-wireless-mouse', 'Ergonomic Wireless Mouse', 'USB-C rechargeable ergonomic mouse in graphite', 'electronics', 49.99, 59.99, 16),
		($1, '44444444-4444-4444-4444-444444444403', '33333333-3333-3333-3333-333333333306', 'SKU-CB-003', 'braided-usb-c-cable-2m', 'Braided USB-C Cable 2m', '100W PD braided USB-C cable (2 meter)', 'accessories', 14.99, NULL, 120)
	`, storeID); err != nil {
		return err
	}

	// Sample Promo Code
	if _, err := tx.Exec(ctx, `
		INSERT INTO promotions (store_id, code, discount_type, discount_value, min_subtotal, max_uses, is_active)
		VALUES ($1, 'WELCOME10', 'percent', 10.00, 25.00, 1000, TRUE)
	`, storeID); err != nil {
		return err
	}

	return tx.Commit(ctx)
}
