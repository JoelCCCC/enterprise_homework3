package handlers

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"math"
	"net/http"
	"runtime"
	"strings"
	"time"

	"ecommerce-api/internal/apperror"
	"ecommerce-api/internal/auth"
	"ecommerce-api/internal/config"
	"ecommerce-api/internal/inventory"
	"ecommerce-api/internal/middleware"
	"ecommerce-api/internal/uuid"

	"github.com/jackc/pgx/v5/pgxpool"
)

var ecomStartedAt = time.Now().UTC()

type WebhookReportHandler struct {
	Pool *pgxpool.Pool
	Cfg  config.Config
	Inv  inventory.Client
}

// ReceiveInventoryWebhook processes HMAC-SHA256 signed events emitted by the Inventory API.
func (h *WebhookReportHandler) ReceiveInventoryWebhook(w http.ResponseWriter, r *http.Request) {
	reqID := middleware.RequestIDFromContext(r.Context())
	body, err := io.ReadAll(r.Body)
	if err != nil {
		apperror.WriteProblem(w, r, apperror.Validation("Failed to read webhook body", nil), reqID)
		return
	}

	eventType := r.Header.Get("X-Inventory-Event")
	sigHeader := strings.TrimPrefix(r.Header.Get("X-Inventory-Signature"), "sha256=")

	sigValid := true
	if h.Cfg.InventoryWebhookSecret != "" {
		mac := hmac.New(sha256.New, []byte(h.Cfg.InventoryWebhookSecret))
		mac.Write(body)
		expected := hex.EncodeToString(mac.Sum(nil))
		sigValid = sigHeader != "" && hmac.Equal([]byte(sigHeader), []byte(expected))
	}

	_, _ = h.Pool.Exec(r.Context(), `
		INSERT INTO inbound_webhook_events (event_type, payload, signature_valid)
		VALUES ($1, $2, $3)
	`, eventType, body, sigValid)

	if !sigValid {
		apperror.WriteProblem(w, r, apperror.Unauthorized("Invalid webhook HMAC signature"), reqID)
		return
	}

	var payload struct {
		EventType string    `json:"event_type"`
		ProductID uuid.UUID `json:"product_id"`
		SKU       string    `json:"sku"`
		Available *int      `json:"available"`
	}
	if json.Unmarshal(body, &payload) == nil {
		if eventType == "" {
			eventType = payload.EventType
		}
		switch eventType {
		case "stock.updated":
			if payload.Available != nil {
				_, _ = h.Pool.Exec(r.Context(), `
					UPDATE storefront_listings
					SET cached_available = $1, last_synced_at = NOW(), updated_at = NOW()
					WHERE (inventory_product_id = $2 OR sku = $3) AND deleted_at IS NULL
				`, *payload.Available, payload.ProductID, payload.SKU)
			}
		case "stock.low":
			_, _ = h.Pool.Exec(r.Context(), `
				UPDATE storefront_listings
				SET low_stock_alert = TRUE, cached_available = COALESCE($1, cached_available), last_synced_at = NOW(), updated_at = NOW()
				WHERE (inventory_product_id = $2 OR sku = $3) AND deleted_at IS NULL
			`, payload.Available, payload.ProductID, payload.SKU)
		}
	}

	middleware.WriteJSON(w, http.StatusOK, map[string]any{"received": true, "event_type": eventType})
}

func (h *WebhookReportHandler) ListWebhookEvents(w http.ResponseWriter, r *http.Request) {
	reqID := middleware.RequestIDFromContext(r.Context())
	rows, err := h.Pool.Query(r.Context(), `
		SELECT id, event_type, payload, signature_valid, received_at
		FROM inbound_webhook_events ORDER BY received_at DESC LIMIT 50
	`)
	if err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}
	defer rows.Close()

	type evt struct {
		ID             uuid.UUID `json:"id"`
		EventType      string    `json:"event_type"`
		Payload        any       `json:"payload"`
		SignatureValid bool      `json:"signature_valid"`
		ReceivedAt     time.Time `json:"received_at"`
	}
	out := make([]evt, 0)
	for rows.Next() {
		var e evt
		if rows.Scan(&e.ID, &e.EventType, &e.Payload, &e.SignatureValid, &e.ReceivedAt) == nil {
			out = append(out, e)
		}
	}
	middleware.WriteJSON(w, http.StatusOK, map[string]any{"items": out})
}

