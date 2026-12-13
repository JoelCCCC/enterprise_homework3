FROM golang:1.26-alpine AS builder
WORKDIR /app
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 go build -o /inventory-api ./cmd/server

FROM alpine:3.20
RUN adduser -D -u 10001 appuser
USER appuser
COPY --from=builder /inventory-api /inventory-api
EXPOSE 8080
ENTRYPOINT ["/inventory-api"]
