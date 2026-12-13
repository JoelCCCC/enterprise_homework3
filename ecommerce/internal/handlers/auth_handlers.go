package handlers

import (
	"net/http"
	"strconv"
	"strings"
	"time"

	"ecommerce-api/internal/apperror"
	"ecommerce-api/internal/auth"
	"ecommerce-api/internal/config"
	"ecommerce-api/internal/middleware"
	"ecommerce-api/internal/uuid"

	"github.com/jackc/pgx/v5/pgxpool"
	"golang.org/x/crypto/bcrypt"
)

type AuthHandler struct {
	Pool *pgxpool.Pool
	Cfg  config.Config
}

type registerReq struct {
	Email    string `json:"email"`
	Password string `json:"password"`
	FullName string `json:"full_name"`
}

func (h *AuthHandler) Register(w http.ResponseWriter, r *http.Request) {
	reqID := middleware.RequestIDFromContext(r.Context())
	var req registerReq
	if err := middleware.DecodeJSON(r, &req); err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}
	req.Email = strings.TrimSpace(strings.ToLower(req.Email))
	req.FullName = strings.TrimSpace(req.FullName)
	if req.Email == "" || len(req.Password) < 8 || req.FullName == "" {
		apperror.WriteProblem(w, r, apperror.Validation("email, full_name, and password (min 8 chars) are required", nil), reqID)
		return
	}

	var storeID uuid.UUID
	if err := h.Pool.QueryRow(r.Context(), `SELECT id FROM stores ORDER BY created_at ASC LIMIT 1`).Scan(&storeID); err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}

	hash, err := bcrypt.GenerateFromPassword([]byte(req.Password), bcrypt.DefaultCost)
	if err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}

	var userID uuid.UUID
	err = h.Pool.QueryRow(r.Context(), `
		INSERT INTO users (store_id, email, password_hash, full_name, role)
		VALUES ($1, $2, $3, $4, 'customer') RETURNING id
	`, storeID, req.Email, string(hash), req.FullName).Scan(&userID)
	if err != nil {
		if strings.Contains(err.Error(), "duplicate key") {
			apperror.WriteProblem(w, r, apperror.Conflict("DUPLICATE_EMAIL", "Account with this email already exists"), reqID)
			return
		}
		apperror.WriteProblem(w, r, err, reqID)
		return
	}

	middleware.WriteJSON(w, http.StatusCreated, map[string]any{
		"id": userID, "store_id": storeID, "email": req.Email, "full_name": req.FullName, "role": "customer",
	})
}

type loginReq struct {
	Email    string `json:"email"`
	Password string `json:"password"`
}

func (h *AuthHandler) Login(w http.ResponseWriter, r *http.Request) {
	reqID := middleware.RequestIDFromContext(r.Context())
	var req loginReq
	if err := middleware.DecodeJSON(r, &req); err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}
	req.Email = strings.TrimSpace(strings.ToLower(req.Email))
	if req.Email == "" || req.Password == "" {
		apperror.WriteProblem(w, r, apperror.Validation("email and password are required", nil), reqID)
		return
	}

	var userID, storeID uuid.UUID
	var passwordHash, fullName, role string
	var isActive bool

	err := h.Pool.QueryRow(r.Context(), `
		SELECT id, store_id, password_hash, full_name, role, is_active
		FROM users WHERE lower(email) = $1 LIMIT 1
	`, req.Email).Scan(&userID, &storeID, &passwordHash, &fullName, &role, &isActive)
	if err != nil || !isActive {
		apperror.WriteProblem(w, r, apperror.Unauthorized("Invalid credentials"), reqID)
		return
	}
	if err := bcrypt.CompareHashAndPassword([]byte(passwordHash), []byte(req.Password)); err != nil {
		apperror.WriteProblem(w, r, apperror.Unauthorized("Invalid credentials"), reqID)
		return
	}

	accessToken, expiresIn, err := auth.CreateJWT(h.Cfg.JWTSecret, userID, storeID, role)
	if err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}
	refreshRaw, refreshHash, err := auth.GenerateOpaqueToken("ert_")
	if err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}

	refreshExp := time.Now().UTC().Add(7 * 24 * time.Hour)
	if _, err := h.Pool.Exec(r.Context(), `
		INSERT INTO refresh_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, $3)
	`, userID, refreshHash, refreshExp); err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}

	http.SetCookie(w, &http.Cookie{
		Name: "access_token", Value: accessToken, Path: "/", HttpOnly: true, Secure: h.Cfg.CookieSecure, SameSite: http.SameSiteLaxMode, MaxAge: int(expiresIn),
	})
	http.SetCookie(w, &http.Cookie{
		Name: "refresh_token", Value: refreshRaw, Path: "/api/v1/auth", HttpOnly: true, Secure: h.Cfg.CookieSecure, SameSite: http.SameSiteLaxMode, MaxAge: 7 * 24 * 3600,
	})

	auth.RecordAudit(r.Context(), h.Pool, storeID, "user", userID.String(), middleware.ClientIP(r),
		"user.login", "user", userID.String(), nil, map[string]any{"email": req.Email}, reqID)

	middleware.WriteJSON(w, http.StatusOK, map[string]any{
		"access_token":  accessToken,
		"token_type":    "Bearer",
		"expires_in":    expiresIn,
		"refresh_token": refreshRaw,
		"user": map[string]any{
			"id":        userID,
			"store_id":  storeID,
			"email":     req.Email,
			"full_name": fullName,
			"role":      role,
		},
	})
}

