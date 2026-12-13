"use client";

import { FormEvent, useState } from "react";
import { Upload, X } from "lucide-react";
import { FormField } from "./StateViews";
import { useToast } from "./ToastContext";
import { ApiError, apiFetch } from "@/lib/client-api";

export function ProductImportModal({
  onClose,
  onSuccess,
}: {
  onClose: () => void;
  onSuccess: () => void;
}) {
  const { notify } = useToast();
  const [payload, setPayload] = useState(
    JSON.stringify(
      {
        items: [
          {
            sku: "SKU-IMP-01",
            barcode: "890999001",
            name: "Imported USB Hub",
            category: "accessories",
            base_uom: "each",
            unit_cost: 15.5,
            reorder_point: 10,
          },
        ],
      },
      null,
      2,
    ),
  );
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleImport = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    let parsed: unknown;
    try {
      parsed = JSON.parse(payload);
    } catch {
      setError("Enter valid JSON containing an items array.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiFetch<{ imported: number }>("/products/import", {
        method: "POST",
        body: parsed,
      });
      notify(`Imported ${res.imported} product(s).`, "success");
      onSuccess();
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Bulk import failed.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="import-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
    >
      <div className="card-surface w-full max-w-2xl p-6">
        <div className="mb-4 flex items-center justify-between border-b border-[var(--border)] pb-3">
          <h2 id="import-modal-title" className="text-lg font-bold">
            Bulk Product Import (JSON)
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

        <form onSubmit={handleImport} className="space-y-4">
          <FormField
            id="import-json"
            label="Import Payload"
            hint="Upserts products by SKU within your organization."
          >
            <textarea
              id="import-json"
              rows={10}
              value={payload}
              onChange={(e) => setPayload(e.target.value)}
              className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3 font-mono text-xs"
            />
          </FormField>

          <div className="flex justify-end gap-2">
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
              <Upload className="h-4 w-4" aria-hidden="true" />
              {submitting ? "Importing..." : "Run Import"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
