package handlers

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"time"

	"inventory-api/internal/apperror"
	"inventory-api/internal/auth"
	"inventory-api/internal/middleware"

	"inventory-api/internal/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type StockHandler struct {
	Pool     *pgxpool.Pool
	Webhooks *WebhookDispatcher
}

func (h *StockHandler) withIdempotency(w http.ResponseWriter, r *http.Request, orgID uuid.UUID, fn func([]byte) (int, any, error)) {
	reqID := middleware.RequestIDFromContext(r.Context())
	idemKey := strings.TrimSpace(r.Header.Get("Idempotency-Key"))
	if idemKey == "" {
		apperror.WriteProblem(w, r, apperror.Validation("Idempotency-Key header is required on state-changing requests", nil), reqID)
		return
	}

	bodyBytes, err := io.ReadAll(r.Body)
	if err != nil {
		apperror.WriteProblem(w, r, apperror.Validation("Could not read request body", nil), reqID)
		return
	}
	sum := sha256.Sum256(bodyBytes)
	reqHash := hex.EncodeToString(sum[:])

	var existingHash string
	var existingStatus int
	var existingBody []byte
	err = h.Pool.QueryRow(r.Context(), `
		SELECT request_hash, status_code, response_body
		FROM idempotency_keys WHERE organization_id = $1 AND idempotency_key = $2
	`, orgID, idemKey).Scan(&existingHash, &existingStatus, &existingBody)
	if err == nil {
		if existingHash != reqHash {
			apperror.WriteProblem(w, r, apperror.Conflict("IDEMPOTENCY_CONFLICT", "Idempotency-Key reused with different request payload"), reqID)
			return
		}
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.Header().Set("X-Idempotent-Replayed", "true")
		w.WriteHeader(existingStatus)
		_, _ = w.Write(existingBody)
		return
	}

	status, respObj, err := fn(bodyBytes)
	if err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}

	respBytes, _ := json.Marshal(respObj)
	_, _ = h.Pool.Exec(r.Context(), `
		INSERT INTO idempotency_keys (organization_id, idempotency_key, method, path, request_hash, status_code, response_body)
		VALUES ($1, $2, $3, $4, $5, $6, $7)
		ON CONFLICT (organization_id, idempotency_key) DO NOTHING
	`, orgID, idemKey, r.Method, r.URL.Path, reqHash, status, respBytes)

	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_, _ = w.Write(respBytes)
}

func (h *StockHandler) ListStock(w http.ResponseWriter, r *http.Request) {
	reqID := middleware.RequestIDFromContext(r.Context())
	id, _ := auth.FromContext(r.Context())
	q := r.URL.Query()
	limit := parseLimit(q.Get("limit"), 50, 100)
	sku := strings.TrimSpace(q.Get("sku"))
	barcode := strings.TrimSpace(q.Get("barcode"))
	locIDStr := strings.TrimSpace(q.Get("location_id"))
	prodIDStr := strings.TrimSpace(q.Get("product_id"))
	lowStock := strings.EqualFold(q.Get("low_stock"), "true")

	var locFilter, prodFilter *uuid.UUID
	if locIDStr != "" {
		u, err := uuid.Parse(locIDStr)
		if err != nil {
			apperror.WriteProblem(w, r, apperror.Validation("Invalid location_id", nil), reqID)
			return
		}
		locFilter = &u
	}
	if prodIDStr != "" {
		u, err := uuid.Parse(prodIDStr)
		if err != nil {
			apperror.WriteProblem(w, r, apperror.Validation("Invalid product_id", nil), reqID)
			return
		}
		prodFilter = &u
	}

	rows, err := h.Pool.Query(r.Context(), `
		SELECT sl.id, p.id, p.sku, p.barcode, p.name, p.reorder_point, p.unit_cost::float8,
		       l.id, l.code, l.name, l.level, l.status,
		       sl.on_hand, sl.reserved, sl.available, sl.version, sl.updated_at
		FROM stock_levels sl
		JOIN products p ON p.id = sl.product_id
		JOIN locations l ON l.id = sl.location_id
		WHERE sl.organization_id = $1 AND p.deleted_at IS NULL AND l.deleted_at IS NULL
		  AND ($2 = '' OR p.sku = $2)
		  AND ($3 = '' OR p.barcode = $3)
		  AND ($4::uuid IS NULL OR sl.location_id = $4)
		  AND ($5::uuid IS NULL OR sl.product_id = $5)
		  AND ($6 = FALSE OR sl.available <= p.reorder_point)
		ORDER BY sl.updated_at DESC
		LIMIT $7
	`, id.OrgID, sku, barcode, locFilter, prodFilter, lowStock, limit)
	if err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}
	defer rows.Close()

	type stockRow struct {
		ID           uuid.UUID `json:"id"`
		ProductID    uuid.UUID `json:"product_id"`
		SKU          string    `json:"sku"`
		Barcode      string    `json:"barcode"`
		ProductName  string    `json:"product_name"`
		ReorderPoint int       `json:"reorder_point"`
		UnitCost     float64   `json:"unit_cost"`
		LocationID   uuid.UUID `json:"location_id"`
		LocationCode string    `json:"location_code"`
		LocationName string    `json:"location_name"`
		LocationLvl  string    `json:"location_level"`
		LocationStat string    `json:"location_status"`
		OnHand       int       `json:"on_hand"`
		Reserved     int       `json:"reserved"`
		Available    int       `json:"available"`
		Version      int       `json:"version"`
		UpdatedAt    time.Time `json:"updated_at"`
	}
	out := make([]stockRow, 0)
	for rows.Next() {
		var s stockRow
		if err := rows.Scan(&s.ID, &s.ProductID, &s.SKU, &s.Barcode, &s.ProductName, &s.ReorderPoint, &s.UnitCost,
			&s.LocationID, &s.LocationCode, &s.LocationName, &s.LocationLvl, &s.LocationStat,
			&s.OnHand, &s.Reserved, &s.Available, &s.Version, &s.UpdatedAt); err != nil {
			apperror.WriteProblem(w, r, err, reqID)
			return
		}
		out = append(out, s)
	}
	middleware.WriteJSON(w, http.StatusOK, map[string]any{"items": out, "limit": limit})
}

