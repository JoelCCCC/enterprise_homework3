package inventory

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"sync"
	"time"

	"ecommerce-api/internal/apperror"
	"ecommerce-api/internal/config"
	"ecommerce-api/internal/middleware"
	"ecommerce-api/internal/uuid"
)

type ProductDTO struct {
	ID          uuid.UUID `json:"id"`
	SKU         string    `json:"sku"`
	Barcode     string    `json:"barcode"`
	Name        string    `json:"name"`
	Description string    `json:"description"`
	Category    string    `json:"category"`
	UnitCost    float64   `json:"unit_cost"`
}

type StockDTO struct {
	ID           uuid.UUID `json:"id"`
	ProductID    uuid.UUID `json:"product_id"`
	SKU          string    `json:"sku"`
	ProductName  string    `json:"product_name"`
	ReorderPoint int       `json:"reorder_point"`
	LocationID   uuid.UUID `json:"location_id"`
	LocationCode string    `json:"location_code"`
	LocationName string    `json:"location_name"`
	OnHand       int       `json:"on_hand"`
	Reserved     int       `json:"reserved"`
	Available    int       `json:"available"`
}

type ReserveRequest struct {
	OrderReference     string    `json:"order_reference"`
	ProductID          uuid.UUID `json:"product_id"`
	LocationID         uuid.UUID `json:"location_id"`
	Quantity           int       `json:"quantity"`
	TTLMinutes         int       `json:"ttl_minutes"`
	AllocationStrategy string    `json:"allocation_strategy"`
}

type ReservationDTO struct {
	ID             uuid.UUID `json:"id"`
	OrderReference string    `json:"order_reference"`
	SKU            string    `json:"sku,omitempty"`
	LocationCode   string    `json:"location_code,omitempty"`
	Status         string    `json:"status"`
	Quantity       int       `json:"quantity"`
	ExpiresAt      time.Time `json:"expires_at"`
	CreatedAt      time.Time `json:"created_at,omitempty"`
}

type ValuationLocationDTO struct {
	LocationCode string  `json:"location_code"`
	LocationName string  `json:"location_name"`
	TotalUnits   int     `json:"total_units"`
	TotalValue   float64 `json:"total_value"`
}

type ValuationReportDTO struct {
	TotalValuation float64                `json:"total_valuation"`
	ByLocation     []ValuationLocationDTO `json:"by_location"`
}

type LowStockItemDTO struct {
	ProductID      uuid.UUID `json:"product_id"`
	SKU            string    `json:"sku"`
	Name           string    `json:"name"`
	ReorderPoint   int       `json:"reorder_point"`
	TotalAvailable int       `json:"total_available"`
}

type InventorySystemReportDTO struct {
	GeneratedAt time.Time      `json:"generated_at"`
	Service     map[string]any `json:"service"`
	Database    map[string]any `json:"database"`
	Inventory   struct {
		TotalProducts  int     `json:"total_products"`
		TotalLocations int     `json:"total_locations"`
		TotalSuppliers int     `json:"total_suppliers"`
		TotalOnHand    int     `json:"total_on_hand"`
		TotalReserved  int     `json:"total_reserved"`
		TotalAvailable int     `json:"total_available"`
		TotalValuation float64 `json:"total_valuation"`
		LowStockCount  int     `json:"low_stock_count"`
		DeadStockCount int     `json:"dead_stock_count"`
	} `json:"inventory"`
	Reservations struct {
		Active    int `json:"active"`
		Fulfilled int `json:"fulfilled"`
		Released  int `json:"released"`
		Expired   int `json:"expired"`
		Total     int `json:"total"`
	} `json:"reservations"`
	Webhooks struct {
		ActiveEndpoints int `json:"active_endpoints"`
		Delivered       int `json:"delivered"`
		Pending         int `json:"pending"`
		Failed          int `json:"failed"`
	} `json:"webhooks"`
}

// Client defines the integration contract with the Inventory Management API.
type Client interface {
	PingReady(ctx context.Context) error
	ListProducts(ctx context.Context) ([]ProductDTO, error)
	GetStock(ctx context.Context, sku string, productID, locationID uuid.UUID) ([]StockDTO, error)
	CreateReservation(ctx context.Context, idempotencyKey string, req ReserveRequest) (ReservationDTO, error)
	FulfillReservation(ctx context.Context, idempotencyKey string, reservationID uuid.UUID) error
	ReleaseReservation(ctx context.Context, reservationID uuid.UUID) error
	RegisterWebhook(ctx context.Context, callbackURL string, events []string) (string, error)
	GetValuationReport(ctx context.Context) (ValuationReportDTO, error)
	GetLowStockReport(ctx context.Context) ([]LowStockItemDTO, error)
	GetSystemReport(ctx context.Context) (InventorySystemReportDTO, error)
	ListReservations(ctx context.Context, status string, limit int) ([]ReservationDTO, error)
}

