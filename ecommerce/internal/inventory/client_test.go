package inventory

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"ecommerce-api/internal/config"
	"ecommerce-api/internal/uuid"
)

func TestHTTPClientIntegrationContract(t *testing.T) {
	resID := uuid.New()
	prodID := uuid.MustParse("44444444-4444-4444-4444-444444444401")
	locID := uuid.MustParse("33333333-3333-3333-3333-333333333304")

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/health/ready":
			_ = json.NewEncoder(w).Encode(map[string]string{"status": "ready"})
		case r.Method == http.MethodPost && r.URL.Path == "/api/v1/auth/login":
			_ = json.NewEncoder(w).Encode(map[string]any{"access_token": "jwt-123", "expires_in": 900})
		case r.Method == http.MethodGet && r.URL.Path == "/api/v1/stock":
			if r.Header.Get("Authorization") != "Bearer jwt-123" {
				w.WriteHeader(http.StatusUnauthorized)
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"items": []StockDTO{{ProductID: prodID, LocationID: locID, SKU: "SKU-KB-001", OnHand: 45, Reserved: 5, Available: 40}},
			})
		case r.Method == http.MethodPost && r.URL.Path == "/api/v1/reservations":
			if r.Header.Get("Idempotency-Key") == "" {
				w.WriteHeader(http.StatusBadRequest)
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]any{"id": resID, "order_reference": "ORD-1", "status": "active", "quantity": 2})
		case r.Method == http.MethodPost && r.URL.Path == "/api/v1/reservations/"+resID.String()+"/fulfill":
			_ = json.NewEncoder(w).Encode(map[string]any{"id": resID, "status": "fulfilled"})
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	cfg := config.Load()
	cfg.InventoryAPIURL = srv.URL
	client := NewHTTPClient(cfg)

	ctx := context.Background()
	if err := client.PingReady(ctx); err != nil {
		t.Fatalf("PingReady failed: %v", err)
	}
	stocks, err := client.GetStock(ctx, "SKU-KB-001", prodID, locID)
	if err != nil || len(stocks) != 1 || stocks[0].Available != 40 {
		t.Fatalf("unexpected GetStock result: %+v err=%v", stocks, err)
	}
	res, err := client.CreateReservation(ctx, "idem-1", ReserveRequest{
		OrderReference: "ORD-1", ProductID: prodID, LocationID: locID, Quantity: 2, TTLMinutes: 15, AllocationStrategy: "FIFO",
	})
	if err != nil || res.ID != resID {
		t.Fatalf("CreateReservation failed: %+v err=%v", res, err)
	}
	if err := client.FulfillReservation(ctx, "idem-2", res.ID); err != nil {
		t.Fatalf("FulfillReservation failed: %v", err)
	}
}
