package handlers

import (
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

type CatalogHandler struct {
	Pool *pgxpool.Pool
	Inv  inventory.Client
}

type Listing struct {
	ID                 uuid.UUID  `json:"id"`
	InventoryProductID uuid.UUID  `json:"inventory_product_id"`
	DefaultLocationID  uuid.UUID  `json:"default_location_id"`
	SKU                string     `json:"sku"`
	Slug               string     `json:"slug"`
	Title              string     `json:"title"`
	Description        string     `json:"description"`
	Category           string     `json:"category"`
	Price              float64    `json:"price"`
	CompareAtPrice     *float64   `json:"compare_at_price"`
	Currency           string     `json:"currency"`
	ImageURL           string     `json:"image_url"`
	CachedAvailable    int        `json:"cached_available"`
	InStock            bool       `json:"in_stock"`
	LowStockAlert      bool       `json:"low_stock_alert"`
	IsPublished        bool       `json:"is_published"`
	Version            int        `json:"version"`
	LastSyncedAt       *time.Time `json:"last_synced_at"`
	CreatedAt          time.Time  `json:"created_at"`
	UpdatedAt          time.Time  `json:"updated_at"`
}

func (h *CatalogHandler) ListListings(w http.ResponseWriter, r *http.Request) {
	reqID := middleware.RequestIDFromContext(r.Context())
	q := r.URL.Query()
	limit := parseLimit(q.Get("limit"), 50, 100)
	category := strings.TrimSpace(q.Get("category"))
	search := strings.TrimSpace(q.Get("q"))
	inStockOnly := strings.EqualFold(q.Get("in_stock"), "true")

	// Public storefront browsing defaults to first store if unauthenticated
	var storeID uuid.UUID
	if id, ok := auth.FromContext(r.Context()); ok {
		storeID = id.StoreID
	} else {
		_ = h.Pool.QueryRow(r.Context(), `SELECT id FROM stores ORDER BY created_at ASC LIMIT 1`).Scan(&storeID)
	}

	rows, err := h.Pool.Query(r.Context(), `
		SELECT id, inventory_product_id, default_location_id, sku, slug, title, description, category,
		       price::float8, compare_at_price::float8, currency, image_url, cached_available,
		       (cached_available > 0) AS in_stock, low_stock_alert, is_published, version, last_synced_at, created_at, updated_at
		FROM storefront_listings
		WHERE store_id = $1 AND deleted_at IS NULL AND is_published = TRUE
		  AND ($2 = '' OR category = $2)
		  AND ($3 = '' OR title ILIKE '%' || $3 || '%' OR sku ILIKE '%' || $3 || '%')
		  AND ($4 = FALSE OR cached_available > 0)
		ORDER BY created_at DESC
		LIMIT $5
	`, storeID, category, search, inStockOnly, limit)
	if err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}
	defer rows.Close()

	out := make([]Listing, 0)
	for rows.Next() {
		var l Listing
		if err := rows.Scan(&l.ID, &l.InventoryProductID, &l.DefaultLocationID, &l.SKU, &l.Slug, &l.Title, &l.Description, &l.Category,
			&l.Price, &l.CompareAtPrice, &l.Currency, &l.ImageURL, &l.CachedAvailable,
			&l.InStock, &l.LowStockAlert, &l.IsPublished, &l.Version, &l.LastSyncedAt, &l.CreatedAt, &l.UpdatedAt); err != nil {
			apperror.WriteProblem(w, r, err, reqID)
			return
		}
		out = append(out, l)
	}
	middleware.WriteJSON(w, http.StatusOK, map[string]any{"items": out, "limit": limit})
}