func (h *StockHandler) ListLedger(w http.ResponseWriter, r *http.Request) {
	reqID := middleware.RequestIDFromContext(r.Context())
	id, _ := auth.FromContext(r.Context())
	limit := parseLimit(r.URL.Query().Get("limit"), 50, 100)
	cursor := strings.TrimSpace(r.URL.Query().Get("cursor"))

	var cursorTime *time.Time
	var cursorID *uuid.UUID
	if cursor != "" {
		raw, err := base64.RawURLEncoding.DecodeString(cursor)
		if err == nil {
			parts := strings.SplitN(string(raw), "|", 2)
			if len(parts) == 2 {
				if t, err := time.Parse(time.RFC3339Nano, parts[0]); err == nil {
					cursorTime = &t
				}
				if u, err := uuid.Parse(parts[1]); err == nil {
					cursorID = &u
				}
			}
		}
	}

	rows, err := h.Pool.Query(r.Context(), `
		SELECT led.id, p.sku, p.name, l.code, led.movement_type, led.quantity_delta, led.reserved_delta,
		       led.balance_after, led.unit_cost::float8, led.reason_code, led.reference_type, led.reference_id,
		       led.actor_id, led.request_id, led.created_at
		FROM stock_ledger led
		JOIN products p ON p.id = led.product_id
		JOIN locations l ON l.id = led.location_id
		WHERE led.organization_id = $1
		  AND ($2::timestamptz IS NULL OR (led.created_at, led.id) < ($2::timestamptz, $3::uuid))
		ORDER BY led.created_at DESC, led.id DESC
		LIMIT $4
	`, id.OrgID, cursorTime, cursorID, limit+1)
	if err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}
	defer rows.Close()

	type entry struct {
		ID            uuid.UUID `json:"id"`
		SKU           string    `json:"sku"`
		ProductName   string    `json:"product_name"`
		LocationCode  string    `json:"location_code"`
		MovementType  string    `json:"movement_type"`
		QuantityDelta int       `json:"quantity_delta"`
		ReservedDelta int       `json:"reserved_delta"`
		BalanceAfter  int       `json:"balance_after"`
		UnitCost      float64   `json:"unit_cost"`
		ReasonCode    string    `json:"reason_code"`
		ReferenceType string    `json:"reference_type"`
		ReferenceID   string    `json:"reference_id"`
		ActorID       string    `json:"actor_id"`
		RequestID     string    `json:"request_id"`
		CreatedAt     time.Time `json:"created_at"`
	}
	out := make([]entry, 0)
	for rows.Next() {
		var e entry
		if err := rows.Scan(&e.ID, &e.SKU, &e.ProductName, &e.LocationCode, &e.MovementType, &e.QuantityDelta, &e.ReservedDelta,
			&e.BalanceAfter, &e.UnitCost, &e.ReasonCode, &e.ReferenceType, &e.ReferenceID, &e.ActorID, &e.RequestID, &e.CreatedAt); err != nil {
			apperror.WriteProblem(w, r, err, reqID)
			return
		}
		out = append(out, e)
	}

	nextCursor := ""
	if len(out) > limit {
		last := out[limit-1]
		out = out[:limit]
		nextCursor = base64.RawURLEncoding.EncodeToString([]byte(last.CreatedAt.UTC().Format(time.RFC3339Nano) + "|" + last.ID.String()))
	}

	middleware.WriteJSON(w, http.StatusOK, map[string]any{"items": out, "next_cursor": nextCursor, "limit": limit})
}

type adjustReq struct {
	ProductID       uuid.UUID `json:"product_id"`
	LocationID      uuid.UUID `json:"location_id"`
	QuantityDelta   int       `json:"quantity_delta"`
	ReasonCode      string    `json:"reason_code"`
	MovementType    string    `json:"movement_type"`
	ExpectedVersion int       `json:"expected_version"`
}

func (h *StockHandler) AdjustStock(w http.ResponseWriter, r *http.Request) {
	id, _ := auth.FromContext(r.Context())
	reqID := middleware.RequestIDFromContext(r.Context())
	h.withIdempotency(w, r, id.OrgID, func(body []byte) (int, any, error) {
		var req adjustReq
		dec := json.NewDecoder(strings.NewReader(string(body)))
		dec.DisallowUnknownFields()
		if err := dec.Decode(&req); err != nil {
			return 0, nil, apperror.Validation("Invalid JSON payload: "+err.Error(), nil)
		}
		if req.ProductID == uuid.Nil || req.LocationID == uuid.Nil || req.QuantityDelta == 0 {
			return 0, nil, apperror.Validation("product_id, location_id, and non-zero quantity_delta are required", nil)
		}
		if !id.CanAccessLocation(req.LocationID) {
			return 0, nil, apperror.Forbidden("You do not have access to this location")
		}
		if req.MovementType == "" {
			req.MovementType = "manual_adjustment"
		}
		if req.ReasonCode == "" {
			req.ReasonCode = "MANUAL_ADJUST"
		}

		res, err := h.applyStockDelta(r.Context(), id, req, middleware.ClientIP(r), reqID)
		if err != nil {
			return 0, nil, err
		}
		return http.StatusOK, res, nil
	})
}

