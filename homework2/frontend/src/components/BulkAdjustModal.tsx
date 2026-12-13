"use client";

import { FormEvent, useState } from "react";
import { Plus, Trash2, X } from "lucide-react";
import { FormField } from "./StateViews";
import { useToast } from "./ToastContext";
import { ApiError, apiFetch } from "@/lib/client-api";
import type { LocationItem, Product } from "@/lib/types";
import { validateAdjustFields } from "@/lib/validation";

interface BulkRow {
  productId: string;
  locationId: string;
  quantityDelta: string;
  reasonCode: string;
}

export function BulkAdjustModal({
  products,
  locations,
  onClose,
  onSuccess,
}: {
  products: Product[];
  locations: LocationItem[];
  onClose: () => void;
  onSuccess: () => void;
}) {
  const { notify } = useToast();
  const [rows, setRows] = useState<BulkRow[]>([
    {
      productId: products[0]?.id || "",
      locationId: locations[0]?.id || "",
      quantityDelta: "5",
      reasonCode: "BULK_RECONCILE",
    },
  ]);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const addRow = () => {
    setRows((prev) => [
      ...prev,
      {
        productId: products[0]?.id || "",
        locationId: locations[0]?.id || "",
        quantityDelta: "1",
        reasonCode: "BULK_RECONCILE",
      },
    ]);
  };

  const removeRow = (index: number) => {
    setRows((prev) => prev.filter((_, i) => i !== index));
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    for (let i = 0; i < rows.length; i++) {
      const errs = validateAdjustFields(rows[i]);
      const firstErr = Object.values(errs)[0];
      if (firstErr) {
        setError(`Row ${i + 1}: ${firstErr}`);
        return;
      }
    }

    setSubmitting(true);
    try {
      await apiFetch("/stock/bulk-adjust", {
        method: "POST",
        body: {
          adjustments: rows.map((r) => ({
            product_id: r.productId,
            location_id: r.locationId,
            quantity_delta: parseInt(r.quantityDelta, 10),
            reason_code: r.reasonCode.trim(),
          })),
        },
      });
      notify(`Applied ${rows.length} bulk stock adjustment(s).`, "success");
      onSuccess();
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Bulk adjustment failed.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="bulk-adjust-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
    >
      <div className="card-surface max-h-[90vh] w-full max-w-3xl overflow-y-auto p-6">
        <div className="mb-4 flex items-center justify-between border-b border-[var(--border)] pb-3">
          <h2 id="bulk-adjust-title" className="text-lg font-bold">
            Bulk Stock Adjustment
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="touch-target inline-flex items-center justify-center rounded-lg p-2"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {error && (
          <div
            role="alert"
            className="mb-4 rounded-lg border p-3 text-sm"
            style={{
              backgroundColor: "var(--danger-soft)",
              borderColor: "var(--danger-bg)",
              color: "var(--danger-text)",
            }}
          >
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {rows.map((row, idx) => (
            <div
              key={idx}
              className="grid grid-cols-1 gap-3 rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] p-3 sm:grid-cols-12 sm:items-end"
            >
              <div className="sm:col-span-4">
                <FormField id={`bulk-prod-${idx}`} label="Product">
                  <select
                    id={`bulk-prod-${idx}`}
                    value={row.productId}
                    onChange={(e) =>
                      setRows((prev) =>
                        prev.map((r, i) => (i === idx ? { ...r, productId: e.target.value } : r)),
                      )
                    }
                    className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
                  >
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.sku} — {p.name}
                      </option>
                    ))}
                  </select>
                </FormField>
              </div>
              <div className="sm:col-span-3">
                <FormField id={`bulk-loc-${idx}`} label="Location">
                  <select
                    id={`bulk-loc-${idx}`}
                    value={row.locationId}
                    onChange={(e) =>
                      setRows((prev) =>
                        prev.map((r, i) => (i === idx ? { ...r, locationId: e.target.value } : r)),
                      )
                    }
                    className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
                  >
                    {locations.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.code}
                      </option>
                    ))}
                  </select>
                </FormField>
              </div>
              <div className="sm:col-span-2">
                <FormField id={`bulk-delta-${idx}`} label="Delta">
                  <input
                    id={`bulk-delta-${idx}`}
                    type="number"
                    value={row.quantityDelta}
                    onChange={(e) =>
                      setRows((prev) =>
                        prev.map((r, i) => (i === idx ? { ...r, quantityDelta: e.target.value } : r)),
                      )
                    }
                    className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
                  />
                </FormField>
              </div>
              <div className="sm:col-span-2">
                <FormField id={`bulk-reason-${idx}`} label="Reason">
                  <input
                    id={`bulk-reason-${idx}`}
                    value={row.reasonCode}
                    onChange={(e) =>
                      setRows((prev) =>
                        prev.map((r, i) => (i === idx ? { ...r, reasonCode: e.target.value } : r)),
                      )
                    }
                    className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
                  />
                </FormField>
              </div>
              <div className="flex justify-end sm:col-span-1">
                <button
                  type="button"
                  disabled={rows.length === 1}
                  onClick={() => removeRow(idx)}
                  aria-label={`Remove row ${idx + 1}`}
                  className="touch-target inline-flex items-center justify-center rounded-lg border border-[var(--border)] p-2 disabled:opacity-40"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>
          ))}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <button
              type="button"
              onClick={addRow}
              className="touch-target inline-flex items-center gap-2 rounded-lg border border-[var(--border)] px-4 py-2 text-sm font-semibold"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add Row
            </button>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={onClose}
                className="touch-target rounded-lg border border-[var(--border)] px-4 py-2 text-sm font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                aria-busy={submitting}
                className="touch-target rounded-lg px-4 py-2 text-sm font-semibold disabled:opacity-60"
                style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
              >
                {submitting ? "Applying..." : "Apply Bulk Adjustment"}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