func (h *CatalogHandler) GetListing(w http.ResponseWriter, r *http.Request) {
	reqID := middleware.RequestIDFromContext(r.Context())
	listingID, err := uuid.Parse(r.PathValue("id"))
	if err != nil {
		apperror.WriteProblem(w, r, apperror.Validation("Invalid listing UUID", nil), reqID)
		return
	}
	var l Listing
	err = h.Pool.QueryRow(r.Context(), `
		SELECT id, inventory_product_id, default_location_id, sku, slug, title, description, category,
		       price::float8, compare_at_price::float8, currency, image_url, cached_available,
		       (cached_available > 0), low_stock_alert, is_published, version, last_synced_at, created_at, updated_at
		FROM storefront_listings WHERE id = $1 AND deleted_at IS NULL
	`, listingID).Scan(&l.ID, &l.InventoryProductID, &l.DefaultLocationID, &l.SKU, &l.Slug, &l.Title, &l.Description, &l.Category,
		&l.Price, &l.CompareAtPrice, &l.Currency, &l.ImageURL, &l.CachedAvailable,
		&l.InStock, &l.LowStockAlert, &l.IsPublished, &l.Version, &l.LastSyncedAt, &l.CreatedAt, &l.UpdatedAt)
	if err != nil {
		apperror.WriteProblem(w, r, apperror.NotFound("Listing not found"), reqID)
		return
	}
	middleware.WriteJSON(w, http.StatusOK, l)
}

// CheckAvailability queries the Inventory Service in real time and refreshes cached_available.
func (h *CatalogHandler) CheckAvailability(w http.ResponseWriter, r *http.Request) {
	reqID := middleware.RequestIDFromContext(r.Context())
	listingID, err := uuid.Parse(r.PathValue("id"))
	if err != nil {
		apperror.WriteProblem(w, r, apperror.Validation("Invalid listing UUID", nil), reqID)
		return
	}

	var invProdID, locID uuid.UUID
	var sku string
	err = h.Pool.QueryRow(r.Context(), `
		SELECT inventory_product_id, default_location_id, sku
		FROM storefront_listings WHERE id = $1 AND deleted_at IS NULL
	`, listingID).Scan(&invProdID, &locID, &sku)
	if err != nil {
		apperror.WriteProblem(w, r, apperror.NotFound("Listing not found"), reqID)
		return
	}

	stocks, err := h.Inv.GetStock(r.Context(), sku, invProdID, locID)
	if err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}

	totalAvail := 0
	totalOnHand := 0
	totalReserved := 0
	lowStock := false
	for _, s := range stocks {
		totalAvail += s.Available
		totalOnHand += s.OnHand
		totalReserved += s.Reserved
		if s.Available <= s.ReorderPoint {
			lowStock = true
		}
	}

	_, _ = h.Pool.Exec(r.Context(), `
		UPDATE storefront_listings
		SET cached_available = $1, low_stock_alert = $2, last_synced_at = NOW(), updated_at = NOW()
		WHERE id = $3
	`, totalAvail, lowStock, listingID)

	middleware.WriteJSON(w, http.StatusOK, map[string]any{
		"listing_id":           listingID,
		"inventory_product_id": invProdID,
		"location_id":          locID,
		"sku":                  sku,
		"on_hand":              totalOnHand,
		"reserved":             totalReserved,
		"available":            totalAvail,
		"in_stock":             totalAvail > 0,
		"low_stock":            lowStock,
		"locations":            stocks,
	})
}