func (h *StockHandler) BulkAdjustStock(w http.ResponseWriter, r *http.Request) {
	id, _ := auth.FromContext(r.Context())
	reqID := middleware.RequestIDFromContext(r.Context())
	h.withIdempotency(w, r, id.OrgID, func(body []byte) (int, any, error) {
		var req struct {
			Adjustments []adjustReq `json:"adjustments"`
		}
		dec := json.NewDecoder(strings.NewReader(string(body)))
		dec.DisallowUnknownFields()
		if err := dec.Decode(&req); err != nil {
			return 0, nil, apperror.Validation("Invalid JSON payload: "+err.Error(), nil)
		}
		if len(req.Adjustments) == 0 || len(req.Adjustments) > 100 {
			return 0, nil, apperror.Validation("adjustments must contain between 1 and 100 items", nil)
		}
		results := make([]any, 0, len(req.Adjustments))
		for _, adj := range req.Adjustments {
			if !id.CanAccessLocation(adj.LocationID) {
				return 0, nil, apperror.Forbidden("Access denied to location " + adj.LocationID.String())
			}
			if adj.MovementType == "" {
				adj.MovementType = "bulk_adjustment"
			}
			res, err := h.applyStockDelta(r.Context(), id, adj, middleware.ClientIP(r), reqID)
			if err != nil {
				return 0, nil, err
			}
			results = append(results, res)
		}
		return http.StatusOK, map[string]any{"results": results}, nil
	})
}

func (h *StockHandler) applyStockDelta(ctx context.Context, id auth.Identity, req adjustReq, ip, reqID string) (map[string]any, error) {
	tx, err := h.Pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)

	// Ensure row exists, then lock with SELECT ... FOR UPDATE
	_, err = tx.Exec(ctx, `
		INSERT INTO stock_levels (organization_id, product_id, location_id, on_hand, reserved)
		VALUES ($1, $2, $3, 0, 0)
		ON CONFLICT (organization_id, product_id, location_id) DO NOTHING
	`, id.OrgID, req.ProductID, req.LocationID)
	if err != nil {
		return nil, apperror.Validation("Invalid product_id or location_id", nil)
	}

	var onHand, reserved, version int
	err = tx.QueryRow(ctx, `
		SELECT on_hand, reserved, version FROM stock_levels
		WHERE organization_id = $1 AND product_id = $2 AND location_id = $3
		FOR UPDATE
	`, id.OrgID, req.ProductID, req.LocationID).Scan(&onHand, &reserved, &version)
	if err != nil {
		return nil, err
	}
	if req.ExpectedVersion > 0 && version != req.ExpectedVersion {
		return nil, apperror.ConcurrencyConflict("Stock level version mismatch")
	}

	newOnHand := onHand + req.QuantityDelta
	if newOnHand < 0 || newOnHand < reserved {
		return nil, apperror.InsufficientStock("Adjustment would result in negative available stock")
	}

	var reorderPoint int
	var unitCost float64
	var sku string
	if err := tx.QueryRow(ctx, `SELECT sku, reorder_point, unit_cost::float8 FROM products WHERE id = $1 AND organization_id = $2`,
		req.ProductID, id.OrgID).Scan(&sku, &reorderPoint, &unitCost); err != nil {
		return nil, apperror.NotFound("Product not found")
	}

	_, err = tx.Exec(ctx, `
		UPDATE stock_levels SET on_hand = $1, version = version + 1, updated_at = NOW()
		WHERE organization_id = $2 AND product_id = $3 AND location_id = $4
	`, newOnHand, id.OrgID, req.ProductID, req.LocationID)
	if err != nil {
		return nil, err
	}

	_, err = tx.Exec(ctx, `
		INSERT INTO stock_ledger (organization_id, product_id, location_id, movement_type, quantity_delta, reserved_delta, balance_after, unit_cost, reason_code, reference_type, actor_id, request_id)
		VALUES ($1, $2, $3, $4, $5, 0, $6, $7, $8, 'adjustment', $9, $10)
	`, id.OrgID, req.ProductID, req.LocationID, req.MovementType, req.QuantityDelta, newOnHand, unitCost, req.ReasonCode, id.ActorID, reqID)
	if err != nil {
		return nil, err
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}

	available := newOnHand - reserved
	auth.RecordAudit(ctx, h.Pool, id.OrgID, id.ActorType, id.ActorID, ip,
		"stock.adjusted", "stock_level", req.ProductID.String(),
		map[string]any{"on_hand": onHand}, map[string]any{"on_hand": newOnHand, "reason_code": req.ReasonCode}, reqID)

	if h.Webhooks != nil {
		h.Webhooks.EnqueueEvent(ctx, id.OrgID, "stock.updated", map[string]any{
			"product_id": req.ProductID, "sku": sku, "location_id": req.LocationID,
			"on_hand": newOnHand, "reserved": reserved, "available": available,
		})
		if available <= reorderPoint {
			h.Webhooks.EnqueueEvent(ctx, id.OrgID, "stock.low", map[string]any{
				"product_id": req.ProductID, "sku": sku, "available": available, "reorder_point": reorderPoint,
			})
		}
	}

	return map[string]any{
		"product_id":  req.ProductID,
		"location_id": req.LocationID,
		"on_hand":     newOnHand,
		"reserved":    reserved,
		"available":   available,
		"version":     version + 1,
	}, nil
}

// Purchase Orders & Receiving

func (h *StockHandler) CreatePurchaseOrder(w http.ResponseWriter, r *http.Request) {
	reqID := middleware.RequestIDFromContext(r.Context())
	id, _ := auth.FromContext(r.Context())
	var req struct {
		SupplierID   uuid.UUID        `json:"supplier_id"`
		LocationID   uuid.UUID        `json:"location_id"`
		PONumber     string           `json:"po_number"`
		ASNReference string           `json:"asn_reference"`
		Items        []map[string]any `json:"items"`
	}
	if err := middleware.DecodeJSON(r, &req); err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}
	if req.SupplierID == uuid.Nil || req.LocationID == uuid.Nil || len(req.Items) == 0 {
		apperror.WriteProblem(w, r, apperror.Validation("supplier_id, location_id, and items are required", nil), reqID)
		return
	}
	if req.PONumber == "" {
		req.PONumber = "PO-" + strings.ToUpper(uuid.NewString()[:8])
	}
	var poID uuid.UUID
	err := h.Pool.QueryRow(r.Context(), `
		INSERT INTO purchase_orders (organization_id, supplier_id, location_id, po_number, status, asn_reference, items, created_by)
		VALUES ($1, $2, $3, $4, 'submitted', $5, $6, $7) RETURNING id
	`, id.OrgID, req.SupplierID, req.LocationID, req.PONumber, req.ASNReference, req.Items, id.ActorID).Scan(&poID)
	if err != nil {
		apperror.WriteProblem(w, r, apperror.Validation("Could not create PO: "+err.Error(), nil), reqID)
		return
	}
	middleware.WriteJSON(w, http.StatusCreated, map[string]any{"id": poID, "po_number": req.PONumber, "status": "submitted"})
}