func (h *AuthHandler) Refresh(w http.ResponseWriter, r *http.Request) {
	reqID := middleware.RequestIDFromContext(r.Context())
	rawToken := ""
	if c, err := r.Cookie("refresh_token"); err == nil {
		rawToken = c.Value
	}
	if rawToken == "" {
		var req struct {
			RefreshToken string `json:"refresh_token"`
		}
		if err := middleware.DecodeJSON(r, &req); err == nil {
			rawToken = req.RefreshToken
		}
	}
	if rawToken == "" {
		apperror.WriteProblem(w, r, apperror.Unauthorized("Missing refresh token"), reqID)
		return
	}

	hash := auth.HashToken(rawToken)
	var tokenID, userID, storeID uuid.UUID
	var role string
	var expiresAt time.Time
	var revokedAt *time.Time

	err := h.Pool.QueryRow(r.Context(), `
		SELECT rt.id, u.id, u.store_id, u.role, rt.expires_at, rt.revoked_at
		FROM refresh_tokens rt
		JOIN users u ON u.id = rt.user_id
		WHERE rt.token_hash = $1 AND u.is_active = TRUE
	`, hash).Scan(&tokenID, &userID, &storeID, &role, &expiresAt, &revokedAt)
	if err != nil || revokedAt != nil || time.Now().UTC().After(expiresAt) {
		apperror.WriteProblem(w, r, apperror.Unauthorized("Invalid or expired refresh token"), reqID)
		return
	}

	_, _ = h.Pool.Exec(r.Context(), `UPDATE refresh_tokens SET revoked_at = NOW() WHERE id = $1`, tokenID)
	newRefresh, newHash, err := auth.GenerateOpaqueToken("ert_")
	if err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}
	_, _ = h.Pool.Exec(r.Context(), `
		INSERT INTO refresh_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, $3)
	`, userID, newHash, time.Now().UTC().Add(7*24*time.Hour))

	accessToken, expiresIn, err := auth.CreateJWT(h.Cfg.JWTSecret, userID, storeID, role)
	if err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}

	http.SetCookie(w, &http.Cookie{
		Name: "access_token", Value: accessToken, Path: "/", HttpOnly: true, Secure: h.Cfg.CookieSecure, SameSite: http.SameSiteLaxMode, MaxAge: int(expiresIn),
	})
	http.SetCookie(w, &http.Cookie{
		Name: "refresh_token", Value: newRefresh, Path: "/api/v1/auth", HttpOnly: true, Secure: h.Cfg.CookieSecure, SameSite: http.SameSiteLaxMode, MaxAge: 7 * 24 * 3600,
	})

	middleware.WriteJSON(w, http.StatusOK, map[string]any{
		"access_token":  accessToken,
		"token_type":    "Bearer",
		"expires_in":    expiresIn,
		"refresh_token": newRefresh,
	})
}

