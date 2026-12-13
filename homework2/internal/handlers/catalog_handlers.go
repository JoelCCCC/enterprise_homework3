package handlers

import (
	"encoding/csv"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"

	"inventory-api/internal/apperror"
	"inventory-api/internal/auth"
	"inventory-api/internal/middleware"

	"inventory-api/internal/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

type CatalogHandler struct {
	Pool *pgxpool.Pool
}

type productReq struct {
	SKU            string             `json:"sku"`
	Barcode        string             `json:"barcode"`
	Name           string             `json:"name"`
	Description    string             `json:"description"`
	Category       string             `json:"category"`
	BaseUoM        string             `json:"base_uom"`
	UoMConversions map[string]float64 `json:"uom_conversions"`
	Variants       []map[string]any   `json:"variants"`
	IsBundle       bool               `json:"is_bundle"`
	BOMItems       []map[string]any   `json:"bom_items"`
	UnitCost       float64            `json:"unit_cost"`
	ReorderPoint   int                `json:"reorder_point"`
	Version        int                `json:"version"`
}

type Product struct {
	ID             uuid.UUID          `json:"id"`
	SKU            string             `json:"sku"`
	Barcode        string             `json:"barcode"`
	Name           string             `json:"name"`
	Description    string             `json:"description"`
	Category       string             `json:"category"`
	BaseUoM        string             `json:"base_uom"`
	UoMConversions map[string]float64 `json:"uom_conversions"`
	Variants       []map[string]any   `json:"variants"`
	IsBundle       bool               `json:"is_bundle"`
	BOMItems       []map[string]any   `json:"bom_items"`
	UnitCost       float64            `json:"unit_cost"`
	ReorderPoint   int                `json:"reorder_point"`
	IsArchived     bool               `json:"is_archived"`
	Version        int                `json:"version"`
	CreatedAt      time.Time          `json:"created_at"`
	UpdatedAt      time.Time          `json:"updated_at"`
}

func (h *CatalogHandler) CreateProduct(w http.ResponseWriter, r *http.Request) {
	reqID := middleware.RequestIDFromContext(r.Context())
	id, _ := auth.FromContext(r.Context())
	var req productReq
	if err := middleware.DecodeJSON(r, &req); err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}
	if strings.TrimSpace(req.Name) == "" {
		apperror.WriteProblem(w, r, apperror.Validation("name is required", nil), reqID)
		return
	}
	if req.UnitCost < 0 || req.ReorderPoint < 0 {
		apperror.WriteProblem(w, r, apperror.Validation("unit_cost and reorder_point must be non-negative", nil), reqID)
		return
	}
	if strings.TrimSpace(req.SKU) == "" {
		req.SKU = "SKU-" + strings.ToUpper(uuid.NewString()[:8])
	}
	if strings.TrimSpace(req.BaseUoM) == "" {
		req.BaseUoM = "each"
	}
	if strings.TrimSpace(req.Category) == "" {
		req.Category = "general"
	}
	if req.UoMConversions == nil {
		req.UoMConversions = map[string]float64{}
	}
	if req.Variants == nil {
		req.Variants = []map[string]any{}
	}
	if req.BOMItems == nil {
		req.BOMItems = []map[string]any{}
	}

	var p Product
	err := h.Pool.QueryRow(r.Context(), `
		INSERT INTO products (organization_id, sku, barcode, name, description, category, base_uom, uom_conversions, variants, is_bundle, bom_items, unit_cost, reorder_point)
		VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
		RETURNING id, sku, barcode, name, description, category, base_uom, uom_conversions, variants, is_bundle, bom_items, unit_cost, reorder_point, is_archived, version, created_at, updated_at
	`, id.OrgID, req.SKU, req.Barcode, req.Name, req.Description, req.Category, req.BaseUoM, req.UoMConversions, req.Variants, req.IsBundle, req.BOMItems, req.UnitCost, req.ReorderPoint).
		Scan(&p.ID, &p.SKU, &p.Barcode, &p.Name, &p.Description, &p.Category, &p.BaseUoM, &p.UoMConversions, &p.Variants, &p.IsBundle, &p.BOMItems, &p.UnitCost, &p.ReorderPoint, &p.IsArchived, &p.Version, &p.CreatedAt, &p.UpdatedAt)
	if err != nil {
		if strings.Contains(err.Error(), "duplicate key") {
			apperror.WriteProblem(w, r, apperror.Conflict("DUPLICATE_SKU", "Product SKU already exists"), reqID)
			return
		}
		apperror.WriteProblem(w, r, err, reqID)
		return
	}
	middleware.WriteJSON(w, http.StatusCreated, p)
}

