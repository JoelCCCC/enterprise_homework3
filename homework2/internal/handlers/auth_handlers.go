package handlers

import (
	"net/http"
	"strconv"
	"strings"
	"time"

	"inventory-api/internal/apperror"
	"inventory-api/internal/auth"
	"inventory-api/internal/config"
	"inventory-api/internal/middleware"

	"inventory-api/internal/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"golang.org/x/crypto/bcrypt"
)

type AuthHandler struct {
	Pool *pgxpool.Pool
	Cfg  config.Config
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

	var userID, orgID uuid.UUID
	var passwordHash, fullName, role string
	var allowedLocs []uuid.UUID
	var isActive bool

	err := h.Pool.QueryRow(r.Context(), `
		SELECT id, organization_id, password_hash, full_name, role, allowed_location_ids, is_active
		FROM users WHERE lower(email) = $1 LIMIT 1
	`, req.Email).Scan(&userID, &orgID, &passwordHash, &fullName, &role, &allowedLocs, &isActive)
	if err != nil || !isActive {
		apperror.WriteProblem(w, r, apperror.Unauthorized("Invalid credentials"), reqID)
		return
	}
	if err := bcrypt.CompareHashAndPassword([]byte(passwordHash), []byte(req.Password)); err != nil {
		apperror.WriteProblem(w, r, apperror.Unauthorized("Invalid credentials"), reqID)
		return
	}

	accessToken, expiresIn, err := auth.CreateJWT(h.Cfg.JWTSecret, userID, orgID, role, allowedLocs)
	if err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}
	refreshRaw, refreshHash, err := auth.GenerateOpaqueToken("rt_")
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
		Name:     "access_token",
		Value:    accessToken,
		Path:     "/",
		HttpOnly: true,
		Secure:   h.Cfg.CookieSecure,
		SameSite: http.SameSiteLaxMode,
		MaxAge:   int(expiresIn),
	})
	http.SetCookie(w, &http.Cookie{
		Name:     "refresh_token",
		Value:    refreshRaw,
		Path:     "/api/v1/auth",
		HttpOnly: true,
		Secure:   h.Cfg.CookieSecure,
		SameSite: http.SameSiteLaxMode,
		MaxAge:   7 * 24 * 3600,
	})

	auth.RecordAudit(r.Context(), h.Pool, orgID, "user", userID.String(), middleware.ClientIP(r),
		"user.login", "user", userID.String(), nil, map[string]any{"email": req.Email}, reqID)

	middleware.WriteJSON(w, http.StatusOK, map[string]any{
		"access_token":  accessToken,
		"token_type":    "Bearer",
		"expires_in":    expiresIn,
		"refresh_token": refreshRaw,
		"user": map[string]any{
			"id":                   userID,
			"organization_id":      orgID,
			"email":                req.Email,
			"full_name":            fullName,
			"role":                 role,
			"allowed_location_ids": allowedLocs,
		},
	})
}

type refreshReq struct {
	RefreshToken string `json:"refresh_token"`
}

func (h *AuthHandler) Refresh(w http.ResponseWriter, r *http.Request) {
	reqID := middleware.RequestIDFromContext(r.Context())
	rawToken := ""
	if c, err := r.Cookie("refresh_token"); err == nil {
		rawToken = c.Value
	}
	if rawToken == "" {
		var req refreshReq
		if err := middleware.DecodeJSON(r, &req); err == nil {
			rawToken = req.RefreshToken
		}
	}
	if rawToken == "" {
		apperror.WriteProblem(w, r, apperror.Unauthorized("Missing refresh token"), reqID)
		return
	}

	hash := auth.HashToken(rawToken)
	var tokenID, userID, orgID uuid.UUID
	var role string
	var allowedLocs []uuid.UUID
	var expiresAt time.Time
	var revokedAt *time.Time

	err := h.Pool.QueryRow(r.Context(), `
		SELECT rt.id, u.id, u.organization_id, u.role, u.allowed_location_ids, rt.expires_at, rt.revoked_at
		FROM refresh_tokens rt
		JOIN users u ON u.id = rt.user_id
		WHERE rt.token_hash = $1 AND u.is_active = TRUE
	`, hash).Scan(&tokenID, &userID, &orgID, &role, &allowedLocs, &expiresAt, &revokedAt)
	if err != nil || revokedAt != nil || time.Now().UTC().After(expiresAt) {
		apperror.WriteProblem(w, r, apperror.Unauthorized("Invalid or expired refresh token"), reqID)
		return
	}

	// Rotate refresh token
	_, _ = h.Pool.Exec(r.Context(), `UPDATE refresh_tokens SET revoked_at = NOW() WHERE id = $1`, tokenID)
	newRefresh, newHash, err := auth.GenerateOpaqueToken("rt_")
	if err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}
	_, _ = h.Pool.Exec(r.Context(), `
		INSERT INTO refresh_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, $3)
	`, userID, newHash, time.Now().UTC().Add(7*24*time.Hour))

	accessToken, expiresIn, err := auth.CreateJWT(h.Cfg.JWTSecret, userID, orgID, role, allowedLocs)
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
		"actor_type":           id.ActorType,
		"actor_id":             id.ActorID,
		"organization_id":      id.OrgID,
		"role":                 id.Role,
		"scopes":               id.Scopes,
		"allowed_location_ids": id.AllowedLocationIDs,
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