func (h *StockHandler) ListPurchaseOrders(w http.ResponseWriter, r *http.Request) {
	reqID := middleware.RequestIDFromContext(r.Context())
	id, _ := auth.FromContext(r.Context())
	rows, err := h.Pool.Query(r.Context(), `
		SELECT id, supplier_id, location_id, po_number, status, asn_reference, inspection_status, items, created_at
		FROM purchase_orders WHERE organization_id = $1 ORDER BY created_at DESC LIMIT 50
	`, id.OrgID)
	if err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}
	defer rows.Close()
	type po struct {
		ID               uuid.UUID `json:"id"`
		SupplierID       uuid.UUID `json:"supplier_id"`
		LocationID       uuid.UUID `json:"location_id"`
		PONumber         string    `json:"po_number"`
		Status           string    `json:"status"`
		ASNReference     string    `json:"asn_reference"`
		InspectionStatus string    `json:"inspection_status"`
		Items            any       `json:"items"`
		CreatedAt        time.Time `json:"created_at"`
	}
	out := make([]po, 0)
	for rows.Next() {
		var p po
		if err := rows.Scan(&p.ID, &p.SupplierID, &p.LocationID, &p.PONumber, &p.Status, &p.ASNReference, &p.InspectionStatus, &p.Items, &p.CreatedAt); err != nil {
			apperror.WriteProblem(w, r, err, reqID)
			return
		}
		out = append(out, p)
	}
	middleware.WriteJSON(w, http.StatusOK, map[string]any{"items": out})
}

func (h *StockHandler) ReceivePurchaseOrder(w http.ResponseWriter, r *http.Request) {
	id, _ := auth.FromContext(r.Context())
	reqID := middleware.RequestIDFromContext(r.Context())
	poID, err := uuid.Parse(r.PathValue("id"))
	if err != nil {
		apperror.WriteProblem(w, r, apperror.Validation("Invalid PO UUID", nil), reqID)
		return
	}

	h.withIdempotency(w, r, id.OrgID, func(body []byte) (int, any, error) {
		var req struct {
			InspectionStatus string `json:"inspection_status"` // passed, hold, failed
			Partial          bool   `json:"partial"`
			PutAwayBinID     string `json:"put_away_bin_id"`
			Items            []struct {
				ProductID      uuid.UUID `json:"product_id"`
				Quantity       int       `json:"quantity"`
				UnitCost       float64   `json:"unit_cost"`
				LotNumber      string    `json:"lot_number"`
				SerialNumber   string    `json:"serial_number"`
				ExpirationDate string    `json:"expiration_date"`
			} `json:"items"`
		}
		dec := json.NewDecoder(strings.NewReader(string(body)))
		dec.DisallowUnknownFields()
		if err := dec.Decode(&req); err != nil {
			return 0, nil, apperror.Validation("Invalid JSON payload", nil)
		}
		if req.InspectionStatus == "" {
			req.InspectionStatus = "passed"
		}

		tx, err := h.Pool.Begin(r.Context())
		if err != nil {
			return 0, nil, err
		}
		defer tx.Rollback(r.Context())

		var poLocID uuid.UUID
		if err := tx.QueryRow(r.Context(), `SELECT location_id FROM purchase_orders WHERE id = $1 AND organization_id = $2 FOR UPDATE`,
			poID, id.OrgID).Scan(&poLocID); err != nil {
			return 0, nil, apperror.NotFound("Purchase order not found")
		}
		targetLoc := poLocID
		if req.PutAwayBinID != "" {
			if parsed, err := uuid.Parse(req.PutAwayBinID); err == nil {
				targetLoc = parsed
			}
		}

		if req.InspectionStatus == "passed" {
			for _, it := range req.Items {
				if it.Quantity <= 0 {
					continue
				}
				_, _ = tx.Exec(r.Context(), `
					INSERT INTO stock_levels (organization_id, product_id, location_id, on_hand, reserved)
					VALUES ($1, $2, $3, 0, 0) ON CONFLICT (organization_id, product_id, location_id) DO NOTHING
				`, id.OrgID, it.ProductID, targetLoc)

				var newOnHand int
				err := tx.QueryRow(r.Context(), `
					UPDATE stock_levels SET on_hand = on_hand + $1, version = version + 1, updated_at = NOW()
					WHERE organization_id = $2 AND product_id = $3 AND location_id = $4
					RETURNING on_hand
				`, it.Quantity, id.OrgID, it.ProductID, targetLoc).Scan(&newOnHand)
				if err != nil {
					return 0, nil, err
				}

				var lotID *uuid.UUID
				if it.LotNumber != "" || it.SerialNumber != "" {
					var expDate *time.Time
					if it.ExpirationDate != "" {
						if t, err := time.Parse("2006-01-02", it.ExpirationDate); err == nil {
							expDate = &t
						}
					}
					var lid uuid.UUID
					if err := tx.QueryRow(r.Context(), `
						INSERT INTO stock_lots (organization_id, product_id, location_id, lot_number, serial_number, quantity, unit_cost, expiration_date)
						VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id
					`, id.OrgID, it.ProductID, targetLoc, it.LotNumber, it.SerialNumber, it.Quantity, it.UnitCost, expDate).Scan(&lid); err == nil {
						lotID = &lid
					}
				}

				_, _ = tx.Exec(r.Context(), `
					INSERT INTO stock_ledger (organization_id, product_id, location_id, lot_id, movement_type, quantity_delta, balance_after, unit_cost, reason_code, reference_type, reference_id, actor_id, request_id)
					VALUES ($1, $2, $3, $4, 'po_receipt', $5, $6, $7, 'RECEIPT', 'purchase_order', $8, $9, $10)
				`, id.OrgID, it.ProductID, targetLoc, lotID, it.Quantity, newOnHand, it.UnitCost, poID.String(), id.ActorID, reqID)
			}
		}

		newStatus := "received"
		if req.Partial {
			newStatus = "partially_received"
		}
		_, err = tx.Exec(r.Context(), `
			UPDATE purchase_orders SET status = $1, inspection_status = $2, updated_at = NOW()
			WHERE id = $3 AND organization_id = $4
		`, newStatus, req.InspectionStatus, poID, id.OrgID)
		if err != nil {
			return 0, nil, err
		}

		if err := tx.Commit(r.Context()); err != nil {
			return 0, nil, err
		}
		return http.StatusOK, map[string]any{"id": poID, "status": newStatus, "inspection_status": req.InspectionStatus}, nil
	})
}

