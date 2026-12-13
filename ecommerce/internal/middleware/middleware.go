package middleware

import (
	"context"
	"crypto/tls"
	"encoding/json"
	"log/slog"
	"math"
	"net"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"ecommerce-api/internal/apperror"
	"ecommerce-api/internal/auth"
	"ecommerce-api/internal/config"
	"ecommerce-api/internal/uuid"

	"github.com/jackc/pgx/v5/pgxpool"
)

type reqIDKey struct{}

func RequestIDFromContext(ctx context.Context) string {
	if v, ok := ctx.Value(reqIDKey{}).(string); ok {
		return v
	}
	return ""
}

type statusRecorder struct {
	http.ResponseWriter
	status int
}

func (sr *statusRecorder) WriteHeader(code int) {
	sr.status = code
	sr.ResponseWriter.WriteHeader(code)
}

// RequestID attaches a unique X-Request-ID to every request and response.
func RequestID(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		id := strings.TrimSpace(r.Header.Get("X-Request-ID"))
		if id == "" {
			id = uuid.NewString()
		}
		w.Header().Set("X-Request-ID", id)
		ctx := context.WithValue(r.Context(), reqIDKey{}, id)
		next.ServeHTTP(w, r.WithContext(ctx))
	})
}

// SecurityAndCORS enforces TLS 1.2+ (when enabled), security headers, and strict CORS.
func SecurityAndCORS(cfg config.Config) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if cfg.RequireTLS {
				isTLS := r.TLS != nil && r.TLS.Version >= tls.VersionTLS12
				if !isTLS && !strings.EqualFold(r.Header.Get("X-Forwarded-Proto"), "https") {
					apperror.WriteProblem(w, r, apperror.New(http.StatusUpgradeRequired, "TLS_REQUIRED", "TLS 1.2+ Required", "Plain HTTP is not permitted"), RequestIDFromContext(r.Context()))
					return
				}
			}

			w.Header().Set("X-Content-Type-Options", "nosniff")
			w.Header().Set("X-Frame-Options", "DENY")
			w.Header().Set("Referrer-Policy", "strict-origin-when-cross-origin")
			if cfg.RequireTLS {
				w.Header().Set("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
			}

			origin := r.Header.Get("Origin")
			if origin != "" && slices.Contains(cfg.AllowedOrigins, origin) {
				w.Header().Set("Access-Control-Allow-Origin", origin)
				w.Header().Set("Vary", "Origin")
				w.Header().Set("Access-Control-Allow-Credentials", "true")
				w.Header().Set("Access-Control-Allow-Headers", "Content-Type, Authorization, X-API-Key, Idempotency-Key, X-Request-ID")
				w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PATCH, PUT, DELETE, OPTIONS")
			}

			if r.Method == http.MethodOptions {
				w.WriteHeader(http.StatusNoContent)
				return
			}
			next.ServeHTTP(w, r)
		})
	}
}

type bucket struct {
	tokens float64
	last   time.Time
}

// RateLimiter implements a per-key/IP token bucket rate limiter.
type RateLimiter struct {
	mu      sync.Mutex
	buckets map[string]*bucket
	rps     float64
	burst   float64
}

func NewRateLimiter(rps float64, burst int) *RateLimiter {
	if rps <= 0 {
		rps = 30
	}
	if burst <= 0 {
		burst = 60
	}
	return &RateLimiter{
		buckets: make(map[string]*bucket),
		rps:     rps,
		burst:   float64(burst),
	}
}

