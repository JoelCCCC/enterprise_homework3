package handlers

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/csv"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"log/slog"
	"math"
	"net/http"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"time"

	"inventory-api/internal/apperror"
	"inventory-api/internal/auth"
	"inventory-api/internal/middleware"

	"inventory-api/internal/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

var serviceStartedAt = time.Now().UTC()

type WebhookDispatcher struct {
	Pool   *pgxpool.Pool
	Logger *slog.Logger
	Client *http.Client
}

func NewWebhookDispatcher(pool *pgxpool.Pool, logger *slog.Logger) *WebhookDispatcher {
	return &WebhookDispatcher{
		Pool:   pool,
		Logger: logger,
		Client: &http.Client{Timeout: 8 * time.Second},
	}
}

func (d *WebhookDispatcher) EnqueueEvent(ctx context.Context, orgID uuid.UUID, eventType string, payload map[string]any) {
	if d == nil || d.Pool == nil {
		return
	}
	payload["event_type"] = eventType
	payload["occurred_at"] = time.Now().UTC().Format(time.RFC3339)
	raw, _ := json.Marshal(payload)

	rows, err := d.Pool.Query(ctx, `
		SELECT id, events FROM webhook_endpoints
		WHERE organization_id = $1 AND is_active = TRUE
	`, orgID)
	if err != nil {
		return
	}
	defer rows.Close()

	for rows.Next() {
		var epID uuid.UUID
		var events []string
		if err := rows.Scan(&epID, &events); err != nil {
			continue
		}
		if len(events) == 0 || slices.Contains(events, "*") || slices.Contains(events, eventType) {
			_, _ = d.Pool.Exec(ctx, `
				INSERT INTO webhook_deliveries (organization_id, endpoint_id, event_type, payload, status)
				VALUES ($1, $2, $3, $4, 'pending')
			`, orgID, epID, eventType, raw)
		}
	}
}

func (d *WebhookDispatcher) Start(ctx context.Context) {
	ticker := time.NewTicker(5 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			d.processPending(ctx)
		}
	}
}

func (d *WebhookDispatcher) processPending(ctx context.Context) {
	rows, err := d.Pool.Query(ctx, `
		SELECT wd.id, wd.event_type, wd.payload, wd.attempts, we.url, we.secret
		FROM webhook_deliveries wd
		JOIN webhook_endpoints we ON we.id = wd.endpoint_id
		WHERE wd.status = 'pending' AND wd.next_retry_at <= NOW() AND we.is_active = TRUE
		ORDER BY wd.created_at ASC
		LIMIT 20
	`)
	if err != nil {
		return
	}
	defer rows.Close()

	type job struct {
		id        uuid.UUID
		eventType string
		payload   []byte
		attempts  int
		url       string
		secret    string
	}
	var jobs []job
	for rows.Next() {
		var j job
		if err := rows.Scan(&j.id, &j.eventType, &j.payload, &j.attempts, &j.url, &j.secret); err == nil {
			jobs = append(jobs, j)
		}
	}

	for _, j := range jobs {
		mac := hmac.New(sha256.New, []byte(j.secret))
		mac.Write(j.payload)
		sig := "sha256=" + hex.EncodeToString(mac.Sum(nil))

		req, err := http.NewRequestWithContext(ctx, http.MethodPost, j.url, bytes.NewReader(j.payload))
		if err == nil {
			req.Header.Set("Content-Type", "application/json")
			req.Header.Set("X-Inventory-Event", j.eventType)
			req.Header.Set("X-Inventory-Signature", sig)
			resp, err := d.Client.Do(req)
			if err == nil {
				_ = resp.Body.Close()
				if resp.StatusCode >= 200 && resp.StatusCode < 300 {
					_, _ = d.Pool.Exec(ctx, `UPDATE webhook_deliveries SET status = 'delivered', attempts = attempts + 1 WHERE id = $1`, j.id)
					continue
				}
			}
		}

		nextAttempts := j.attempts + 1
		if nextAttempts >= 5 {
			_, _ = d.Pool.Exec(ctx, `UPDATE webhook_deliveries SET status = 'failed', attempts = $2, last_error = 'max retries exceeded' WHERE id = $1`, j.id, nextAttempts)
		} else {
			backoff := time.Duration(math.Pow(2, float64(nextAttempts))*15) * time.Second
			_, _ = d.Pool.Exec(ctx, `UPDATE webhook_deliveries SET attempts = $2, next_retry_at = $3, last_error = 'delivery failed' WHERE id = $1`,
				j.id, nextAttempts, time.Now().UTC().Add(backoff))
		}
	}
}

