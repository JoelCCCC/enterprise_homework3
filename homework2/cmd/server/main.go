package main

import (
	"context"
	"io/fs"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"inventory-api/internal/config"
	"inventory-api/internal/db"
	"inventory-api/internal/handlers"
	"inventory-api/internal/middleware"
	"inventory-api/web"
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

	webhooks := handlers.NewWebhookDispatcher(pool, logger)
	authH := &handlers.AuthHandler{Pool: pool, Cfg: cfg}
	catH := &handlers.CatalogHandler{Pool: pool}
	stockH := &handlers.StockHandler{Pool: pool, Webhooks: webhooks}
	repH := &handlers.ReportHandler{Pool: pool}

	go webhooks.Start(ctx)
	go stockH.StartExpiryWorker(ctx)

	// Protected /api/v1 router
	apiMux := http.NewServeMux()
	authMW := middleware.Authenticate(pool, cfg.JWTSecret)
	protect := func(scope string, h http.HandlerFunc) http.Handler {
		return authMW(middleware.RequireScope(scope, h))
	}

	// Auth & Identity
	apiMux.HandleFunc("POST /api/v1/auth/login", authH.Login)
	apiMux.HandleFunc("POST /api/v1/auth/refresh", authH.Refresh)
	apiMux.HandleFunc("POST /api/v1/auth/logout", authH.Logout)
	apiMux.Handle("GET /api/v1/auth/me", authMW(http.HandlerFunc(authH.Me)))
	apiMux.Handle("POST /api/v1/api-keys", protect("apikeys:write", authH.CreateAPIKey))
	apiMux.Handle("POST /api/v1/api-keys/{id}/rotate", protect("apikeys:write", authH.RotateAPIKey))
	apiMux.Handle("GET /api/v1/audit-logs", protect("audit:read", authH.ListAuditLogs))

	// Product Catalog
	apiMux.Handle("POST /api/v1/products", protect("products:write", catH.CreateProduct))
	apiMux.Handle("GET /api/v1/products", protect("products:read", catH.ListProducts))
	apiMux.Handle("GET /api/v1/products/export", protect("products:read", catH.ExportProducts))
	apiMux.Handle("POST /api/v1/products/import", protect("products:write", catH.ImportProducts))
	apiMux.Handle("GET /api/v1/products/{id}", protect("products:read", catH.GetProduct))
	apiMux.Handle("PATCH /api/v1/products/{id}", protect("products:write", catH.UpdateProduct))
	apiMux.Handle("DELETE /api/v1/products/{id}", protect("products:write", catH.DeleteProduct))

	// Locations & Suppliers
	apiMux.Handle("POST /api/v1/locations", protect("locations:write", catH.CreateLocation))
	apiMux.Handle("GET /api/v1/locations", protect("locations:read", catH.ListLocations))
	apiMux.Handle("DELETE /api/v1/locations/{id}", protect("locations:write", catH.DeleteLocation))
	apiMux.Handle("POST /api/v1/suppliers", protect("suppliers:write", catH.CreateSupplier))
	apiMux.Handle("GET /api/v1/suppliers", protect("suppliers:read", catH.ListSuppliers))

	// Stock Levels, Ledger & Adjustments
	apiMux.Handle("GET /api/v1/stock", protect("stock:read", stockH.ListStock))
	apiMux.Handle("GET /api/v1/stock/ledger", protect("stock:read", stockH.ListLedger))
	apiMux.Handle("POST /api/v1/stock/adjust", protect("stock:adjust", stockH.AdjustStock))
	apiMux.Handle("POST /api/v1/stock/bulk-adjust", protect("stock:adjust", stockH.BulkAdjustStock))

	// Inbound Purchase Orders
	apiMux.Handle("POST /api/v1/purchase-orders", protect("stock:write", stockH.CreatePurchaseOrder))
	apiMux.Handle("GET /api/v1/purchase-orders", protect("stock:read", stockH.ListPurchaseOrders))
	apiMux.Handle("POST /api/v1/purchase-orders/{id}/receive", protect("stock:write", stockH.ReceivePurchaseOrder))

	// Outbound Reservations
	apiMux.Handle("POST /api/v1/reservations", protect("orders:write", stockH.CreateReservation))
	apiMux.Handle("GET /api/v1/reservations", protect("orders:read", stockH.ListReservations))
	apiMux.Handle("POST /api/v1/reservations/{id}/fulfill", protect("orders:write", stockH.FulfillReservation))
	apiMux.Handle("POST /api/v1/reservations/{id}/release", protect("orders:write", stockH.ReleaseReservation))

	// Transfers
	apiMux.Handle("POST /api/v1/transfers", protect("transfers:write", stockH.CreateTransfer))
	apiMux.Handle("POST /api/v1/transfers/{id}/complete", protect("transfers:write", stockH.CompleteTransfer))

	// Webhooks & Reports
	apiMux.Handle("POST /api/v1/webhooks", protect("webhooks:write", repH.CreateWebhook))
	apiMux.Handle("GET /api/v1/webhooks", protect("webhooks:write", repH.ListWebhooks))
	apiMux.Handle("GET /api/v1/reports/low-stock", protect("reports:read", repH.LowStockReport))
	apiMux.Handle("GET /api/v1/reports/valuation", protect("reports:read", repH.ValuationReport))
	apiMux.Handle("GET /api/v1/reports/dead-stock", protect("reports:read", repH.DeadStockReport))
	apiMux.Handle("GET /api/v1/reports/turnover", protect("reports:read", repH.TurnoverReport))
	apiMux.Handle("GET /api/v1/reports/system", protect("reports:read", repH.SystemReport))
	apiMux.Handle("GET /api/v1/reports/orders", protect("reports:read", repH.OrdersReport))

	// OpenAPI & Health
	apiMux.HandleFunc("GET /api/v1/openapi.json", handlers.ServeOpenAPI)
	apiMux.HandleFunc("GET /docs", handlers.ServeDocs)
	apiMux.HandleFunc("GET /health/live", repH.Live)
	apiMux.HandleFunc("GET /health/ready", repH.Ready)

	// Embedded Web UI
	webFS, _ := fs.Sub(web.Assets, ".")
	apiMux.Handle("GET /", http.FileServer(http.FS(webFS)))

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
		logger.Info("inventory server listening", "port", cfg.Port)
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