func (h *AuthHandler) Logout(w http.ResponseWriter, r *http.Request) {
	if c, err := r.Cookie("refresh_token"); err == nil && c.Value != "" {
		_, _ = h.Pool.Exec(r.Context(), `UPDATE refresh_tokens SET revoked_at = NOW() WHERE token_hash = $1`, auth.HashToken(c.Value))
	}
	http.SetCookie(w, &http.Cookie{Name: "access_token", Value: "", Path: "/", HttpOnly: true, MaxAge: -1})
	http.SetCookie(w, &http.Cookie{Name: "refresh_token", Value: "", Path: "/api/v1/auth", HttpOnly: true, MaxAge: -1})
	middleware.WriteJSON(w, http.StatusOK, map[string]any{"status": "logged_out"})
}

func (h *AuthHandler) Me(w http.ResponseWriter, r *http.Request) {
	id, _ := auth.FromContext(r.Context())
	resp := map[string]any{
		"actor_type": id.ActorType,
		"actor_id":   id.ActorID,
		"store_id":   id.StoreID,
		"role":       id.Role,
		"scopes":     id.Scopes,
	}
	if id.ActorType == "user" {
		if userID, err := uuid.Parse(id.ActorID); err == nil {
			var email, fullName string
			if err := h.Pool.QueryRow(r.Context(), `SELECT email, full_name FROM users WHERE id = $1`, userID).Scan(&email, &fullName); err == nil {
				resp["id"] = userID
				resp["email"] = email
				resp["full_name"] = fullName
			}
		}
	}
	middleware.WriteJSON(w, http.StatusOK, resp)
}

func (h *AuthHandler) GetStoreInfo(w http.ResponseWriter, r *http.Request) {
	reqID := middleware.RequestIDFromContext(r.Context())
	var storeID uuid.UUID
	var name, slug, currency string
	var taxRate float64
	err := h.Pool.QueryRow(r.Context(), `
		SELECT id, name, slug, currency, tax_rate::float8
		FROM stores ORDER BY created_at ASC LIMIT 1
	`).Scan(&storeID, &name, &slug, &currency, &taxRate)
	if err != nil {
		apperror.WriteProblem(w, r, apperror.NotFound("Store not configured"), reqID)
		return
	}

	rows, _ := h.Pool.Query(r.Context(), `
		SELECT DISTINCT category FROM storefront_listings
		WHERE store_id = $1 AND deleted_at IS NULL AND is_published = TRUE
		ORDER BY category ASC
	`, storeID)
	categories := make([]string, 0)
	if rows != nil {
		for rows.Next() {
			var c string
			if rows.Scan(&c) == nil && c != "" {
				categories = append(categories, c)
			}
		}
		rows.Close()
	}

	middleware.WriteJSON(w, http.StatusOK, map[string]any{
		"id":                      storeID,
		"name":                    name,
		"slug":                    slug,
		"currency":                currency,
		"tax_rate":                taxRate,
		"free_shipping_threshold": 100.00,
		"flat_shipping_rate":      9.99,
		"categories":              categories,
	})
}

func (h *AuthHandler) CreateAPIKey(w http.ResponseWriter, r *http.Request) {
	reqID := middleware.RequestIDFromContext(r.Context())
	id, _ := auth.FromContext(r.Context())
	var req struct {
		Name          string   `json:"name"`
		Scopes        []string `json:"scopes"`
		ExpiresInDays int      `json:"expires_in_days"`
	}
	if err := middleware.DecodeJSON(r, &req); err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}
	if strings.TrimSpace(req.Name) == "" || len(req.Scopes) == 0 {
		apperror.WriteProblem(w, r, apperror.Validation("name and non-empty scopes are required", nil), reqID)
		return
	}
	raw, hash, err := auth.GenerateOpaqueToken("ecom_live_")
	if err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}
	prefix := raw[:16]
	var expiresAt *time.Time
	if req.ExpiresInDays > 0 {
		t := time.Now().UTC().Add(time.Duration(req.ExpiresInDays) * 24 * time.Hour)
		expiresAt = &t
	}
	var keyID uuid.UUID
	err = h.Pool.QueryRow(r.Context(), `
		INSERT INTO api_keys (store_id, name, key_prefix, key_hash, scopes, expires_at)
		VALUES ($1, $2, $3, $4, $5, $6) RETURNING id
	`, id.StoreID, req.Name, prefix, hash, req.Scopes, expiresAt).Scan(&keyID)
	if err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}
	auth.RecordAudit(r.Context(), h.Pool, id.StoreID, id.ActorType, id.ActorID, middleware.ClientIP(r),
		"api_key.created", "api_key", keyID.String(), nil, map[string]any{"name": req.Name, "scopes": req.Scopes}, reqID)
	middleware.WriteJSON(w, http.StatusCreated, map[string]any{
		"id": keyID, "name": req.Name, "key_prefix": prefix, "api_key": raw, "scopes": req.Scopes,
		"notice": "Store this API key securely; it will not be shown again.",
	})
}

