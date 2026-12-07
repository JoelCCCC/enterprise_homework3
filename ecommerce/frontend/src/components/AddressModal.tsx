"use client";

import { FormEvent, useState } from "react";
import { MapPin, X } from "lucide-react";
import { FormField } from "./StateViews";
import { useToast } from "./ToastContext";
import { ApiError, apiFetch } from "@/lib/client-api";
import { sanitizePlainText } from "@/lib/sanitize";
import { FieldErrors, validateAddressFields } from "@/lib/validation";

export function AddressModal({
  onClose,
  onSuccess,
}: {
  onClose: () => void;
  onSuccess: () => void;
}) {
  const { notify } = useToast();
  const [label, setLabel] = useState("home");
  const [recipientName, setRecipientName] = useState("");
  const [line1, setLine1] = useState("");
  const [line2, setLine2] = useState("");
  const [city, setCity] = useState("");
  const [state, setState] = useState("");
  const [postalCode, setPostalCode] = useState("");
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [errors, setErrors] = useState<FieldErrors>({});
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setTouched({ recipientName: true, line1: true, city: true, postalCode: true });
    const errs = validateAddressFields({ recipientName, line1, city, postalCode });
    setErrors(errs);
    if (Object.keys(errs).length > 0) return;

    setSubmitting(true);
    try {
      await apiFetch("/customers/addresses", {
        method: "POST",
        idempotent: false,
        body: {
          label: sanitizePlainText(label) || "home",
          recipient_name: sanitizePlainText(recipientName),
          line1: sanitizePlainText(line1),
          line2: sanitizePlainText(line2),
          city: sanitizePlainText(city),
          state: sanitizePlainText(state),
          postal_code: sanitizePlainText(postalCode),
          country: "US",
          is_default: true,
        },
      });
      notify("Shipping address saved.", "success");
      onSuccess();
      onClose();
    } catch (err) {
      notify(err instanceof ApiError ? err.detail : "Could not save address.", "error");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="addr-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
    >
      <div className="card-surface max-h-[90vh] w-full max-w-lg overflow-y-auto p-6">
        <div className="mb-4 flex items-center justify-between border-b border-[var(--border)] pb-3">
          <h2 id="addr-modal-title" className="flex items-center gap-2 text-lg font-bold">
            <MapPin className="h-4 w-4 text-[var(--accent-text)]" aria-hidden="true" />
            Add Shipping Address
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

        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <FormField id="addr-label" label="Label">
              <input
                id="addr-label"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="home / office"
                className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
              />
            </FormField>

            <FormField id="addr-recipient" label="Recipient Name" required error={touched.recipientName ? errors.recipientName : undefined}>
              <input
                id="addr-recipient"
                value={recipientName}
                onChange={(e) => setRecipientName(e.target.value)}
                placeholder="Jane Doe"
                className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
              />
            </FormField>
          </div>

          <FormField id="addr-line1" label="Street Address" required error={touched.line1 ? errors.line1 : undefined}>
            <input
              id="addr-line1"
              value={line1}
              onChange={(e) => setLine1(e.target.value)}
              placeholder="100 Congress Ave"
              className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
            />
          </FormField>

          <FormField id="addr-line2" label="Apartment / Suite">
            <input
              id="addr-line2"
              value={line2}
              onChange={(e) => setLine2(e.target.value)}
              placeholder="Suite 400"
              className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
            />
          </FormField>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <FormField id="addr-city" label="City" required error={touched.city ? errors.city : undefined}>
              <input
                id="addr-city"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                placeholder="Austin"
                className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
              />
            </FormField>
            <FormField id="addr-state" label="State">
              <input
                id="addr-state"
                value={state}
                onChange={(e) => setState(e.target.value)}
                placeholder="TX"
                className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
              />
            </FormField>
            <FormField id="addr-zip" label="Postal Code" required error={touched.postalCode ? errors.postalCode : undefined}>
              <input
                id="addr-zip"
                value={postalCode}
                onChange={(e) => setPostalCode(e.target.value)}
                placeholder="78701"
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
              className="touch-target rounded-lg px-4 py-2 text-sm font-semibold disabled:opacity-60"
              style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
            >
              {submitting ? "Saving..." : "Save Address"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