func (h *CatalogHandler) CreateListing(w http.ResponseWriter, r *http.Request) {
	reqID := middleware.RequestIDFromContext(r.Context())
	id, _ := auth.FromContext(r.Context())
	var req struct {
		InventoryProductID uuid.UUID `json:"inventory_product_id"`
		DefaultLocationID  uuid.UUID `json:"default_location_id"`
		SKU                string    `json:"sku"`
		Slug               string    `json:"slug"`
		Title              string    `json:"title"`
		Description        string    `json:"description"`
		Category           string    `json:"category"`
		Price              float64   `json:"price"`
		CompareAtPrice     *float64  `json:"compare_at_price"`
		ImageURL           string    `json:"image_url"`
	}
	if err := middleware.DecodeJSON(r, &req); err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}
	if req.InventoryProductID == uuid.Nil || req.DefaultLocationID == uuid.Nil || req.SKU == "" || req.Title == "" || req.Price < 0 {
		apperror.WriteProblem(w, r, apperror.Validation("inventory_product_id, default_location_id, sku, title, and non-negative price are required", nil), reqID)
		return
	}
	if req.Slug == "" {
		req.Slug = strings.ToLower(strings.ReplaceAll(req.SKU, " ", "-"))
	}
	if req.Category == "" {
		req.Category = "general"
	}

	// Optionally verify initial available stock from Inventory Service
	cachedAvail := 0
	if h.Inv != nil {
		if stocks, err := h.Inv.GetStock(r.Context(), req.SKU, req.InventoryProductID, req.DefaultLocationID); err == nil {
			for _, s := range stocks {
				cachedAvail += s.Available
			}
		}
	}

	var l Listing
	err := h.Pool.QueryRow(r.Context(), `
		INSERT INTO storefront_listings (store_id, inventory_product_id, default_location_id, sku, slug, title, description, category, price, compare_at_price, image_url, cached_available, last_synced_at)
		VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,NOW())
		RETURNING id, inventory_product_id, default_location_id, sku, slug, title, description, category, price::float8, compare_at_price::float8, currency, image_url, cached_available, (cached_available > 0), low_stock_alert, is_published, version, last_synced_at, created_at, updated_at
	`, id.StoreID, req.InventoryProductID, req.DefaultLocationID, req.SKU, req.Slug, req.Title, req.Description, req.Category, req.Price, req.CompareAtPrice, req.ImageURL, cachedAvail).
		Scan(&l.ID, &l.InventoryProductID, &l.DefaultLocationID, &l.SKU, &l.Slug, &l.Title, &l.Description, &l.Category, &l.Price, &l.CompareAtPrice, &l.Currency, &l.ImageURL, &l.CachedAvailable, &l.InStock, &l.LowStockAlert, &l.IsPublished, &l.Version, &l.LastSyncedAt, &l.CreatedAt, &l.UpdatedAt)
	if err != nil {
		if strings.Contains(err.Error(), "duplicate key") {
			apperror.WriteProblem(w, r, apperror.Conflict("DUPLICATE_LISTING", "Listing SKU or slug already exists"), reqID)
			return
		}
		apperror.WriteProblem(w, r, err, reqID)
		return
	}
	middleware.WriteJSON(w, http.StatusCreated, l)
}

func (h *CatalogHandler) UpdateListing(w http.ResponseWriter, r *http.Request) {
	reqID := middleware.RequestIDFromContext(r.Context())
	id, _ := auth.FromContext(r.Context())
	listingID, err := uuid.Parse(r.PathValue("id"))
	if err != nil {
		apperror.WriteProblem(w, r, apperror.Validation("Invalid listing UUID", nil), reqID)
		return
	}
	var req struct {
		Title       string   `json:"title"`
		Description string   `json:"description"`
		Price       *float64 `json:"price"`
		IsPublished *bool    `json:"is_published"`
		Version     int      `json:"version"`
	}
	if err := middleware.DecodeJSON(r, &req); err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}
	if req.Price != nil && *req.Price < 0 {
		apperror.WriteProblem(w, r, apperror.Validation("price must be non-negative", nil), reqID)
		return
	}

	var oldPrice float64
	_ = h.Pool.QueryRow(r.Context(), `SELECT price::float8 FROM storefront_listings WHERE id = $1 AND store_id = $2`, listingID, id.StoreID).Scan(&oldPrice)

	var l Listing
	err = h.Pool.QueryRow(r.Context(), `
		UPDATE storefront_listings
		SET title = COALESCE(NULLIF($3, ''), title),
		    description = COALESCE(NULLIF($4, ''), description),
		    price = COALESCE($5, price),
		    is_published = COALESCE($6, is_published),
		    version = version + 1,
		    updated_at = NOW()
		WHERE id = $1 AND store_id = $2 AND deleted_at IS NULL
		  AND ($7 = 0 OR version = $7)
		RETURNING id, inventory_product_id, default_location_id, sku, slug, title, description, category, price::float8, compare_at_price::float8, currency, image_url, cached_available, (cached_available > 0), low_stock_alert, is_published, version, last_synced_at, created_at, updated_at
	`, listingID, id.StoreID, req.Title, req.Description, req.Price, req.IsPublished, req.Version).
		Scan(&l.ID, &l.InventoryProductID, &l.DefaultLocationID, &l.SKU, &l.Slug, &l.Title, &l.Description, &l.Category, &l.Price, &l.CompareAtPrice, &l.Currency, &l.ImageURL, &l.CachedAvailable, &l.InStock, &l.LowStockAlert, &l.IsPublished, &l.Version, &l.LastSyncedAt, &l.CreatedAt, &l.UpdatedAt)
	if err != nil {
		if req.Version > 0 {
			apperror.WriteProblem(w, r, apperror.ConcurrencyConflict("Listing version mismatch or not found"), reqID)
			return
		}
		apperror.WriteProblem(w, r, apperror.NotFound("Listing not found"), reqID)
		return
	}
	auth.RecordAudit(r.Context(), h.Pool, id.StoreID, id.ActorType, id.ActorID, middleware.ClientIP(r),
		"listing.updated", "storefront_listing", listingID.String(), map[string]any{"price": oldPrice}, map[string]any{"price": l.Price}, reqID)
	middleware.WriteJSON(w, http.StatusOK, l)
}