type ReportHandler struct {
	Pool *pgxpool.Pool
}

func (h *ReportHandler) CreateWebhook(w http.ResponseWriter, r *http.Request) {
	reqID := middleware.RequestIDFromContext(r.Context())
	id, _ := auth.FromContext(r.Context())
	var req struct {
		URL    string   `json:"url"`
		Events []string `json:"events"`
	}
	if err := middleware.DecodeJSON(r, &req); err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}
	if !strings.HasPrefix(req.URL, "http://") && !strings.HasPrefix(req.URL, "https://") {
		apperror.WriteProblem(w, r, apperror.Validation("Valid webhook URL is required", nil), reqID)
		return
	}
	if len(req.Events) == 0 {
		req.Events = []string{"stock.low", "stock.updated", "order.fulfilled", "transfer.completed"}
	}
	secret, _, err := auth.GenerateOpaqueToken("whsec_")
	if err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}
	var epID uuid.UUID
	err = h.Pool.QueryRow(r.Context(), `
		INSERT INTO webhook_endpoints (organization_id, url, secret, events)
		VALUES ($1, $2, $3, $4) RETURNING id
	`, id.OrgID, req.URL, secret, req.Events).Scan(&epID)
	if err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}
	middleware.WriteJSON(w, http.StatusCreated, map[string]any{
		"id": epID, "url": req.URL, "events": req.Events, "secret": secret,
	})
}

func (h *ReportHandler) ListWebhooks(w http.ResponseWriter, r *http.Request) {
	reqID := middleware.RequestIDFromContext(r.Context())
	id, _ := auth.FromContext(r.Context())
	rows, err := h.Pool.Query(r.Context(), `
		SELECT id, url, events, is_active, created_at FROM webhook_endpoints WHERE organization_id = $1 ORDER BY created_at DESC
	`, id.OrgID)
	if err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}
	defer rows.Close()
	type ep struct {
		ID        uuid.UUID `json:"id"`
		URL       string    `json:"url"`
		Events    []string  `json:"events"`
		IsActive  bool      `json:"is_active"`
		CreatedAt time.Time `json:"created_at"`
	}
	out := make([]ep, 0)
	for rows.Next() {
		var e ep
		if err := rows.Scan(&e.ID, &e.URL, &e.Events, &e.IsActive, &e.CreatedAt); err != nil {
			apperror.WriteProblem(w, r, err, reqID)
			return
		}
		out = append(out, e)
	}
	middleware.WriteJSON(w, http.StatusOK, map[string]any{"items": out})
}