func (h *CatalogHandler) ListProducts(w http.ResponseWriter, r *http.Request) {
	reqID := middleware.RequestIDFromContext(r.Context())
	id, _ := auth.FromContext(r.Context())
	q := r.URL.Query()
	limit := parseLimit(q.Get("limit"), 50, 100)
	barcode := strings.TrimSpace(q.Get("barcode"))
	sku := strings.TrimSpace(q.Get("sku"))
	search := strings.TrimSpace(q.Get("q"))

	rows, err := h.Pool.Query(r.Context(), `
		SELECT id, sku, barcode, name, description, category, base_uom, uom_conversions, variants, is_bundle, bom_items, unit_cost, reorder_point, is_archived, version, created_at, updated_at
		FROM products
		WHERE organization_id = $1 AND deleted_at IS NULL
		  AND ($2 = '' OR barcode = $2)
		  AND ($3 = '' OR sku = $3)
		  AND ($4 = '' OR name ILIKE '%' || $4 || '%' OR sku ILIKE '%' || $4 || '%')
		ORDER BY created_at DESC
		LIMIT $5
	`, id.OrgID, barcode, sku, search, limit)
	if err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}
	defer rows.Close()

	out := make([]Product, 0)
	for rows.Next() {
		var p Product
		if err := rows.Scan(&p.ID, &p.SKU, &p.Barcode, &p.Name, &p.Description, &p.Category, &p.BaseUoM, &p.UoMConversions, &p.Variants, &p.IsBundle, &p.BOMItems, &p.UnitCost, &p.ReorderPoint, &p.IsArchived, &p.Version, &p.CreatedAt, &p.UpdatedAt); err != nil {
			apperror.WriteProblem(w, r, err, reqID)
			return
		}
		out = append(out, p)
	}
	middleware.WriteJSON(w, http.StatusOK, map[string]any{"items": out, "limit": limit})
}

func (h *CatalogHandler) GetProduct(w http.ResponseWriter, r *http.Request) {
	reqID := middleware.RequestIDFromContext(r.Context())
	id, _ := auth.FromContext(r.Context())
	prodID, err := uuid.Parse(r.PathValue("id"))
	if err != nil {
		apperror.WriteProblem(w, r, apperror.Validation("Invalid product UUID", nil), reqID)
		return
	}
	var p Product
	err = h.Pool.QueryRow(r.Context(), `
		SELECT id, sku, barcode, name, description, category, base_uom, uom_conversions, variants, is_bundle, bom_items, unit_cost, reorder_point, is_archived, version, created_at, updated_at
		FROM products WHERE id = $1 AND organization_id = $2 AND deleted_at IS NULL
	`, prodID, id.OrgID).Scan(&p.ID, &p.SKU, &p.Barcode, &p.Name, &p.Description, &p.Category, &p.BaseUoM, &p.UoMConversions, &p.Variants, &p.IsBundle, &p.BOMItems, &p.UnitCost, &p.ReorderPoint, &p.IsArchived, &p.Version, &p.CreatedAt, &p.UpdatedAt)
	if err != nil {
		apperror.WriteProblem(w, r, apperror.NotFound("Product not found"), reqID)
		return
	}
	middleware.WriteJSON(w, http.StatusOK, p)
}

