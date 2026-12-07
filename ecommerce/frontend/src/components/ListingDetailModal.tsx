"use client";

import Image from "next/image";
import { useEffect, useState } from "react";
import { RefreshCw, ShoppingCart, X } from "lucide-react";
import { SafeHtml } from "./SafeHtml";
import { ApiError, apiFetch } from "@/lib/client-api";
import type { AvailabilityResponse, StoreListing } from "@/lib/types";

export function ListingDetailModal({
  listing,
  onClose,
  onAddToCart,
  adding,
}: {
  listing: StoreListing;
  onClose: () => void;
  onAddToCart: (listing: StoreListing, qty: number) => Promise<void>;
  adding: boolean;
}) {
  const [availability, setAvailability] = useState<AvailabilityResponse | null>(null);
  const [checking, setChecking] = useState(false);
  const [checkErr, setCheckErr] = useState<string | null>(null);
  const [qty, setQty] = useState(1);

  const checkLiveStock = async () => {
    setChecking(true);
    setCheckErr(null);
    try {
      const res = await apiFetch<AvailabilityResponse>(`/catalog/${listing.id}/availability`);
      setAvailability(res);
    } catch (err) {
      setCheckErr(err instanceof ApiError ? err.detail : "Live availability check failed.");
    } finally {
      setChecking(false);
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const effectiveAvail = availability ? availability.available : listing.cached_available;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="listing-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
    >
      <div className="card-surface max-h-[90vh] w-full max-w-2xl overflow-y-auto p-6">
        <div className="mb-4 flex items-start justify-between gap-4 border-b border-[var(--border)] pb-3">
          <div>
            <p className="font-mono text-xs text-[var(--muted)]">{listing.sku}</p>
            <h2 id="listing-modal-title" className="text-xl font-bold">
              {listing.title}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close product details"
            className="touch-target inline-flex items-center justify-center rounded-lg p-2"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
          <Image
            src="/images/product-placeholder.webp"
            alt={listing.title}
            width={480}
            height={360}
            sizes="(max-width: 640px) 100vw, 320px"
            className="w-full rounded-xl border border-[var(--border)] object-cover"
          />

          <div className="flex flex-col justify-between space-y-4">
            <div>
              <div className="flex items-baseline gap-2">
                <span className="text-2xl font-bold tabular-nums">${listing.price.toFixed(2)}</span>
                {listing.compare_at_price && listing.compare_at_price > listing.price && (
                  <span className="text-sm text-[var(--muted)] line-through">
                    ${listing.compare_at_price.toFixed(2)}
                  </span>
                )}
              </div>

              <div className="mt-3">
                <span
                  className="inline-flex rounded-full px-2.5 py-0.5 text-xs font-bold"
                  style={{
                    backgroundColor: effectiveAvail > 0 ? "var(--ok-soft)" : "var(--danger-soft)",
                    color: effectiveAvail > 0 ? "var(--ok-text)" : "var(--danger-text)",
                  }}
                >
                  {effectiveAvail > 0 ? `${effectiveAvail} available` : "Out of stock"}
                </span>
              </div>

              {listing.description && (
                <SafeHtml
                  html={listing.description}
                  className="mt-3 text-sm leading-relaxed text-[var(--muted)]"
                />
              )}

              <div className="mt-4">
                <button
                  type="button"
                  disabled={checking}
                  onClick={() => void checkLiveStock()}
                  className="touch-target inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-semibold"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${checking ? "animate-spin" : ""}`} aria-hidden="true" />
                  {checking ? "Checking warehouse..." : "Check Live Warehouse Stock"}
                </button>
                {availability && (
                  <p className="mt-2 font-mono text-xs text-[var(--muted)]">
                    On-hand: {availability.on_hand} | Reserved: {availability.reserved} | Available: {availability.available}
                  </p>
                )}
                {checkErr && (
                  <p role="alert" className="mt-2 text-xs font-medium" style={{ color: "var(--danger-text)" }}>
                    {checkErr}
                  </p>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 pt-2">
              <label htmlFor="detail-qty" className="sr-only">Quantity</label>
              <input
                id="detail-qty"
                type="number"
                min={1}
                max={Math.max(1, effectiveAvail)}
                value={qty}
                onChange={(e) => setQty(Math.max(1, parseInt(e.target.value || "1", 10)))}
                className="touch-target w-20 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-center text-sm"
              />
              <button
                type="button"
                disabled={adding || effectiveAvail <= 0}
                aria-busy={adding}
                onClick={() => void onAddToCart(listing, qty)}
                className="touch-target flex flex-1 items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold disabled:opacity-50"
                style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
              >
                <ShoppingCart className="h-4 w-4" aria-hidden="true" />
                {adding ? "Adding..." : "Add to Cart"}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
