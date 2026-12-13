"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FormEvent, useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  Minus,
  Plus,
  ShieldCheck,
  Tag,
  Trash2,
  Truck,
  X,
} from "lucide-react";
import { useAuth } from "@/components/AuthContext";
import { EmptyState, ErrorState, FormField, SkeletonTable } from "@/components/StateViews";
import { StoreShell } from "@/components/StoreShell";
import { useToast } from "@/components/ToastContext";
import { ApiError, apiFetch } from "@/lib/client-api";
import { sanitizePlainText } from "@/lib/sanitize";
import type {
  CartResponse,
  CustomerAddress,
  PromoValidationResponse,
  StoreInfo,
} from "@/lib/types";

const AddressModal = dynamic(
  () => import("@/components/AddressModal").then((m) => m.AddressModal),
  { ssr: false },
);

export default function CartPage() {
  const router = useRouter();
  const { user, loading: authLoading, refreshCartCount } = useAuth();
  const { notify } = useToast();

  const [cart, setCart] = useState<CartResponse>({ items: [], subtotal: 0 });
  const [storeInfo, setStoreInfo] = useState<StoreInfo | null>(null);
  const [addresses, setAddresses] = useState<CustomerAddress[]>([]);
  const [selectedAddrId, setSelectedAddrId] = useState("");
  const [promoCode, setPromoCode] = useState("");
  const [appliedPromo, setAppliedPromo] = useState<PromoValidationResponse | null>(null);
  const [promoError, setPromoError] = useState<string | null>(null);
  const [validatingPromo, setValidatingPromo] = useState(false);
  const [strategy, setStrategy] = useState<"FIFO" | "FEFO" | "LIFO">("FIFO");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ message: string; requestId?: string } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [clearing, setClearing] = useState(false);
  const [checkingOut, setCheckingOut] = useState(false);
  const [showAddrModal, setShowAddrModal] = useState(false);

  const loadCart = useCallback(async () => {
    if (!user) {
      setLoading(false);
      return;
    }
    setError(null);
    try {
      const [cartRes, addrRes, storeRes] = await Promise.all([
        apiFetch<CartResponse>("/cart"),
        apiFetch<{ items: CustomerAddress[] }>("/customers/addresses"),
        apiFetch<StoreInfo>("/store").catch(() => null),
      ]);
      setCart(cartRes);
      if (storeRes) setStoreInfo(storeRes);
      const addrs = addrRes.items || [];
      setAddresses(addrs);
      setSelectedAddrId((prev) => {
        if (prev && addrs.some((a) => a.id === prev)) return prev;
        const def = addrs.find((a) => a.is_default);
        return def?.id || addrs[0]?.id || "";
      });
    } catch (err) {
      setError(
        err instanceof ApiError
          ? { message: err.detail, requestId: err.requestId }
          : { message: "Failed to load shopping cart." },
      );
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (!authLoading) {
      const t = setTimeout(() => {
        void loadCart();
      }, 0);
      return () => clearTimeout(t);
    }
  }, [authLoading, loadCart]);

  // Re-validate applied promo whenever cart subtotal changes
  useEffect(() => {
    if (!appliedPromo || cart.subtotal <= 0) return;
    let active = true;
    apiFetch<PromoValidationResponse>("/promotions/validate", {
      method: "POST",
      idempotent: false,
      body: { code: appliedPromo.code, subtotal: cart.subtotal },
    })
      .then((res) => {
        if (active) setAppliedPromo(res);
      })
      .catch(() => {
        if (active) setAppliedPromo(null);
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cart.subtotal]);

  const updateQty = async (listingId: string, quantity: number) => {
    if (quantity < 1) return;
    setBusyId(listingId);
    try {
      await apiFetch("/cart/items", {
        method: "POST",
        idempotent: false,
        body: { listing_id: listingId, quantity },
      });
      await Promise.all([loadCart(), refreshCartCount()]);
    } catch (err) {
      notify(err instanceof ApiError ? err.detail : "Could not update quantity.", "error");
    } finally {
      setBusyId(null);
    }
  };

  const removeItem = async (listingId: string) => {
    setBusyId(listingId);
    try {
      await apiFetch(`/cart/items/${listingId}`, { method: "DELETE", idempotent: false });
      await Promise.all([loadCart(), refreshCartCount()]);
      notify("Item removed from cart.", "info");
    } catch (err) {
      notify(err instanceof ApiError ? err.detail : "Could not remove item.", "error");
    } finally {
      setBusyId(null);
    }
  };

  const handleClearCart = async () => {
    setClearing(true);
    try {
      await apiFetch("/cart", { method: "DELETE", idempotent: false });
      setAppliedPromo(null);
      setPromoCode("");
      await Promise.all([loadCart(), refreshCartCount()]);
      notify("Shopping cart cleared.", "info");
    } catch (err) {
      notify(err instanceof ApiError ? err.detail : "Could not clear cart.", "error");
    } finally {
      setClearing(false);
    }
  };

  const handleDeleteAddress = async (addrId: string) => {
    try {
      await apiFetch(`/customers/addresses/${addrId}`, { method: "DELETE", idempotent: false });
      notify("Address deleted.", "info");
      await loadCart();
    } catch (err) {
      notify(err instanceof ApiError ? err.detail : "Could not delete address.", "error");
    }
  };

  const handleApplyPromo = async () => {
    const clean = sanitizePlainText(promoCode).toUpperCase().trim();
    if (!clean) {
      setPromoError("Enter a promo code first (e.g. WELCOME10).");
      return;
    }
    setValidatingPromo(true);
    setPromoError(null);
    try {
      const res = await apiFetch<PromoValidationResponse>("/promotions/validate", {
        method: "POST",
        idempotent: false,
        body: { code: clean, subtotal: cart.subtotal },
      });
      setAppliedPromo(res);
      setPromoCode(res.code);
      notify(`Promo ${res.code} applied (-$${res.discount_amount.toFixed(2)})!`, "success");
    } catch (err) {
      setAppliedPromo(null);
      setPromoError(err instanceof ApiError ? err.detail : "Promo code could not be applied.");
    } finally {
      setValidatingPromo(false);
    }
  };

  const handleCheckout = async (e: FormEvent) => {
    e.preventDefault();
    if (cart.items.length === 0) return;

    const chosenAddr = addresses.find((a) => a.id === selectedAddrId);
    const activeCode = appliedPromo ? appliedPromo.code : sanitizePlainText(promoCode).toUpperCase().trim();
    setCheckingOut(true);
    try {
      const res = await apiFetch<{ id: string; order_number: string }>("/orders/checkout", {
        method: "POST",
        body: {
          promo_code: activeCode,
          allocation_strategy: strategy,
          shipping_address: chosenAddr
            ? {
                recipient_name: chosenAddr.recipient_name,
                line1: chosenAddr.line1,
                line2: chosenAddr.line2,
                city: chosenAddr.city,
                state: chosenAddr.state,
                postal_code: chosenAddr.postal_code,
                country: chosenAddr.country,
              }
            : {},
        },
      });
      await refreshCartCount();
      notify(`Order ${res.order_number} reserved! Complete payment within 15 minutes.`, "success");
      router.push("/orders");
    } catch (err) {
      notify(err instanceof ApiError ? err.detail : "Checkout failed.", "error");
    } finally {
      setCheckingOut(false);
    }
  };

  const taxRate = storeInfo?.tax_rate ?? 0.08;
  const freeShipThreshold = storeInfo?.free_shipping_threshold ?? 100;
  const flatShipRate = storeInfo?.flat_shipping_rate ?? 9.99;

  const discountAmount = appliedPromo ? appliedPromo.discount_amount : 0;
  const taxable = Math.max(0, cart.subtotal - discountAmount);
  const estTax = Math.round(taxable * taxRate * 100) / 100;
  const estShipping = taxable >= freeShipThreshold || cart.items.length === 0 ? 0 : flatShipRate;
  const estTotal = Math.round((taxable + estTax + estShipping) * 100) / 100;
  const remainingForFreeShip = Math.max(0, Math.round((freeShipThreshold - taxable) * 100) / 100);
  const freeShipPct = Math.min(100, Math.round((taxable / freeShipThreshold) * 100));
  const selectedAddr = addresses.find((a) => a.id === selectedAddrId);

  return (
    <StoreShell
      title="Shopping Cart & Checkout"
      subtitle="Review items, apply promo codes, select shipping details, and lock live warehouse stock."
    >
      {!authLoading && !user ? (
        <EmptyState
          title="Sign in to view your cart"
          description="Your shopping cart and saved shipping addresses require an authenticated session."
          actionLabel="Sign In"
          onAction={() => router.push("/login")}
        />
      ) : loading ? (
        <SkeletonTable rows={4} cols={5} />
      ) : error ? (
        <ErrorState message={error.message} requestId={error.requestId} onRetry={loadCart} />
      ) : cart.items.length === 0 ? (
        <EmptyState
          title="Your cart is empty"
          description="Browse the storefront catalog to add in-stock hardware and workspace gear."
          actionLabel="Browse Products"
          onAction={() => router.push("/")}
        />
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <div className="space-y-4 lg:col-span-2">
            <div className="card-surface p-4">
              <div className="flex items-center justify-between gap-2 text-xs font-medium">
                <span className="inline-flex items-center gap-1.5">
                  <Truck className="h-4 w-4 text-[var(--accent-text)]" aria-hidden="true" />
                  {remainingForFreeShip > 0 ? (
                    <>
                      Add <strong className="text-[var(--text)]">${remainingForFreeShip.toFixed(2)}</strong> more to unlock{" "}
                      <strong className="text-[var(--accent-text)]">FREE shipping</strong>
                    </>
                  ) : (
                    <span className="font-semibold" style={{ color: "var(--ok-text)" }}>
                      You unlocked FREE standard shipping!
                    </span>
                  )}
                </span>
                <span className="font-mono text-[11px] text-[var(--muted)]">{freeShipPct}%</span>
              </div>
              <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[var(--surface-muted)]">
                <div
                  className="h-full rounded-full transition-all"
                  style={{
                    width: `${freeShipPct}%`,
                    backgroundColor: remainingForFreeShip === 0 ? "var(--ok-text)" : "var(--accent-bg)",
                  }}
                />
              </div>
            </div>

            <section aria-label="Cart Items" className="card-surface overflow-hidden p-5">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-base font-bold">
                  Items ({cart.items.reduce((s, it) => s + it.quantity, 0)})
                </h2>
                <button
                  type="button"
                  disabled={clearing}
                  onClick={() => void handleClearCart()}
                  className="touch-target inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-semibold hover:bg-[var(--surface-muted)] disabled:opacity-50"
                  style={{ color: "var(--danger-text)" }}
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  {clearing ? "Clearing..." : "Clear Cart"}
                </button>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-[var(--border)] text-xs uppercase text-[var(--muted)]">
                      <th scope="col" className="py-2.5 pr-4">Item</th>
                      <th scope="col" className="py-2.5 pr-4 text-right">Price</th>
                      <th scope="col" className="py-2.5 pr-4 text-center">Qty</th>
                      <th scope="col" className="py-2.5 pr-4 text-right">Line Total</th>
                      <th scope="col" className="py-2.5 text-right">Remove</th>
                    </tr>
                  </thead>
                  <tbody>
                    {cart.items.map((item) => (
                      <tr key={item.listing_id} className="border-b border-[var(--border)] last:border-none">
                        <td className="py-3 pr-4">
                          <p className="font-semibold">{item.title}</p>
                          <p className="font-mono text-xs text-[var(--muted)]">
                            {item.sku} · {item.cached_available} available
                          </p>
                        </td>
                        <td className="py-3 pr-4 text-right tabular-nums">${item.unit_price.toFixed(2)}</td>
                        <td className="py-3 pr-4 text-center">
                          <div className="inline-flex items-center rounded-lg border border-[var(--border)] bg-[var(--surface)]">
                            <button
                              type="button"
                              aria-label={`Decrease quantity for ${item.title}`}
                              disabled={busyId === item.listing_id || item.quantity <= 1}
                              onClick={() => void updateQty(item.listing_id, item.quantity - 1)}
                              className="touch-target inline-flex items-center justify-center px-2 disabled:opacity-40"
                            >
                              <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                            <span className="w-8 text-center text-sm font-semibold tabular-nums">
                              {item.quantity}
                            </span>
                            <button
                              type="button"
                              aria-label={`Increase quantity for ${item.title}`}
                              disabled={busyId === item.listing_id || item.quantity >= Math.max(1, item.cached_available)}
                              onClick={() => void updateQty(item.listing_id, item.quantity + 1)}
                              className="touch-target inline-flex items-center justify-center px-2 disabled:opacity-40"
                            >
                              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </div>
                        </td>
                        <td className="py-3 pr-4 text-right font-bold tabular-nums">
                          ${item.line_total.toFixed(2)}
                        </td>
                        <td className="py-3 text-right">
                          <button
                            type="button"
                            disabled={busyId === item.listing_id}
                            onClick={() => void removeItem(item.listing_id)}
                            aria-label={`Remove ${item.title}`}
                            className="touch-target inline-flex items-center justify-center rounded-lg border border-[var(--border)] p-2 hover:bg-[var(--surface-muted)]"
                            style={{ color: "var(--danger-text)" }}
                          >
                            <Trash2 className="h-4 w-4" aria-hidden="true" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="mt-4 flex justify-between border-t border-[var(--border)] pt-4 text-sm">
                <Link href="/" className="touch-target inline-flex items-center font-semibold text-[var(--accent-text)] hover:underline">
                  ← Continue Shopping
                </Link>
                <span className="font-bold tabular-nums">Subtotal: ${cart.subtotal.toFixed(2)}</span>
              </div>
            </section>
          </div>

          <section aria-labelledby="checkout-summary-heading" className="card-surface h-fit p-5">
            <h2 id="checkout-summary-heading" className="mb-4 text-base font-bold">
              Order Summary &amp; Checkout
            </h2>

            <form onSubmit={handleCheckout} className="space-y-4">
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label htmlFor="ship-addr" className="text-sm font-medium">
                    Shipping Address
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowAddrModal(true)}
                    className="touch-target inline-flex items-center gap-1 text-xs font-semibold text-[var(--accent-text)] hover:underline"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    Add New
                  </button>
                </div>
                <select
                  id="ship-addr"
                  value={selectedAddrId}
                  onChange={(e) => setSelectedAddrId(e.target.value)}
                  className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
                >
                  {addresses.length === 0 ? (
                    <option value="">No saved address (add one above)</option>
                  ) : (
                    addresses.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.label}: {a.line1}, {a.city}
                      </option>
                    ))
                  )}
                </select>
                {selectedAddr && (
                  <div className="mt-2 flex items-start justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] p-2.5 text-xs text-[var(--muted)]">
                    <div>
                      <p className="font-semibold text-[var(--text)]">{selectedAddr.recipient_name}</p>
                      <p>{selectedAddr.line1}{selectedAddr.line2 ? `, ${selectedAddr.line2}` : ""}</p>
                      <p>{selectedAddr.city}, {selectedAddr.state} {selectedAddr.postal_code}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleDeleteAddress(selectedAddr.id)}
                      aria-label="Delete selected address"
                      className="rounded p-1 hover:bg-[var(--surface)]"
                      style={{ color: "var(--danger-text)" }}
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                )}
              </div>

              <FormField
                id="checkout-promo"
                label="Promo Code"
                hint="Try WELCOME10 (10% off $25+) or SAVE20 ($20 off $150+)."
                error={promoError ?? undefined}
              >
                <div className="flex gap-2">
                  <input
                    id="checkout-promo"
                    value={promoCode}
                    onChange={(e) => {
                      setPromoCode(e.target.value);
                      if (promoError) setPromoError(null);
                    }}
                    placeholder="WELCOME10"
                    className="touch-target flex-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 font-mono text-sm uppercase"
                  />
                  {appliedPromo ? (
                    <button
                      type="button"
                      onClick={() => {
                        setAppliedPromo(null);
                        setPromoCode("");
                        setPromoError(null);
                      }}
                      className="touch-target inline-flex items-center gap-1 rounded-lg border border-[var(--border)] px-3 py-2 text-xs font-semibold"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                      Remove
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={validatingPromo}
                      onClick={() => void handleApplyPromo()}
                      className="touch-target inline-flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] px-3.5 py-2 text-xs font-semibold hover:bg-[var(--surface)]"
                    >
                      <Tag className="h-3.5 w-3.5" aria-hidden="true" />
                      {validatingPromo ? "..." : "Apply"}
                    </button>
                  )}
                </div>
                {appliedPromo && (
                  <p className="mt-1 inline-flex items-center gap-1 text-xs font-semibold" style={{ color: "var(--ok-text)" }}>
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    {appliedPromo.code} applied (-${appliedPromo.discount_amount.toFixed(2)})
                  </p>
                )}
              </FormField>

              <details className="rounded-lg border border-[var(--border)] p-3 text-xs">
                <summary className="cursor-pointer font-semibold text-[var(--muted)]">
                  Advanced Warehouse Allocation ({strategy})
                </summary>
                <div className="mt-2.5">
                  <label htmlFor="checkout-strat" className="mb-1 block text-xs text-[var(--muted)]">
                    Inventory Lot Strategy
                  </label>
                  <select
                    id="checkout-strat"
                    value={strategy}
                    onChange={(e) => setStrategy(e.target.value as "FIFO" | "FEFO" | "LIFO")}
                    className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs"
                  >
                    <option value="FIFO">FIFO (First-In, First-Out)</option>
                    <option value="FEFO">FEFO (First-Expired, First-Out)</option>
                    <option value="LIFO">LIFO (Last-In, First-Out)</option>
                  </select>
                </div>
              </details>

              <div className="space-y-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] p-3.5 text-xs">
                <div className="flex justify-between text-[var(--muted)]">
                  <span>Items Subtotal</span>
                  <span className="font-semibold tabular-nums text-[var(--text)]">${cart.subtotal.toFixed(2)}</span>
                </div>
                {discountAmount > 0 && (
                  <div className="flex justify-between" style={{ color: "var(--ok-text)" }}>
                    <span>Promo Discount ({appliedPromo?.code})</span>
                    <span className="font-semibold tabular-nums">-${discountAmount.toFixed(2)}</span>
                  </div>
                )}
                <div className="flex justify-between text-[var(--muted)]">
                  <span>Estimated Tax ({(taxRate * 100).toFixed(0)}%)</span>
                  <span className="tabular-nums text-[var(--text)]">${estTax.toFixed(2)}</span>
                </div>
                <div className="flex justify-between text-[var(--muted)]">
                  <span>Shipping</span>
                  <span className="tabular-nums text-[var(--text)]">
                    {estShipping === 0 ? "FREE" : `$${estShipping.toFixed(2)}`}
                  </span>
                </div>
                <div className="mt-2 flex justify-between border-t border-[var(--border)] pt-2 text-sm font-bold">
                  <span>Estimated Total</span>
                  <span className="tabular-nums">${estTotal.toFixed(2)}</span>
                </div>
                <p className="mt-2 flex items-center gap-1.5 text-[11px] text-[var(--muted)]">
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[var(--accent-text)]" aria-hidden="true" />
                  Idempotent checkout reserves stock for 15 minutes until payment completes.
                </p>
              </div>

              <button
                type="submit"
                disabled={checkingOut}
                aria-busy={checkingOut}
                className="touch-target w-full rounded-lg px-4 py-2.5 text-sm font-semibold disabled:opacity-60"
                style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
              >
                {checkingOut ? "Reserving Stock..." : `Place Order & Reserve ($${estTotal.toFixed(2)})`}
              </button>
            </form>
          </section>
        </div>
      )}

      {showAddrModal && (
        <AddressModal onClose={() => setShowAddrModal(false)} onSuccess={() => void loadCart()} />
      )}
    </StoreShell>
  );
}