func (h *AuthHandler) RotateAPIKey(w http.ResponseWriter, r *http.Request) {
	reqID := middleware.RequestIDFromContext(r.Context())
	id, _ := auth.FromContext(r.Context())
	keyID, err := uuid.Parse(r.PathValue("id"))
	if err != nil {
		apperror.WriteProblem(w, r, apperror.Validation("Invalid API key UUID", nil), reqID)
		return
	}
	var name string
	var scopes []string
	err = h.Pool.QueryRow(r.Context(), `
		UPDATE api_keys SET revoked_at = NOW()
		WHERE id = $1 AND store_id = $2 AND revoked_at IS NULL
		RETURNING name, scopes
	`, keyID, id.StoreID).Scan(&name, &scopes)
	if err != nil {
		apperror.WriteProblem(w, r, apperror.NotFound("Active API key not found"), reqID)
		return
	}
	raw, hash, err := auth.GenerateOpaqueToken("ecom_live_")
	if err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}
	prefix := raw[:16]
	var newID uuid.UUID
	err = h.Pool.QueryRow(r.Context(), `
		INSERT INTO api_keys (store_id, name, key_prefix, key_hash, scopes)
		VALUES ($1, $2, $3, $4, $5) RETURNING id
	`, id.StoreID, name, prefix, hash, scopes).Scan(&newID)
	if err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}
	middleware.WriteJSON(w, http.StatusCreated, map[string]any{
		"id": newID, "name": name, "key_prefix": prefix, "api_key": raw, "scopes": scopes,
	})
}

func (h *AuthHandler) ListAuditLogs(w http.ResponseWriter, r *http.Request) {
	reqID := middleware.RequestIDFromContext(r.Context())
	id, _ := auth.FromContext(r.Context())
	limit := parseLimit(r.URL.Query().Get("limit"), 50, 100)

	rows, err := h.Pool.Query(r.Context(), `
		SELECT id, actor_type, actor_id, ip_address, action, resource_type, resource_id, before_state, after_state, request_id, created_at
		FROM audit_logs WHERE store_id = $1 ORDER BY created_at DESC LIMIT $2
	`, id.StoreID, limit)
	if err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}
	defer rows.Close()
	type item struct {
		ID           uuid.UUID `json:"id"`
		ActorType    string    `json:"actor_type"`
		ActorID      string    `json:"actor_id"`
		IPAddress    string    `json:"ip_address"`
		Action       string    `json:"action"`
		ResourceType string    `json:"resource_type"`
		ResourceID   string    `json:"resource_id"`
		BeforeState  any       `json:"before_state"`
		AfterState   any       `json:"after_state"`
		RequestID    string    `json:"request_id"`
		CreatedAt    time.Time `json:"created_at"`
	}
	out := make([]item, 0)
	for rows.Next() {
		var it item
		if err := rows.Scan(&it.ID, &it.ActorType, &it.ActorID, &it.IPAddress, &it.Action, &it.ResourceType, &it.ResourceID, &it.BeforeState, &it.AfterState, &it.RequestID, &it.CreatedAt); err != nil {
			apperror.WriteProblem(w, r, err, reqID)
			return
		}
		out = append(out, it)
	}
	middleware.WriteJSON(w, http.StatusOK, map[string]any{"items": out, "limit": limit})
}