func (h *WebhookReportHandler) SalesReport(w http.ResponseWriter, r *http.Request) {
	reqID := middleware.RequestIDFromContext(r.Context())
	id, _ := auth.FromContext(r.Context())

	var totalOrders, fulfilledOrders, pendingOrders, cancelledOrders int
	var grossRevenue, avgOrderValue float64
	err := h.Pool.QueryRow(r.Context(), `
		SELECT COUNT(*),
		       COUNT(*) FILTER (WHERE status IN ('paid','fulfilled')),
		       COUNT(*) FILTER (WHERE status = 'pending_payment'),
		       COUNT(*) FILTER (WHERE status IN ('cancelled','refunded')),
		       COALESCE(SUM(total_amount) FILTER (WHERE status IN ('paid','fulfilled')), 0)::float8,
		       COALESCE(AVG(total_amount) FILTER (WHERE status IN ('paid','fulfilled')), 0)::float8
		FROM orders WHERE store_id = $1
	`, id.StoreID).Scan(&totalOrders, &fulfilledOrders, &pendingOrders, &cancelledOrders, &grossRevenue, &avgOrderValue)
	if err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}

	rows, err := h.Pool.Query(r.Context(), `
		SELECT oi.sku, oi.title, SUM(oi.quantity) AS units_sold, COALESCE(SUM(oi.line_total), 0)::float8 AS revenue
		FROM order_items oi
		JOIN orders o ON o.id = oi.order_id
		WHERE o.store_id = $1 AND o.status IN ('paid','fulfilled')
		GROUP BY oi.sku, oi.title
		ORDER BY revenue DESC LIMIT 10
	`, id.StoreID)
	if err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}
	defer rows.Close()

	type topSKU struct {
		SKU       string  `json:"sku"`
		Title     string  `json:"title"`
		UnitsSold int     `json:"units_sold"`
		Revenue   float64 `json:"revenue"`
	}
	top := make([]topSKU, 0)
	for rows.Next() {
		var t topSKU
		if rows.Scan(&t.SKU, &t.Title, &t.UnitsSold, &t.Revenue) == nil {
			top = append(top, t)
		}
	}

	middleware.WriteJSON(w, http.StatusOK, map[string]any{
		"total_orders":     totalOrders,
		"fulfilled_orders": fulfilledOrders,
		"pending_orders":   pendingOrders,
		"cancelled_orders": cancelledOrders,
		"gross_revenue":    roundMoney(grossRevenue),
		"avg_order_value":  roundMoney(avgOrderValue),
		"top_products":     top,
	})
}

func (h *WebhookReportHandler) Live(w http.ResponseWriter, r *http.Request) {
	middleware.WriteJSON(w, http.StatusOK, map[string]any{"status": "alive"})
}

func (h *WebhookReportHandler) Ready(w http.ResponseWriter, r *http.Request) {
	if err := h.Pool.Ping(r.Context()); err != nil {
		middleware.WriteJSON(w, http.StatusServiceUnavailable, map[string]any{"status": "not_ready", "db": "down"})
		return
	}
	invStatus := "up"
	if h.Inv != nil {
		if err := h.Inv.PingReady(r.Context()); err != nil {
			invStatus = "unreachable"
		}
	}
	middleware.WriteJSON(w, http.StatusOK, map[string]any{
		"status":        "ready",
		"db":            "up",
		"inventory_api": invStatus,
	})
}

