package apperror

import (
	"encoding/json"
	"errors"
	"net/http"
)

// ProblemDetails implements RFC 9457 Problem Details for HTTP APIs.
type ProblemDetails struct {
	Type      string         `json:"type"`
	Title     string         `json:"title"`
	Status    int            `json:"status"`
	Detail    string         `json:"detail"`
	Code      string         `json:"code"`
	Instance  string         `json:"instance,omitempty"`
	RequestID string         `json:"request_id,omitempty"`
	Errors    map[string]any `json:"errors,omitempty"`
}

// AppError represents a structured domain or HTTP error.
type AppError struct {
	Status int
	Code   string
	Title  string
	Detail string
	Errors map[string]any
}

func (e *AppError) Error() string {
	return e.Code + ": " + e.Detail
}

func New(status int, code, title, detail string) *AppError {
	return &AppError{Status: status, Code: code, Title: title, Detail: detail}
}

func Validation(detail string, fields map[string]any) *AppError {
	return &AppError{
		Status: http.StatusBadRequest,
		Code:   "VALIDATION_ERROR",
		Title:  "Validation Failed",
		Detail: detail,
		Errors: fields,
	}
}

func Unauthorized(detail string) *AppError {
	return New(http.StatusUnauthorized, "UNAUTHORIZED", "Unauthorized", detail)
}

func Forbidden(detail string) *AppError {
	return New(http.StatusForbidden, "FORBIDDEN", "Forbidden", detail)
}

func NotFound(detail string) *AppError {
	return New(http.StatusNotFound, "NOT_FOUND", "Resource Not Found", detail)
}

func Conflict(code, detail string) *AppError {
	return New(http.StatusConflict, code, "Conflict", detail)
}

func InsufficientStock(detail string) *AppError {
	return New(http.StatusConflict, "INSUFFICIENT_STOCK", "Insufficient Stock", detail)
}

func ConcurrencyConflict(detail string) *AppError {
	return New(http.StatusConflict, "CONCURRENCY_CONFLICT", "Concurrency Conflict", detail)
}

func UpstreamError(detail string) *AppError {
	return New(http.StatusBadGateway, "INVENTORY_UPSTREAM_ERROR", "Inventory Service Error", detail)
}

// WriteProblem writes an RFC 9457 JSON response.
func WriteProblem(w http.ResponseWriter, r *http.Request, err error, requestID string) {
	var appErr *AppError
	if !errors.As(err, &appErr) {
		appErr = New(http.StatusInternalServerError, "INTERNAL_ERROR", "Internal Server Error", "An unexpected error occurred")
	}

	problem := ProblemDetails{
		Type:      "https://ecommerce.example.com/problems/" + appErr.Code,
		Title:     appErr.Title,
		Status:    appErr.Status,
		Detail:    appErr.Detail,
		Code:      appErr.Code,
		Instance:  r.URL.Path,
		RequestID: requestID,
		Errors:    appErr.Errors,
	}

	w.Header().Set("Content-Type", "application/problem+json; charset=utf-8")
	w.WriteHeader(appErr.Status)
	_ = json.NewEncoder(w).Encode(problem)
}