// HTTPClient communicates with the Inventory System API over HTTP.
type HTTPClient struct {
	baseURL  string
	apiKey   string
	email    string
	password string
	http     *http.Client

	mu        sync.Mutex
	jwtToken  string
	expiresAt time.Time
}

func NewHTTPClient(cfg config.Config) *HTTPClient {
	return &HTTPClient{
		baseURL:  cfg.InventoryAPIURL,
		apiKey:   cfg.InventoryAPIKey,
		email:    cfg.InventoryEmail,
		password: cfg.InventoryPassword,
		http:     &http.Client{Timeout: 8 * time.Second},
	}
}

func (c *HTTPClient) PingReady(ctx context.Context) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.baseURL+"/health/ready", nil)
	if err != nil {
		return err
	}
	resp, err := c.http.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("inventory readiness status: %d", resp.StatusCode)
	}
	return nil
}

func (c *HTTPClient) ListProducts(ctx context.Context) ([]ProductDTO, error) {
	var out struct {
		Items []ProductDTO `json:"items"`
	}
	if err := c.doJSON(ctx, http.MethodGet, "/api/v1/products?limit=100", "", nil, &out); err != nil {
		return nil, err
	}
	return out.Items, nil
}

func (c *HTTPClient) GetStock(ctx context.Context, sku string, productID, locationID uuid.UUID) ([]StockDTO, error) {
	q := url.Values{}
	q.Set("limit", "100")
	if sku != "" {
		q.Set("sku", sku)
	}
	if productID != uuid.Nil {
		q.Set("product_id", productID.String())
	}
	if locationID != uuid.Nil {
		q.Set("location_id", locationID.String())
	}
	var out struct {
		Items []StockDTO `json:"items"`
	}
	if err := c.doJSON(ctx, http.MethodGet, "/api/v1/stock?"+q.Encode(), "", nil, &out); err != nil {
		return nil, err
	}
	return out.Items, nil
}

func (c *HTTPClient) CreateReservation(ctx context.Context, idempotencyKey string, req ReserveRequest) (ReservationDTO, error) {
	var out ReservationDTO
	err := c.doJSON(ctx, http.MethodPost, "/api/v1/reservations", idempotencyKey, req, &out)
	return out, err
}

func (c *HTTPClient) FulfillReservation(ctx context.Context, idempotencyKey string, reservationID uuid.UUID) error {
	return c.doJSON(ctx, http.MethodPost, "/api/v1/reservations/"+reservationID.String()+"/fulfill", idempotencyKey, nil, nil)
}

func (c *HTTPClient) ReleaseReservation(ctx context.Context, reservationID uuid.UUID) error {
	return c.doJSON(ctx, http.MethodPost, "/api/v1/reservations/"+reservationID.String()+"/release", "", nil, nil)
}

func (c *HTTPClient) RegisterWebhook(ctx context.Context, callbackURL string, events []string) (string, error) {
	var out struct {
		Secret string `json:"secret"`
	}
	err := c.doJSON(ctx, http.MethodPost, "/api/v1/webhooks", "", map[string]any{
		"url":    callbackURL,
		"events": events,
	}, &out)
	return out.Secret, err
}

func (c *HTTPClient) GetValuationReport(ctx context.Context) (ValuationReportDTO, error) {
	var out ValuationReportDTO
	err := c.doJSON(ctx, http.MethodGet, "/api/v1/reports/valuation", "", nil, &out)
	return out, err
}

func (c *HTTPClient) GetLowStockReport(ctx context.Context) ([]LowStockItemDTO, error) {
	var out struct {
		Items []LowStockItemDTO `json:"items"`
	}
	if err := c.doJSON(ctx, http.MethodGet, "/api/v1/reports/low-stock", "", nil, &out); err != nil {
		return nil, err
	}
	return out.Items, nil
}

func (c *HTTPClient) GetSystemReport(ctx context.Context) (InventorySystemReportDTO, error) {
	var out InventorySystemReportDTO
	err := c.doJSON(ctx, http.MethodGet, "/api/v1/reports/system", "", nil, &out)
	return out, err
}

