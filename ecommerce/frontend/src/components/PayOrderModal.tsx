"use client";

import { FormEvent, useEffect, useState } from "react";
import { CreditCard, ShieldCheck, X } from "lucide-react";
import { FormField } from "./StateViews";
import { useToast } from "./ToastContext";
import { ApiError, apiFetch } from "@/lib/client-api";
import type { OrderSummary } from "@/lib/types";
import { validatePaymentFields } from "@/lib/validation";

export function PayOrderModal({
  order,
  onClose,
  onSuccess,
}: {
  order: OrderSummary;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const { notify } = useToast();
  const [method, setMethod] = useState("card");
  const [last4, setLast4] = useState("4242");
  const [last4Err, setLast4Err] = useState<string | undefined>();
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const errs = validatePaymentFields({ last4 });
    setLast4Err(errs.last4);
    if (errs.last4) return;

    setSubmitting(true);
    try {
      await apiFetch(`/orders/${order.id}/pay`, {
        method: "POST",
        body: { method, last4: last4.trim() },
      });
      notify(`Payment captured for ${order.order_number}! Inventory fulfilled.`, "success");
      onSuccess();
      onClose();
    } catch (err) {
      notify(err instanceof ApiError ? err.detail : "Payment failed.", "error");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="pay-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
    >
      <div className="card-surface w-full max-w-md p-6">
        <div className="mb-4 flex items-center justify-between border-b border-[var(--border)] pb-3">
          <h2 id="pay-modal-title" className="flex items-center gap-2 text-lg font-bold">
            <CreditCard className="h-4 w-4 text-[var(--accent-text)]" aria-hidden="true" />
            Pay Order {order.order_number}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close payment modal"
            className="touch-target inline-flex items-center justify-center rounded-lg p-2"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <p className="mb-4 flex items-center justify-between rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] px-3.5 py-2.5 text-sm">
          <span className="inline-flex items-center gap-1.5 text-xs text-[var(--muted)]">
            <ShieldCheck className="h-4 w-4 text-[var(--accent-text)]" aria-hidden="true" />
            Idempotent capture &amp; instant fulfillment
          </span>
          <strong className="tabular-nums text-[var(--text)]">${order.total_amount.toFixed(2)}</strong>
        </p>

        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          <FormField id="pay-method" label="Payment Method">
            <select
              id="pay-method"
              value={method}
              onChange={(e) => setMethod(e.target.value)}
              className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
            >
              <option value="card">Credit / Debit Card</option>
              <option value="ach">Corporate ACH</option>
            </select>
          </FormField>

          <FormField id="pay-last4" label="Last 4 Digits" required error={last4Err}>
            <input
              id="pay-last4"
              maxLength={4}
              value={last4}
              onChange={(e) => {
                setLast4(e.target.value);
                if (last4Err) setLast4Err(validatePaymentFields({ last4: e.target.value }).last4);
              }}
              onBlur={() => setLast4Err(validatePaymentFields({ last4 }).last4)}
              className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 font-mono text-sm"
            />
          </FormField>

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
              className="touch-target rounded-lg px-4 py-2 text-sm font-semibold disabled:opacity-60"
              style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
            >
              {submitting ? "Processing..." : `Pay $${order.total_amount.toFixed(2)}`}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