func (h *ReportHandler) LowStockReport(w http.ResponseWriter, r *http.Request) {
	reqID := middleware.RequestIDFromContext(r.Context())
	id, _ := auth.FromContext(r.Context())
	rows, err := h.Pool.Query(r.Context(), `
		SELECT p.id, p.sku, p.name, p.reorder_point, COALESCE(SUM(sl.available), 0) AS total_available
		FROM products p
		LEFT JOIN stock_levels sl ON sl.product_id = p.id AND sl.organization_id = p.organization_id
		WHERE p.organization_id = $1 AND p.deleted_at IS NULL
		GROUP BY p.id, p.sku, p.name, p.reorder_point
		HAVING COALESCE(SUM(sl.available), 0) <= p.reorder_point
		ORDER BY total_available ASC
	`, id.OrgID)
	if err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}
	defer rows.Close()
	type item struct {
		ProductID      uuid.UUID `json:"product_id"`
		SKU            string    `json:"sku"`
		Name           string    `json:"name"`
		ReorderPoint   int       `json:"reorder_point"`
		TotalAvailable int       `json:"total_available"`
	}
	out := make([]item, 0)
	for rows.Next() {
		var it item
		if err := rows.Scan(&it.ProductID, &it.SKU, &it.Name, &it.ReorderPoint, &it.TotalAvailable); err != nil {
			apperror.WriteProblem(w, r, err, reqID)
			return
		}
		out = append(out, it)
	}
	if strings.EqualFold(r.URL.Query().Get("format"), "csv") {
		w.Header().Set("Content-Type", "text/csv; charset=utf-8")
		w.Header().Set("Content-Disposition", `attachment; filename="low-stock-report.csv"`)
		cw := csv.NewWriter(w)
		_ = cw.Write([]string{"product_id", "sku", "name", "reorder_point", "total_available"})
		for _, it := range out {
			_ = cw.Write([]string{it.ProductID.String(), it.SKU, it.Name, strconv.Itoa(it.ReorderPoint), strconv.Itoa(it.TotalAvailable)})
		}
		cw.Flush()
		return
	}
	middleware.WriteJSON(w, http.StatusOK, map[string]any{"items": out, "generated_at": time.Now().UTC()})
}

func (h *ReportHandler) ValuationReport(w http.ResponseWriter, r *http.Request) {
	reqID := middleware.RequestIDFromContext(r.Context())
	id, _ := auth.FromContext(r.Context())
	rows, err := h.Pool.Query(r.Context(), `
		SELECT l.code, l.name, COALESCE(SUM(sl.on_hand), 0) AS total_units,
		       COALESCE(SUM(sl.on_hand * p.unit_cost), 0)::float8 AS total_value
		FROM locations l
		LEFT JOIN stock_levels sl ON sl.location_id = l.id AND sl.organization_id = l.organization_id
		LEFT JOIN products p ON p.id = sl.product_id
		WHERE l.organization_id = $1 AND l.deleted_at IS NULL
		GROUP BY l.code, l.name
		ORDER BY total_value DESC
	`, id.OrgID)
	if err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}
	defer rows.Close()
	type row struct {
		LocationCode string  `json:"location_code"`
		LocationName string  `json:"location_name"`
		TotalUnits   int     `json:"total_units"`
		TotalValue   float64 `json:"total_value"`
	}
	out := make([]row, 0)
	grandTotal := 0.0
	for rows.Next() {
		var rItem row
		if err := rows.Scan(&rItem.LocationCode, &rItem.LocationName, &rItem.TotalUnits, &rItem.TotalValue); err != nil {
			apperror.WriteProblem(w, r, err, reqID)
			return
		}
		grandTotal += rItem.TotalValue
		out = append(out, rItem)
	}
	if strings.EqualFold(r.URL.Query().Get("format"), "csv") {
		w.Header().Set("Content-Type", "text/csv; charset=utf-8")
		w.Header().Set("Content-Disposition", `attachment; filename="valuation-report.csv"`)
		cw := csv.NewWriter(w)
		_ = cw.Write([]string{"location_code", "location_name", "total_units", "total_value"})
		for _, rItem := range out {
			_ = cw.Write([]string{rItem.LocationCode, rItem.LocationName, strconv.Itoa(rItem.TotalUnits), fmt.Sprintf("%.2f", rItem.TotalValue)})
		}
		cw.Flush()
		return
	}
	middleware.WriteJSON(w, http.StatusOK, map[string]any{"total_valuation": math.Round(grandTotal*100) / 100, "by_location": out, "generated_at": time.Now().UTC()})
}