// Reservations (Soft-locking with TTL, FIFO/FEFO/LIFO, and Fulfillment)

func (h *StockHandler) CreateReservation(w http.ResponseWriter, r *http.Request) {
	id, _ := auth.FromContext(r.Context())
	reqID := middleware.RequestIDFromContext(r.Context())
	h.withIdempotency(w, r, id.OrgID, func(body []byte) (int, any, error) {
		var req struct {
			OrderReference     string    `json:"order_reference"`
			ProductID          uuid.UUID `json:"product_id"`
			LocationID         uuid.UUID `json:"location_id"`
			Quantity           int       `json:"quantity"`
			TTLMinutes         int       `json:"ttl_minutes"`
			AllocationStrategy string    `json:"allocation_strategy"` // FIFO, FEFO, LIFO
		}
		dec := json.NewDecoder(strings.NewReader(string(body)))
		dec.DisallowUnknownFields()
		if err := dec.Decode(&req); err != nil {
			return 0, nil, apperror.Validation("Invalid JSON payload", nil)
		}
		if req.OrderReference == "" || req.ProductID == uuid.Nil || req.LocationID == uuid.Nil || req.Quantity <= 0 {
			return 0, nil, apperror.Validation("order_reference, product_id, location_id, and positive quantity are required", nil)
		}
		if req.TTLMinutes <= 0 {
			req.TTLMinutes = 15
		}

		tx, err := h.Pool.Begin(r.Context())
		if err != nil {
			return 0, nil, err
		}
		defer tx.Rollback(r.Context())

		var onHand, reserved int
		err = tx.QueryRow(r.Context(), `
			SELECT on_hand, reserved FROM stock_levels
			WHERE organization_id = $1 AND product_id = $2 AND location_id = $3
			FOR UPDATE
		`, id.OrgID, req.ProductID, req.LocationID).Scan(&onHand, &reserved)
		if err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return 0, nil, apperror.InsufficientStock("No stock available at requested location")
			}
			return 0, nil, err
		}
		if (onHand - reserved) < req.Quantity {
			return 0, nil, apperror.InsufficientStock("Requested quantity exceeds available stock")
		}

		// Optional lot allocation by FIFO / FEFO / LIFO
		orderClause := "received_at ASC"
		switch strings.ToUpper(req.AllocationStrategy) {
		case "FEFO":
			orderClause = "expiration_date ASC NULLS LAST, received_at ASC"
		case "LIFO":
			orderClause = "received_at DESC"
		}
		var lotID *uuid.UUID
		var lid uuid.UUID
		if err := tx.QueryRow(r.Context(), `
			SELECT id FROM stock_lots
			WHERE organization_id = $1 AND product_id = $2 AND location_id = $3 AND (quantity - reserved) >= $4
			ORDER BY `+orderClause+` LIMIT 1
		`, id.OrgID, req.ProductID, req.LocationID, req.Quantity).Scan(&lid); err == nil {
			lotID = &lid
			_, _ = tx.Exec(r.Context(), `UPDATE stock_lots SET reserved = reserved + $1 WHERE id = $2`, req.Quantity, lid)
		}

		_, err = tx.Exec(r.Context(), `
			UPDATE stock_levels SET reserved = reserved + $1, version = version + 1, updated_at = NOW()
			WHERE organization_id = $2 AND product_id = $3 AND location_id = $4
		`, req.Quantity, id.OrgID, req.ProductID, req.LocationID)
		if err != nil {
			return 0, nil, err
		}

		expiresAt := time.Now().UTC().Add(time.Duration(req.TTLMinutes) * time.Minute)
		var resID uuid.UUID
		err = tx.QueryRow(r.Context(), `
			INSERT INTO reservations (organization_id, order_reference, product_id, location_id, lot_id, quantity, status, expires_at)
			VALUES ($1, $2, $3, $4, $5, $6, 'active', $7) RETURNING id
		`, id.OrgID, req.OrderReference, req.ProductID, req.LocationID, lotID, req.Quantity, expiresAt).Scan(&resID)
		if err != nil {
			return 0, nil, err
		}

		_, _ = tx.Exec(r.Context(), `
			INSERT INTO stock_ledger (organization_id, product_id, location_id, lot_id, movement_type, quantity_delta, reserved_delta, balance_after, reason_code, reference_type, reference_id, actor_id, request_id)
			VALUES ($1, $2, $3, $4, 'reservation_created', 0, $5, $6, 'ORDER_RESERVE', 'reservation', $7, $8, $9)
		`, id.OrgID, req.ProductID, req.LocationID, lotID, req.Quantity, onHand, resID.String(), id.ActorID, reqID)

		if err := tx.Commit(ctxOrBg(r)); err != nil {
			return 0, nil, err
		}
		if h.Webhooks != nil {
			newAvail := onHand - (reserved + req.Quantity)
			var sku string
			var reorderPoint int
			if h.Pool.QueryRow(r.Context(), `SELECT sku, reorder_point FROM products WHERE id = $1`, req.ProductID).Scan(&sku, &reorderPoint) == nil {
				h.Webhooks.EnqueueEvent(r.Context(), id.OrgID, "stock.updated", map[string]any{
					"product_id": req.ProductID, "sku": sku, "location_id": req.LocationID,
					"on_hand": onHand, "reserved": reserved + req.Quantity, "available": newAvail,
				})
				if newAvail <= reorderPoint {
					h.Webhooks.EnqueueEvent(r.Context(), id.OrgID, "stock.low", map[string]any{
						"product_id": req.ProductID, "sku": sku, "available": newAvail, "reorder_point": reorderPoint,
					})
				}
			}
		}
		return http.StatusCreated, map[string]any{
			"id": resID, "order_reference": req.OrderReference, "status": "active", "quantity": req.Quantity, "expires_at": expiresAt,
		}, nil
	})
}