func (h *CatalogHandler) DeleteListing(w http.ResponseWriter, r *http.Request) {
	reqID := middleware.RequestIDFromContext(r.Context())
	id, _ := auth.FromContext(r.Context())
	listingID, err := uuid.Parse(r.PathValue("id"))
	if err != nil {
		apperror.WriteProblem(w, r, apperror.Validation("Invalid listing UUID", nil), reqID)
		return
	}
	tag, err := h.Pool.Exec(r.Context(), `
		UPDATE storefront_listings SET is_published = FALSE, deleted_at = NOW(), updated_at = NOW()
		WHERE id = $1 AND store_id = $2 AND deleted_at IS NULL
	`, listingID, id.StoreID)
	if err != nil || tag.RowsAffected() == 0 {
		apperror.WriteProblem(w, r, apperror.NotFound("Listing not found"), reqID)
		return
	}
	middleware.WriteJSON(w, http.StatusOK, map[string]any{"id": listingID, "deleted": true})
}

// SyncFromInventory pulls live products & stock levels from the Inventory API.
func (h *CatalogHandler) SyncFromInventory(w http.ResponseWriter, r *http.Request) {
	reqID := middleware.RequestIDFromContext(r.Context())
	id, _ := auth.FromContext(r.Context())

	products, err := h.Inv.ListProducts(r.Context())
	if err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}
	stocks, err := h.Inv.GetStock(r.Context(), "", uuid.Nil, uuid.Nil)
	if err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}

	type agg struct {
		avail    int
		low      bool
		firstLoc uuid.UUID
	}
	byProd := make(map[uuid.UUID]*agg)
	for _, s := range stocks {
		a, ok := byProd[s.ProductID]
		if !ok {
			a = &agg{firstLoc: s.LocationID}
			byProd[s.ProductID] = a
		}
		a.avail += s.Available
		if s.Available <= s.ReorderPoint {
			a.low = true
		}
	}

	synced := 0
	for _, p := range products {
		a := byProd[p.ID]
		avail := 0
		low := false
		locID := uuid.MustParse("33333333-3333-3333-3333-333333333304")
		if a != nil {
			avail = a.avail
			low = a.low
			locID = a.firstLoc
		}
		retailPrice := p.UnitCost * 1.6
		if retailPrice <= 0 {
			retailPrice = 9.99
		}
		slug := strings.ToLower(strings.ReplaceAll(p.SKU, " ", "-"))
		_, err := h.Pool.Exec(r.Context(), `
			INSERT INTO storefront_listings (store_id, inventory_product_id, default_location_id, sku, slug, title, description, category, price, cached_available, low_stock_alert, last_synced_at)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, NOW())
			ON CONFLICT (store_id, sku) WHERE deleted_at IS NULL
			DO UPDATE SET cached_available = EXCLUDED.cached_available,
			              low_stock_alert = EXCLUDED.low_stock_alert,
			              last_synced_at = NOW(),
			              updated_at = NOW()
		`, id.StoreID, p.ID, locID, p.SKU, slug, p.Name, p.Description, p.Category, retailPrice, avail, low)
		if err == nil {
			synced++
		}
	}

	middleware.WriteJSON(w, http.StatusOK, map[string]any{
		"synced_listings": synced,
		"inventory_skus":  len(products),
		"synced_at":       time.Now().UTC(),
	})
}

