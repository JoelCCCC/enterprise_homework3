package handlers

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"log/slog"
	"math"
	"net/http"
	"slices"
	"strings"
	"time"

	"inventory-api/internal/apperror"
	"inventory-api/internal/auth"
	"inventory-api/internal/middleware"

	"inventory-api/internal/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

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
	middleware.WriteJSON(w, http.StatusOK, map[string]any{"items": out})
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
	middleware.WriteJSON(w, http.StatusOK, map[string]any{"total_valuation": grandTotal, "by_location": out})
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
	middleware.WriteJSON(w, http.StatusOK, map[string]any{"items": out})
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
	middleware.WriteJSON(w, http.StatusOK, map[string]any{"items": out})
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