func (rl *RateLimiter) Middleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		key := ClientIP(r)
		if apiKey := r.Header.Get("X-API-Key"); apiKey != "" {
			key = "key:" + auth.HashToken(apiKey)[:16]
		}

		rl.mu.Lock()
		now := time.Now()
		b, exists := rl.buckets[key]
		if !exists {
			b = &bucket{tokens: rl.burst, last: now}
			rl.buckets[key] = b
		}
		elapsed := now.Sub(b.last).Seconds()
		b.tokens = math.Min(rl.burst, b.tokens+elapsed*rl.rps)
		b.last = now

		if b.tokens < 1.0 {
			retryAfter := int(math.Ceil((1.0 - b.tokens) / rl.rps))
			if retryAfter < 1 {
				retryAfter = 1
			}
			rl.mu.Unlock()
			w.Header().Set("X-RateLimit-Remaining", "0")
			w.Header().Set("Retry-After", strconv.Itoa(retryAfter))
			apperror.WriteProblem(w, r, apperror.New(http.StatusTooManyRequests, "RATE_LIMITED", "Too Many Requests", "Rate limit exceeded; retry later"), RequestIDFromContext(r.Context()))
			return
		}
		b.tokens -= 1.0
		remaining := int(math.Floor(b.tokens))
		rl.mu.Unlock()

		w.Header().Set("X-RateLimit-Remaining", strconv.Itoa(remaining))
		next.ServeHTTP(w, r)
	})
}

// GlobalRecover catches panics and returns a standardized RFC 9457 error.
func GlobalRecover(logger *slog.Logger) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			defer func() {
				if rec := recover(); rec != nil {
					reqID := RequestIDFromContext(r.Context())
					logger.Error("panic recovered", "panic", rec, "request_id", reqID, "path", r.URL.Path)
					apperror.WriteProblem(w, r, apperror.New(http.StatusInternalServerError, "INTERNAL_ERROR", "Internal Server Error", "Unexpected server error"), reqID)
				}
			}()
			next.ServeHTTP(w, r)
		})
	}
}

// StructuredLogging logs request latency, status, route, and actor ID while redacting sensitive headers.
func StructuredLogging(logger *slog.Logger) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			start := time.Now()
			rec := &statusRecorder{ResponseWriter: w, status: http.StatusOK}
			next.ServeHTTP(rec, r)

			actorID := "anonymous"
			if id, ok := auth.FromContext(r.Context()); ok {
				actorID = id.ActorID
			}
			logger.Info("http_request",
				"request_id", RequestIDFromContext(r.Context()),
				"method", r.Method,
				"path", r.URL.Path,
				"status", rec.status,
				"latency_ms", time.Since(start).Milliseconds(),
				"actor_id", actorID,
				"ip", ClientIP(r),
				"auth_header_present", r.Header.Get("Authorization") != "" || r.Header.Get("X-API-Key") != "",
			)
		})
	}
}

// MaxBodySize limits incoming payload sizes to protect against DoS.
func MaxBodySize(limitBytes int64) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.Body != nil {
				r.Body = http.MaxBytesReader(w, r.Body, limitBytes)
			}
			next.ServeHTTP(w, r)
		})
	}
}

// Authenticate validates Bearer JWTs, HttpOnly access_token cookies, or X-API-Key headers.
func Authenticate(pool *pgxpool.Pool, jwtSecret string) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			reqID := RequestIDFromContext(r.Context())

			if apiKey := strings.TrimSpace(r.Header.Get("X-API-Key")); apiKey != "" {
				hash := auth.HashToken(apiKey)
				var keyID, storeID uuid.UUID
				var scopes []string
				var revokedAt, expiresAt *time.Time
				err := pool.QueryRow(r.Context(), `
					SELECT id, store_id, scopes, revoked_at, expires_at
					FROM api_keys WHERE key_hash = $1
				`, hash).Scan(&keyID, &storeID, &scopes, &revokedAt, &expiresAt)
				if err != nil || revokedAt != nil || (expiresAt != nil && time.Now().After(*expiresAt)) {
					apperror.WriteProblem(w, r, apperror.Unauthorized("Invalid or revoked API key"), reqID)
					return
				}
				_, _ = pool.Exec(r.Context(), `UPDATE api_keys SET last_used_at = NOW() WHERE id = $1`, keyID)
				id := auth.Identity{
					ActorType: "api_key",
					ActorID:   keyID.String(),
					StoreID:   storeID,
					Role:      "api_client",
					Scopes:    scopes,
				}
				next.ServeHTTP(w, r.WithContext(auth.WithIdentity(r.Context(), id)))
				return
			}

			token := ""
			if authHdr := r.Header.Get("Authorization"); strings.HasPrefix(authHdr, "Bearer ") {
				token = strings.TrimSpace(strings.TrimPrefix(authHdr, "Bearer "))
			} else if c, err := r.Cookie("access_token"); err == nil {
				token = c.Value
			}

			if token == "" {
				apperror.WriteProblem(w, r, apperror.Unauthorized("Missing authentication credentials"), reqID)
				return
			}

			id, err := auth.VerifyJWT(jwtSecret, token)
			if err != nil {
				apperror.WriteProblem(w, r, apperror.Unauthorized("Invalid or expired token"), reqID)
				return
			}
			next.ServeHTTP(w, r.WithContext(auth.WithIdentity(r.Context(), id)))
		})
	}
}