func ctxOrBg(r *http.Request) context.Context { return r.Context() }

func (h *StockHandler) ListReservations(w http.ResponseWriter, r *http.Request) {
	reqID := middleware.RequestIDFromContext(r.Context())
	id, _ := auth.FromContext(r.Context())
	q := r.URL.Query()
	statusFilter := strings.TrimSpace(q.Get("status"))
	search := strings.TrimSpace(q.Get("q"))
	limit := parseLimit(q.Get("limit"), 50, 200)

	rows, err := h.Pool.Query(r.Context(), `
		SELECT r.id, r.order_reference, p.sku, l.code, r.quantity, r.status, r.expires_at, r.created_at
		FROM reservations r
		JOIN products p ON p.id = r.product_id
		JOIN locations l ON l.id = r.location_id
		WHERE r.organization_id = $1
		  AND ($2 = '' OR r.status = $2)
		  AND ($3 = '' OR r.order_reference ILIKE '%' || $3 || '%' OR p.sku ILIKE '%' || $3 || '%')
		ORDER BY r.created_at DESC LIMIT $4
	`, id.OrgID, statusFilter, search, limit)
	if err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}
	defer rows.Close()
	type item struct {
		ID             uuid.UUID `json:"id"`
		OrderReference string    `json:"order_reference"`
		SKU            string    `json:"sku"`
		LocationCode   string    `json:"location_code"`
		Quantity       int       `json:"quantity"`
		Status         string    `json:"status"`
		ExpiresAt      time.Time `json:"expires_at"`
		CreatedAt      time.Time `json:"created_at"`
	}
	out := make([]item, 0)
	for rows.Next() {
		var it item
		if err := rows.Scan(&it.ID, &it.OrderReference, &it.SKU, &it.LocationCode, &it.Quantity, &it.Status, &it.ExpiresAt, &it.CreatedAt); err != nil {
			apperror.WriteProblem(w, r, err, reqID)
			return
		}
		out = append(out, it)
	}
	middleware.WriteJSON(w, http.StatusOK, map[string]any{"items": out, "limit": limit})
}

func (h *StockHandler) FulfillReservation(w http.ResponseWriter, r *http.Request) {
	id, _ := auth.FromContext(r.Context())
	reqID := middleware.RequestIDFromContext(r.Context())
	resID, err := uuid.Parse(r.PathValue("id"))
	if err != nil {
		apperror.WriteProblem(w, r, apperror.Validation("Invalid reservation UUID", nil), reqID)
		return
	}

	h.withIdempotency(w, r, id.OrgID, func(_ []byte) (int, any, error) {
		tx, err := h.Pool.Begin(r.Context())
		if err != nil {
			return 0, nil, err
		}
		defer tx.Rollback(r.Context())

		var prodID, locID uuid.UUID
		var lotID *uuid.UUID
		var qty int
		var status, orderRef string
		err = tx.QueryRow(r.Context(), `
			SELECT product_id, location_id, lot_id, quantity, status, order_reference
			FROM reservations WHERE id = $1 AND organization_id = $2 FOR UPDATE
		`, resID, id.OrgID).Scan(&prodID, &locID, &lotID, &qty, &status, &orderRef)
		if err != nil {
			return 0, nil, apperror.NotFound("Reservation not found")
		}
		if status != "active" {
			return 0, nil, apperror.Conflict("INVALID_STATE", "Reservation is not active")
		}

		var newOnHand int
		err = tx.QueryRow(r.Context(), `
			UPDATE stock_levels
			SET on_hand = on_hand - $1, reserved = reserved - $1, version = version + 1, updated_at = NOW()
			WHERE organization_id = $2 AND product_id = $3 AND location_id = $4
			RETURNING on_hand
		`, qty, id.OrgID, prodID, locID).Scan(&newOnHand)
		if err != nil {
			return 0, nil, err
		}
		if lotID != nil {
			_, _ = tx.Exec(r.Context(), `UPDATE stock_lots SET quantity = quantity - $1, reserved = reserved - $1 WHERE id = $2`, qty, *lotID)
		}

		_, _ = tx.Exec(r.Context(), `UPDATE reservations SET status = 'fulfilled', updated_at = NOW() WHERE id = $1`, resID)
		_, _ = tx.Exec(r.Context(), `
			INSERT INTO stock_ledger (organization_id, product_id, location_id, lot_id, movement_type, quantity_delta, reserved_delta, balance_after, reason_code, reference_type, reference_id, actor_id, request_id)
			VALUES ($1, $2, $3, $4, 'order_fulfilled', $5, $5, $6, 'FULFILL', 'reservation', $7, $8, $9)
		`, id.OrgID, prodID, locID, lotID, -qty, newOnHand, resID.String(), id.ActorID, reqID)

		if err := tx.Commit(r.Context()); err != nil {
			return 0, nil, err
		}
		if h.Webhooks != nil {
			h.Webhooks.EnqueueEvent(r.Context(), id.OrgID, "order.fulfilled", map[string]any{
				"reservation_id": resID, "order_reference": orderRef, "product_id": prodID, "quantity": qty,
			})
		}
		return http.StatusOK, map[string]any{"id": resID, "status": "fulfilled", "on_hand_after": newOnHand}, nil
	})
}