// SystemMetrics returns live operational telemetry for the Django Reporting System.
func (h *WebhookReportHandler) SystemMetrics(w http.ResponseWriter, r *http.Request) {
	id, _ := auth.FromContext(r.Context())
	now := time.Now().UTC()

	var totalListings, publishedListings, draftListings, inStockListings, outOfStockListings, lowStockListings, totalCachedUnits int
	var lastSyncedAt *time.Time
	_ = h.Pool.QueryRow(r.Context(), `
		SELECT COUNT(*),
		       COUNT(*) FILTER (WHERE is_published = TRUE),
		       COUNT(*) FILTER (WHERE is_published = FALSE),
		       COUNT(*) FILTER (WHERE cached_available > 0 AND is_published = TRUE),
		       COUNT(*) FILTER (WHERE cached_available = 0 AND is_published = TRUE),
		       COUNT(*) FILTER (WHERE low_stock_alert = TRUE AND is_published = TRUE),
		       COALESCE(SUM(cached_available), 0),
		       MAX(last_synced_at)
		FROM storefront_listings
		WHERE store_id = $1 AND deleted_at IS NULL
	`, id.StoreID).Scan(&totalListings, &publishedListings, &draftListings, &inStockListings, &outOfStockListings, &lowStockListings, &totalCachedUnits, &lastSyncedAt)

	usersByRole := map[string]int{"admin": 0, "store_manager": 0, "support": 0, "customer": 0}
	totalUsers := 0
	if rows, err := h.Pool.Query(r.Context(), `SELECT role, COUNT(*) FROM users WHERE store_id = $1 AND is_active = TRUE GROUP BY role`, id.StoreID); err == nil {
		for rows.Next() {
			var role string
			var cnt int
			if rows.Scan(&role, &cnt) == nil {
				usersByRole[role] = cnt
				totalUsers += cnt
			}
		}
		rows.Close()
	}

	var activeAPIKeys, activePromos, promoRedemptions, activeCarts, savedAddresses, idempotencyCount int
	_ = h.Pool.QueryRow(r.Context(), `SELECT COUNT(*) FROM api_keys WHERE store_id = $1 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > NOW())`, id.StoreID).Scan(&activeAPIKeys)
	_ = h.Pool.QueryRow(r.Context(), `SELECT COUNT(*) FILTER (WHERE is_active = TRUE), COALESCE(SUM(used_count), 0) FROM promotions WHERE store_id = $1`, id.StoreID).Scan(&activePromos, &promoRedemptions)
	_ = h.Pool.QueryRow(r.Context(), `SELECT COUNT(DISTINCT c.id) FROM carts c JOIN cart_items ci ON ci.cart_id = c.id WHERE c.store_id = $1`, id.StoreID).Scan(&activeCarts)
	_ = h.Pool.QueryRow(r.Context(), `SELECT COUNT(*) FROM customer_addresses WHERE store_id = $1`, id.StoreID).Scan(&savedAddresses)
	_ = h.Pool.QueryRow(r.Context(), `SELECT COUNT(*) FROM idempotency_keys WHERE store_id = $1`, id.StoreID).Scan(&idempotencyCount)

	var ordPending, ordPaid, ordFulfilled, ordCancelled, ordRefunded, pendingExpired, pendingExpiringSoon int
	_ = h.Pool.QueryRow(r.Context(), `
		SELECT COUNT(*) FILTER (WHERE status = 'pending_payment'),
		       COUNT(*) FILTER (WHERE status = 'paid'),
		       COUNT(*) FILTER (WHERE status = 'fulfilled'),
		       COUNT(*) FILTER (WHERE status = 'cancelled'),
		       COUNT(*) FILTER (WHERE status = 'refunded'),
		       COUNT(*) FILTER (WHERE status = 'pending_payment' AND reservation_expires_at IS NOT NULL AND reservation_expires_at <= NOW()),
		       COUNT(*) FILTER (WHERE status = 'pending_payment' AND reservation_expires_at IS NOT NULL AND reservation_expires_at > NOW() AND reservation_expires_at <= NOW() + INTERVAL '5 minutes')
		FROM orders WHERE store_id = $1
	`, id.StoreID).Scan(&ordPending, &ordPaid, &ordFulfilled, &ordCancelled, &ordRefunded, &pendingExpired, &pendingExpiringSoon)

	var payCaptured, payRefunded, payFailed int
	_ = h.Pool.QueryRow(r.Context(), `
		SELECT COUNT(*) FILTER (WHERE status = 'captured'),
		       COUNT(*) FILTER (WHERE status = 'refunded'),
		       COUNT(*) FILTER (WHERE status = 'failed')
		FROM payments WHERE store_id = $1
	`, id.StoreID).Scan(&payCaptured, &payRefunded, &payFailed)

	var whTotal, whValid, whInvalid, audit24h, audit7d int
	_ = h.Pool.QueryRow(r.Context(), `
		SELECT COUNT(*),
		       COUNT(*) FILTER (WHERE signature_valid = TRUE),
		       COUNT(*) FILTER (WHERE signature_valid = FALSE)
		FROM inbound_webhook_events
	`).Scan(&whTotal, &whValid, &whInvalid)
	_ = h.Pool.QueryRow(r.Context(), `SELECT COUNT(*) FROM audit_logs WHERE store_id = $1 AND created_at >= NOW() - INTERVAL '24 hours'`, id.StoreID).Scan(&audit24h)
	_ = h.Pool.QueryRow(r.Context(), `SELECT COUNT(*) FROM audit_logs WHERE store_id = $1 AND created_at >= NOW() - INTERVAL '7 days'`, id.StoreID).Scan(&audit7d)

	stat := h.Pool.Stat()
	var mem runtime.MemStats
	runtime.ReadMemStats(&mem)

	middleware.WriteJSON(w, http.StatusOK, map[string]any{
		"generated_at": now,
		"service": map[string]any{
			"name":           "ecommerce-api",
			"status":         "healthy",
			"started_at":     ecomStartedAt,
			"uptime_seconds": int64(now.Sub(ecomStartedAt).Seconds()),
			"go_version":     runtime.Version(),
			"goroutines":     runtime.NumGoroutine(),
			"mem_alloc_mb":   math.Round((float64(mem.Alloc)/(1024*1024))*100) / 100,
		},
		"database": map[string]any{
			"status":         "up",
			"acquired_conns": stat.AcquiredConns(),
			"idle_conns":     stat.IdleConns(),
			"total_conns":    stat.TotalConns(),
			"max_conns":      stat.MaxConns(),
		},
		"catalog": map[string]any{
			"total_listings":       totalListings,
			"published_listings":   publishedListings,
			"draft_listings":       draftListings,
			"in_stock_listings":    inStockListings,
			"out_of_stock_listings": outOfStockListings,
			"low_stock_listings":   lowStockListings,
			"total_cached_units":   totalCachedUnits,
			"last_synced_at":       lastSyncedAt,
		},
		"store_operations": map[string]any{
			"total_users":            totalUsers,
			"users_by_role":          usersByRole,
			"active_api_keys":        activeAPIKeys,
			"active_promotions":      activePromos,
			"promo_redemptions":      promoRedemptions,
			"active_carts":           activeCarts,
			"saved_addresses":        savedAddresses,
			"idempotency_keys_count": idempotencyCount,
		},
		"orders_pipeline": map[string]any{
			"pending_payment":       ordPending,
			"paid":                  ordPaid,
			"fulfilled":             ordFulfilled,
			"cancelled":             ordCancelled,
			"refunded":              ordRefunded,
			"total":                 ordPending + ordPaid + ordFulfilled + ordCancelled + ordRefunded,
			"pending_expired":       pendingExpired,
			"pending_expiring_soon": pendingExpiringSoon,
			"payments_captured":     payCaptured,
			"payments_refunded":     payRefunded,
			"payments_failed":       payFailed,
		},
		"webhooks_and_audit": map[string]any{
			"total_webhooks":           whTotal,
			"valid_signature_webhooks": whValid,
			"invalid_signature_webhooks": whInvalid,
			"audit_events_24h":         audit24h,
			"audit_events_7d":          audit7d,
		},
	})
}
