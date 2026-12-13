"use client";

import dynamic from "next/dynamic";
import { FormEvent, useCallback, useEffect, useState } from "react";
import { Layers, Search, SlidersHorizontal } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useAuth } from "@/components/AuthContext";
import { EmptyState, ErrorState, FormField, SkeletonTable } from "@/components/StateViews";
import { useToast } from "@/components/ToastContext";
import { ApiError, apiFetch } from "@/lib/client-api";
import type { LocationItem, Product, StockLevel } from "@/lib/types";
import { FieldErrors, validateAdjustFields } from "@/lib/validation";

const BulkAdjustModal = dynamic(
  () => import("@/components/BulkAdjustModal").then((m) => m.BulkAdjustModal),
  { ssr: false },
);

export default function StockPage() {
  const { user, hasScope } = useAuth();
  const { notify } = useToast();

  const [stock, setStock] = useState<StockLevel[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [locations, setLocations] = useState<LocationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ message: string; requestId?: string } | null>(null);

  // Filters
  const [skuFilter, setSkuFilter] = useState("");
  const [barcodeFilter, setBarcodeFilter] = useState("");
  const [lowOnly, setLowOnly] = useState(false);

  // Quick adjust form
  const [productId, setProductId] = useState("");
  const [locationId, setLocationId] = useState("");
  const [quantityDelta, setQuantityDelta] = useState("5");
  const [reasonCode, setReasonCode] = useState("CYCLE_COUNT");
  const [adjTouched, setAdjTouched] = useState<Record<string, boolean>>({});
  const [adjErrors, setAdjErrors] = useState<FieldErrors>({});
  const [adjSubmitting, setAdjSubmitting] = useState(false);
  const [showBulkModal, setShowBulkModal] = useState(false);

  const loadData = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (skuFilter.trim()) qs.set("sku", skuFilter.trim());
      if (barcodeFilter.trim()) qs.set("barcode", barcodeFilter.trim());
      if (lowOnly) qs.set("low_stock", "true");

      const [stockRes, prodRes, locRes] = await Promise.all([
        apiFetch<{ items: StockLevel[] }>(`/stock?${qs.toString()}`),
        apiFetch<{ items: Product[] }>("/products?limit=100"),
        apiFetch<{ items: LocationItem[] }>("/locations?limit=100"),
      ]);
      setStock(stockRes.items || []);
      const prodItems = prodRes.items || [];
      const locItems = locRes.items || [];
      setProducts(prodItems);
      setLocations(locItems);
      setProductId((prev) => prev || prodItems[0]?.id || "");
      setLocationId((prev) => prev || locItems[0]?.id || "");
    } catch (err) {
      setError(
        err instanceof ApiError
          ? { message: err.detail, requestId: err.requestId }
          : { message: "Failed to load stock levels." },
      );
    } finally {
      setLoading(false);
    }
  }, [user, skuFilter, barcodeFilter, lowOnly]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadData();
    }, 0);
    return () => clearTimeout(timer);
  }, [loadData]);

  const validateAdjust = (overrides?: Partial<{ productId: string; locationId: string; quantityDelta: string; reasonCode: string }>) => {
    const errs = validateAdjustFields({
      productId: overrides?.productId ?? productId,
      locationId: overrides?.locationId ?? locationId,
      quantityDelta: overrides?.quantityDelta ?? quantityDelta,
      reasonCode: overrides?.reasonCode ?? reasonCode,
    });
    setAdjErrors(errs);
    return errs;
  };

  const handleAdjust = async (e: FormEvent) => {
    e.preventDefault();
    setAdjTouched({ productId: true, locationId: true, quantityDelta: true, reasonCode: true });
    const errs = validateAdjust();
    if (Object.keys(errs).length > 0) return;

    setAdjSubmitting(true);
    try {
      await apiFetch("/stock/adjust", {
        method: "POST",
        body: {
          product_id: productId,
          location_id: locationId,
          quantity_delta: parseInt(quantityDelta, 10),
          reason_code: reasonCode.trim(),
        },
      });
      notify("Stock level adjusted atomically.", "success");
      await loadData();
    } catch (err) {
      notify(err instanceof ApiError ? err.detail : "Adjustment failed.", "error");
    } finally {
      setAdjSubmitting(false);
    }
  };

  return (
    <AppShell
      title="Stock Levels & Adjustments"
      subtitle="Inspect real-time on-hand, reserved, and available inventory across locations."
    >
      <div className="space-y-6">
        <section aria-label="Filter Stock Levels" className="card-surface p-5">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void loadData();
            }}
            className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4 lg:items-end"
          >
            <FormField id="filter-sku" label="Filter by SKU">
              <input
                id="filter-sku"
                value={skuFilter}
                onChange={(e) => setSkuFilter(e.target.value)}
                placeholder="e.g. SKU-KB-001"
                className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
              />
            </FormField>

            <FormField id="filter-barcode" label="Scan / Barcode">
              <input
                id="filter-barcode"
                value={barcodeFilter}
                onChange={(e) => setBarcodeFilter(e.target.value)}
                placeholder="e.g. 890100100001"
                className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
              />
            </FormField>

            <label className="touch-target flex cursor-pointer items-center gap-2.5 rounded-lg border border-[var(--border)] px-3.5 py-2 text-sm font-medium">
              <input
                type="checkbox"
                checked={lowOnly}
                onChange={(e) => setLowOnly(e.target.checked)}
                className="h-5 w-5 accent-[var(--accent-bg)]"
              />
              <span>Low stock only</span>
            </label>

            <div className="flex flex-wrap gap-2">
              <button
                type="submit"
                className="touch-target inline-flex flex-1 items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold"
                style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
              >
                <Search className="h-4 w-4" aria-hidden="true" />
                Search
              </button>
              {hasScope("stock:adjust") && (
                <button
                  type="button"
                  onClick={() => setShowBulkModal(true)}
                  className="touch-target inline-flex items-center justify-center gap-2 rounded-lg border border-[var(--border)] px-3.5 py-2 text-sm font-semibold"
                >
                  <Layers className="h-4 w-4" aria-hidden="true" />
                  Bulk
                </button>
              )}
            </div>
          </form>
        </section>

        {hasScope("stock:adjust") && (
          <section aria-labelledby="quick-adjust-heading" className="card-surface p-5">
            <div className="mb-4 flex items-center gap-2">
              <SlidersHorizontal className="h-4 w-4 text-[var(--accent-text)]" aria-hidden="true" />
              <h2 id="quick-adjust-heading" className="text-base font-bold">
                Atomic Stock Adjustment
              </h2>
            </div>

            <form
              onSubmit={handleAdjust}
              noValidate
              className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5 lg:items-start"
            >
              <FormField
                id="adj-product"
                label="Product"
                required
                error={adjTouched.productId ? adjErrors.productId : undefined}
              >
                <select
                  id="adj-product"
                  value={productId}
                  onChange={(e) => {
                    setProductId(e.target.value);
                    if (adjTouched.productId) validateAdjust({ productId: e.target.value });
                  }}
                  onBlur={() => {
                    setAdjTouched((t) => ({ ...t, productId: true }));
                    validateAdjust();
                  }}
                  aria-invalid={Boolean(adjTouched.productId && adjErrors.productId)}
                  className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
                >
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.sku} — {p.name}
                    </option>
                  ))}
                </select>
              </FormField>

              <FormField
                id="adj-location"
                label="Location"
                required
                error={adjTouched.locationId ? adjErrors.locationId : undefined}
              >
                <select
                  id="adj-location"
                  value={locationId}
                  onChange={(e) => {
                    setLocationId(e.target.value);
                    if (adjTouched.locationId) validateAdjust({ locationId: e.target.value });
                  }}
                  onBlur={() => {
                    setAdjTouched((t) => ({ ...t, locationId: true }));
                    validateAdjust();
                  }}
                  aria-invalid={Boolean(adjTouched.locationId && adjErrors.locationId)}
                  className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
                >
                  {locations.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.code} ({l.level})
                    </option>
                  ))}
                </select>
              </FormField>

              <FormField
                id="adj-delta"
                label="Delta (+/-)"
                required
                error={adjTouched.quantityDelta ? adjErrors.quantityDelta : undefined}
              >
                <input
                  id="adj-delta"
                  type="number"
                  value={quantityDelta}
                  onChange={(e) => {
                    setQuantityDelta(e.target.value);
                    if (adjTouched.quantityDelta) validateAdjust({ quantityDelta: e.target.value });
                  }}
                  onBlur={() => {
                    setAdjTouched((t) => ({ ...t, quantityDelta: true }));
                    validateAdjust();
                  }}
                  aria-invalid={Boolean(adjTouched.quantityDelta && adjErrors.quantityDelta)}
                  aria-describedby={
                    adjTouched.quantityDelta && adjErrors.quantityDelta ? "adj-delta-error" : undefined
                  }
                  className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
                />
              </FormField>

              <FormField
                id="adj-reason"
                label="Reason Code"
                required
                error={adjTouched.reasonCode ? adjErrors.reasonCode : undefined}
              >
                <input
                  id="adj-reason"
                  value={reasonCode}
                  onChange={(e) => {
                    setReasonCode(e.target.value);
                    if (adjTouched.reasonCode) validateAdjust({ reasonCode: e.target.value });
                  }}
                  onBlur={() => {
                    setAdjTouched((t) => ({ ...t, reasonCode: true }));
                    validateAdjust();
                  }}
                  aria-invalid={Boolean(adjTouched.reasonCode && adjErrors.reasonCode)}
                  aria-describedby={
                    adjTouched.reasonCode && adjErrors.reasonCode ? "adj-reason-error" : undefined
                  }
                  className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
                />
              </FormField>

              <div className="lg:pt-6">
                <button
                  type="submit"
                  disabled={adjSubmitting}
                  aria-busy={adjSubmitting}
                  className="touch-target w-full rounded-lg px-4 py-2 text-sm font-semibold disabled:opacity-60"
                  style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
                >
                  {adjSubmitting ? "Applying..." : "Apply Adjustment"}
                </button>
              </div>
            </form>
          </section>
        )}

        {loading ? (
          <SkeletonTable rows={6} cols={7} />
        ) : error ? (
          <ErrorState message={error.message} requestId={error.requestId} onRetry={loadData} />
        ) : stock.length === 0 ? (
          <EmptyState
            title="No stock levels matched"
            description="Adjust your SKU, barcode, or low-stock filter criteria to view warehouse balances."
            actionLabel="Clear Filters"
            onAction={() => {
              setSkuFilter("");
              setBarcodeFilter("");
              setLowOnly(false);
            }}
          />
        ) : (
          <section aria-label="Stock Levels Table" className="card-surface overflow-hidden p-5">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-[var(--border)] text-xs uppercase text-[var(--muted)]">
                    <th scope="col" className="py-2.5 pr-4">SKU</th>
                    <th scope="col" className="py-2.5 pr-4">Product</th>
                    <th scope="col" className="py-2.5 pr-4">Location</th>
                    <th scope="col" className="py-2.5 pr-4 text-right">On-Hand</th>
                    <th scope="col" className="py-2.5 pr-4 text-right">Reserved</th>
                    <th scope="col" className="py-2.5 pr-4 text-right">Available</th>
                    <th scope="col" className="py-2.5">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {stock.map((s) => {
                    const isLow = s.available <= s.reorder_point;
                    return (
                      <tr key={s.id} className="border-b border-[var(--border)] last:border-none">
                        <td className="py-3 pr-4 font-mono text-xs">{s.sku}</td>
                        <td className="py-3 pr-4 font-medium">{s.product_name}</td>
                        <td className="py-3 pr-4 text-xs text-[var(--muted)]">
                          <span className="font-mono">{s.location_code}</span> ({s.location_level})
                        </td>
                        <td className="py-3 pr-4 text-right tabular-nums">{s.on_hand}</td>
                        <td className="py-3 pr-4 text-right tabular-nums text-[var(--muted)]">{s.reserved}</td>
                        <td className="py-3 pr-4 text-right font-bold tabular-nums">{s.available}</td>
                        <td className="py-3">
                          <span
                            className="inline-flex rounded-full px-2.5 py-0.5 text-xs font-bold"
                            style={{
                              backgroundColor: isLow ? "var(--warn-soft)" : "var(--ok-soft)",
                              color: isLow ? "var(--warn-text)" : "var(--ok-text)",
                            }}
                          >
                            {isLow ? "LOW STOCK" : "HEALTHY"}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </div>

      {showBulkModal && (
        <BulkAdjustModal
          products={products}
          locations={locations}
          onClose={() => setShowBulkModal(false)}
          onSuccess={() => void loadData()}
        />
      )}
    </AppShell>
  );
}