func (h *StockHandler) ReleaseReservation(w http.ResponseWriter, r *http.Request) {
	reqID := middleware.RequestIDFromContext(r.Context())
	id, _ := auth.FromContext(r.Context())
	resID, err := uuid.Parse(r.PathValue("id"))
	if err != nil {
		apperror.WriteProblem(w, r, apperror.Validation("Invalid reservation UUID", nil), reqID)
		return
	}

	tx, err := h.Pool.Begin(r.Context())
	if err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}
	defer tx.Rollback(r.Context())

	var prodID, locID uuid.UUID
	var lotID *uuid.UUID
	var qty int
	var status string
	err = tx.QueryRow(r.Context(), `
		SELECT product_id, location_id, lot_id, quantity, status
		FROM reservations WHERE id = $1 AND organization_id = $2 FOR UPDATE
	`, resID, id.OrgID).Scan(&prodID, &locID, &lotID, &qty, &status)
	if err != nil {
		apperror.WriteProblem(w, r, apperror.NotFound("Reservation not found"), reqID)
		return
	}
	if status != "active" {
		apperror.WriteProblem(w, r, apperror.Conflict("INVALID_STATE", "Reservation is not active"), reqID)
		return
	}

	_, _ = tx.Exec(r.Context(), `
		UPDATE stock_levels SET reserved = reserved - $1, version = version + 1, updated_at = NOW()
		WHERE organization_id = $2 AND product_id = $3 AND location_id = $4
	`, qty, id.OrgID, prodID, locID)
	if lotID != nil {
		_, _ = tx.Exec(r.Context(), `UPDATE stock_lots SET reserved = reserved - $1 WHERE id = $2`, qty, *lotID)
	}
	_, _ = tx.Exec(r.Context(), `UPDATE reservations SET status = 'released', updated_at = NOW() WHERE id = $1`, resID)
	if err := tx.Commit(r.Context()); err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}
	if h.Webhooks != nil {
		var sku string
		var onHandNow, reservedNow int
		if h.Pool.QueryRow(r.Context(), `
			SELECT p.sku, sl.on_hand, sl.reserved
			FROM stock_levels sl JOIN products p ON p.id = sl.product_id
			WHERE sl.organization_id = $1 AND sl.product_id = $2 AND sl.location_id = $3
		`, id.OrgID, prodID, locID).Scan(&sku, &onHandNow, &reservedNow) == nil {
			h.Webhooks.EnqueueEvent(r.Context(), id.OrgID, "stock.updated", map[string]any{
				"product_id": prodID, "sku": sku, "location_id": locID,
				"on_hand": onHandNow, "reserved": reservedNow, "available": onHandNow - reservedNow,
			})
		}
	}
	middleware.WriteJSON(w, http.StatusOK, map[string]any{"id": resID, "status": "released"})
}

// StartExpiryWorker periodically releases expired soft-locked reservations.
func (h *StockHandler) StartExpiryWorker(ctx context.Context) {
	ticker := time.NewTicker(30 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			h.expireStaleReservations(ctx)
		}
	}
}

func (h *StockHandler) expireStaleReservations(ctx context.Context) {
	rows, err := h.Pool.Query(ctx, `
		SELECT id, organization_id, product_id, location_id, lot_id, quantity
		FROM reservations WHERE status = 'active' AND expires_at <= NOW() LIMIT 50
	`)
	if err != nil {
		return
	}
	defer rows.Close()

	type expRow struct {
		id, orgID, prodID, locID uuid.UUID
		lotID                    *uuid.UUID
		qty                      int
	}
	var list []expRow
	for rows.Next() {
		var r expRow
		if err := rows.Scan(&r.id, &r.orgID, &r.prodID, &r.locID, &r.lotID, &r.qty); err == nil {
			list = append(list, r)
		}
	}
	for _, r := range list {
		tx, err := h.Pool.Begin(ctx)
		if err != nil {
			continue
		}
		tag, err := tx.Exec(ctx, `UPDATE reservations SET status = 'expired', updated_at = NOW() WHERE id = $1 AND status = 'active'`, r.id)
		if err == nil && tag.RowsAffected() == 1 {
			_, _ = tx.Exec(ctx, `UPDATE stock_levels SET reserved = GREATEST(0, reserved - $1), updated_at = NOW() WHERE organization_id = $2 AND product_id = $3 AND location_id = $4`,
				r.qty, r.orgID, r.prodID, r.locID)
			if r.lotID != nil {
				_, _ = tx.Exec(ctx, `UPDATE stock_lots SET reserved = GREATEST(0, reserved - $1) WHERE id = $2`, r.qty, *r.lotID)
			}
			_ = tx.Commit(ctx)
		} else {
			_ = tx.Rollback(ctx)
		}
	}
}

// Inter-warehouse Transfers

