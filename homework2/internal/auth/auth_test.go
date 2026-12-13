package auth

import (
	"testing"

	"inventory-api/internal/uuid"
)

func TestJWTCreateAndVerify(t *testing.T) {
	secret := "test-secret-key-for-unit-tests-only"
	userID := uuid.New()
	orgID := uuid.New()
	locID := uuid.New()

	tok, exp, err := CreateJWT(secret, userID, orgID, "inventory_manager", []uuid.UUID{locID})
	if err != nil {
		t.Fatalf("CreateJWT failed: %v", err)
	}
	if exp != 900 {
		t.Fatalf("expected 900s expiry, got %d", exp)
	}

	id, err := VerifyJWT(secret, tok)
	if err != nil {
		t.Fatalf("VerifyJWT failed: %v", err)
	}
	if id.ActorID != userID.String() || id.OrgID != orgID || id.Role != "inventory_manager" {
		t.Fatalf("unexpected identity: %+v", id)
	}
	if !id.HasScope("stock:adjust") {
		t.Fatal("expected inventory_manager to have stock:adjust scope")
	}
	if id.HasScope("apikeys:write") {
		t.Fatal("expected inventory_manager NOT to have apikeys:write scope")
	}
	if !id.CanAccessLocation(locID) {
		t.Fatal("expected access to allowed location")
	}
	if id.CanAccessLocation(uuid.New()) {
		t.Fatal("expected denial for disallowed location")
	}
}

func TestVerifyJWTRejectsTamperedToken(t *testing.T) {
	tok, _, _ := CreateJWT("secret-a", uuid.New(), uuid.New(), "admin", nil)
	if _, err := VerifyJWT("secret-b", tok); err == nil {
		t.Fatal("expected signature verification failure")
	}
}