type createAPIKeyReq struct {
	Name               string      `json:"name"`
	Scopes             []string    `json:"scopes"`
	AllowedLocationIDs []uuid.UUID `json:"allowed_location_ids"`
	ExpiresInDays      int         `json:"expires_in_days"`
}

func (h *AuthHandler) CreateAPIKey(w http.ResponseWriter, r *http.Request) {
	reqID := middleware.RequestIDFromContext(r.Context())
	id, _ := auth.FromContext(r.Context())
	var req createAPIKeyReq
	if err := middleware.DecodeJSON(r, &req); err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}
	if strings.TrimSpace(req.Name) == "" || len(req.Scopes) == 0 {
		apperror.WriteProblem(w, r, apperror.Validation("name and non-empty scopes are required", nil), reqID)
		return
	}

	raw, hash, err := auth.GenerateOpaqueToken("inv_live_")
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
	if req.AllowedLocationIDs == nil {
		req.AllowedLocationIDs = []uuid.UUID{}
	}

	var keyID uuid.UUID
	err = h.Pool.QueryRow(r.Context(), `
		INSERT INTO api_keys (organization_id, name, key_prefix, key_hash, scopes, allowed_location_ids, expires_at)
		VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id
	`, id.OrgID, req.Name, prefix, hash, req.Scopes, req.AllowedLocationIDs, expiresAt).Scan(&keyID)
	if err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}

	auth.RecordAudit(r.Context(), h.Pool, id.OrgID, id.ActorType, id.ActorID, middleware.ClientIP(r),
		"api_key.created", "api_key", keyID.String(), nil, map[string]any{"name": req.Name, "scopes": req.Scopes}, reqID)

	middleware.WriteJSON(w, http.StatusCreated, map[string]any{
		"id":         keyID,
		"name":       req.Name,
		"key_prefix": prefix,
		"api_key":    raw,
		"scopes":     req.Scopes,
		"notice":     "Store this API key securely; it will not be shown again.",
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
	var locs []uuid.UUID
	err = h.Pool.QueryRow(r.Context(), `
		UPDATE api_keys SET revoked_at = NOW()
		WHERE id = $1 AND organization_id = $2 AND revoked_at IS NULL
		RETURNING name, scopes, allowed_location_ids
	`, keyID, id.OrgID).Scan(&name, &scopes, &locs)
	if err != nil {
		apperror.WriteProblem(w, r, apperror.NotFound("Active API key not found"), reqID)
		return
	}

	raw, hash, err := auth.GenerateOpaqueToken("inv_live_")
	if err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}
	prefix := raw[:16]
	var newID uuid.UUID
	err = h.Pool.QueryRow(r.Context(), `
		INSERT INTO api_keys (organization_id, name, key_prefix, key_hash, scopes, allowed_location_ids)
		VALUES ($1, $2, $3, $4, $5, $6) RETURNING id
	`, id.OrgID, name, prefix, hash, scopes, locs).Scan(&newID)
	if err != nil {
		apperror.WriteProblem(w, r, err, reqID)
		return
	}

	auth.RecordAudit(r.Context(), h.Pool, id.OrgID, id.ActorType, id.ActorID, middleware.ClientIP(r),
		"api_key.rotated", "api_key", newID.String(), map[string]any{"revoked_id": keyID}, map[string]any{"new_id": newID}, reqID)

	middleware.WriteJSON(w, http.StatusCreated, map[string]any{
		"id":         newID,
		"name":       name,
		"key_prefix": prefix,
		"api_key":    raw,
		"scopes":     scopes,
	})
}

func (h *AuthHandler) ListAuditLogs(w http.ResponseWriter, r *http.Request) {
	reqID := middleware.RequestIDFromContext(r.Context())
	id, _ := auth.FromContext(r.Context())
	limit := parseLimit(r.URL.Query().Get("limit"), 50, 100)

	rows, err := h.Pool.Query(r.Context(), `
		SELECT id, actor_type, actor_id, ip_address, action, resource_type, resource_id, before_state, after_state, request_id, created_at
		FROM audit_logs
		WHERE organization_id = $1
		ORDER BY created_at DESC
		LIMIT $2
	`, id.OrgID, limit)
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
