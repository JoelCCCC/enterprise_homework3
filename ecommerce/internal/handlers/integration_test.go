package handlers

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"
	"time"

	"ecommerce-api/internal/apperror"
	"ecommerce-api/internal/config"
	"ecommerce-api/internal/db"
	"ecommerce-api/internal/inventory"
	"ecommerce-api/internal/middleware"
	"ecommerce-api/internal/uuid"
)

type fakeInventoryClient struct {
	available int
	released  []uuid.UUID
	fulfilled []uuid.UUID
}

func (f *fakeInventoryClient) PingReady(ctx context.Context) error { return nil }

func (f *fakeInventoryClient) ListProducts(ctx context.Context) ([]inventory.ProductDTO, error) {
	return []inventory.ProductDTO{
		{ID: uuid.MustParse("44444444-4444-4444-4444-444444444401"), SKU: "SKU-KB-001", Name: "Mechanical Keyboard Pro", Category: "electronics", UnitCost: 65.00},
	}, nil
}

func (f *fakeInventoryClient) GetStock(ctx context.Context, sku string, productID, locationID uuid.UUID) ([]inventory.StockDTO, error) {
	return []inventory.StockDTO{
		{ProductID: productID, LocationID: locationID, SKU: sku, OnHand: f.available, Available: f.available, ReorderPoint: 5},
	}, nil
}

func (f *fakeInventoryClient) CreateReservation(ctx context.Context, idemKey string, req inventory.ReserveRequest) (inventory.ReservationDTO, error) {
	if req.Quantity > f.available {
		return inventory.ReservationDTO{}, apperror.InsufficientStock("Requested quantity exceeds available stock")
	}
	f.available -= req.Quantity
	return inventory.ReservationDTO{
		ID: uuid.New(), OrderReference: req.OrderReference, Status: "active", Quantity: req.Quantity, ExpiresAt: time.Now().UTC().Add(15 * time.Minute),
	}, nil
}

func (f *fakeInventoryClient) FulfillReservation(ctx context.Context, idemKey string, reservationID uuid.UUID) error {
	f.fulfilled = append(f.fulfilled, reservationID)
	return nil
}

func (f *fakeInventoryClient) ReleaseReservation(ctx context.Context, reservationID uuid.UUID) error {
	f.released = append(f.released, reservationID)
	return nil
}

func (f *fakeInventoryClient) RegisterWebhook(ctx context.Context, callbackURL string, events []string) (string, error) {
	return "whsec_test", nil
}

func (f *fakeInventoryClient) GetValuationReport(ctx context.Context) (inventory.ValuationReportDTO, error) {
	return inventory.ValuationReportDTO{
		TotalValuation: 2600.00,
		ByLocation: []inventory.ValuationLocationDTO{
			{LocationCode: "BIN-A1-01", LocationName: "Bin A1-01", TotalUnits: f.available, TotalValue: 2600.00},
		},
	}, nil
}

func (f *fakeInventoryClient) GetLowStockReport(ctx context.Context) ([]inventory.LowStockItemDTO, error) {
	return []inventory.LowStockItemDTO{}, nil
}

func (f *fakeInventoryClient) GetSystemReport(ctx context.Context) (inventory.InventorySystemReportDTO, error) {
	var dto inventory.InventorySystemReportDTO
	dto.Inventory.TotalProducts = 3
	dto.Inventory.TotalOnHand = f.available
	dto.Inventory.TotalAvailable = f.available
	dto.Inventory.TotalValuation = 2600.00
	return dto, nil
}

func (f *fakeInventoryClient) ListReservations(ctx context.Context, status string, limit int) ([]inventory.ReservationDTO, error) {
	return []inventory.ReservationDTO{}, nil
}

