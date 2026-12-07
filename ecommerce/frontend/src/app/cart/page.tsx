"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FormEvent, useCallback, useEffect, useState } from "react";
import { Plus, ShieldCheck, Trash2 } from "lucide-react";
import { useAuth } from "@/components/AuthContext";
import { EmptyState, ErrorState, FormField, SkeletonTable } from "@/components/StateViews";
import { StoreShell } from "@/components/StoreShell";
import { useToast } from "@/components/ToastContext";
import { ApiError, apiFetch } from "@/lib/client-api";
import { sanitizePlainText } from "@/lib/sanitize";
import type { CartResponse, CustomerAddress } from "@/lib/types";

const AddressModal = dynamic(
  () => import("@/components/AddressModal").then((m) => m.AddressModal),
  { ssr: false },
);

export default function CartPage() {
  const router = useRouter();
  const { user, loading: authLoading, refreshCartCount } = useAuth();
  const { notify } = useToast();

  const [cart, setCart] = useState<CartResponse>({ items: [], subtotal: 0 });
  const [addresses, setAddresses] = useState<CustomerAddress[]>([]);
  const [selectedAddrId, setSelectedAddrId] = useState("");
  const [promoCode, setPromoCode] = useState("");
  const [strategy, setStrategy] = useState<"FIFO" | "FEFO" | "LIFO">("FIFO");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ message: string; requestId?: string } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [checkingOut, setCheckingOut] = useState(false);
  const [showAddrModal, setShowAddrModal] = useState(false);

  const loadCart = useCallback(async () => {
    if (!user) {
      setLoading(false);
      return;
    }
    setError(null);
    try {
      const [cartRes, addrRes] = await Promise.all([
        apiFetch<CartResponse>("/cart"),
        apiFetch<{ items: CustomerAddress[] }>("/customers/addresses"),
      ]);
      setCart(cartRes);
      const addrs = addrRes.items || [];
      setAddresses(addrs);
      setSelectedAddrId((prev) => prev || addrs[0]?.id || "");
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

  const handleCheckout = async (e: FormEvent) => {
    e.preventDefault();
    if (cart.items.length === 0) return;

    const chosenAddr = addresses.find((a) => a.id === selectedAddrId);
    setCheckingOut(true);
    try {
      const res = await apiFetch<{ id: string; order_number: string }>("/orders/checkout", {
        method: "POST",
        body: {
          promo_code: sanitizePlainText(promoCode).toUpperCase(),
          allocation_strategy: strategy,
          shipping_address: chosenAddr
            ? {
                recipient_name: chosenAddr.recipient_name,
                line1: chosenAddr.line1,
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

  return (
    <StoreShell
      title="Shopping Cart & Checkout"
      subtitle="Verify quantities, apply promo codes, and reserve stock atomically in the warehouse."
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
          description="Browse the storefront catalog to add in-stock hardware and accessories."
          actionLabel="Browse Products"
          onAction={() => router.push("/")}
        />
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <section aria-label="Cart Items" className="card-surface overflow-hidden p-5 lg:col-span-2">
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
                        <input
                          aria-label={`Quantity for ${item.title}`}
                          type="number"
                          min={1}
                          max={Math.max(1, item.cached_available)}
                          disabled={busyId === item.listing_id}
                          value={item.quantity}
                          onChange={(e) => {
                            const val = parseInt(e.target.value, 10);
                            if (val >= 1) void updateQty(item.listing_id, val);
                          }}
                          className="touch-target w-20 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-center text-sm"
                        />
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
                          className="touch-target inline-flex items-center justify-center rounded-lg border border-[var(--border)] p-2"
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
                Continue Shopping
              </Link>
              <span className="font-bold tabular-nums">Subtotal: ${cart.subtotal.toFixed(2)}</span>
            </div>
          </section>

          <section aria-labelledby="checkout-summary-heading" className="card-surface p-5">
            <h2 id="checkout-summary-heading" className="mb-4 text-base font-bold">
              Checkout &amp; Reservation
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
                    <option value="">Default Pickup / No saved address</option>
                  ) : (
                    addresses.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.label}: {a.line1}, {a.city}
                      </option>
                    ))
                  )}
                </select>
              </div>

              <FormField id="checkout-promo" label="Promo Code" hint="Try WELCOME10 for 10% off $25+.">
                <input
                  id="checkout-promo"
                  value={promoCode}
                  onChange={(e) => setPromoCode(e.target.value)}
                  placeholder="WELCOME10"
                  className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 font-mono text-sm uppercase"
                />
              </FormField>

              <FormField id="checkout-strat" label="Inventory Allocation Strategy">
                <select
                  id="checkout-strat"
                  value={strategy}
                  onChange={(e) => setStrategy(e.target.value as "FIFO" | "FEFO" | "LIFO")}
                  className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
                >
                  <option value="FIFO">FIFO (First-In, First-Out)</option>
                  <option value="FEFO">FEFO (First-Expired, First-Out)</option>
                  <option value="LIFO">LIFO (Last-In, First-Out)</option>
                </select>
              </FormField>

              <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] p-3 text-xs text-[var(--muted)]">
                <div className="flex justify-between">
                  <span>Items Subtotal</span>
                  <span className="font-semibold text-[var(--text)]">${cart.subtotal.toFixed(2)}</span>
                </div>
                <div className="mt-1 flex justify-between">
                  <span>Shipping (Free $100+)</span>
                  <span>{cart.subtotal >= 100 ? "$0.00" : "$9.99"}</span>
                </div>
                <p className="mt-2 flex items-center gap-1.5 text-[11px]">
                  <ShieldCheck className="h-3.5 w-3.5 text-[var(--accent-text)]" aria-hidden="true" />
                  Protected by idempotent stock soft-lock (15 min TTL).
                </p>
              </div>

              <button
                type="submit"
                disabled={checkingOut}
                aria-busy={checkingOut}
                className="touch-target w-full rounded-lg px-4 py-2.5 text-sm font-semibold disabled:opacity-60"
                style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
              >
                {checkingOut ? "Reserving Stock..." : "Reserve & Proceed to Payment"}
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
