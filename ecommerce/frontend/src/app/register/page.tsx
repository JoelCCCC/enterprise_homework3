"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FormEvent, useEffect, useState } from "react";
import { UserPlus } from "lucide-react";
import { useAuth } from "@/components/AuthContext";
import { FormField } from "@/components/StateViews";
import { useToast } from "@/components/ToastContext";
import { ApiError } from "@/lib/client-api";
import { sanitizePlainText } from "@/lib/sanitize";
import { FieldErrors, validateRegisterFields } from "@/lib/validation";

export default function RegisterPage() {
  const router = useRouter();
  const { user, loading, register } = useAuth();
  const { notify } = useToast();

  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [errors, setErrors] = useState<FieldErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!loading && user) router.replace("/");
  }, [loading, user, router]);

  const validate = (overrides?: Partial<{ fullName: string; email: string; password: string }>) => {
    const errs = validateRegisterFields({
      fullName: overrides?.fullName ?? fullName,
      email: overrides?.email ?? email,
      password: overrides?.password ?? password,
    });
    setErrors(errs);
    return errs;
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitError(null);
    setTouched({ fullName: true, email: true, password: true });
    const errs = validate();
    if (Object.keys(errs).length > 0) return;

    setSubmitting(true);
    try {
      await register(sanitizePlainText(fullName), email.trim(), password);
      notify("Account created and signed in!", "success");
      router.replace("/");
    } catch (err) {
      setSubmitError(err instanceof ApiError ? err.detail : "Registration failed.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main
      id="main-content"
      className="flex min-h-screen flex-col items-center justify-center bg-[var(--bg)] px-4 py-10"
    >
      <div className="card-surface w-full max-w-md p-6 shadow-sm sm:p-8">
        <div className="mb-6 flex items-center gap-3">
          <Image
            src="/images/store-logo.webp"
            alt="Acme Store"
            width={48}
            height={48}
            priority
            sizes="48px"
            className="rounded-xl"
          />
          <div>
            <h1 className="text-xl font-bold tracking-tight">Create Customer Account</h1>
            <p className="text-xs text-[var(--muted)]">Shop with real-time warehouse reservations</p>
          </div>
        </div>

        {submitError && (
          <div
            role="alert"
            className="mb-4 rounded-lg border p-3 text-sm font-medium"
            style={{
              backgroundColor: "var(--danger-soft)",
              borderColor: "var(--danger-bg)",
              color: "var(--danger-text)",
            }}
          >
            {submitError}
          </div>
        )}

        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          <FormField id="reg-name" label="Full Name" required error={touched.fullName ? errors.fullName : undefined}>
            <input
              id="reg-name"
              autoComplete="name"
              value={fullName}
              onChange={(e) => {
                setFullName(e.target.value);
                if (touched.fullName) validate({ fullName: e.target.value });
              }}
              onBlur={() => {
                setTouched((t) => ({ ...t, fullName: true }));
                validate();
              }}
              placeholder="Alex Buyer"
              className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5 text-sm"
            />
          </FormField>

          <FormField id="reg-email" label="Email" required error={touched.email ? errors.email : undefined}>
            <input
              id="reg-email"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                if (touched.email) validate({ email: e.target.value });
              }}
              onBlur={() => {
                setTouched((t) => ({ ...t, email: true }));
                validate();
              }}
              placeholder="you@example.com"
              className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5 text-sm"
            />
          </FormField>

          <FormField
            id="reg-pass"
            label="Password"
            required
            hint="Minimum 8 characters."
            error={touched.password ? errors.password : undefined}
          >
            <input
              id="reg-pass"
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                if (touched.password) validate({ password: e.target.value });
              }}
              onBlur={() => {
                setTouched((t) => ({ ...t, password: true }));
                validate();
              }}
              placeholder="At least 8 characters"
              className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5 text-sm"
            />
          </FormField>

          <button
            type="submit"
            disabled={submitting}
            aria-busy={submitting}
            className="touch-target flex w-full items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold disabled:opacity-60"
            style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
          >
            <UserPlus className="h-4 w-4" aria-hidden="true" />
            <span>{submitting ? "Creating account..." : "Create Account"}</span>
          </button>
        </form>

        <div className="mt-5 flex items-center justify-between border-t border-[var(--border)] pt-4 text-xs text-[var(--muted)]">
          <Link href="/" className="touch-target inline-flex items-center hover:underline">
            Browse Storefront
          </Link>
          <Link href="/login" className="touch-target inline-flex items-center font-semibold text-[var(--accent-text)] hover:underline">
            Already have an account? Sign in
          </Link>
        </div>
      </div>
    </main>
  );
}
