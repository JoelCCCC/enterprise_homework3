package auth

import (
	"testing"

	"ecommerce-api/internal/uuid"
)

func TestJWTCreateAndVerify(t *testing.T) {
	secret := "ecom-test-secret-key"
	userID := uuid.New()
	storeID := uuid.New()

	tok, exp, err := CreateJWT(secret, userID, storeID, "store_manager")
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
	if id.ActorID != userID.String() || id.StoreID != storeID || id.Role != "store_manager" {
		t.Fatalf("unexpected identity: %+v", id)
	}
	if !id.HasScope("catalog:write") {
		t.Fatal("expected store_manager to have catalog:write")
	}
	if id.HasScope("apikeys:write") {
		t.Fatal("expected store_manager NOT to have apikeys:write")
	}
	if !id.IsStaff() {
		t.Fatal("expected store_manager to be staff")
	}
}
