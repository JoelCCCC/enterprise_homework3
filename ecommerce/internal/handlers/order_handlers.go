package handlers

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net/http"
	"strings"
	"time"

	"ecommerce-api/internal/apperror"
	"ecommerce-api/internal/auth"
	"ecommerce-api/internal/inventory"
	"ecommerce-api/internal/middleware"
	"ecommerce-api/internal/uuid"

	"github.com/jackc/pgx/v5/pgxpool"
)

type OrderHandler struct {
	Pool *pgxpool.Pool
	Inv  inventory.Client
}

func (h *OrderHandler) withIdempotency(w http.ResponseWriter, r *http.Request, storeID uuid.UUID, fn func(idemKey string, body []byte) (int, any, error)) {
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
		FROM idempotency_keys WHERE store_id = $1 AND idempotency_key = $2
	`, storeID, idemKey).Scan(&existingHash, &existingStatus, &existingBody)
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

	status, respObj, err := fn(idemKey, bodyBytes)
	if err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}

	respBytes, _ := json.Marshal(respObj)
	_, _ = h.Pool.Exec(r.Context(), `
		INSERT INTO idempotency_keys (store_id, idempotency_key, method, path, request_hash, status_code, response_body)
		VALUES ($1, $2, $3, $4, $5, $6, $7)
		ON CONFLICT (store_id, idempotency_key) DO NOTHING
	`, storeID, idemKey, r.Method, r.URL.Path, reqHash, status, respBytes)

	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_, _ = w.Write(respBytes)
}

// Cart endpoints

func (h *OrderHandler) GetCart(w http.ResponseWriter, r *http.Request) {
	reqID := middleware.RequestIDFromContext(r.Context())
	id, _ := auth.FromContext(r.Context())
	userID, err := uuid.Parse(id.ActorID)
	if err != nil {
		apperror.WriteProblem(w, r, apperror.Forbidden("Cart requires user identity"), reqID)
		return
	}

	rows, err := h.Pool.Query(r.Context(), `
		SELECT ci.listing_id, sl.sku, sl.title, sl.price::float8, ci.quantity, sl.cached_available
		FROM carts c
		JOIN cart_items ci ON ci.cart_id = c.id
		JOIN storefront_listings sl ON sl.id = ci.listing_id
		WHERE c.store_id = $1 AND c.user_id = $2 AND sl.deleted_at IS NULL
		ORDER BY ci.created_at ASC
	`, id.StoreID, userID)
	if err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}
	defer rows.Close()

	type cartItem struct {
		ListingID       uuid.UUID `json:"listing_id"`
		SKU             string    `json:"sku"`
		Title           string    `json:"title"`
		UnitPrice       float64   `json:"unit_price"`
		Quantity        int       `json:"quantity"`
		LineTotal       float64   `json:"line_total"`
		CachedAvailable int       `json:"cached_available"`
	}
	items := make([]cartItem, 0)
	subtotal := 0.0
	for rows.Next() {
		var it cartItem
		if err := rows.Scan(&it.ListingID, &it.SKU, &it.Title, &it.UnitPrice, &it.Quantity, &it.CachedAvailable); err != nil {
			apperror.WriteProblem(w, r, err, reqID)
			return
		}
		it.LineTotal = roundMoney(it.UnitPrice * float64(it.Quantity))
		subtotal = roundMoney(subtotal + it.LineTotal)
		items = append(items, it)
	}
	middleware.WriteJSON(w, http.StatusOK, map[string]any{"items": items, "subtotal": subtotal})
}

func (h *OrderHandler) UpsertCartItem(w http.ResponseWriter, r *http.Request) {
	reqID := middleware.RequestIDFromContext(r.Context())
	id, _ := auth.FromContext(r.Context())
	userID, err := uuid.Parse(id.ActorID)
	if err != nil {
		apperror.WriteProblem(w, r, apperror.Forbidden("Cart requires user identity"), reqID)
		return
	}

	var req struct {
		ListingID uuid.UUID `json:"listing_id"`
		Quantity  int       `json:"quantity"`
	}
	if err := middleware.DecodeJSON(r, &req); err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}
	if req.ListingID == uuid.Nil || req.Quantity <= 0 {
		apperror.WriteProblem(w, r, apperror.Validation("listing_id and positive quantity are required", nil), reqID)
		return
	}

	var invProdID, locID uuid.UUID
	var sku string
	err = h.Pool.QueryRow(r.Context(), `
		SELECT inventory_product_id, default_location_id, sku
		FROM storefront_listings
		WHERE id = $1 AND store_id = $2 AND deleted_at IS NULL AND is_published = TRUE
	`, req.ListingID, id.StoreID).Scan(&invProdID, &locID, &sku)
	if err != nil {
		apperror.WriteProblem(w, r, apperror.NotFound("Product listing not found"), reqID)
		return
	}

	// Real-time stock check against Inventory Service
	stocks, err := h.Inv.GetStock(r.Context(), sku, invProdID, locID)
	if err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}
	avail := 0
	for _, s := range stocks {
		avail += s.Available
	}
	if avail < req.Quantity {
		apperror.WriteProblem(w, r, apperror.InsufficientStock(fmt.Sprintf("Only %d units available for %s", avail, sku)), reqID)
		return
	}

	var cartID uuid.UUID
	err = h.Pool.QueryRow(r.Context(), `
		INSERT INTO carts (store_id, user_id) VALUES ($1, $2)
		ON CONFLICT (store_id, user_id) DO UPDATE SET updated_at = NOW()
		RETURNING id
	`, id.StoreID, userID).Scan(&cartID)
	if err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}

	_, err = h.Pool.Exec(r.Context(), `
		INSERT INTO cart_items (cart_id, listing_id, quantity) VALUES ($1, $2, $3)
		ON CONFLICT (cart_id, listing_id) DO UPDATE SET quantity = EXCLUDED.quantity, updated_at = NOW()
	`, cartID, req.ListingID, req.Quantity)
	if err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}
	_, _ = h.Pool.Exec(r.Context(), `UPDATE storefront_listings SET cached_available = $1, last_synced_at = NOW() WHERE id = $2`, avail, req.ListingID)

	middleware.WriteJSON(w, http.StatusOK, map[string]any{
		"listing_id": req.ListingID, "sku": sku, "quantity": req.Quantity, "available_in_inventory": avail,
	})
}

func (h *OrderHandler) RemoveCartItem(w http.ResponseWriter, r *http.Request) {
	reqID := middleware.RequestIDFromContext(r.Context())
	id, _ := auth.FromContext(r.Context())
	userID, err := uuid.Parse(id.ActorID)
	if err != nil {
		apperror.WriteProblem(w, r, apperror.Forbidden("Cart requires user identity"), reqID)
		return
	}
	listingID, err := uuid.Parse(r.PathValue("listing_id"))
	if err != nil {
		apperror.WriteProblem(w, r, apperror.Validation("Invalid listing UUID", nil), reqID)
		return
	}
	_, _ = h.Pool.Exec(r.Context(), `
		DELETE FROM cart_items ci USING carts c
		WHERE ci.cart_id = c.id AND c.store_id = $1 AND c.user_id = $2 AND ci.listing_id = $3
	`, id.StoreID, userID, listingID)
	middleware.WriteJSON(w, http.StatusOK, map[string]any{"removed": true})
}

func (h *OrderHandler) ClearCart(w http.ResponseWriter, r *http.Request) {
	reqID := middleware.RequestIDFromContext(r.Context())
	id, _ := auth.FromContext(r.Context())
	userID, err := uuid.Parse(id.ActorID)
	if err != nil {
		apperror.WriteProblem(w, r, apperror.Forbidden("Cart requires user identity"), reqID)
		return
	}
	_, _ = h.Pool.Exec(r.Context(), `
		DELETE FROM cart_items ci USING carts c
		WHERE ci.cart_id = c.id AND c.store_id = $1 AND c.user_id = $2
	`, id.StoreID, userID)
	middleware.WriteJSON(w, http.StatusOK, map[string]any{"cleared": true})
}

// Checkout, Pay & Cancel

type checkoutItemReq struct {
	ListingID uuid.UUID `json:"listing_id"`
	Quantity  int       `json:"quantity"`
}

func (h *OrderHandler) Checkout(w http.ResponseWriter, r *http.Request) {
	id, _ := auth.FromContext(r.Context())
	reqID := middleware.RequestIDFromContext(r.Context())
	userID, err := uuid.Parse(id.ActorID)
	if err != nil {
		apperror.WriteProblem(w, r, apperror.Forbidden("Checkout requires a user account"), reqID)
		return
	}

	h.withIdempotency(w, r, id.StoreID, func(idemKey string, body []byte) (int, any, error) {
		var req struct {
			Items              []checkoutItemReq `json:"items"`
			PromoCode          string            `json:"promo_code"`
			AllocationStrategy string            `json:"allocation_strategy"`
			ShippingAddress    map[string]any    `json:"shipping_address"`
		}
		if len(body) > 0 {
			dec := json.NewDecoder(strings.NewReader(string(body)))
			dec.DisallowUnknownFields()
			if err := dec.Decode(&req); err != nil {
				return 0, nil, apperror.Validation("Invalid JSON payload: "+err.Error(), nil)
			}
		}

		fromCart := false
		if len(req.Items) == 0 {
			fromCart = true
			rows, err := h.Pool.Query(r.Context(), `
				SELECT ci.listing_id, ci.quantity
				FROM carts c JOIN cart_items ci ON ci.cart_id = c.id
				WHERE c.store_id = $1 AND c.user_id = $2
			`, id.StoreID, userID)
			if err != nil {
				return 0, nil, err
			}
			for rows.Next() {
				var it checkoutItemReq
				if err := rows.Scan(&it.ListingID, &it.Quantity); err == nil {
					req.Items = append(req.Items, it)
				}
			}
			rows.Close()
		}
		if len(req.Items) == 0 {
			return 0, nil, apperror.Validation("Cart is empty and no items were provided", nil)
		}

		type resolvedItem struct {
			listingID uuid.UUID
			invProdID uuid.UUID
			locID     uuid.UUID
			sku       string
			title     string
			unitPrice float64
			qty       int
			lineTotal float64
			resID     uuid.UUID
		}
		resolved := make([]resolvedItem, 0, len(req.Items))
		subtotal := 0.0

		for _, it := range req.Items {
			if it.ListingID == uuid.Nil || it.Quantity <= 0 {
				return 0, nil, apperror.Validation("Each item requires listing_id and positive quantity", nil)
			}
			var rItem resolvedItem
			err := h.Pool.QueryRow(r.Context(), `
				SELECT id, inventory_product_id, default_location_id, sku, title, price::float8
				FROM storefront_listings
				WHERE id = $1 AND store_id = $2 AND deleted_at IS NULL AND is_published = TRUE
			`, it.ListingID, id.StoreID).Scan(&rItem.listingID, &rItem.invProdID, &rItem.locID, &rItem.sku, &rItem.title, &rItem.unitPrice)
			if err != nil {
				return 0, nil, apperror.NotFound("Listing not found: " + it.ListingID.String())
			}
			rItem.qty = it.Quantity
			rItem.lineTotal = roundMoney(rItem.unitPrice * float64(it.Quantity))
			subtotal = roundMoney(subtotal + rItem.lineTotal)
			resolved = append(resolved, rItem)
		}

		// Promo code calculation
		discount := 0.0
		promoCode := strings.ToUpper(strings.TrimSpace(req.PromoCode))
		if promoCode != "" {
			var dType string
			var dVal, minSub float64
			var maxUses, used int
			var active bool
			err := h.Pool.QueryRow(r.Context(), `
				SELECT discount_type, discount_value::float8, min_subtotal::float8, max_uses, used_count, is_active
				FROM promotions WHERE store_id = $1 AND code = $2 AND (expires_at IS NULL OR expires_at > NOW())
			`, id.StoreID, promoCode).Scan(&dType, &dVal, &minSub, &maxUses, &used, &active)
			if err != nil || !active || (maxUses > 0 && used >= maxUses) {
				return 0, nil, apperror.Validation("Invalid or expired promo code", nil)
			}
			if subtotal < minSub {
				return 0, nil, apperror.Validation(fmt.Sprintf("Promo code requires minimum subtotal of %.2f", minSub), nil)
			}
			if dType == "percent" {
				discount = roundMoney(subtotal * (dVal / 100.0))
			} else {
				discount = math.Min(subtotal, dVal)
			}
		}

		var taxRate float64
		_ = h.Pool.QueryRow(r.Context(), `SELECT tax_rate::float8 FROM stores WHERE id = $1`, id.StoreID).Scan(&taxRate)
		taxable := math.Max(0, subtotal-discount)
		tax := roundMoney(taxable * taxRate)
		shipping := 0.0
		if taxable < 100.0 {
			shipping = 9.99
		}
		total := roundMoney(taxable + tax + shipping)

		orderNumber := "ORD-" + strings.ToUpper(uuid.NewString()[:8])
		strategy := req.AllocationStrategy
		if strategy == "" {
			strategy = "FIFO"
		}

		// Reserve stock on Inventory Service for every item; compensate on failure
		var createdReservations []uuid.UUID
		var resExpiry time.Time
		for idx := range resolved {
			itemIdem := fmt.Sprintf("ecom-%s-%d", idemKey, idx)
			resDTO, err := h.Inv.CreateReservation(r.Context(), itemIdem, inventory.ReserveRequest{
				OrderReference:     orderNumber,
				ProductID:          resolved[idx].invProdID,
				LocationID:         resolved[idx].locID,
				Quantity:           resolved[idx].qty,
				TTLMinutes:         15,
				AllocationStrategy: strategy,
			})
			if err != nil {
				for _, prevID := range createdReservations {
					_ = h.Inv.ReleaseReservation(r.Context(), prevID)
				}
				return 0, nil, err
			}
			resolved[idx].resID = resDTO.ID
			resExpiry = resDTO.ExpiresAt
			createdReservations = append(createdReservations, resDTO.ID)
		}

		tx, err := h.Pool.Begin(r.Context())
		if err != nil {
			for _, prevID := range createdReservations {
				_ = h.Inv.ReleaseReservation(r.Context(), prevID)
			}
			return 0, nil, err
		}
		defer tx.Rollback(r.Context())

		if req.ShippingAddress == nil {
			req.ShippingAddress = map[string]any{}
		}
		var orderID uuid.UUID
		err = tx.QueryRow(r.Context(), `
			INSERT INTO orders (store_id, order_number, user_id, status, promo_code, subtotal, discount_amount, tax_amount, shipping_amount, total_amount, shipping_address, reservation_expires_at)
			VALUES ($1,$2,$3,'pending_payment',$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id
		`, id.StoreID, orderNumber, userID, promoCode, subtotal, discount, tax, shipping, total, req.ShippingAddress, resExpiry).Scan(&orderID)
		if err != nil {
			for _, prevID := range createdReservations {
				_ = h.Inv.ReleaseReservation(r.Context(), prevID)
			}
			return 0, nil, err
		}

		for _, rItem := range resolved {
			_, err = tx.Exec(r.Context(), `
				INSERT INTO order_items (order_id, listing_id, inventory_product_id, location_id, inventory_reservation_id, sku, title, unit_price, quantity, line_total)
				VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
			`, orderID, rItem.listingID, rItem.invProdID, rItem.locID, rItem.resID, rItem.sku, rItem.title, rItem.unitPrice, rItem.qty, rItem.lineTotal)
			if err != nil {
				return 0, nil, err
			}
		}

		if promoCode != "" {
			_, _ = tx.Exec(r.Context(), `UPDATE promotions SET used_count = used_count + 1 WHERE store_id = $1 AND code = $2`, id.StoreID, promoCode)
		}
		if fromCart {
			_, _ = tx.Exec(r.Context(), `DELETE FROM cart_items ci USING carts c WHERE ci.cart_id = c.id AND c.store_id = $1 AND c.user_id = $2`, id.StoreID, userID)
		}
		_, _ = tx.Exec(r.Context(), `
			INSERT INTO order_events (order_id, event_type, metadata, actor_id)
			VALUES ($1, 'order.created_and_reserved', $2, $3)
		`, orderID, map[string]any{"reservation_ids": createdReservations, "expires_at": resExpiry}, id.ActorID)

		if err := tx.Commit(r.Context()); err != nil {
			return 0, nil, err
		}

		return http.StatusCreated, map[string]any{
			"id":                     orderID,
			"order_number":           orderNumber,
			"status":                 "pending_payment",
			"subtotal":               subtotal,
			"discount_amount":        discount,
			"tax_amount":             tax,
			"shipping_amount":        shipping,
			"total_amount":           total,
			"reservation_expires_at": resExpiry,
			"reservation_ids":        createdReservations,
		}, nil
	})
}

func (h *OrderHandler) PayOrder(w http.ResponseWriter, r *http.Request) {
	id, _ := auth.FromContext(r.Context())
	reqID := middleware.RequestIDFromContext(r.Context())
	orderID, err := uuid.Parse(r.PathValue("id"))
	if err != nil {
		apperror.WriteProblem(w, r, apperror.Validation("Invalid order UUID", nil), reqID)
		return
	}

	h.withIdempotency(w, r, id.StoreID, func(idemKey string, body []byte) (int, any, error) {
		var req struct {
			Method string `json:"method"`
			Last4  string `json:"last4"`
		}
		if len(body) > 0 {
			_ = json.Unmarshal(body, &req)
		}
		if req.Method == "" {
			req.Method = "card"
		}
		if req.Last4 == "" {
			req.Last4 = "4242"
		}

		tx, err := h.Pool.Begin(r.Context())
		if err != nil {
			return 0, nil, err
		}
		defer tx.Rollback(r.Context())

		var ownerID uuid.UUID
		var status, currency string
		var total float64
		err = tx.QueryRow(r.Context(), `
			SELECT user_id, status, total_amount::float8, currency
			FROM orders WHERE id = $1 AND store_id = $2 FOR UPDATE
		`, orderID, id.StoreID).Scan(&ownerID, &status, &total, &currency)
		if err != nil {
			return 0, nil, apperror.NotFound("Order not found")
		}
		if !id.IsStaff() && ownerID.String() != id.ActorID {
			return 0, nil, apperror.Forbidden("Cannot pay for another user's order")
		}
		if status != "pending_payment" {
			return 0, nil, apperror.Conflict("INVALID_ORDER_STATE", "Order is not pending_payment")
		}

		rows, err := tx.Query(r.Context(), `
			SELECT inventory_reservation_id, listing_id, quantity
			FROM order_items WHERE order_id = $1
		`, orderID)
		if err != nil {
			return 0, nil, err
		}
		type itemRes struct {
			resID     *uuid.UUID
			listingID uuid.UUID
			qty       int
		}
		var items []itemRes
		for rows.Next() {
			var it itemRes
			if err := rows.Scan(&it.resID, &it.listingID, &it.qty); err == nil {
				items = append(items, it)
			}
		}
		rows.Close()

		// Fulfill every reservation in the Inventory Service (deducts on_hand & reserved)
		for idx, it := range items {
			if it.resID != nil {
				fulfillKey := fmt.Sprintf("pay-%s-%d", idemKey, idx)
				if err := h.Inv.FulfillReservation(r.Context(), fulfillKey, *it.resID); err != nil {
					return 0, nil, err
				}
				_, _ = tx.Exec(r.Context(), `
					UPDATE storefront_listings SET cached_available = GREATEST(0, cached_available - $1), updated_at = NOW()
					WHERE id = $2
				`, it.qty, it.listingID)
			}
		}

		providerRef := "pay_" + strings.ReplaceAll(uuid.NewString(), "-", "")[:16]
		var payID uuid.UUID
		err = tx.QueryRow(r.Context(), `
			INSERT INTO payments (store_id, order_id, method, provider_ref, last4, amount, currency, status)
			VALUES ($1,$2,$3,$4,$5,$6,$7,'captured') RETURNING id
		`, id.StoreID, orderID, req.Method, providerRef, req.Last4, total, currency).Scan(&payID)
		if err != nil {
			return 0, nil, err
		}

		_, _ = tx.Exec(r.Context(), `UPDATE orders SET status = 'fulfilled', version = version + 1, updated_at = NOW() WHERE id = $1`, orderID)
		_, _ = tx.Exec(r.Context(), `
			INSERT INTO order_events (order_id, event_type, metadata, actor_id)
			VALUES ($1, 'order.paid_and_fulfilled', $2, $3)
		`, orderID, map[string]any{"payment_id": payID, "provider_ref": providerRef}, id.ActorID)

		if err := tx.Commit(r.Context()); err != nil {
			return 0, nil, err
		}

		auth.RecordAudit(r.Context(), h.Pool, id.StoreID, id.ActorType, id.ActorID, middleware.ClientIP(r),
			"order.fulfilled", "order", orderID.String(), map[string]any{"status": "pending_payment"}, map[string]any{"status": "fulfilled", "payment_id": payID}, reqID)

		return http.StatusOK, map[string]any{
			"order_id": orderID, "status": "fulfilled", "payment_id": payID, "provider_ref": providerRef, "amount": total,
		}, nil
	})
}

func (h *OrderHandler) CancelOrder(w http.ResponseWriter, r *http.Request) {
	id, _ := auth.FromContext(r.Context())
	reqID := middleware.RequestIDFromContext(r.Context())
	orderID, err := uuid.Parse(r.PathValue("id"))
	if err != nil {
		apperror.WriteProblem(w, r, apperror.Validation("Invalid order UUID", nil), reqID)
		return
	}

	h.withIdempotency(w, r, id.StoreID, func(_ string, _ []byte) (int, any, error) {
		tx, err := h.Pool.Begin(r.Context())
		if err != nil {
			return 0, nil, err
		}
		defer tx.Rollback(r.Context())

		var ownerID uuid.UUID
		var status string
		err = tx.QueryRow(r.Context(), `
			SELECT user_id, status FROM orders WHERE id = $1 AND store_id = $2 FOR UPDATE
		`, orderID, id.StoreID).Scan(&ownerID, &status)
		if err != nil {
			return 0, nil, apperror.NotFound("Order not found")
		}
		if !id.IsStaff() && ownerID.String() != id.ActorID {
			return 0, nil, apperror.Forbidden("Cannot cancel another user's order")
		}
		if status == "cancelled" || status == "refunded" {
			return 0, nil, apperror.Conflict("INVALID_ORDER_STATE", "Order is already cancelled")
		}

		if status == "pending_payment" {
			rows, _ := tx.Query(r.Context(), `SELECT inventory_reservation_id FROM order_items WHERE order_id = $1`, orderID)
			for rows.Next() {
				var resID *uuid.UUID
				if rows.Scan(&resID) == nil && resID != nil {
					_ = h.Inv.ReleaseReservation(r.Context(), *resID)
				}
			}
			rows.Close()
		} else {
			_, _ = tx.Exec(r.Context(), `UPDATE payments SET status = 'refunded' WHERE order_id = $1 AND status = 'captured'`, orderID)
		}

		newStatus := "cancelled"
		if status == "paid" || status == "fulfilled" {
			newStatus = "refunded"
		}
		_, _ = tx.Exec(r.Context(), `UPDATE orders SET status = $1, version = version + 1, updated_at = NOW() WHERE id = $2`, newStatus, orderID)
		_, _ = tx.Exec(r.Context(), `INSERT INTO order_events (order_id, event_type, actor_id) VALUES ($1, $2, $3)`, orderID, "order."+newStatus, id.ActorID)

		if err := tx.Commit(r.Context()); err != nil {
			return 0, nil, err
		}
		auth.RecordAudit(r.Context(), h.Pool, id.StoreID, id.ActorType, id.ActorID, middleware.ClientIP(r),
			"order."+newStatus, "order", orderID.String(), map[string]any{"status": status}, map[string]any{"status": newStatus}, reqID)

		return http.StatusOK, map[string]any{"order_id": orderID, "status": newStatus}, nil
	})
}

func (h *OrderHandler) ListOrders(w http.ResponseWriter, r *http.Request) {
	reqID := middleware.RequestIDFromContext(r.Context())
	id, _ := auth.FromContext(r.Context())
	limit := parseLimit(r.URL.Query().Get("limit"), 50, 100)
	statusFilter := strings.TrimSpace(r.URL.Query().Get("status"))

	var userFilter *uuid.UUID
	if !id.IsStaff() {
		u, err := uuid.Parse(id.ActorID)
		if err != nil {
			apperror.WriteProblem(w, r, apperror.Forbidden("Invalid user context"), reqID)
			return
		}
		userFilter = &u
	}

	rows, err := h.Pool.Query(r.Context(), `
		SELECT id, order_number, user_id, status, promo_code, subtotal::float8, discount_amount::float8,
		       tax_amount::float8, shipping_amount::float8, total_amount::float8, currency, reservation_expires_at, created_at
		FROM orders
		WHERE store_id = $1
		  AND ($2::uuid IS NULL OR user_id = $2)
		  AND ($3 = '' OR status = $3)
		ORDER BY created_at DESC
		LIMIT $4
	`, id.StoreID, userFilter, statusFilter, limit)
	if err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}
	defer rows.Close()

	type ord struct {
		ID                   uuid.UUID  `json:"id"`
		OrderNumber          string     `json:"order_number"`
		UserID               uuid.UUID  `json:"user_id"`
		Status               string     `json:"status"`
		PromoCode            string     `json:"promo_code"`
		Subtotal             float64    `json:"subtotal"`
		DiscountAmount       float64    `json:"discount_amount"`
		TaxAmount            float64    `json:"tax_amount"`
		ShippingAmount       float64    `json:"shipping_amount"`
		TotalAmount          float64    `json:"total_amount"`
		Currency             string     `json:"currency"`
		ReservationExpiresAt *time.Time `json:"reservation_expires_at"`
		CreatedAt            time.Time  `json:"created_at"`
	}
	out := make([]ord, 0)
	for rows.Next() {
		var o ord
		if err := rows.Scan(&o.ID, &o.OrderNumber, &o.UserID, &o.Status, &o.PromoCode, &o.Subtotal, &o.DiscountAmount,
			&o.TaxAmount, &o.ShippingAmount, &o.TotalAmount, &o.Currency, &o.ReservationExpiresAt, &o.CreatedAt); err != nil {
			apperror.WriteProblem(w, r, err, reqID)
			return
		}
		out = append(out, o)
	}
	middleware.WriteJSON(w, http.StatusOK, map[string]any{"items": out, "limit": limit})
}

func (h *OrderHandler) GetOrder(w http.ResponseWriter, r *http.Request) {
	reqID := middleware.RequestIDFromContext(r.Context())
	id, _ := auth.FromContext(r.Context())
	orderID, err := uuid.Parse(r.PathValue("id"))
	if err != nil {
		apperror.WriteProblem(w, r, apperror.Validation("Invalid order UUID", nil), reqID)
		return
	}

	var userID uuid.UUID
	var orderNumber, status, promoCode, currency string
	var subtotal, discount, tax, shipping, total float64
	var shipAddr any
	var resExp *time.Time
	var createdAt time.Time

	err = h.Pool.QueryRow(r.Context(), `
		SELECT order_number, user_id, status, promo_code, subtotal::float8, discount_amount::float8,
		       tax_amount::float8, shipping_amount::float8, total_amount::float8, currency, shipping_address, reservation_expires_at, created_at
		FROM orders WHERE id = $1 AND store_id = $2
	`, orderID, id.StoreID).Scan(&orderNumber, &userID, &status, &promoCode, &subtotal, &discount, &tax, &shipping, &total, &currency, &shipAddr, &resExp, &createdAt)
	if err != nil {
		apperror.WriteProblem(w, r, apperror.NotFound("Order not found"), reqID)
		return
	}
	if !id.IsStaff() && userID.String() != id.ActorID {
		apperror.WriteProblem(w, r, apperror.Forbidden("Access denied to this order"), reqID)
		return
	}

	rows, _ := h.Pool.Query(r.Context(), `
		SELECT id, listing_id, inventory_product_id, location_id, inventory_reservation_id, sku, title, unit_price::float8, quantity, line_total::float8
		FROM order_items WHERE order_id = $1
	`, orderID)
	defer rows.Close()
	type item struct {
		ID                     uuid.UUID  `json:"id"`
		ListingID              uuid.UUID  `json:"listing_id"`
		InventoryProductID     uuid.UUID  `json:"inventory_product_id"`
		LocationID             uuid.UUID  `json:"location_id"`
		InventoryReservationID *uuid.UUID `json:"inventory_reservation_id"`
		SKU                    string     `json:"sku"`
		Title                  string     `json:"title"`
		UnitPrice              float64    `json:"unit_price"`
		Quantity               int        `json:"quantity"`
		LineTotal              float64    `json:"line_total"`
	}
	items := make([]item, 0)
	for rows.Next() {
		var it item
		if rows.Scan(&it.ID, &it.ListingID, &it.InventoryProductID, &it.LocationID, &it.InventoryReservationID, &it.SKU, &it.Title, &it.UnitPrice, &it.Quantity, &it.LineTotal) == nil {
			items = append(items, it)
		}
	}

	middleware.WriteJSON(w, http.StatusOK, map[string]any{
		"id": orderID, "order_number": orderNumber, "user_id": userID, "status": status,
		"promo_code": promoCode, "subtotal": subtotal, "discount_amount": discount,
		"tax_amount": tax, "shipping_amount": shipping, "total_amount": total,
		"currency": currency, "shipping_address": shipAddr, "reservation_expires_at": resExp,
		"created_at": createdAt, "items": items,
	})
}

func roundMoney(v float64) float64 {
	return math.Round(v*100) / 100
}
