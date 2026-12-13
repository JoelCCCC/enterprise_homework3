"use client";

import Image from "next/image";
import { useRouter } from "next/navigation";
import { FormEvent, useEffect, useState } from "react";
import { Lock, LogIn } from "lucide-react";
import { useAuth } from "@/components/AuthContext";
import { useToast } from "@/components/ToastContext";
import { FormField } from "@/components/StateViews";
import { ApiError } from "@/lib/client-api";
import { validateEmail, validatePassword } from "@/lib/validation";

export default function LoginPage() {
  const router = useRouter();
  const { user, loading, login } = useAuth();
  const { notify } = useToast();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [touched, setTouched] = useState<{ email?: boolean; password?: boolean }>({});
  const [errors, setErrors] = useState<{ email?: string; password?: string }>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (!loading && user) {
      router.replace("/");
    }
  }, [loading, user, router]);

  const validateField = (field: "email" | "password", val: string) => {
    const msg = field === "email" ? validateEmail(val) : validatePassword(val);
    setErrors((prev) => ({ ...prev, [field]: msg }));
    return msg;
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitError(null);
    const emailErr = validateEmail(email);
    const passErr = validatePassword(password);
    setTouched({ email: true, password: true });
    setErrors({ email: emailErr, password: passErr });

    if (emailErr || passErr) return;

    setIsSubmitting(true);
    try {
      await login(email.trim(), password);
      notify("Signed in successfully.", "success");
      router.replace("/");
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? err.detail
          : "Unable to sign in. Verify your credentials and try again.";
      setSubmitError(msg);
    } finally {
      setIsSubmitting(false);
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
            src="/images/brand-mark.webp"
            alt="Acme Inventory Control Plane"
            width={48}
            height={48}
            priority
            sizes="48px"
            className="rounded-xl"
          />
          <div>
            <h1 className="text-xl font-bold tracking-tight">Acme Inventory</h1>
            <p className="text-xs text-[var(--muted)]">Secure Warehouse Control Plane</p>
          </div>
        </div>

        <div className="mb-5 flex items-start gap-2.5 rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] p-3 text-xs text-[var(--muted)]">
          <Lock className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent-text)]" aria-hidden="true" />
          <span>
            Session tokens are stored exclusively in <strong className="text-[var(--text)]">HttpOnly</strong> cookies and protected with anti-CSRF verification.
          </span>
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
          <FormField
            id="login-email"
            label="Work Email"
            required
            error={touched.email ? errors.email : undefined}
          >
            <input
              id="login-email"
              name="email"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                if (touched.email) validateField("email", e.target.value);
              }}
              onBlur={() => {
                setTouched((t) => ({ ...t, email: true }));
                validateField("email", email);
              }}
              aria-invalid={Boolean(touched.email && errors.email)}
              aria-describedby={touched.email && errors.email ? "login-email-error" : undefined}
              placeholder="you@company.local"
              className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5 text-sm text-[var(--text)]"
            />
          </FormField>

          <FormField
            id="login-password"
            label="Password"
            required
            error={touched.password ? errors.password : undefined}
          >
            <input
              id="login-password"
              name="password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                if (touched.password) validateField("password", e.target.value);
              }}
              onBlur={() => {
                setTouched((t) => ({ ...t, password: true }));
                validateField("password", password);
              }}
              aria-invalid={Boolean(touched.password && errors.password)}
              aria-describedby={
                touched.password && errors.password ? "login-password-error" : undefined
              }
              placeholder="Enter your password"
              className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5 text-sm text-[var(--text)]"
            />
          </FormField>

          <button
            type="submit"
            disabled={isSubmitting}
            aria-busy={isSubmitting}
            className="touch-target flex w-full items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-60"
            style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
          >
            <LogIn className="h-4 w-4" aria-hidden="true" />
            <span>{isSubmitting ? "Signing in..." : "Sign In"}</span>
          </button>
        </form>
      </div>
    </main>
  );
}
