"use client";

import { FormEvent, useState } from "react";
import { PackageCheck, X } from "lucide-react";
import { FormField } from "./StateViews";
import { useToast } from "./ToastContext";
import { ApiError, apiFetch } from "@/lib/client-api";
import type { PurchaseOrder } from "@/lib/types";
import { validateOptionalDate } from "@/lib/validation";

export function ReceivePoModal({
  po,
  onClose,
  onSuccess,
}: {
  po: PurchaseOrder;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const { notify } = useToast();
  const firstItem = Array.isArray(po.items) ? po.items[0] : undefined;

  const [inspectionStatus, setInspectionStatus] = useState<"passed" | "hold" | "failed">("passed");
  const [partial, setPartial] = useState(false);
  const [quantity, setQuantity] = useState(String(firstItem?.quantity || 10));
  const [unitCost, setUnitCost] = useState("50.00");
  const [lotNumber, setLotNumber] = useState("");
  const [serialNumber, setSerialNumber] = useState("");
  const [expirationDate, setExpirationDate] = useState("");
  const [dateError, setDateError] = useState<string | undefined>();
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const dErr = validateOptionalDate(expirationDate);
    setDateError(dErr);
    if (dErr) return;

    const qty = parseInt(quantity, 10);
    if (!Number.isInteger(qty) || qty <= 0) {
      setError("Receive quantity must be a positive integer.");
      return;
    }

    setSubmitting(true);
    try {
      await apiFetch(`/purchase-orders/${po.id}/receive`, {
        method: "POST",
        body: {
          inspection_status: inspectionStatus,
          partial,
          items: [
            {
              product_id: firstItem?.product_id,
              quantity: qty,
              unit_cost: Number(unitCost) || 0,
              lot_number: lotNumber.trim(),
              serial_number: serialNumber.trim(),
              expiration_date: expirationDate.trim(),
            },
          ],
        },
      });
      notify(`Purchase Order ${po.po_number} received (${inspectionStatus}).`, "success");
      onSuccess();
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Failed to receive purchase order.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="receive-po-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
    >
      <div className="card-surface max-h-[90vh] w-full max-w-lg overflow-y-auto p-6">
        <div className="mb-4 flex items-center justify-between border-b border-[var(--border)] pb-3">
          <h2 id="receive-po-title" className="text-lg font-bold">
            Receive PO {po.po_number}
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
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <FormField id="rec-inspection" label="Inspection Status">
              <select
                id="rec-inspection"
                value={inspectionStatus}
                onChange={(e) => setInspectionStatus(e.target.value as "passed" | "hold" | "failed")}
                className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
              >
                <option value="passed">Passed (Add to Stock)</option>
                <option value="hold">Hold (Quarantine)</option>
                <option value="failed">Failed</option>
              </select>
            </FormField>

            <label className="touch-target mt-6 flex cursor-pointer items-center gap-2.5 rounded-lg border border-[var(--border)] px-3 py-2 text-sm">
              <input
                type="checkbox"
                checked={partial}
                onChange={(e) => setPartial(e.target.checked)}
                className="h-5 w-5 accent-[var(--accent-bg)]"
              />
              <span>Partial receipt</span>
            </label>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <FormField id="rec-qty" label="Received Qty" required>
              <input
                id="rec-qty"
                type="number"
                min="1"
                required
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
              />
            </FormField>

            <FormField id="rec-cost" label="Unit Cost ($)">
              <input
                id="rec-cost"
                type="number"
                step="0.01"
                min="0"
                value={unitCost}
                onChange={(e) => setUnitCost(e.target.value)}
                className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
              />
            </FormField>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <FormField id="rec-lot" label="Lot Number">
              <input
                id="rec-lot"
                value={lotNumber}
                onChange={(e) => setLotNumber(e.target.value)}
                placeholder="LOT-2026-A"
                className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
              />
            </FormField>

            <FormField id="rec-serial" label="Serial Number">
              <input
                id="rec-serial"
                value={serialNumber}
                onChange={(e) => setSerialNumber(e.target.value)}
                placeholder="Optional"
                className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
              />
            </FormField>

            <FormField id="rec-exp" label="Expiration Date" error={dateError}>
              <input
                id="rec-exp"
                value={expirationDate}
                onChange={(e) => {
                  setExpirationDate(e.target.value);
                  if (dateError) setDateError(validateOptionalDate(e.target.value));
                }}
                onBlur={() => setDateError(validateOptionalDate(expirationDate))}
                placeholder="YYYY-MM-DD"
                className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
              />
            </FormField>
          </div>

          <div className="flex justify-end gap-2 pt-2">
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
              className="touch-target inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold disabled:opacity-60"
              style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
            >
              <PackageCheck className="h-4 w-4" aria-hidden="true" />
              {submitting ? "Receiving..." : "Confirm Receipt"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