// Promotions

func (h *CatalogHandler) CreatePromotion(w http.ResponseWriter, r *http.Request) {
	reqID := middleware.RequestIDFromContext(r.Context())
	id, _ := auth.FromContext(r.Context())
	var req struct {
		Code          string  `json:"code"`
		DiscountType  string  `json:"discount_type"`
		DiscountValue float64 `json:"discount_value"`
		MinSubtotal   float64 `json:"min_subtotal"`
		MaxUses       int     `json:"max_uses"`
	}
	if err := middleware.DecodeJSON(r, &req); err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}
	req.Code = strings.ToUpper(strings.TrimSpace(req.Code))
	if req.Code == "" || (req.DiscountType != "percent" && req.DiscountType != "fixed") || req.DiscountValue <= 0 {
		apperror.WriteProblem(w, r, apperror.Validation("code, discount_type (percent|fixed), and positive discount_value are required", nil), reqID)
		return
	}
	var promoID uuid.UUID
	err := h.Pool.QueryRow(r.Context(), `
		INSERT INTO promotions (store_id, code, discount_type, discount_value, min_subtotal, max_uses)
		VALUES ($1,$2,$3,$4,$5,$6) RETURNING id
	`, id.StoreID, req.Code, req.DiscountType, req.DiscountValue, req.MinSubtotal, req.MaxUses).Scan(&promoID)
	if err != nil {
		apperror.WriteProblem(w, r, apperror.Conflict("DUPLICATE_PROMO", "Promotion code already exists"), reqID)
		return
	}
	middleware.WriteJSON(w, http.StatusCreated, map[string]any{"id": promoID, "code": req.Code, "discount_type": req.DiscountType, "discount_value": req.DiscountValue})
}

func (h *CatalogHandler) ListPromotions(w http.ResponseWriter, r *http.Request) {
	reqID := middleware.RequestIDFromContext(r.Context())
	id, _ := auth.FromContext(r.Context())
	rows, err := h.Pool.Query(r.Context(), `
		SELECT id, code, discount_type, discount_value::float8, min_subtotal::float8, max_uses, used_count, is_active, created_at
		FROM promotions WHERE store_id = $1 ORDER BY created_at DESC
	`, id.StoreID)
	if err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}
	defer rows.Close()
	type promo struct {
		ID            uuid.UUID `json:"id"`
		Code          string    `json:"code"`
		DiscountType  string    `json:"discount_type"`
		DiscountValue float64   `json:"discount_value"`
		MinSubtotal   float64   `json:"min_subtotal"`
		MaxUses       int       `json:"max_uses"`
		UsedCount     int       `json:"used_count"`
		IsActive      bool      `json:"is_active"`
		CreatedAt     time.Time `json:"created_at"`
	}
	out := make([]promo, 0)
	for rows.Next() {
		var p promo
		if err := rows.Scan(&p.ID, &p.Code, &p.DiscountType, &p.DiscountValue, &p.MinSubtotal, &p.MaxUses, &p.UsedCount, &p.IsActive, &p.CreatedAt); err != nil {
			apperror.WriteProblem(w, r, err, reqID)
			return
		}
		out = append(out, p)
	}
	middleware.WriteJSON(w, http.StatusOK, map[string]any{"items": out})
}
