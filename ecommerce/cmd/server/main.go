package main

import (
	"context"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"ecommerce-api/internal/config"
	"ecommerce-api/internal/db"
	"ecommerce-api/internal/handlers"
	"ecommerce-api/internal/inventory"
	"ecommerce-api/internal/middleware"
)

func main() {
	logger := slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: slog.LevelInfo}))
	cfg := config.Load()

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	pool, err := db.Connect(ctx, cfg.DatabaseURL)
	if err != nil {
		logger.Error("database connection failed", "err", err)
		os.Exit(1)
	}
	defer pool.Close()

	if err := db.Migrate(ctx, pool); err != nil {
		logger.Error("database migration failed", "err", err)
		os.Exit(1)
	}
	if err := db.Seed(ctx, pool); err != nil {
		logger.Warn("database seed warning", "err", err)
	}

	invClient := inventory.NewHTTPClient(cfg)

	authH := &handlers.AuthHandler{Pool: pool, Cfg: cfg}
	catH := &handlers.CatalogHandler{Pool: pool, Inv: invClient}
	ordH := &handlers.OrderHandler{Pool: pool, Inv: invClient}
	whRepH := &handlers.WebhookReportHandler{Pool: pool, Cfg: cfg, Inv: invClient}

	apiMux := http.NewServeMux()
	authMW := middleware.Authenticate(pool, cfg.JWTSecret)
	optAuthMW := middleware.OptionalAuthenticate(pool, cfg.JWTSecret)
	protect := func(scope string, h http.HandlerFunc) http.Handler {
		return authMW(middleware.RequireScope(scope, h))
	}

	// Auth & Identity
	apiMux.HandleFunc("GET /api/v1/store", authH.GetStoreInfo)
	apiMux.HandleFunc("POST /api/v1/auth/register", authH.Register)
	apiMux.HandleFunc("POST /api/v1/auth/login", authH.Login)
	apiMux.HandleFunc("POST /api/v1/auth/refresh", authH.Refresh)
	apiMux.HandleFunc("POST /api/v1/auth/logout", authH.Logout)
	apiMux.Handle("GET /api/v1/auth/me", authMW(http.HandlerFunc(authH.Me)))
	apiMux.Handle("POST /api/v1/api-keys", protect("apikeys:write", authH.CreateAPIKey))
	apiMux.Handle("POST /api/v1/api-keys/{id}/rotate", protect("apikeys:write", authH.RotateAPIKey))
	apiMux.Handle("GET /api/v1/audit-logs", protect("audit:read", authH.ListAuditLogs))
	apiMux.Handle("GET /api/v1/customers/addresses", authMW(http.HandlerFunc(authH.ListAddresses)))
	apiMux.Handle("POST /api/v1/customers/addresses", authMW(http.HandlerFunc(authH.CreateAddress)))
	apiMux.Handle("DELETE /api/v1/customers/addresses/{id}", authMW(http.HandlerFunc(authH.DeleteAddress)))

	// Storefront Catalog & Inventory Sync
	apiMux.Handle("GET /api/v1/catalog", optAuthMW(http.HandlerFunc(catH.ListListings)))
	apiMux.HandleFunc("GET /api/v1/catalog/{id}", catH.GetListing)
	apiMux.HandleFunc("GET /api/v1/catalog/{id}/availability", catH.CheckAvailability)
	apiMux.Handle("POST /api/v1/catalog", protect("catalog:write", catH.CreateListing))
	apiMux.Handle("PATCH /api/v1/catalog/{id}", protect("catalog:write", catH.UpdateListing))
	apiMux.Handle("DELETE /api/v1/catalog/{id}", protect("catalog:write", catH.DeleteListing))
	apiMux.Handle("POST /api/v1/catalog/sync", protect("catalog:write", catH.SyncFromInventory))

	// Promotions
	apiMux.Handle("GET /api/v1/promotions", protect("promotions:read", catH.ListPromotions))
	apiMux.Handle("POST /api/v1/promotions", protect("promotions:write", catH.CreatePromotion))
	apiMux.Handle("PATCH /api/v1/promotions/{id}", protect("promotions:write", catH.UpdatePromotion))
	apiMux.Handle("POST /api/v1/promotions/validate", protect("promotions:read", catH.ValidatePromotion))

	// Cart
	apiMux.Handle("GET /api/v1/cart", protect("cart:write", ordH.GetCart))
	apiMux.Handle("POST /api/v1/cart/items", protect("cart:write", ordH.UpsertCartItem))
	apiMux.Handle("DELETE /api/v1/cart/items/{listing_id}", protect("cart:write", ordH.RemoveCartItem))
	apiMux.Handle("DELETE /api/v1/cart", protect("cart:write", ordH.ClearCart))

	// Orders & Checkout
	apiMux.Handle("POST /api/v1/orders/checkout", protect("orders:write", ordH.Checkout))
	apiMux.Handle("GET /api/v1/orders", protect("orders:read", ordH.ListOrders))
	apiMux.Handle("GET /api/v1/orders/{id}", protect("orders:read", ordH.GetOrder))
	apiMux.Handle("POST /api/v1/orders/{id}/pay", protect("orders:write", ordH.PayOrder))
	apiMux.Handle("POST /api/v1/orders/{id}/cancel", protect("orders:write", ordH.CancelOrder))

	// Inbound Inventory Webhooks, System Metrics & Sales Reports
	apiMux.HandleFunc("POST /api/v1/webhooks/inventory", whRepH.ReceiveInventoryWebhook)
	apiMux.Handle("GET /api/v1/webhooks/inventory/events", protect("reports:read", whRepH.ListWebhookEvents))
	apiMux.Handle("GET /api/v1/reports/sales", protect("reports:read", whRepH.SalesReport))
	apiMux.Handle("GET /api/v1/system/metrics", protect("reports:read", whRepH.SystemMetrics))

	// OpenAPI & Health
	apiMux.HandleFunc("GET /api/v1/openapi.json", handlers.ServeOpenAPI)
	apiMux.HandleFunc("GET /docs", handlers.ServeDocs)
	apiMux.HandleFunc("GET /health/live", whRepH.Live)
	apiMux.HandleFunc("GET /health/ready", whRepH.Ready)

	// API root metadata (frontend served separately via Next.js)
	apiMux.HandleFunc("GET /{$}", func(w http.ResponseWriter, r *http.Request) {
		middleware.WriteJSON(w, http.StatusOK, map[string]string{
			"service": "ecommerce-api",
			"docs":    "/docs",
			"openapi": "/api/v1/openapi.json",
			"health":  "/health/ready",
		})
	})

	// Strict ordered middleware pipeline
	rl := middleware.NewRateLimiter(cfg.RateLimitRPS, cfg.RateLimitBurst)
	handler := middleware.RequestID(
		middleware.GlobalRecover(logger)(
			middleware.SecurityAndCORS(cfg)(
				middleware.StructuredLogging(logger)(
					rl.Middleware(
						middleware.MaxBodySize(2 << 20)(apiMux),
					),
				),
			),
		),
	)

	srv := &http.Server{
		Addr:              ":" + cfg.Port,
		Handler:           handler,
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       15 * time.Second,
		WriteTimeout:      30 * time.Second,
		IdleTimeout:       60 * time.Second,
	}

	go func() {
		logger.Info("ecommerce server listening", "port", cfg.Port, "inventory_api_url", cfg.InventoryAPIURL)
		if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			logger.Error("server error", "err", err)
			os.Exit(1)
		}
	}()

	<-ctx.Done()
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	_ = srv.Shutdown(shutdownCtx)
	logger.Info("server shutdown complete")
}