func TestEcommerceEndToEnd(t *testing.T) {
	dbURL := os.Getenv("TEST_DATABASE_URL")
	if dbURL == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}

	ctx := context.Background()
	pool, err := db.Connect(ctx, dbURL)
	if err != nil {
		t.Fatalf("db.Connect: %v", err)
	}
	defer pool.Close()

	if err := db.Migrate(ctx, pool); err != nil {
		t.Fatalf("db.Migrate: %v", err)
	}
	if err := db.Seed(ctx, pool); err != nil {
		t.Fatalf("db.Seed: %v", err)
	}

	cfg := config.Load()
	cfg.InventoryWebhookSecret = "whsec_integration_test"
	inv := &fakeInventoryClient{available: 40}

	authH := &AuthHandler{Pool: pool, Cfg: cfg}
	catH := &CatalogHandler{Pool: pool, Inv: inv}
	ordH := &OrderHandler{Pool: pool, Inv: inv}
	whRepH := &WebhookReportHandler{Pool: pool, Cfg: cfg, Inv: inv}

	mux := http.NewServeMux()
	authMW := middleware.Authenticate(pool, cfg.JWTSecret)
	mux.HandleFunc("POST /api/v1/auth/login", authH.Login)
	mux.HandleFunc("GET /api/v1/catalog", catH.ListListings)
	mux.HandleFunc("GET /api/v1/catalog/{id}/availability", catH.CheckAvailability)
	mux.Handle("POST /api/v1/cart/items", authMW(middleware.RequireScope("cart:write", ordH.UpsertCartItem)))
	mux.Handle("POST /api/v1/orders/checkout", authMW(middleware.RequireScope("orders:write", ordH.Checkout)))
	mux.Handle("POST /api/v1/orders/{id}/pay", authMW(middleware.RequireScope("orders:write", ordH.PayOrder)))
	mux.Handle("POST /api/v1/orders/{id}/cancel", authMW(middleware.RequireScope("orders:write", ordH.CancelOrder)))
	mux.HandleFunc("POST /api/v1/webhooks/inventory", whRepH.ReceiveInventoryWebhook)
	mux.Handle("GET /api/v1/reports/sales", authMW(middleware.RequireScope("reports:read", whRepH.SalesReport)))
	mux.HandleFunc("GET /health/ready", whRepH.Ready)

	handler := middleware.RequestID(mux)

	// 1. Health check
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/health/ready", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 on /health/ready, got %d", rec.Code)
	}

	// 2. Login as customer
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/v1/auth/login", bytes.NewBufferString(`{"email":"customer@shop.local","password":"Customer123!"}`)))
	if rec.Code != http.StatusOK {
		t.Fatalf("customer login failed: %d %s", rec.Code, rec.Body.String())
	}
	var loginResp struct {
		AccessToken string `json:"access_token"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &loginResp)

	// 3. Browse catalog
	rec = httptest.NewRecorder()
	handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/catalog", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /catalog failed: %d", rec.Code)
	}
	var catResp struct {
		Items []struct {
			ID uuid.UUID `json:"id"`
		} `json:"items"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &catResp)
	if len(catResp.Items) == 0 {
		t.Fatal("expected seeded catalog items")
	}
	listingID := catResp.Items[0].ID.String()

	// 4. Add to cart + over-add fails with 409 INSUFFICIENT_STOCK
	rec = httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/v1/cart/items", bytes.NewBufferString(`{"listing_id":"`+listingID+`","quantity":999}`))
	req.Header.Set("Authorization", "Bearer "+loginResp.AccessToken)
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusConflict {
		t.Fatalf("expected 409 INSUFFICIENT_STOCK, got %d %s", rec.Code, rec.Body.String())
	}

	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPost, "/api/v1/cart/items", bytes.NewBufferString(`{"listing_id":"`+listingID+`","quantity":2}`))
	req.Header.Set("Authorization", "Bearer "+loginResp.AccessToken)
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("add to cart failed: %d %s", rec.Code, rec.Body.String())
	}

	// 5. Checkout with Idempotency-Key + replay verification
	idemKey := uuid.NewString()
	var orderID string
	for i := 0; i < 2; i++ {
		rec = httptest.NewRecorder()
		req = httptest.NewRequest(http.MethodPost, "/api/v1/orders/checkout", bytes.NewBufferString(`{"promo_code":"WELCOME10"}`))
		req.Header.Set("Authorization", "Bearer "+loginResp.AccessToken)
		req.Header.Set("Idempotency-Key", idemKey)
		handler.ServeHTTP(rec, req)
		if rec.Code != http.StatusCreated {
			t.Fatalf("checkout attempt %d failed: %d %s", i, rec.Code, rec.Body.String())
		}
		if i == 1 && rec.Header().Get("X-Idempotent-Replayed") != "true" {
			t.Fatal("expected X-Idempotent-Replayed: true")
		}
		var oResp struct {
			ID string `json:"id"`
		}
		_ = json.Unmarshal(rec.Body.Bytes(), &oResp)
		orderID = oResp.ID
	}

	// 6. Pay order -> fulfills Inventory reservation
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPost, "/api/v1/orders/"+orderID+"/pay", bytes.NewBufferString(`{"method":"card","last4":"4242"}`))
	req.Header.Set("Authorization", "Bearer "+loginResp.AccessToken)
	req.Header.Set("Idempotency-Key", uuid.NewString())
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("pay order failed: %d %s", rec.Code, rec.Body.String())
	}
	if len(inv.fulfilled) != 1 {
		t.Fatalf("expected 1 fulfilled reservation, got %d", len(inv.fulfilled))
	}

	// 7. Signed webhook delivery updates cached_available
	whBody := []byte(`{"event_type":"stock.updated","sku":"SKU-KB-001","product_id":"44444444-4444-4444-4444-444444444401","available":27}`)
	mac := hmac.New(sha256.New, []byte(cfg.InventoryWebhookSecret))
	mac.Write(whBody)
	sig := "sha256=" + hex.EncodeToString(mac.Sum(nil))

	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPost, "/api/v1/webhooks/inventory", bytes.NewReader(whBody))
	req.Header.Set("X-Inventory-Event", "stock.updated")
	req.Header.Set("X-Inventory-Signature", sig)
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("webhook failed: %d %s", rec.Code, rec.Body.String())
	}
}