func (h *ReportHandler) DeadStockReport(w http.ResponseWriter, r *http.Request) {
	reqID := middleware.RequestIDFromContext(r.Context())
	id, _ := auth.FromContext(r.Context())
	rows, err := h.Pool.Query(r.Context(), `
		SELECT p.id, p.sku, p.name, COALESCE(SUM(sl.on_hand), 0) AS on_hand,
		       MAX(led.created_at) AS last_movement_at
		FROM products p
		JOIN stock_levels sl ON sl.product_id = p.id AND sl.organization_id = p.organization_id
		LEFT JOIN stock_ledger led ON led.product_id = p.id AND led.organization_id = p.organization_id AND led.quantity_delta < 0
		WHERE p.organization_id = $1 AND p.deleted_at IS NULL
		GROUP BY p.id, p.sku, p.name
		HAVING COALESCE(SUM(sl.on_hand), 0) > 0
		   AND (MAX(led.created_at) IS NULL OR MAX(led.created_at) < NOW() - INTERVAL '90 days')
	`, id.OrgID)
	if err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}
	defer rows.Close()
	type row struct {
		ProductID      uuid.UUID  `json:"product_id"`
		SKU            string     `json:"sku"`
		Name           string     `json:"name"`
		OnHand         int        `json:"on_hand"`
		LastMovementAt *time.Time `json:"last_movement_at"`
	}
	out := make([]row, 0)
	for rows.Next() {
		var it row
		if err := rows.Scan(&it.ProductID, &it.SKU, &it.Name, &it.OnHand, &it.LastMovementAt); err != nil {
			apperror.WriteProblem(w, r, err, reqID)
			return
		}
		out = append(out, it)
	}
	if strings.EqualFold(r.URL.Query().Get("format"), "csv") {
		w.Header().Set("Content-Type", "text/csv; charset=utf-8")
		w.Header().Set("Content-Disposition", `attachment; filename="dead-stock-report.csv"`)
		cw := csv.NewWriter(w)
		_ = cw.Write([]string{"product_id", "sku", "name", "on_hand", "last_movement_at"})
		for _, it := range out {
			last := ""
			if it.LastMovementAt != nil {
				last = it.LastMovementAt.UTC().Format(time.RFC3339)
			}
			_ = cw.Write([]string{it.ProductID.String(), it.SKU, it.Name, strconv.Itoa(it.OnHand), last})
		}
		cw.Flush()
		return
	}
	middleware.WriteJSON(w, http.StatusOK, map[string]any{"items": out, "generated_at": time.Now().UTC()})
}

func (h *ReportHandler) TurnoverReport(w http.ResponseWriter, r *http.Request) {
	reqID := middleware.RequestIDFromContext(r.Context())
	id, _ := auth.FromContext(r.Context())
	rows, err := h.Pool.Query(r.Context(), `
		SELECT p.sku, p.name,
		       COALESCE(ABS(SUM(CASE WHEN l.quantity_delta < 0 THEN l.quantity_delta ELSE 0 END)), 0) AS units_sold_or_shipped,
		       COALESCE((SELECT SUM(on_hand) FROM stock_levels s WHERE s.product_id = p.id), 0) AS current_on_hand
		FROM products p
		LEFT JOIN stock_ledger l ON l.product_id = p.id AND l.organization_id = p.organization_id AND l.created_at >= NOW() - INTERVAL '30 days'
		WHERE p.organization_id = $1 AND p.deleted_at IS NULL
		GROUP BY p.id, p.sku, p.name
		ORDER BY units_sold_or_shipped DESC
	`, id.OrgID)
	if err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}
	defer rows.Close()
	type row struct {
		SKU           string  `json:"sku"`
		Name          string  `json:"name"`
		UnitsOut30d   int     `json:"units_out_30d"`
		CurrentOnHand int     `json:"current_on_hand"`
		TurnoverRatio float64 `json:"turnover_ratio_30d"`
	}
	out := make([]row, 0)
	for rows.Next() {
		var it row
		if err := rows.Scan(&it.SKU, &it.Name, &it.UnitsOut30d, &it.CurrentOnHand); err != nil {
			apperror.WriteProblem(w, r, err, reqID)
			return
		}
		if it.CurrentOnHand > 0 {
			it.TurnoverRatio = math.Round((float64(it.UnitsOut30d)/float64(it.CurrentOnHand))*100) / 100
		}
		out = append(out, it)
	}
	if strings.EqualFold(r.URL.Query().Get("format"), "csv") {
		w.Header().Set("Content-Type", "text/csv; charset=utf-8")
		w.Header().Set("Content-Disposition", `attachment; filename="turnover-report.csv"`)
		cw := csv.NewWriter(w)
		_ = cw.Write([]string{"sku", "name", "units_out_30d", "current_on_hand", "turnover_ratio_30d"})
		for _, it := range out {
			_ = cw.Write([]string{it.SKU, it.Name, strconv.Itoa(it.UnitsOut30d), strconv.Itoa(it.CurrentOnHand), fmt.Sprintf("%.2f", it.TurnoverRatio)})
		}
		cw.Flush()
		return
	}
	middleware.WriteJSON(w, http.StatusOK, map[string]any{"items": out, "generated_at": time.Now().UTC()})
}

