"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import { ArrowLeftRight, CheckCircle2 } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useAuth } from "@/components/AuthContext";
import { EmptyState, ErrorState, FormField, SkeletonTable } from "@/components/StateViews";
import { useToast } from "@/components/ToastContext";
import { ApiError, apiFetch } from "@/lib/client-api";
import { sanitizePlainText } from "@/lib/sanitize";
import type { LocationItem, Product, StockLedgerEntry } from "@/lib/types";
import { FieldErrors, validateTransferFields } from "@/lib/validation";

interface PendingTransfer {
  id: string;
  sku: string;
  quantity: number;
  status: string;
  createdAt: string;
}

export default function TransfersPage() {
  const { user, hasScope } = useAuth();
  const { notify } = useToast();

  const [products, setProducts] = useState<Product[]>([]);
  const [locations, setLocations] = useState<LocationItem[]>([]);
  const [pendingTransfers, setPendingTransfers] = useState<PendingTransfer[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ message: string; requestId?: string } | null>(null);

  // Create transfer form
  const [fromLocId, setFromLocId] = useState("");
  const [toLocId, setToLocId] = useState("");
  const [productId, setProductId] = useState("");
  const [quantity, setQuantity] = useState("5");
  const [tracking, setTracking] = useState("");
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [errors, setErrors] = useState<FieldErrors>({});
  const [submitting, setSubmitting] = useState(false);

  // Complete transfer by UUID
  const [completeId, setCompleteId] = useState("");
  const [completingId, setCompletingId] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError(null);
    try {
      const [prodRes, locRes, ledgerRes] = await Promise.all([
        apiFetch<{ items: Product[] }>("/products?limit=100"),
        apiFetch<{ items: LocationItem[] }>("/locations?limit=100"),
        apiFetch<{ items: StockLedgerEntry[] }>("/stock/ledger?limit=50"),
      ]);
      const prodItems = prodRes.items || [];
      const locItems = locRes.items || [];
      setProducts(prodItems);
      setLocations(locItems);
      setProductId((p) => p || prodItems[0]?.id || "");
      setFromLocId((p) => p || locItems[0]?.id || "");
      setToLocId((p) => p || locItems[1]?.id || locItems[0]?.id || "");

      // Derive in-transit vs completed transfers from immutable ledger entries
      const entries = (ledgerRes.items || []).filter((e) => e.reference_type === "transfer");
      const completedSet = new Set(
        entries.filter((e) => e.movement_type === "transfer_in").map((e) => e.reference_id),
      );
      const outs = entries.filter((e) => e.movement_type === "transfer_out");
      setPendingTransfers(
        outs.map((o) => ({
          id: o.reference_id,
          sku: o.sku,
          quantity: Math.abs(o.quantity_delta),
          status: completedSet.has(o.reference_id) ? "completed" : "in_transit",
          createdAt: o.created_at,
        })),
      );
    } catch (err) {
      setError(
        err instanceof ApiError
          ? { message: err.detail, requestId: err.requestId }
          : { message: "Failed to load transfer context." },
      );
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadAll();
    }, 0);
    return () => clearTimeout(timer);
  }, [loadAll]);

  const handleInitiate = async (e: FormEvent) => {
    e.preventDefault();
    setTouched({ fromLocationId: true, toLocationId: true, productId: true, quantity: true });
    const errs = validateTransferFields({
      fromLocationId: fromLocId,
      toLocationId: toLocId,
      productId,
      quantity,
    });
    setErrors(errs);
    if (Object.keys(errs).length > 0) return;

    setSubmitting(true);
    try {
      const res = await apiFetch<{ id: string; status: string }>("/transfers", {
        method: "POST",
        body: {
          from_location_id: fromLocId,
          to_location_id: toLocId,
          product_id: productId,
          quantity: parseInt(quantity, 10),
          tracking_number: sanitizePlainText(tracking),
        },
      });
      notify(`Transfer ${res.id.slice(0, 8)} initiated (${res.status}).`, "success");
      setTracking("");
      setTouched({});
      await loadAll();
    } catch (err) {
      notify(err instanceof ApiError ? err.detail : "Transfer failed.", "error");
    } finally {
      setSubmitting(false);
    }
  };

  const handleComplete = async (id: string) => {
    const trimmed = id.trim();
    if (!trimmed) return;
    setCompletingId(trimmed);
    try {
      await apiFetch(`/transfers/${encodeURIComponent(trimmed)}/complete`, {
        method: "POST",
        idempotent: false,
      });
      notify("Transfer completed and destination stock updated.", "success");
      setCompleteId("");
      await loadAll();
    } catch (err) {
      notify(err instanceof ApiError ? err.detail : "Could not complete transfer.", "error");
    } finally {
      setCompletingId(null);
    }
  };

  return (
    <AppShell
      title="Inter-Warehouse Transfers"
      subtitle="Move inventory atomically between warehouses, zones, or bins with transit tracking."
    >
      <div className="space-y-6">
        {hasScope("transfers:write") && (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            <section aria-labelledby="init-transfer-heading" className="card-surface p-5 lg:col-span-2">
              <h2 id="init-transfer-heading" className="mb-4 flex items-center gap-2 text-base font-bold">
                <ArrowLeftRight className="h-4 w-4 text-[var(--accent-text)]" aria-hidden="true" />
                Initiate Transfer
              </h2>
              <form onSubmit={handleInitiate} noValidate className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <FormField id="tr-from" label="Source Location" required error={touched.fromLocationId ? errors.fromLocationId : undefined}>
                  <select
                    id="tr-from"
                    value={fromLocId}
                    onChange={(e) => setFromLocId(e.target.value)}
                    className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
                  >
                    {locations.map((l) => (
                      <option key={l.id} value={l.id}>{l.code} — {l.name}</option>
                    ))}
                  </select>
                </FormField>

                <FormField id="tr-to" label="Destination Location" required error={touched.toLocationId ? errors.toLocationId : undefined}>
                  <select
                    id="tr-to"
                    value={toLocId}
                    onChange={(e) => {
                      setToLocId(e.target.value);
                      if (touched.toLocationId) {
                        setErrors(validateTransferFields({ fromLocationId: fromLocId, toLocationId: e.target.value, productId, quantity }));
                      }
                    }}
                    onBlur={() => {
                      setTouched((t) => ({ ...t, toLocationId: true }));
                      setErrors(validateTransferFields({ fromLocationId: fromLocId, toLocationId: toLocId, productId, quantity }));
                    }}
                    className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
                  >
                    {locations.map((l) => (
                      <option key={l.id} value={l.id}>{l.code} — {l.name}</option>
                    ))}
                  </select>
                </FormField>

                <FormField id="tr-prod" label="Product" required>
                  <select
                    id="tr-prod"
                    value={productId}
                    onChange={(e) => setProductId(e.target.value)}
                    className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
                  >
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>
                    ))}
                  </select>
                </FormField>

                <div className="grid grid-cols-2 gap-3">
                  <FormField id="tr-qty" label="Quantity" required error={touched.quantity ? errors.quantity : undefined}>
                    <input
                      id="tr-qty"
                      type="number"
                      min="1"
                      value={quantity}
                      onChange={(e) => setQuantity(e.target.value)}
                      className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
                    />
                  </FormField>
                  <FormField id="tr-track" label="Tracking #">
                    <input
                      id="tr-track"
                      value={tracking}
                      onChange={(e) => setTracking(e.target.value)}
                      placeholder="TRK-1001"
                      className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
                    />
                  </FormField>
                </div>

                <div className="sm:col-span-2">
                  <button
                    type="submit"
                    disabled={submitting}
                    aria-busy={submitting}
                    className="touch-target rounded-lg px-5 py-2.5 text-sm font-semibold disabled:opacity-60"
                    style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
                  >
                    {submitting ? "Initiating..." : "Initiate Transfer"}
                  </button>
                </div>
              </form>
            </section>

            <section aria-labelledby="complete-transfer-heading" className="card-surface p-5">
              <h2 id="complete-transfer-heading" className="mb-4 flex items-center gap-2 text-base font-bold">
                <CheckCircle2 className="h-4 w-4 text-[var(--accent-text)]" aria-hidden="true" />
                Complete by Transfer ID
              </h2>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleComplete(completeId);
                }}
                className="space-y-4"
              >
                <FormField id="tr-complete-id" label="Transfer UUID" hint="Paste an in-transit transfer UUID or click Complete below.">
                  <input
                    id="tr-complete-id"
                    value={completeId}
                    onChange={(e) => setCompleteId(e.target.value)}
                    placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
                    className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 font-mono text-xs"
                  />
                </FormField>
                <button
                  type="submit"
                  disabled={!completeId.trim() || completingId === completeId.trim()}
                  className="touch-target w-full rounded-lg px-4 py-2 text-sm font-semibold disabled:opacity-50"
                  style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
                >
                  Complete Transfer
                </button>
              </form>
            </section>
          </div>
        )}

        {loading ? (
          <SkeletonTable rows={4} cols={5} />
        ) : error ? (
          <ErrorState message={error.message} requestId={error.requestId} onRetry={loadAll} />
        ) : pendingTransfers.length === 0 ? (
          <EmptyState title="No transfer movements recorded" description="Initiate a transfer above to move stock between locations." />
        ) : (
          <section aria-label="Recent Transfers" className="card-surface overflow-hidden p-5">
            <h2 className="mb-3 text-base font-bold">Recent Transfer Ledger Activity</h2>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-[var(--border)] text-xs uppercase text-[var(--muted)]">
                    <th scope="col" className="py-2.5 pr-4">Transfer ID</th>
                    <th scope="col" className="py-2.5 pr-4">SKU</th>
                    <th scope="col" className="py-2.5 pr-4 text-right">Qty</th>
                    <th scope="col" className="py-2.5 pr-4">Status</th>
                    <th scope="col" className="py-2.5 pr-4">Initiated</th>
                    {hasScope("transfers:write") && <th scope="col" className="py-2.5 text-right">Action</th>}
                  </tr>
                </thead>
                <tbody>
                  {pendingTransfers.map((tr) => (
                    <tr key={tr.id} className="border-b border-[var(--border)] last:border-none">
                      <td className="py-3 pr-4 font-mono text-xs">{tr.id}</td>
                      <td className="py-3 pr-4 font-mono text-xs">{tr.sku}</td>
                      <td className="py-3 pr-4 text-right tabular-nums">{tr.quantity}</td>
                      <td className="py-3 pr-4">
                        <span
                          className="inline-flex rounded-full px-2.5 py-0.5 text-xs font-bold uppercase"
                          style={{
                            backgroundColor: tr.status === "completed" ? "var(--ok-soft)" : "var(--warn-soft)",
                            color: tr.status === "completed" ? "var(--ok-text)" : "var(--warn-text)",
                          }}
                        >
                          {tr.status.replace("_", " ")}
                        </span>
                      </td>
                      <td className="py-3 pr-4 text-xs text-[var(--muted)]">
                        {new Date(tr.createdAt).toLocaleString()}
                      </td>
                      {hasScope("transfers:write") && (
                        <td className="py-3 text-right">
                          {tr.status === "in_transit" ? (
                            <button
                              type="button"
                              disabled={completingId === tr.id}
                              onClick={() => void handleComplete(tr.id)}
                              className="touch-target rounded-lg px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
                              style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
                            >
                              {completingId === tr.id ? "Completing..." : "Complete"}
                            </button>
                          ) : (
                            <span className="text-xs text-[var(--muted)]">Done</span>
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </div>
    </AppShell>
  );
}
