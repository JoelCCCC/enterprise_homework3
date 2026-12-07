package config

import (
	"os"
	"strconv"
	"strings"
)

// Config holds application configuration loaded from environment variables.
type Config struct {
	Port                   string
	DatabaseURL            string
	JWTSecret              string
	AllowedOrigins         []string
	RequireTLS             bool
	CookieSecure           bool
	RateLimitRPS           float64
	RateLimitBurst         int
	InventoryAPIURL        string
	InventoryAPIKey        string
	InventoryEmail         string
	InventoryPassword      string
	InventoryWebhookSecret string
	PublicWebhookURL       string
}

// Load reads configuration from environment variables with sensible defaults.
func Load() Config {
	origins := splitCSV(getEnv("ALLOWED_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000,http://localhost:8081,http://127.0.0.1:8081,http://localhost:8080"))
	return Config{
		Port:                   getEnv("PORT", "8081"),
		DatabaseURL:            getEnv("DATABASE_URL", "postgres://postgres:postgres@localhost:5434/ecommerce?sslmode=disable"),
		JWTSecret:              getEnv("JWT_SECRET", "ecom-dev-secret-change-in-production-32b!"),
		AllowedOrigins:         origins,
		RequireTLS:             getEnvBool("REQUIRE_TLS", false),
		CookieSecure:           getEnvBool("COOKIE_SECURE", false),
		RateLimitRPS:           getEnvFloat("RATE_LIMIT_RPS", 30),
		RateLimitBurst:         getEnvInt("RATE_LIMIT_BURST", 60),
		InventoryAPIURL:        strings.TrimRight(getEnv("INVENTORY_API_URL", "http://localhost:8080"), "/"),
		InventoryAPIKey:        strings.TrimSpace(os.Getenv("INVENTORY_API_KEY")),
		InventoryEmail:         getEnv("INVENTORY_EMAIL", "admin@acme.local"),
		InventoryPassword:      getEnv("INVENTORY_PASSWORD", "Admin123!"),
		InventoryWebhookSecret: strings.TrimSpace(os.Getenv("INVENTORY_WEBHOOK_SECRET")),
		PublicWebhookURL:       strings.TrimSpace(os.Getenv("PUBLIC_WEBHOOK_URL")),
	}
}

func getEnv(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}

func getEnvBool(key string, fallback bool) bool {
	v := strings.TrimSpace(os.Getenv(key))
	if v == "" {
		return fallback
	}
	b, err := strconv.ParseBool(v)
	if err != nil {
		return fallback
	}
	return b
}

func getEnvInt(key string, fallback int) int {
	v := strings.TrimSpace(os.Getenv(key))
	if v == "" {
		return fallback
	}
	n, err := strconv.Atoi(v)
	if err != nil {
		return fallback
	}
	return n
}

func getEnvFloat(key string, fallback float64) float64 {
	v := strings.TrimSpace(os.Getenv(key))
	if v == "" {
		return fallback
	}
	f, err := strconv.ParseFloat(v, 64)
	if err != nil {
		return fallback
	}
	return f
}

func splitCSV(v string) []string {
	parts := strings.Split(v, ",")
	out := make([]string, 0, len(parts))
	for _, p := range parts {
		if s := strings.TrimSpace(p); s != "" {
			out = append(out, s)
		}
	}
	return out
}