func (c *HTTPClient) ListReservations(ctx context.Context, status string, limit int) ([]ReservationDTO, error) {
	q := url.Values{}
	if limit > 0 {
		q.Set("limit", fmt.Sprintf("%d", limit))
	}
	if status != "" {
		q.Set("status", status)
	}
	path := "/api/v1/reservations"
	if encoded := q.Encode(); encoded != "" {
		path += "?" + encoded
	}
	var out struct {
		Items []ReservationDTO `json:"items"`
	}
	if err := c.doJSON(ctx, http.MethodGet, path, "", nil, &out); err != nil {
		return nil, err
	}
	return out.Items, nil
}

func (c *HTTPClient) doJSON(ctx context.Context, method, path, idemKey string, body any, dst any) error {
	var payload []byte
	if body != nil {
		var err error
		payload, err = json.Marshal(body)
		if err != nil {
			return err
		}
	}

	for attempt := 0; attempt < 2; attempt++ {
		var rdr io.Reader
		if payload != nil {
			rdr = bytes.NewReader(payload)
		}
		req, err := http.NewRequestWithContext(ctx, method, c.baseURL+path, rdr)
		if err != nil {
			return apperror.UpstreamError(err.Error())
		}
		if payload != nil {
			req.Header.Set("Content-Type", "application/json")
		}
		if idemKey != "" {
			req.Header.Set("Idempotency-Key", idemKey)
		}
		if reqID := middleware.RequestIDFromContext(ctx); reqID != "" {
			req.Header.Set("X-Request-ID", reqID)
		}

		if err := c.attachAuth(ctx, req, attempt > 0); err != nil {
			return err
		}

		resp, err := c.http.Do(req)
		if err != nil {
			return apperror.UpstreamError("Could not reach Inventory Service: " + err.Error())
		}
		respBytes, _ := io.ReadAll(resp.Body)
		_ = resp.Body.Close()

		if resp.StatusCode == http.StatusUnauthorized && c.apiKey == "" && attempt == 0 {
			continue
		}
		if resp.StatusCode >= 200 && resp.StatusCode < 300 {
			if dst != nil && len(respBytes) > 0 {
				if err := json.Unmarshal(respBytes, dst); err != nil {
					return apperror.UpstreamError("Invalid JSON from Inventory Service")
				}
			}
			return nil
		}

		var prob apperror.ProblemDetails
		if json.Unmarshal(respBytes, &prob) == nil && prob.Code != "" {
			return apperror.New(resp.StatusCode, prob.Code, prob.Title, prob.Detail)
		}
		return apperror.UpstreamError(fmt.Sprintf("Inventory Service returned status %d", resp.StatusCode))
	}
	return apperror.UpstreamError("Inventory Service authentication failed")
}

func (c *HTTPClient) attachAuth(ctx context.Context, req *http.Request, forceRefresh bool) error {
	if c.apiKey != "" {
		req.Header.Set("X-API-Key", c.apiKey)
		return nil
	}
	c.mu.Lock()
	defer c.mu.Unlock()

	if !forceRefresh && c.jwtToken != "" && time.Now().UTC().Before(c.expiresAt) {
		req.Header.Set("Authorization", "Bearer "+c.jwtToken)
		return nil
	}

	loginPayload, _ := json.Marshal(map[string]string{
		"email":    c.email,
		"password": c.password,
	})
	loginReq, err := http.NewRequestWithContext(ctx, http.MethodPost, c.baseURL+"/api/v1/auth/login", bytes.NewReader(loginPayload))
	if err != nil {
		return apperror.UpstreamError(err.Error())
	}
	loginReq.Header.Set("Content-Type", "application/json")
	resp, err := c.http.Do(loginReq)
	if err != nil {
		return apperror.UpstreamError("Inventory auth failed: " + err.Error())
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return apperror.UpstreamError(fmt.Sprintf("Inventory auth returned status %d", resp.StatusCode))
	}
	var res struct {
		AccessToken string `json:"access_token"`
		ExpiresIn   int64  `json:"expires_in"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&res); err != nil || res.AccessToken == "" {
		return apperror.UpstreamError("Invalid login response from Inventory Service")
	}
	c.jwtToken = res.AccessToken
	ttl := res.ExpiresIn
	if ttl <= 60 {
		ttl = 720
	}
	c.expiresAt = time.Now().UTC().Add(time.Duration(ttl-60) * time.Second)
	req.Header.Set("Authorization", "Bearer "+c.jwtToken)
	return nil
}
