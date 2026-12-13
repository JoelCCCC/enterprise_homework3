package handlers

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"

	"inventory-api/internal/config"
	"inventory-api/internal/db"
	"inventory-api/internal/middleware"
	"inventory-api/internal/uuid"
)

func TestInventoryEndToEnd(t *testing.T) {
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
	authH := &AuthHandler{Pool: pool, Cfg: cfg}
	stockH := &StockHandler{Pool: pool}
	repH := &ReportHandler{Pool: pool}

	mux := http.NewServeMux()
	authMW := middleware.Authenticate(pool, cfg.JWTSecret)
	mux.HandleFunc("POST /api/v1/auth/login", authH.Login)
	mux.Handle("GET /api/v1/stock", authMW(middleware.RequireScope("stock:read", stockH.ListStock)))
	mux.Handle("POST /api/v1/stock/adjust", authMW(middleware.RequireScope("stock:adjust", stockH.AdjustStock)))
	mux.Handle("POST /api/v1/reservations", authMW(middleware.RequireScope("orders:write", stockH.CreateReservation)))
	mux.Handle("POST /api/v1/reservations/{id}/fulfill", authMW(middleware.RequireScope("orders:write", stockH.FulfillReservation)))
	mux.Handle("GET /api/v1/stock/ledger", authMW(middleware.RequireScope("stock:read", stockH.ListLedger)))
	mux.Handle("GET /api/v1/reports/valuation", authMW(middleware.RequireScope("reports:read", repH.ValuationReport)))
	mux.HandleFunc("GET /health/ready", repH.Ready)

	handler := middleware.RequestID(mux)

	// 1. Health ready
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/health/ready", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 on /health/ready, got %d", rec.Code)
	}

	// 2. Login as seeded admin
	rec = httptest.NewRecorder()
	loginReq := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login", bytes.NewBufferString(`{"email":"admin@acme.local","password":"Admin123!"}`))
	handler.ServeHTTP(rec, loginReq)
	if rec.Code != http.StatusOK {
		t.Fatalf("login failed: %d %s", rec.Code, rec.Body.String())
	}
	var loginResp struct {
		AccessToken string `json:"access_token"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &loginResp)
	if loginResp.AccessToken == "" {
		t.Fatal("expected non-empty access_token")
	}

	// 3. Check stock levels
	rec = httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/api/v1/stock?sku=SKU-KB-001", nil)
	req.Header.Set("Authorization", "Bearer "+loginResp.AccessToken)
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /stock failed: %d %s", rec.Code, rec.Body.String())
	}
	var stockResp struct {
		Items []struct {
			ProductID  uuid.UUID `json:"product_id"`
			LocationID uuid.UUID `json:"location_id"`
			OnHand     int       `json:"on_hand"`
			Reserved   int       `json:"reserved"`
			Available  int       `json:"available"`
		} `json:"items"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &stockResp)
	if len(stockResp.Items) != 1 || stockResp.Items[0].Available != 40 {
		t.Fatalf("unexpected seeded stock: %+v", stockResp.Items)
	}

	// 4. Adjust stock with Idempotency-Key + replay test
	idemKey := uuid.NewString()
	adjBody := `{"product_id":"` + stockResp.Items[0].ProductID.String() + `","location_id":"` + stockResp.Items[0].LocationID.String() + `","quantity_delta":10,"reason_code":"TEST_RECEIPT"}`
	for i := 0; i < 2; i++ {
		rec = httptest.NewRecorder()
		req = httptest.NewRequest(http.MethodPost, "/api/v1/stock/adjust", bytes.NewBufferString(adjBody))
		req.Header.Set("Authorization", "Bearer "+loginResp.AccessToken)
		req.Header.Set("Idempotency-Key", idemKey)
		handler.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("adjust attempt %d failed: %d %s", i, rec.Code, rec.Body.String())
		}
		if i == 1 && rec.Header().Get("X-Idempotent-Replayed") != "true" {
			t.Fatal("expected X-Idempotent-Replayed: true on second call")
		}
	}

	// 5. Over-reservation returns 409 INSUFFICIENT_STOCK
	rec = httptest.NewRecorder()
	resBody := `{"order_reference":"ORD-OVER","product_id":"` + stockResp.Items[0].ProductID.String() + `","location_id":"` + stockResp.Items[0].LocationID.String() + `","quantity":9999}`
	req = httptest.NewRequest(http.MethodPost, "/api/v1/reservations", bytes.NewBufferString(resBody))
	req.Header.Set("Authorization", "Bearer "+loginResp.AccessToken)
	req.Header.Set("Idempotency-Key", uuid.NewString())
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusConflict {
		t.Fatalf("expected 409 INSUFFICIENT_STOCK, got %d %s", rec.Code, rec.Body.String())
	}

	// 6. Valid reservation + fulfillment
	rec = httptest.NewRecorder()
	resBody = `{"order_reference":"ORD-OK","product_id":"` + stockResp.Items[0].ProductID.String() + `","location_id":"` + stockResp.Items[0].LocationID.String() + `","quantity":5}`
	req = httptest.NewRequest(http.MethodPost, "/api/v1/reservations", bytes.NewBufferString(resBody))
	req.Header.Set("Authorization", "Bearer "+loginResp.AccessToken)
	req.Header.Set("Idempotency-Key", uuid.NewString())
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusCreated {
		t.Fatalf("reservation failed: %d %s", rec.Code, rec.Body.String())
	}
	var resCreated struct {
		ID string `json:"id"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &resCreated)

	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPost, "/api/v1/reservations/"+resCreated.ID+"/fulfill", nil)
	req.Header.Set("Authorization", "Bearer "+loginResp.AccessToken)
	req.Header.Set("Idempotency-Key", uuid.NewString())
	handler.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("fulfill failed: %d %s", rec.Code, rec.Body.String())
	}
}