// SystemReport returns an operational health and inventory telemetry snapshot.
func (h *ReportHandler) SystemReport(w http.ResponseWriter, r *http.Request) {
	id, _ := auth.FromContext(r.Context())

	var totalProducts, totalLocations, totalSuppliers, totalUsers int
	_ = h.Pool.QueryRow(r.Context(), `SELECT COUNT(*) FROM products WHERE organization_id = $1 AND deleted_at IS NULL`, id.OrgID).Scan(&totalProducts)
	_ = h.Pool.QueryRow(r.Context(), `SELECT COUNT(*) FROM locations WHERE organization_id = $1 AND deleted_at IS NULL`, id.OrgID).Scan(&totalLocations)
	_ = h.Pool.QueryRow(r.Context(), `SELECT COUNT(*) FROM suppliers WHERE organization_id = $1`, id.OrgID).Scan(&totalSuppliers)
	_ = h.Pool.QueryRow(r.Context(), `SELECT COUNT(*) FROM users WHERE organization_id = $1 AND is_active = TRUE`, id.OrgID).Scan(&totalUsers)

	var totalOnHand, totalReserved, totalAvailable int
	var totalValuation float64
	_ = h.Pool.QueryRow(r.Context(), `
		SELECT COALESCE(SUM(sl.on_hand), 0),
		       COALESCE(SUM(sl.reserved), 0),
		       COALESCE(SUM(sl.available), 0),
		       COALESCE(SUM(sl.on_hand * p.unit_cost), 0)::float8
		FROM stock_levels sl
		JOIN products p ON p.id = sl.product_id
		WHERE sl.organization_id = $1 AND p.deleted_at IS NULL
	`, id.OrgID).Scan(&totalOnHand, &totalReserved, &totalAvailable, &totalValuation)

	var lowStockCount, deadStockCount int
	_ = h.Pool.QueryRow(r.Context(), `
		SELECT COUNT(*) FROM (
			SELECT p.id
			FROM products p
			LEFT JOIN stock_levels sl ON sl.product_id = p.id AND sl.organization_id = p.organization_id
			WHERE p.organization_id = $1 AND p.deleted_at IS NULL
			GROUP BY p.id, p.reorder_point
			HAVING COALESCE(SUM(sl.available), 0) <= p.reorder_point
		) sub
	`, id.OrgID).Scan(&lowStockCount)
	_ = h.Pool.QueryRow(r.Context(), `
		SELECT COUNT(*) FROM (
			SELECT p.id
			FROM products p
			JOIN stock_levels sl ON sl.product_id = p.id AND sl.organization_id = p.organization_id
			LEFT JOIN stock_ledger led ON led.product_id = p.id AND led.organization_id = p.organization_id AND led.quantity_delta < 0
			WHERE p.organization_id = $1 AND p.deleted_at IS NULL
			GROUP BY p.id
			HAVING COALESCE(SUM(sl.on_hand), 0) > 0
			   AND (MAX(led.created_at) IS NULL OR MAX(led.created_at) < NOW() - INTERVAL '90 days')
		) sub
	`, id.OrgID).Scan(&deadStockCount)

	var resActive, resFulfilled, resReleased, resExpired int
	_ = h.Pool.QueryRow(r.Context(), `
		SELECT COUNT(*) FILTER (WHERE status = 'active'),
		       COUNT(*) FILTER (WHERE status = 'fulfilled'),
		       COUNT(*) FILTER (WHERE status = 'released'),
		       COUNT(*) FILTER (WHERE status = 'expired')
		FROM reservations WHERE organization_id = $1
	`, id.OrgID).Scan(&resActive, &resFulfilled, &resReleased, &resExpired)

	var poSubmitted, poPartial, poReceived int
	_ = h.Pool.QueryRow(r.Context(), `
		SELECT COUNT(*) FILTER (WHERE status = 'submitted'),
		       COUNT(*) FILTER (WHERE status = 'partially_received'),
		       COUNT(*) FILTER (WHERE status = 'received')
		FROM purchase_orders WHERE organization_id = $1
	`, id.OrgID).Scan(&poSubmitted, &poPartial, &poReceived)

	var whActive, whDelivered, whPending, whFailed int
	_ = h.Pool.QueryRow(r.Context(), `SELECT COUNT(*) FROM webhook_endpoints WHERE organization_id = $1 AND is_active = TRUE`, id.OrgID).Scan(&whActive)
	_ = h.Pool.QueryRow(r.Context(), `
		SELECT COUNT(*) FILTER (WHERE status = 'delivered'),
		       COUNT(*) FILTER (WHERE status = 'pending'),
		       COUNT(*) FILTER (WHERE status = 'failed')
		FROM webhook_deliveries WHERE organization_id = $1
	`, id.OrgID).Scan(&whDelivered, &whPending, &whFailed)

	var audit24h, ledger24h, activeAPIKeys int
	_ = h.Pool.QueryRow(r.Context(), `SELECT COUNT(*) FROM audit_logs WHERE organization_id = $1 AND created_at >= NOW() - INTERVAL '24 hours'`, id.OrgID).Scan(&audit24h)
	_ = h.Pool.QueryRow(r.Context(), `SELECT COUNT(*) FROM stock_ledger WHERE organization_id = $1 AND created_at >= NOW() - INTERVAL '24 hours'`, id.OrgID).Scan(&ledger24h)
	_ = h.Pool.QueryRow(r.Context(), `SELECT COUNT(*) FROM api_keys WHERE organization_id = $1 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > NOW())`, id.OrgID).Scan(&activeAPIKeys)

	stat := h.Pool.Stat()
	var mem runtime.MemStats
	runtime.ReadMemStats(&mem)
	now := time.Now().UTC()

	type sysAlert struct {
		Severity string `json:"severity"`
		Code     string `json:"code"`
		Title    string `json:"title"`
		Detail   string `json:"detail"`
	}
	alerts := make([]sysAlert, 0)
	if lowStockCount > 0 {
		alerts = append(alerts, sysAlert{
			Severity: "warning",
			Code:     "LOW_STOCK_PRODUCTS",
			Title:    fmt.Sprintf("%d SKU(s) at or below reorder point", lowStockCount),
			Detail:   "Review the Low Stock report and create inbound purchase orders to replenish inventory.",
		})
	}
	if whFailed > 0 {
		alerts = append(alerts, sysAlert{
			Severity: "warning",
			Code:     "FAILED_WEBHOOKS",
			Title:    fmt.Sprintf("%d webhook delivery failure(s)", whFailed),
			Detail:   "Check downstream webhook endpoints and HMAC secrets.",
		})
	}
	if deadStockCount > 0 {
		alerts = append(alerts, sysAlert{
			Severity: "info",
			Code:     "DEAD_STOCK_DETECTED",
			Title:    fmt.Sprintf("%d SKU(s) with no outbound movement in 90+ days", deadStockCount),
			Detail:   "Consider promotional discounts or warehouse redistribution.",
		})
	}

	if strings.EqualFold(r.URL.Query().Get("format"), "csv") {
		w.Header().Set("Content-Type", "text/csv; charset=utf-8")
		w.Header().Set("Content-Disposition", `attachment; filename="inventory-system-report.csv"`)
		cw := csv.NewWriter(w)
		_ = cw.Write([]string{"metric", "value"})
		csvRows := [][]string{
			{"service_status", "healthy"},
			{"uptime_seconds", strconv.FormatInt(int64(now.Sub(serviceStartedAt).Seconds()), 10)},
			{"total_products", strconv.Itoa(totalProducts)},
			{"total_locations", strconv.Itoa(totalLocations)},
			{"total_suppliers", strconv.Itoa(totalSuppliers)},
			{"total_on_hand", strconv.Itoa(totalOnHand)},
			{"total_reserved", strconv.Itoa(totalReserved)},
			{"total_available", strconv.Itoa(totalAvailable)},
			{"total_valuation", fmt.Sprintf("%.2f", totalValuation)},
			{"low_stock_count", strconv.Itoa(lowStockCount)},
			{"dead_stock_count", strconv.Itoa(deadStockCount)},
			{"reservations_active", strconv.Itoa(resActive)},
			{"reservations_fulfilled", strconv.Itoa(resFulfilled)},
			{"reservations_released", strconv.Itoa(resReleased)},
			{"reservations_expired", strconv.Itoa(resExpired)},
			{"purchase_orders_open", strconv.Itoa(poSubmitted + poPartial)},
			{"purchase_orders_received", strconv.Itoa(poReceived)},
			{"webhooks_delivered", strconv.Itoa(whDelivered)},
			{"webhooks_failed", strconv.Itoa(whFailed)},
		}
		for _, row := range csvRows {
			_ = cw.Write(row)
		}
		cw.Flush()
		return
	}

	middleware.WriteJSON(w, http.StatusOK, map[string]any{
		"generated_at": now,
		"service": map[string]any{
			"name":           "inventory-api",
			"status":         "healthy",
			"started_at":     serviceStartedAt,
			"uptime_seconds": int64(now.Sub(serviceStartedAt).Seconds()),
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
		"inventory": map[string]any{
			"total_products":   totalProducts,
			"total_locations":  totalLocations,
			"total_suppliers":  totalSuppliers,
			"total_users":      totalUsers,
			"active_api_keys":  activeAPIKeys,
			"total_on_hand":    totalOnHand,
			"total_reserved":   totalReserved,
			"total_available":  totalAvailable,
			"total_valuation":  math.Round(totalValuation*100) / 100,
			"low_stock_count":  lowStockCount,
			"dead_stock_count": deadStockCount,
		},
		"reservations": map[string]any{
			"active":    resActive,
			"fulfilled": resFulfilled,
			"released":  resReleased,
			"expired":   resExpired,
			"total":     resActive + resFulfilled + resReleased + resExpired,
		},
		"purchase_orders": map[string]any{
			"submitted":          poSubmitted,
			"partially_received": poPartial,
			"received":           poReceived,
			"total":              poSubmitted + poPartial + poReceived,
		},
		"webhooks": map[string]any{
			"active_endpoints": whActive,
			"delivered":        whDelivered,
			"pending":          whPending,
			"failed":           whFailed,
		},
		"activity_24h": map[string]any{
			"audit_events":     audit24h,
			"ledger_movements": ledger24h,
		},
		"alerts": alerts,
	})
}

// OrdersReport pulls outbound order reservations for reporting and CSV export.
func (h *ReportHandler) OrdersReport(w http.ResponseWriter, r *http.Request) {
	reqID := middleware.RequestIDFromContext(r.Context())
	id, _ := auth.FromContext(r.Context())
	q := r.URL.Query()
	statusFilter := strings.TrimSpace(q.Get("status"))
	search := strings.TrimSpace(q.Get("q"))
	limit := parseLimit(q.Get("limit"), 100, 200)

	rows, err := h.Pool.Query(r.Context(), `
		SELECT r.id, r.order_reference, p.sku, p.name, l.code, l.name, r.quantity,
		       (r.quantity * p.unit_cost)::float8 AS est_cost, r.status, r.expires_at, r.created_at
		FROM reservations r
		JOIN products p ON p.id = r.product_id
		JOIN locations l ON l.id = r.location_id
		WHERE r.organization_id = $1
		  AND ($2 = '' OR r.status = $2)
		  AND ($3 = '' OR r.order_reference ILIKE '%' || $3 || '%' OR p.sku ILIKE '%' || $3 || '%' OR p.name ILIKE '%' || $3 || '%')
		ORDER BY r.created_at DESC
		LIMIT $4
	`, id.OrgID, statusFilter, search, limit)
	if err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}
	defer rows.Close()

	type resOrder struct {
		ID             uuid.UUID `json:"id"`
		OrderReference string    `json:"order_reference"`
		SKU            string    `json:"sku"`
		ProductName    string    `json:"product_name"`
		LocationCode   string    `json:"location_code"`
		LocationName   string    `json:"location_name"`
		Quantity       int       `json:"quantity"`
		EstimatedCost  float64   `json:"estimated_cost"`
		Status         string    `json:"status"`
		ExpiresAt      time.Time `json:"expires_at"`
		CreatedAt      time.Time `json:"created_at"`
	}
	out := make([]resOrder, 0)
	totalUnits := 0
	totalCost := 0.0
	statusCounts := map[string]int{"active": 0, "fulfilled": 0, "released": 0, "expired": 0}
	for rows.Next() {
		var it resOrder
		if err := rows.Scan(&it.ID, &it.OrderReference, &it.SKU, &it.ProductName, &it.LocationCode, &it.LocationName,
			&it.Quantity, &it.EstimatedCost, &it.Status, &it.ExpiresAt, &it.CreatedAt); err != nil {
			apperror.WriteProblem(w, r, err, reqID)
			return
		}
		it.EstimatedCost = math.Round(it.EstimatedCost*100) / 100
		totalUnits += it.Quantity
		totalCost += it.EstimatedCost
		statusCounts[it.Status]++
		out = append(out, it)
	}

	if strings.EqualFold(q.Get("format"), "csv") {
		w.Header().Set("Content-Type", "text/csv; charset=utf-8")
		w.Header().Set("Content-Disposition", `attachment; filename="inventory-orders-report.csv"`)
		cw := csv.NewWriter(w)
		_ = cw.Write([]string{"reservation_id", "order_reference", "sku", "product_name", "location_code", "quantity", "estimated_cost", "status", "expires_at", "created_at"})
		for _, it := range out {
			_ = cw.Write([]string{
				it.ID.String(), it.OrderReference, it.SKU, it.ProductName, it.LocationCode,
				strconv.Itoa(it.Quantity), fmt.Sprintf("%.2f", it.EstimatedCost), it.Status,
				it.ExpiresAt.UTC().Format(time.RFC3339), it.CreatedAt.UTC().Format(time.RFC3339),
			})
		}
		cw.Flush()
		return
	}

	middleware.WriteJSON(w, http.StatusOK, map[string]any{
		"generated_at": time.Now().UTC(),
		"summary": map[string]any{
			"total_records":        len(out),
			"total_units":          totalUnits,
			"total_estimated_cost": math.Round(totalCost*100) / 100,
			"status_counts":        statusCounts,
		},
		"items": out,
		"limit": limit,
	})
}

func (h *ReportHandler) Live(w http.ResponseWriter, r *http.Request) {
	middleware.WriteJSON(w, http.StatusOK, map[string]any{"status": "alive"})
}

func (h *ReportHandler) Ready(w http.ResponseWriter, r *http.Request) {
	if err := h.Pool.Ping(r.Context()); err != nil {
		middleware.WriteJSON(w, http.StatusServiceUnavailable, map[string]any{"status": "not_ready", "db": "down"})
		return
	}
	middleware.WriteJSON(w, http.StatusOK, map[string]any{"status": "ready", "db": "up"})
}