func (h *AuthHandler) ListAddresses(w http.ResponseWriter, r *http.Request) {
	reqID := middleware.RequestIDFromContext(r.Context())
	id, _ := auth.FromContext(r.Context())
	userID, err := uuid.Parse(id.ActorID)
	if err != nil {
		apperror.WriteProblem(w, r, apperror.Forbidden("Addresses belong to user accounts"), reqID)
		return
	}
	rows, err := h.Pool.Query(r.Context(), `
		SELECT id, label, recipient_name, line1, line2, city, state, postal_code, country, is_default, created_at
		FROM customer_addresses WHERE store_id = $1 AND user_id = $2 ORDER BY is_default DESC, created_at DESC
	`, id.StoreID, userID)
	if err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}
	defer rows.Close()
	type addr struct {
		ID            uuid.UUID `json:"id"`
		Label         string    `json:"label"`
		RecipientName string    `json:"recipient_name"`
		Line1         string    `json:"line1"`
		Line2         string    `json:"line2"`
		City          string    `json:"city"`
		State         string    `json:"state"`
		PostalCode    string    `json:"postal_code"`
		Country       string    `json:"country"`
		IsDefault     bool      `json:"is_default"`
		CreatedAt     time.Time `json:"created_at"`
	}
	out := make([]addr, 0)
	for rows.Next() {
		var a addr
		if err := rows.Scan(&a.ID, &a.Label, &a.RecipientName, &a.Line1, &a.Line2, &a.City, &a.State, &a.PostalCode, &a.Country, &a.IsDefault, &a.CreatedAt); err != nil {
			apperror.WriteProblem(w, r, err, reqID)
			return
		}
		out = append(out, a)
	}
	middleware.WriteJSON(w, http.StatusOK, map[string]any{"items": out})
}

func (h *AuthHandler) CreateAddress(w http.ResponseWriter, r *http.Request) {
	reqID := middleware.RequestIDFromContext(r.Context())
	id, _ := auth.FromContext(r.Context())
	userID, err := uuid.Parse(id.ActorID)
	if err != nil {
		apperror.WriteProblem(w, r, apperror.Forbidden("Addresses belong to user accounts"), reqID)
		return
	}
	var req struct {
		Label         string `json:"label"`
		RecipientName string `json:"recipient_name"`
		Line1         string `json:"line1"`
		Line2         string `json:"line2"`
		City          string `json:"city"`
		State         string `json:"state"`
		PostalCode    string `json:"postal_code"`
		Country       string `json:"country"`
		IsDefault     bool   `json:"is_default"`
	}
	if err := middleware.DecodeJSON(r, &req); err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}
	if req.RecipientName == "" || req.Line1 == "" || req.City == "" || req.PostalCode == "" {
		apperror.WriteProblem(w, r, apperror.Validation("recipient_name, line1, city, and postal_code are required", nil), reqID)
		return
	}
	if req.Label == "" {
		req.Label = "home"
	}
	if req.Country == "" {
		req.Country = "US"
	}
	if req.IsDefault {
		_, _ = h.Pool.Exec(r.Context(), `UPDATE customer_addresses SET is_default = FALSE WHERE store_id = $1 AND user_id = $2`, id.StoreID, userID)
	}
	var addrID uuid.UUID
	err = h.Pool.QueryRow(r.Context(), `
		INSERT INTO customer_addresses (store_id, user_id, label, recipient_name, line1, line2, city, state, postal_code, country, is_default)
		VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id
	`, id.StoreID, userID, req.Label, req.RecipientName, req.Line1, req.Line2, req.City, req.State, req.PostalCode, req.Country, req.IsDefault).Scan(&addrID)
	if err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}
	middleware.WriteJSON(w, http.StatusCreated, map[string]any{"id": addrID, "label": req.Label, "recipient_name": req.RecipientName})
}

func (h *AuthHandler) DeleteAddress(w http.ResponseWriter, r *http.Request) {
	reqID := middleware.RequestIDFromContext(r.Context())
	id, _ := auth.FromContext(r.Context())
	userID, err := uuid.Parse(id.ActorID)
	if err != nil {
		apperror.WriteProblem(w, r, apperror.Forbidden("Addresses belong to user accounts"), reqID)
		return
	}
	addrID, err := uuid.Parse(r.PathValue("id"))
	if err != nil {
		apperror.WriteProblem(w, r, apperror.Validation("Invalid address UUID", nil), reqID)
		return
	}
	tag, err := h.Pool.Exec(r.Context(), `DELETE FROM customer_addresses WHERE id = $1 AND store_id = $2 AND user_id = $3`, addrID, id.StoreID, userID)
	if err != nil || tag.RowsAffected() == 0 {
		apperror.WriteProblem(w, r, apperror.NotFound("Address not found"), reqID)
		return
	}
	middleware.WriteJSON(w, http.StatusOK, map[string]any{"deleted": true, "id": addrID})
}

func parseLimit(raw string, def, max int) int {
	if raw == "" {
		return def
	}
	n, err := strconv.Atoi(raw)
	if err != nil || n < 1 {
		return def
	}
	if n > max {
		return max
	}
	return n
}
