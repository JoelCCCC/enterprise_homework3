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
		case r.Method == http.MethodGet && r.URL.Path == "/api/v1/reports/valuation":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"total_valuation": 4125.50,
				"by_location":     []ValuationLocationDTO{{LocationCode: "BIN-A1-01", LocationName: "Bin A1-01", TotalUnits: 45, TotalValue: 2925.00}},
			})
		case r.Method == http.MethodGet && r.URL.Path == "/api/v1/reports/low-stock":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"items": []LowStockItemDTO{{ProductID: prodID, SKU: "SKU-MS-002", Name: "Ergonomic Wireless Mouse", ReorderPoint: 25, TotalAvailable: 16}},
			})
		case r.Method == http.MethodGet && r.URL.Path == "/api/v1/reports/system":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"inventory": map[string]any{"total_products": 8, "total_valuation": 4125.50, "low_stock_count": 2},
			})
		case r.Method == http.MethodGet && r.URL.Path == "/api/v1/reservations":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"items": []ReservationDTO{{ID: resID, OrderReference: "ORD-1", SKU: "SKU-KB-001", Status: "active", Quantity: 2}},
			})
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
	val, err := client.GetValuationReport(ctx)
	if err != nil || val.TotalValuation != 4125.50 || len(val.ByLocation) != 1 {
		t.Fatalf("GetValuationReport failed: %+v err=%v", val, err)
	}
	low, err := client.GetLowStockReport(ctx)
	if err != nil || len(low) != 1 || low[0].SKU != "SKU-MS-002" {
		t.Fatalf("GetLowStockReport failed: %+v err=%v", low, err)
	}
	sysRep, err := client.GetSystemReport(ctx)
	if err != nil || sysRep.Inventory.TotalProducts != 8 {
		t.Fatalf("GetSystemReport failed: %+v err=%v", sysRep, err)
	}
	resList, err := client.ListReservations(ctx, "active", 10)
	if err != nil || len(resList) != 1 || resList[0].OrderReference != "ORD-1" {
		t.Fatalf("ListReservations failed: %+v err=%v", resList, err)
	}
}