func (h *CatalogHandler) UpdateProduct(w http.ResponseWriter, r *http.Request) {
	reqID := middleware.RequestIDFromContext(r.Context())
	id, _ := auth.FromContext(r.Context())
	prodID, err := uuid.Parse(r.PathValue("id"))
	if err != nil {
		apperror.WriteProblem(w, r, apperror.Validation("Invalid product UUID", nil), reqID)
		return
	}
	var req productReq
	if err := middleware.DecodeJSON(r, &req); err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}
	if req.UnitCost < 0 || req.ReorderPoint < 0 {
		apperror.WriteProblem(w, r, apperror.Validation("unit_cost and reorder_point must be non-negative", nil), reqID)
		return
	}

	var p Product
	// Optimistic locking when version > 0 is supplied
	err = h.Pool.QueryRow(r.Context(), `
		UPDATE products
		SET name = COALESCE(NULLIF($3, ''), name),
		    description = COALESCE(NULLIF($4, ''), description),
		    barcode = COALESCE(NULLIF($5, ''), barcode),
		    category = COALESCE(NULLIF($6, ''), category),
		    unit_cost = CASE WHEN $7 > 0 THEN $7 ELSE unit_cost END,
		    reorder_point = CASE WHEN $8 >= 0 THEN $8 ELSE reorder_point END,
		    version = version + 1,
		    updated_at = NOW()
		WHERE id = $1 AND organization_id = $2 AND deleted_at IS NULL
		  AND ($9 = 0 OR version = $9)
		RETURNING id, sku, barcode, name, description, category, base_uom, uom_conversions, variants, is_bundle, bom_items, unit_cost, reorder_point, is_archived, version, created_at, updated_at
	`, prodID, id.OrgID, req.Name, req.Description, req.Barcode, req.Category, req.UnitCost, req.ReorderPoint, req.Version).
		Scan(&p.ID, &p.SKU, &p.Barcode, &p.Name, &p.Description, &p.Category, &p.BaseUoM, &p.UoMConversions, &p.Variants, &p.IsBundle, &p.BOMItems, &p.UnitCost, &p.ReorderPoint, &p.IsArchived, &p.Version, &p.CreatedAt, &p.UpdatedAt)
	if err != nil {
		if req.Version > 0 {
			apperror.WriteProblem(w, r, apperror.ConcurrencyConflict("Product version mismatch or not found"), reqID)
			return
		}
		apperror.WriteProblem(w, r, apperror.NotFound("Product not found"), reqID)
		return
	}
	auth.RecordAudit(r.Context(), h.Pool, id.OrgID, id.ActorType, id.ActorID, middleware.ClientIP(r),
		"product.updated", "product", prodID.String(), nil, p, reqID)
	middleware.WriteJSON(w, http.StatusOK, p)
}

func (h *CatalogHandler) DeleteProduct(w http.ResponseWriter, r *http.Request) {
	reqID := middleware.RequestIDFromContext(r.Context())
	id, _ := auth.FromContext(r.Context())
	prodID, err := uuid.Parse(r.PathValue("id"))
	if err != nil {
		apperror.WriteProblem(w, r, apperror.Validation("Invalid product UUID", nil), reqID)
		return
	}
	tag, err := h.Pool.Exec(r.Context(), `
		UPDATE products SET is_archived = TRUE, deleted_at = NOW(), updated_at = NOW()
		WHERE id = $1 AND organization_id = $2 AND deleted_at IS NULL
	`, prodID, id.OrgID)
	if err != nil || tag.RowsAffected() == 0 {
		apperror.WriteProblem(w, r, apperror.NotFound("Product not found"), reqID)
		return
	}
	auth.RecordAudit(r.Context(), h.Pool, id.OrgID, id.ActorType, id.ActorID, middleware.ClientIP(r),
		"product.archived", "product", prodID.String(), nil, map[string]any{"is_archived": true}, reqID)
	middleware.WriteJSON(w, http.StatusOK, map[string]any{"id": prodID, "is_archived": true})
}