func (h *StockHandler) CreateTransfer(w http.ResponseWriter, r *http.Request) {
	id, _ := auth.FromContext(r.Context())
	reqID := middleware.RequestIDFromContext(r.Context())
	h.withIdempotency(w, r, id.OrgID, func(body []byte) (int, any, error) {
		var req struct {
			FromLocationID uuid.UUID `json:"from_location_id"`
			ToLocationID   uuid.UUID `json:"to_location_id"`
			ProductID      uuid.UUID `json:"product_id"`
			Quantity       int       `json:"quantity"`
			TrackingNumber string    `json:"tracking_number"`
		}
		dec := json.NewDecoder(strings.NewReader(string(body)))
		dec.DisallowUnknownFields()
		if err := dec.Decode(&req); err != nil {
			return 0, nil, apperror.Validation("Invalid JSON payload", nil)
		}
		if req.FromLocationID == req.ToLocationID || req.Quantity <= 0 {
			return 0, nil, apperror.Validation("Distinct locations and positive quantity required", nil)
		}

		tx, err := h.Pool.Begin(r.Context())
		if err != nil {
			return 0, nil, err
		}
		defer tx.Rollback(r.Context())

		var onHand, reserved int
		err = tx.QueryRow(r.Context(), `
			SELECT on_hand, reserved FROM stock_levels
			WHERE organization_id = $1 AND product_id = $2 AND location_id = $3 FOR UPDATE
		`, id.OrgID, req.ProductID, req.FromLocationID).Scan(&onHand, &reserved)
		if err != nil || (onHand-reserved) < req.Quantity {
			return 0, nil, apperror.InsufficientStock("Insufficient available stock at source location")
		}

		newOnHand := onHand - req.Quantity
		_, _ = tx.Exec(r.Context(), `
			UPDATE stock_levels SET on_hand = $1, version = version + 1, updated_at = NOW()
			WHERE organization_id = $2 AND product_id = $3 AND location_id = $4
		`, newOnHand, id.OrgID, req.ProductID, req.FromLocationID)

		var trID uuid.UUID
		err = tx.QueryRow(r.Context(), `
			INSERT INTO stock_transfers (organization_id, from_location_id, to_location_id, product_id, quantity, status, tracking_number, initiated_by)
			VALUES ($1, $2, $3, $4, $5, 'in_transit', $6, $7) RETURNING id
		`, id.OrgID, req.FromLocationID, req.ToLocationID, req.ProductID, req.Quantity, req.TrackingNumber, id.ActorID).Scan(&trID)
		if err != nil {
			return 0, nil, err
		}

		_, _ = tx.Exec(r.Context(), `
			INSERT INTO stock_ledger (organization_id, product_id, location_id, movement_type, quantity_delta, balance_after, reason_code, reference_type, reference_id, actor_id, request_id)
			VALUES ($1, $2, $3, 'transfer_out', $4, $5, 'TRANSFER', 'transfer', $6, $7, $8)
		`, id.OrgID, req.ProductID, req.FromLocationID, -req.Quantity, newOnHand, trID.String(), id.ActorID, reqID)

		if err := tx.Commit(r.Context()); err != nil {
			return 0, nil, err
		}
		return http.StatusCreated, map[string]any{"id": trID, "status": "in_transit"}, nil
	})
}

func (h *StockHandler) CompleteTransfer(w http.ResponseWriter, r *http.Request) {
	id, _ := auth.FromContext(r.Context())
	reqID := middleware.RequestIDFromContext(r.Context())
	trID, err := uuid.Parse(r.PathValue("id"))
	if err != nil {
		apperror.WriteProblem(w, r, apperror.Validation("Invalid transfer UUID", nil), reqID)
		return
	}

	tx, err := h.Pool.Begin(r.Context())
	if err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}
	defer tx.Rollback(r.Context())

	var toLocID, prodID uuid.UUID
	var qty int
	var status string
	err = tx.QueryRow(r.Context(), `
		SELECT to_location_id, product_id, quantity, status
		FROM stock_transfers WHERE id = $1 AND organization_id = $2 FOR UPDATE
	`, trID, id.OrgID).Scan(&toLocID, &prodID, &qty, &status)
	if err != nil {
		apperror.WriteProblem(w, r, apperror.NotFound("Transfer not found"), reqID)
		return
	}
	if status != "in_transit" {
		apperror.WriteProblem(w, r, apperror.Conflict("INVALID_STATE", "Transfer is not in_transit"), reqID)
		return
	}

	_, _ = tx.Exec(r.Context(), `
		INSERT INTO stock_levels (organization_id, product_id, location_id, on_hand, reserved)
		VALUES ($1, $2, $3, 0, 0) ON CONFLICT (organization_id, product_id, location_id) DO NOTHING
	`, id.OrgID, prodID, toLocID)

	var newOnHand int
	err = tx.QueryRow(r.Context(), `
		UPDATE stock_levels SET on_hand = on_hand + $1, version = version + 1, updated_at = NOW()
		WHERE organization_id = $2 AND product_id = $3 AND location_id = $4
		RETURNING on_hand
	`, qty, id.OrgID, prodID, toLocID).Scan(&newOnHand)
	if err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}

	_, _ = tx.Exec(r.Context(), `UPDATE stock_transfers SET status = 'completed', completed_at = NOW() WHERE id = $1`, trID)
	_, _ = tx.Exec(r.Context(), `
		INSERT INTO stock_ledger (organization_id, product_id, location_id, movement_type, quantity_delta, balance_after, reason_code, reference_type, reference_id, actor_id, request_id)
		VALUES ($1, $2, $3, 'transfer_in', $4, $5, 'TRANSFER', 'transfer', $6, $7, $8)
	`, id.OrgID, prodID, toLocID, qty, newOnHand, trID.String(), id.ActorID, reqID)

	if err := tx.Commit(r.Context()); err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}
	if h.Webhooks != nil {
		h.Webhooks.EnqueueEvent(r.Context(), id.OrgID, "transfer.completed", map[string]any{
			"transfer_id": trID, "to_location_id": toLocID, "product_id": prodID, "quantity": qty,
		})
	}
	middleware.WriteJSON(w, http.StatusOK, map[string]any{"id": trID, "status": "completed", "on_hand_after": newOnHand})
}
