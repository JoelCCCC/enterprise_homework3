"use client";

import Image from "next/image";
import { useEffect, useState } from "react";
import { Minus, Plus, RefreshCw, ShoppingCart, Warehouse, X } from "lucide-react";
import { resolveListingImage } from "./CatalogBrowser";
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
  const savings =
    listing.compare_at_price && listing.compare_at_price > listing.price
      ? listing.compare_at_price - listing.price
      : 0;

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
            <div className="flex items-center gap-2 text-xs text-[var(--muted)]">
              <span className="font-mono">{listing.sku}</span>
              <span>·</span>
              <span className="capitalize">{listing.category}</span>
            </div>
            <h2 id="listing-modal-title" className="mt-0.5 text-xl font-bold">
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
            src={resolveListingImage(listing.image_url)}
            alt={listing.title}
            width={480}
            height={360}
            sizes="(max-width: 640px) 100vw, 320px"
            className="w-full rounded-xl border border-[var(--border)] object-cover"
          />

          <div className="flex flex-col justify-between space-y-4">
            <div>
              <div className="flex flex-wrap items-baseline gap-2">
                <span className="text-2xl font-bold tabular-nums">${listing.price.toFixed(2)}</span>
                {listing.compare_at_price && listing.compare_at_price > listing.price && (
                  <>
                    <span className="text-sm text-[var(--muted)] line-through tabular-nums">
                      ${listing.compare_at_price.toFixed(2)}
                    </span>
                    <span
                      className="rounded-full px-2 py-0.5 text-[11px] font-bold"
                      style={{ backgroundColor: "var(--ok-soft)", color: "var(--ok-text)" }}
                    >
                      Save ${savings.toFixed(2)}
                    </span>
                  </>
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
                  {effectiveAvail > 0 ? `${effectiveAvail} available to ship` : "Currently out of stock"}
                </span>
              </div>

              {listing.description && (
                <SafeHtml
                  html={listing.description}
                  className="mt-3 text-sm leading-relaxed text-[var(--muted)]"
                />
              )}

              <div className="mt-4 rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] p-3">
                <button
                  type="button"
                  disabled={checking}
                  onClick={() => void checkLiveStock()}
                  className="touch-target inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-semibold"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${checking ? "animate-spin" : ""}`} aria-hidden="true" />
                  {checking ? "Querying Warehouse..." : "Check Live Warehouse Stock"}
                </button>
                {availability && (
                  <div className="mt-2.5 space-y-1.5 text-xs">
                    <p className="font-mono text-[var(--text)]">
                      On-hand: <strong>{availability.on_hand}</strong> · Reserved: <strong>{availability.reserved}</strong> · Available: <strong>{availability.available}</strong>
                    </p>
                    {availability.locations && availability.locations.length > 0 && (
                      <ul className="space-y-1 pt-1 text-[11px] text-[var(--muted)]">
                        {availability.locations.map((loc) => (
                          <li key={loc.location_id} className="flex items-center justify-between">
                            <span className="inline-flex items-center gap-1">
                              <Warehouse className="h-3 w-3" aria-hidden="true" />
                              {loc.location_name} ({loc.location_code})
                            </span>
                            <span className="font-mono font-semibold text-[var(--text)]">{loc.available} avail</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
                {checkErr && (
                  <p role="alert" className="mt-2 text-xs font-medium" style={{ color: "var(--danger-text)" }}>
                    {checkErr}
                  </p>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 pt-2">
              <div className="inline-flex items-center rounded-lg border border-[var(--border)] bg-[var(--surface)]">
                <button
                  type="button"
                  aria-label="Decrease quantity"
                  disabled={qty <= 1}
                  onClick={() => setQty((q) => Math.max(1, q - 1))}
                  className="touch-target inline-flex items-center justify-center px-2.5 disabled:opacity-40"
                >
                  <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <span className="w-8 text-center text-sm font-semibold tabular-nums">{qty}</span>
                <button
                  type="button"
                  aria-label="Increase quantity"
                  disabled={qty >= Math.max(1, effectiveAvail)}
                  onClick={() => setQty((q) => Math.min(Math.max(1, effectiveAvail), q + 1))}
                  className="touch-target inline-flex items-center justify-center px-2.5 disabled:opacity-40"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
              <button
                type="button"
                disabled={adding || effectiveAvail <= 0}
                aria-busy={adding}
                onClick={async () => {
                  await onAddToCart(listing, qty);
                  onClose();
                }}
                className="touch-target flex flex-1 items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold disabled:opacity-50"
                style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
              >
                <ShoppingCart className="h-4 w-4" aria-hidden="true" />
                {adding ? "Adding..." : `Add to Cart · $${(listing.price * qty).toFixed(2)}`}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