func (h *CatalogHandler) ExportProducts(w http.ResponseWriter, r *http.Request) {
	reqID := middleware.RequestIDFromContext(r.Context())
	id, _ := auth.FromContext(r.Context())
	format := strings.ToLower(r.URL.Query().Get("format"))

	rows, err := h.Pool.Query(r.Context(), `
		SELECT sku, barcode, name, category, base_uom, unit_cost, reorder_point
		FROM products WHERE organization_id = $1 AND deleted_at IS NULL ORDER BY sku ASC
	`, id.OrgID)
	if err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}
	defer rows.Close()

	type row struct {
		SKU          string  `json:"sku"`
		Barcode      string  `json:"barcode"`
		Name         string  `json:"name"`
		Category     string  `json:"category"`
		BaseUoM      string  `json:"base_uom"`
		UnitCost     float64 `json:"unit_cost"`
		ReorderPoint int     `json:"reorder_point"`
	}
	var items []row
	for rows.Next() {
		var it row
		if err := rows.Scan(&it.SKU, &it.Barcode, &it.Name, &it.Category, &it.BaseUoM, &it.UnitCost, &it.ReorderPoint); err != nil {
			apperror.WriteProblem(w, r, err, reqID)
			return
		}
		items = append(items, it)
	}

	if format == "csv" {
		w.Header().Set("Content-Type", "text/csv; charset=utf-8")
		w.Header().Set("Content-Disposition", `attachment; filename="products.csv"`)
		cw := csv.NewWriter(w)
		_ = cw.Write([]string{"sku", "barcode", "name", "category", "base_uom", "unit_cost", "reorder_point"})
		for _, it := range items {
			_ = cw.Write([]string{it.SKU, it.Barcode, it.Name, it.Category, it.BaseUoM, fmt.Sprintf("%.4f", it.UnitCost), strconv.Itoa(it.ReorderPoint)})
		}
		cw.Flush()
		return
	}
	middleware.WriteJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (h *CatalogHandler) ImportProducts(w http.ResponseWriter, r *http.Request) {
	reqID := middleware.RequestIDFromContext(r.Context())
	id, _ := auth.FromContext(r.Context())
	ct := r.Header.Get("Content-Type")
	var items []productReq

	if strings.Contains(ct, "text/csv") {
		cr := csv.NewReader(r.Body)
		header, err := cr.Read()
		if err != nil || len(header) < 3 {
			apperror.WriteProblem(w, r, apperror.Validation("Invalid CSV header", nil), reqID)
			return
		}
		for {
			rec, err := cr.Read()
			if err == io.EOF {
				break
			}
			if err != nil || len(rec) < 3 {
				continue
			}
			cost, _ := strconv.ParseFloat(rec[5], 64)
			rp, _ := strconv.Atoi(rec[6])
			items = append(items, productReq{
				SKU: rec[0], Barcode: rec[1], Name: rec[2], Category: rec[3], BaseUoM: rec[4], UnitCost: cost, ReorderPoint: rp,
			})
		}
	} else {
		var body struct {
			Items []productReq `json:"items"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			apperror.WriteProblem(w, r, apperror.Validation("Invalid JSON import payload", nil), reqID)
			return
		}
		items = body.Items
	}

	imported := 0
	for _, it := range items {
		if strings.TrimSpace(it.SKU) == "" || strings.TrimSpace(it.Name) == "" {
			continue
		}
		if it.BaseUoM == "" {
			it.BaseUoM = "each"
		}
		_, err := h.Pool.Exec(r.Context(), `
			INSERT INTO products (organization_id, sku, barcode, name, category, base_uom, unit_cost, reorder_point)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
			ON CONFLICT (organization_id, sku) WHERE deleted_at IS NULL
			DO UPDATE SET name = EXCLUDED.name, unit_cost = EXCLUDED.unit_cost, reorder_point = EXCLUDED.reorder_point, updated_at = NOW()
		`, id.OrgID, it.SKU, it.Barcode, it.Name, it.Category, it.BaseUoM, it.UnitCost, it.ReorderPoint)
		if err == nil {
			imported++
		}
	}
	middleware.WriteJSON(w, http.StatusOK, map[string]any{"imported": imported})
}

// Locations

type locationReq struct {
	ParentID *uuid.UUID `json:"parent_id"`
	Level    string     `json:"level"`
	Code     string     `json:"code"`
	Name     string     `json:"name"`
	Capacity int        `json:"capacity"`
	Status   string     `json:"status"`
}

func (h *CatalogHandler) CreateLocation(w http.ResponseWriter, r *http.Request) {
	reqID := middleware.RequestIDFromContext(r.Context())
	id, _ := auth.FromContext(r.Context())
	var req locationReq
	if err := middleware.DecodeJSON(r, &req); err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}
	if req.Code == "" || req.Name == "" || req.Level == "" {
		apperror.WriteProblem(w, r, apperror.Validation("level, code, and name are required", nil), reqID)
		return
	}
	if req.Status == "" {
		req.Status = "active"
	}
	var locID uuid.UUID
	err := h.Pool.QueryRow(r.Context(), `
		INSERT INTO locations (organization_id, parent_id, level, code, name, capacity, status)
		VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id
	`, id.OrgID, req.ParentID, req.Level, req.Code, req.Name, req.Capacity, req.Status).Scan(&locID)
	if err != nil {
		apperror.WriteProblem(w, r, apperror.Validation("Could not create location: "+err.Error(), nil), reqID)
		return
	}
	middleware.WriteJSON(w, http.StatusCreated, map[string]any{
		"id": locID, "parent_id": req.ParentID, "level": req.Level, "code": req.Code, "name": req.Name, "capacity": req.Capacity, "status": req.Status,
	})
}

func (h *CatalogHandler) ListLocations(w http.ResponseWriter, r *http.Request) {
	reqID := middleware.RequestIDFromContext(r.Context())
	id, _ := auth.FromContext(r.Context())
	limit := parseLimit(r.URL.Query().Get("limit"), 100, 100)

	rows, err := h.Pool.Query(r.Context(), `
		SELECT id, parent_id, level, code, name, capacity, status, is_archived, created_at
		FROM locations WHERE organization_id = $1 AND deleted_at IS NULL
		ORDER BY level, code LIMIT $2
	`, id.OrgID, limit)
	if err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}
	defer rows.Close()

	type loc struct {
		ID         uuid.UUID  `json:"id"`
		ParentID   *uuid.UUID `json:"parent_id"`
		Level      string     `json:"level"`
		Code       string     `json:"code"`
		Name       string     `json:"name"`
		Capacity   int        `json:"capacity"`
		Status     string     `json:"status"`
		IsArchived bool       `json:"is_archived"`
		CreatedAt  time.Time  `json:"created_at"`
	}
	out := make([]loc, 0)
	for rows.Next() {
		var l loc
		if err := rows.Scan(&l.ID, &l.ParentID, &l.Level, &l.Code, &l.Name, &l.Capacity, &l.Status, &l.IsArchived, &l.CreatedAt); err != nil {
			apperror.WriteProblem(w, r, err, reqID)
			return
		}
		out = append(out, l)
	}
	middleware.WriteJSON(w, http.StatusOK, map[string]any{"items": out})
}

func (h *CatalogHandler) DeleteLocation(w http.ResponseWriter, r *http.Request) {
	reqID := middleware.RequestIDFromContext(r.Context())
	id, _ := auth.FromContext(r.Context())
	locID, err := uuid.Parse(r.PathValue("id"))
	if err != nil {
		apperror.WriteProblem(w, r, apperror.Validation("Invalid location UUID", nil), reqID)
		return
	}
	tag, err := h.Pool.Exec(r.Context(), `
		UPDATE locations SET is_archived = TRUE, deleted_at = NOW(), updated_at = NOW()
		WHERE id = $1 AND organization_id = $2 AND deleted_at IS NULL
	`, locID, id.OrgID)
	if err != nil || tag.RowsAffected() == 0 {
		apperror.WriteProblem(w, r, apperror.NotFound("Location not found"), reqID)
		return
	}
	middleware.WriteJSON(w, http.StatusOK, map[string]any{"id": locID, "is_archived": true})
}

// Suppliers

func (h *CatalogHandler) CreateSupplier(w http.ResponseWriter, r *http.Request) {
	reqID := middleware.RequestIDFromContext(r.Context())
	id, _ := auth.FromContext(r.Context())
	var req struct {
		Name         string `json:"name"`
		ContactEmail string `json:"contact_email"`
		Phone        string `json:"phone"`
		LeadTimeDays int    `json:"lead_time_days"`
	}
	if err := middleware.DecodeJSON(r, &req); err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}
	if req.Name == "" {
		apperror.WriteProblem(w, r, apperror.Validation("name is required", nil), reqID)
		return
	}
	var supID uuid.UUID
	err := h.Pool.QueryRow(r.Context(), `
		INSERT INTO suppliers (organization_id, name, contact_email, phone, lead_time_days)
		VALUES ($1, $2, $3, $4, $5) RETURNING id
	`, id.OrgID, req.Name, req.ContactEmail, req.Phone, req.LeadTimeDays).Scan(&supID)
	if err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}
	middleware.WriteJSON(w, http.StatusCreated, map[string]any{"id": supID, "name": req.Name, "lead_time_days": req.LeadTimeDays})
}

func (h *CatalogHandler) ListSuppliers(w http.ResponseWriter, r *http.Request) {
	reqID := middleware.RequestIDFromContext(r.Context())
	id, _ := auth.FromContext(r.Context())
	rows, err := h.Pool.Query(r.Context(), `
		SELECT id, name, contact_email, phone, lead_time_days, created_at
		FROM suppliers WHERE organization_id = $1 AND is_archived = FALSE ORDER BY name ASC
	`, id.OrgID)
	if err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}
	defer rows.Close()
	type sup struct {
		ID           uuid.UUID `json:"id"`
		Name         string    `json:"name"`
		ContactEmail string    `json:"contact_email"`
		Phone        string    `json:"phone"`
		LeadTimeDays int       `json:"lead_time_days"`
		CreatedAt    time.Time `json:"created_at"`
	}
	out := make([]sup, 0)
	for rows.Next() {
		var s sup
		if err := rows.Scan(&s.ID, &s.Name, &s.ContactEmail, &s.Phone, &s.LeadTimeDays, &s.CreatedAt); err != nil {
			apperror.WriteProblem(w, r, err, reqID)
			return
		}
		out = append(out, s)
	}
	middleware.WriteJSON(w, http.StatusOK, map[string]any{"items": out})
}
