"use client";

import Image from "next/image";
import { AlertCircle, RefreshCw } from "lucide-react";

export function SkeletonGrid({ count = 6 }: { count?: number }) {
  return (
    <div
      aria-busy="true"
      aria-label="Loading catalog items"
      className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3"
    >
      {Array.from({ length: count }).map((_, idx) => (
        <div key={idx} className="card-surface h-[360px] animate-pulse overflow-hidden p-4">
          <div className="h-44 w-full rounded-lg bg-[var(--surface-muted)]" />
          <div className="mt-4 h-4 w-3/4 rounded bg-[var(--surface-muted)]" />
          <div className="mt-2 h-3.5 w-1/2 rounded bg-[var(--surface-muted)]" />
          <div className="mt-6 h-10 w-full rounded-lg bg-[var(--surface-muted)]" />
        </div>
      ))}
    </div>
  );
}

export function SkeletonTable({ rows = 5, cols = 5 }: { rows?: number; cols?: number }) {
  return (
    <div aria-busy="true" aria-label="Loading data" className="card-surface overflow-hidden p-4">
      <div className="mb-4 h-5 w-44 animate-pulse rounded bg-[var(--surface-muted)]" />
      <div className="space-y-3">
        {Array.from({ length: rows }).map((_, r) => (
          <div
            key={r}
            className="grid gap-3"
            style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
          >
            {Array.from({ length: cols }).map((__, c) => (
              <div key={c} className="h-5 animate-pulse rounded bg-[var(--surface-muted)]" />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

export function EmptyState({
  title,
  description,
  actionLabel,
  onAction,
}: {
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <div className="card-surface flex flex-col items-center justify-center px-6 py-10 text-center">
      <Image
        src="/images/empty-cart.webp"
        alt="Empty storefront bag"
        width={240}
        height={150}
        loading="lazy"
        sizes="(max-width: 640px) 180px, 240px"
        className="mb-4 rounded-lg"
      />
      <h3 className="text-base font-semibold">{title}</h3>
      <p className="mt-1.5 max-w-md text-sm text-[var(--muted)]">{description}</p>
      {actionLabel && onAction && (
        <button
          type="button"
          onClick={onAction}
          className="touch-target mt-5 inline-flex items-center justify-center rounded-lg px-5 py-2.5 text-sm font-semibold"
          style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
}

export function ErrorState({
  title = "Unable to load data",
  message,
  requestId,
  onRetry,
}: {
  title?: string;
  message: string;
  requestId?: string;
  onRetry?: () => void;
}) {
  return (
    <div
      role="alert"
      className="rounded-xl border p-5"
      style={{
        backgroundColor: "var(--danger-soft)",
        borderColor: "var(--danger-bg)",
      }}
    >
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <AlertCircle
            className="mt-0.5 h-5 w-5 shrink-0"
            style={{ color: "var(--danger-text)" }}
            aria-hidden="true"
          />
          <div>
            <h3 className="text-sm font-bold" style={{ color: "var(--danger-text)" }}>
              {title}
            </h3>
            <p className="mt-1 text-sm text-[var(--text)]">{message}</p>
            {requestId && (
              <p className="mt-1 font-mono text-xs text-[var(--muted)]">Request ID: {requestId}</p>
            )}
          </div>
        </div>
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="touch-target inline-flex shrink-0 items-center justify-center gap-2 rounded-lg border px-4 py-2 text-sm font-semibold"
            style={{
              backgroundColor: "var(--surface)",
              borderColor: "var(--border)",
              color: "var(--text)",
            }}
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Retry
          </button>
        )}
      </div>
    </div>
  );
}

export function FormField({
  id,
  label,
  error,
  hint,
  required,
  children,
}: {
  id: string;
  label: string;
  error?: string;
  hint?: string;
  required?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium text-[var(--text)]">
        {label}
        {required && (
          <span className="ml-1" style={{ color: "var(--danger-text)" }} aria-hidden="true">
            *
          </span>
        )}
      </label>
      {children}
      {hint && !error && (
        <p id={`${id}-hint`} className="text-xs text-[var(--muted)]">
          {hint}
        </p>
      )}
      {error && (
        <p
          id={`${id}-error`}
          role="alert"
          className="text-xs font-medium"
          style={{ color: "var(--danger-text)" }}
        >
          {error}
        </p>
      )}
    </div>
  );
}