// OptionalAuthenticate attaches an Identity when valid credentials are supplied, without rejecting anonymous requests.
func OptionalAuthenticate(pool *pgxpool.Pool, jwtSecret string) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if apiKey := strings.TrimSpace(r.Header.Get("X-API-Key")); apiKey != "" {
				hash := auth.HashToken(apiKey)
				var keyID, storeID uuid.UUID
				var scopes []string
				var revokedAt, expiresAt *time.Time
				err := pool.QueryRow(r.Context(), `
					SELECT id, store_id, scopes, revoked_at, expires_at
					FROM api_keys WHERE key_hash = $1
				`, hash).Scan(&keyID, &storeID, &scopes, &revokedAt, &expiresAt)
				if err == nil && revokedAt == nil && (expiresAt == nil || time.Now().Before(*expiresAt)) {
					id := auth.Identity{
						ActorType: "api_key",
						ActorID:   keyID.String(),
						StoreID:   storeID,
						Role:      "api_client",
						Scopes:    scopes,
					}
					next.ServeHTTP(w, r.WithContext(auth.WithIdentity(r.Context(), id)))
					return
				}
			}

			token := ""
			if authHdr := r.Header.Get("Authorization"); strings.HasPrefix(authHdr, "Bearer ") {
				token = strings.TrimSpace(strings.TrimPrefix(authHdr, "Bearer "))
			} else if c, err := r.Cookie("access_token"); err == nil {
				token = c.Value
			}
			if token != "" {
				if id, err := auth.VerifyJWT(jwtSecret, token); err == nil {
					next.ServeHTTP(w, r.WithContext(auth.WithIdentity(r.Context(), id)))
					return
				}
			}
			next.ServeHTTP(w, r)
		})
	}
}

// RequireScope enforces RBAC + scope authorization.
func RequireScope(scope string, next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		id, ok := auth.FromContext(r.Context())
		if !ok {
			apperror.WriteProblem(w, r, apperror.Unauthorized("Authentication required"), RequestIDFromContext(r.Context()))
			return
		}
		if !id.HasScope(scope) {
			apperror.WriteProblem(w, r, apperror.Forbidden("Insufficient permissions for scope: "+scope), RequestIDFromContext(r.Context()))
			return
		}
		next(w, r)
	}
}

// DecodeJSON strictly decodes JSON payloads, rejecting unknown fields.
func DecodeJSON(r *http.Request, dst any) error {
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()
	if err := dec.Decode(dst); err != nil {
		return apperror.Validation("Invalid JSON payload: "+err.Error(), nil)
	}
	if dec.More() {
		return apperror.Validation("Unexpected trailing JSON data", nil)
	}
	return nil
}

// WriteJSON writes a JSON response with status code.
func WriteJSON(w http.ResponseWriter, status int, data any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(data)
}

func ClientIP(r *http.Request) string {
	if xff := r.Header.Get("X-Forwarded-For"); xff != "" {
		parts := strings.Split(xff, ",")
		return strings.TrimSpace(parts[0])
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err == nil {
		return host
	}
	return r.RemoteAddr
}
