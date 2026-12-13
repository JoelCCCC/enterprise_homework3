package auth

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"time"

	"inventory-api/internal/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

type ctxKey string

const identityKey ctxKey = "auth_identity"

// Identity represents the authenticated user or machine-to-machine API key.
type Identity struct {
	ActorType          string      `json:"actor_type"` // "user" or "api_key"
	ActorID            string      `json:"actor_id"`
	OrgID              uuid.UUID   `json:"organization_id"`
	Role               string      `json:"role"`
	Scopes             []string    `json:"scopes"`
	AllowedLocationIDs []uuid.UUID `json:"allowed_location_ids"`
}

func WithIdentity(ctx context.Context, id Identity) context.Context {
	return context.WithValue(ctx, identityKey, id)
}

func FromContext(ctx context.Context) (Identity, bool) {
	id, ok := ctx.Value(identityKey).(Identity)
	return id, ok
}

// RoleScopes maps RBAC roles to default permission scopes.
var RoleScopes = map[string][]string{
	"admin": {
		"products:read", "products:write",
		"locations:read", "locations:write",
		"stock:read", "stock:write", "stock:adjust",
		"orders:read", "orders:write",
		"transfers:read", "transfers:write",
		"suppliers:read", "suppliers:write",
		"reports:read", "webhooks:write", "apikeys:write", "audit:read",
	},
	"inventory_manager": {
		"products:read", "products:write",
		"locations:read", "locations:write",
		"stock:read", "stock:write", "stock:adjust",
		"orders:read", "orders:write",
		"transfers:read", "transfers:write",
		"suppliers:read", "suppliers:write",
		"reports:read", "webhooks:write",
	},
	"warehouse_picker": {
		"products:read",
		"locations:read",
		"stock:read",
		"orders:read", "orders:write",
		"transfers:read", "transfers:write",
	},
	"auditor": {
		"products:read",
		"locations:read",
		"stock:read",
		"orders:read",
		"transfers:read",
		"suppliers:read",
		"reports:read",
		"audit:read",
	},
}

func (id Identity) HasScope(scope string) bool {
	if id.Role == "admin" {
		return true
	}
	if slices.Contains(id.Scopes, "*") || slices.Contains(id.Scopes, scope) {
		return true
	}
	if roleScopes, ok := RoleScopes[id.Role]; ok {
		return slices.Contains(roleScopes, scope)
	}
	return false
}

// CanAccessLocation enforces location-level access when AllowedLocationIDs is non-empty.
func (id Identity) CanAccessLocation(locID uuid.UUID) bool {
	if len(id.AllowedLocationIDs) == 0 || id.Role == "admin" {
		return true
	}
	return slices.Contains(id.AllowedLocationIDs, locID)
}

type jwtClaims struct {
	Sub     string      `json:"sub"`
	OrgID   uuid.UUID   `json:"org_id"`
	Role    string      `json:"role"`
	LocIDs  []uuid.UUID `json:"loc_ids,omitempty"`
	Iat     int64       `json:"iat"`
	Exp     int64       `json:"exp"`
}

// CreateJWT creates a short-lived (15 minute) HS256 JWT.
func CreateJWT(secret string, userID, orgID uuid.UUID, role string, allowedLocs []uuid.UUID) (string, int64, error) {
	now := time.Now().UTC()
	exp := now.Add(15 * time.Minute)
	header := base64.RawURLEncoding.EncodeToString([]byte(`{"alg":"HS256","typ":"JWT"}`))
	claims := jwtClaims{
		Sub:    userID.String(),
		OrgID:  orgID,
		Role:   role,
		LocIDs: allowedLocs,
		Iat:    now.Unix(),
		Exp:    exp.Unix(),
	}
	payloadBytes, err := json.Marshal(claims)
	if err != nil {
		return "", 0, err
	}
	payload := base64.RawURLEncoding.EncodeToString(payloadBytes)
	signingInput := header + "." + payload

	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(signingInput))
	sig := base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
	return signingInput + "." + sig, int64(15 * 60), nil
}

// VerifyJWT validates signature and expiration and returns an Identity.
func VerifyJWT(secret, token string) (Identity, error) {
	parts := strings.Split(token, ".")
	if len(parts) != 3 {
		return Identity{}, errors.New("malformed token")
	}
	signingInput := parts[0] + "." + parts[1]
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(signingInput))
	expectedSig := mac.Sum(nil)

	actualSig, err := base64.RawURLEncoding.DecodeString(parts[2])
	if err != nil || !hmac.Equal(expectedSig, actualSig) {
		return Identity{}, errors.New("invalid signature")
	}

	payloadBytes, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		return Identity{}, errors.New("invalid payload")
	}
	var claims jwtClaims
	if err := json.Unmarshal(payloadBytes, &claims); err != nil {
		return Identity{}, errors.New("invalid claims")
	}
	if time.Now().UTC().Unix() > claims.Exp {
		return Identity{}, errors.New("token expired")
	}
	return Identity{
		ActorType:          "user",
		ActorID:            claims.Sub,
		OrgID:              claims.OrgID,
		Role:               claims.Role,
		Scopes:             RoleScopes[claims.Role],
		AllowedLocationIDs: claims.LocIDs,
	}, nil
}

// GenerateOpaqueToken creates a cryptographically random token and its SHA-256 hex digest.
func GenerateOpaqueToken(prefix string) (raw string, hash string, err error) {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		return "", "", err
	}
	raw = prefix + base64.RawURLEncoding.EncodeToString(b)
	return raw, HashToken(raw), nil
}

// HashToken returns the SHA-256 hex digest of a token or API key.
func HashToken(raw string) string {
	sum := sha256.Sum256([]byte(raw))
	return hex.EncodeToString(sum[:])
}

// RecordAudit writes an immutable audit log entry for sensitive operations.
func RecordAudit(ctx context.Context, pool *pgxpool.Pool, orgID uuid.UUID, actorType, actorID, ip, action, resourceType, resourceID string, beforeState, afterState any, reqID string) {
	beforeJSON, _ := json.Marshal(beforeState)
	afterJSON, _ := json.Marshal(afterState)
	_, _ = pool.Exec(ctx, `
		INSERT INTO audit_logs (organization_id, actor_type, actor_id, ip_address, action, resource_type, resource_id, before_state, after_state, request_id)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
	`, orgID, actorType, actorID, ip, action, resourceType, resourceID, beforeJSON, afterJSON, reqID)
}
