"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FormEvent, useCallback, useEffect, useState } from "react";
import {
  BarChart3,
  ExternalLink,
  Eye,
  EyeOff,
  FileSpreadsheet,
  RefreshCw,
  Server,
  ShieldCheck,
  Tag,
} from "lucide-react";
import { useAuth } from "@/components/AuthContext";
import { EmptyState, ErrorState, FormField, SkeletonTable } from "@/components/StateViews";
import { StoreShell } from "@/components/StoreShell";
import { useToast } from "@/components/ToastContext";
import { ApiError, apiFetch } from "@/lib/client-api";
import { sanitizePlainText } from "@/lib/sanitize";
import type {
  AuditLogEntry,
  InboundWebhookEvent,
  OrderSummary,
  Promotion,
  SalesReport,
  StoreListing,
} from "@/lib/types";
import { FieldErrors, validatePromoFields } from "@/lib/validation";

const SalesChart = dynamic(
  () => import("@/components/SalesChart").then((m) => m.SalesChart),
  {
    ssr: false,
    loading: () => <div className="h-28 animate-pulse rounded-lg bg-[var(--surface-muted)]" />,
  },
);

export default function AdminConsolePage() {
  const router = useRouter();
  const { user, loading: authLoading, isStaff, hasScope } = useAuth();
  const { notify } = useToast();

  const [listings, setListings] = useState<StoreListing[]>([]);
  const [promotions, setPromotions] = useState<Promotion[]>([]);
  const [sales, setSales] = useState<SalesReport | null>(null);
  const [recentOrders, setRecentOrders] = useState<OrderSummary[]>([]);
  const [webhooks, setWebhooks] = useState<InboundWebhookEvent[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ message: string; requestId?: string } | null>(null);
  const [syncing, setSyncing] = useState(false);

  // Promo form
  const [code, setCode] = useState("");
  const [discountType, setDiscountType] = useState<"percent" | "fixed">("percent");
  const [discountValue, setDiscountValue] = useState("15");
  const [minSubtotal, setMinSubtotal] = useState("50");
  const [promoErrors, setPromoErrors] = useState<FieldErrors>({});
  const [promoSubmitting, setPromoSubmitting] = useState(false);

  // Inline listing price edit state
  const [priceDrafts, setPriceDrafts] = useState<Record<string, string>>({});
  const [savingId, setSavingId] = useState<string | null>(null);

  const loadAdmin = useCallback(async () => {
    if (!user || !isStaff) {
      setLoading(false);
      return;
    }
    setError(null);
    try {
      const tasks: Promise<void>[] = [
        apiFetch<{ items: StoreListing[] }>("/catalog?include_unpublished=true&limit=100").then((r) => {
          const items = r.items || [];
          setListings(items);
          setPriceDrafts(Object.fromEntries(items.map((l) => [l.id, String(l.price)])));
        }),
        apiFetch<{ items: Promotion[] }>("/promotions").then((r) => setPromotions(r.items || [])),
        apiFetch<{ items: OrderSummary[] }>("/orders?limit=6").then((r) => setRecentOrders(r.items || [])),
      ];
      if (hasScope("reports:read")) {
        tasks.push(
          apiFetch<SalesReport>("/reports/sales").then((r) => setSales(r)),
          apiFetch<{ items: InboundWebhookEvent[] }>("/webhooks/inventory/events").then((r) =>
            setWebhooks(r.items || []),
          ),
        );
      }
      if (hasScope("audit:read")) {
        tasks.push(
          apiFetch<{ items: AuditLogEntry[] }>("/audit-logs?limit=20").then((r) =>
            setAuditLogs(r.items || []),
          ),
        );
      }
      await Promise.all(tasks);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? { message: err.detail, requestId: err.requestId }
          : { message: "Could not load merchant console data." },
      );
    } finally {
      setLoading(false);
    }
  }, [user, isStaff, hasScope]);

  useEffect(() => {
    if (!authLoading) {
      const t = setTimeout(() => {
        void loadAdmin();
      }, 0);
      return () => clearTimeout(t);
    }
  }, [authLoading, loadAdmin]);

  const handleSyncCatalog = async () => {
    setSyncing(true);
    try {
      const res = await apiFetch<{ synced_listings: number; inventory_skus: number }>(
        "/catalog/sync",
        { method: "POST", idempotent: false },
      );
      notify(`Synced ${res.synced_listings} listing(s) from Inventory API.`, "success");
      await loadAdmin();
    } catch (err) {
      notify(err instanceof ApiError ? err.detail : "Inventory sync failed.", "error");
    } finally {
      setSyncing(false);
    }
  };

  const handleUpdatePrice = async (l: StoreListing) => {
    const nextPrice = Number(priceDrafts[l.id]);
    if (Number.isNaN(nextPrice) || nextPrice < 0) {
      notify("Enter a valid non-negative price.", "error");
      return;
    }
    setSavingId(l.id);
    try {
      await apiFetch(`/catalog/${l.id}`, {
        method: "PATCH",
        idempotent: false,
        body: { price: nextPrice, version: l.version },
      });
      notify(`Updated ${l.sku} price to $${nextPrice.toFixed(2)}.`, "success");
      await loadAdmin();
    } catch (err) {
      notify(err instanceof ApiError ? err.detail : "Price update failed.", "error");
    } finally {
      setSavingId(null);
    }
  };

  const handleTogglePublish = async (l: StoreListing) => {
    setSavingId(l.id);
    try {
      await apiFetch(`/catalog/${l.id}`, {
        method: "PATCH",
        idempotent: false,
        body: { is_published: !l.is_published, version: l.version },
      });
      notify(`${l.sku} ${!l.is_published ? "published to storefront" : "moved to draft"}.`, "info");
      await loadAdmin();
    } catch (err) {
      notify(err instanceof ApiError ? err.detail : "Status update failed.", "error");
    } finally {
      setSavingId(null);
    }
  };

  const handleTogglePromo = async (p: Promotion) => {
    try {
      await apiFetch(`/promotions/${p.id}`, {
        method: "PATCH",
        idempotent: false,
        body: { is_active: !p.is_active },
      });
      notify(`Promo ${p.code} ${!p.is_active ? "activated" : "paused"}.`, "info");
      await loadAdmin();
    } catch (err) {
      notify(err instanceof ApiError ? err.detail : "Could not update promotion.", "error");
    }
  };

  const handleCreatePromo = async (e: FormEvent) => {
    e.preventDefault();
    const errs = validatePromoFields({ code, discountType, discountValue, minSubtotal });
    setPromoErrors(errs);
    if (Object.keys(errs).length > 0) return;

    setPromoSubmitting(true);
    try {
      await apiFetch("/promotions", {
        method: "POST",
        idempotent: false,
        body: {
          code: sanitizePlainText(code).toUpperCase(),
          discount_type: discountType,
          discount_value: Number(discountValue),
          min_subtotal: Number(minSubtotal),
          max_uses: 0,
        },
      });
      notify("Promotion created.", "success");
      setCode("");
      await loadAdmin();
    } catch (err) {
      notify(err instanceof ApiError ? err.detail : "Could not create promotion.", "error");
    } finally {
      setPromoSubmitting(false);
    }
  };

  return (
    <StoreShell
      title="Merchant Console"
      subtitle="Manage storefront merchandising, inventory sync, promotions, and launch the Django Reporting System."
    >
      {!authLoading && (!user || !isStaff) ? (
        <EmptyState
          title="Staff access required"
          description="Sign in with a Store Manager or Admin account to access merchandising and analytics."
          actionLabel="Sign In"
          onAction={() => router.push("/login")}
        />
      ) : loading ? (
        <SkeletonTable rows={6} cols={5} />
      ) : error ? (
        <ErrorState message={error.message} requestId={error.requestId} onRetry={loadAdmin} />
      ) : (
        <div className="space-y-6">
          {hasScope("reports:read") && (
            <section
              aria-labelledby="django-reporting-heading"
              className="card-surface flex flex-col justify-between gap-4 p-5 lg:flex-row lg:items-center"
            >
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-[var(--accent-text)]">
                  Django Reporting System
                </p>
                <h2 id="django-reporting-heading" className="mt-0.5 text-lg font-bold">
                  System Reports, Sales Analytics &amp; Live Order Pulls
                </h2>
                <p className="mt-1 text-xs text-[var(--muted)]">
                  Open the dedicated Django Reporting Hub for date-filtered sales trends, live order extraction with CSV export, and cross-service system health snapshots.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <a
                  href="/api/reporting/sales"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="touch-target inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold"
                  style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
                >
                  <BarChart3 className="h-3.5 w-3.5" aria-hidden="true" />
                  Sales Report
                  <ExternalLink className="h-3 w-3" aria-hidden="true" />
                </a>
                <a
                  href="/api/reporting/orders"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="touch-target inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] px-3.5 py-2 text-xs font-semibold"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" aria-hidden="true" />
                  Orders Pull
                  <ExternalLink className="h-3 w-3" aria-hidden="true" />
                </a>
                <a
                  href="/api/reporting/system"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="touch-target inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] px-3.5 py-2 text-xs font-semibold"
                >
                  <Server className="h-3.5 w-3.5" aria-hidden="true" />
                  System Report
                  <ExternalLink className="h-3 w-3" aria-hidden="true" />
                </a>
              </div>
            </section>
          )}

          {sales && (
            <section aria-label="Sales Summary" className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="card-surface p-5">
                <p className="text-xs font-semibold uppercase text-[var(--muted)]">Gross Revenue</p>
                <p className="mt-2 text-2xl font-bold tabular-nums">${sales.gross_revenue.toFixed(2)}</p>
              </div>
              <div className="card-surface p-5">
                <p className="text-xs font-semibold uppercase text-[var(--muted)]">Fulfilled Orders</p>
                <p className="mt-2 text-2xl font-bold tabular-nums">{sales.fulfilled_orders}</p>
              </div>
              <div className="card-surface p-5">
                <p className="text-xs font-semibold uppercase text-[var(--muted)]">Pending Payment</p>
                <p className="mt-2 text-2xl font-bold tabular-nums">{sales.pending_orders}</p>
              </div>
              <div className="card-surface p-5">
                <p className="text-xs font-semibold uppercase text-[var(--muted)]">Avg Order Value</p>
                <p className="mt-2 text-2xl font-bold tabular-nums">${sales.avg_order_value.toFixed(2)}</p>
              </div>
            </section>
          )}

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            {sales && sales.top_products.length > 0 && (
              <section aria-labelledby="top-sales-heading" className="card-surface p-5">
                <h2 id="top-sales-heading" className="mb-4 text-base font-bold">
                  Top Products by Revenue
                </h2>
                <SalesChart products={sales.top_products} />
              </section>
            )}

            <section aria-labelledby="recent-orders-heading" className="card-surface p-5">
              <div className="mb-3 flex items-center justify-between">
                <h2 id="recent-orders-heading" className="text-base font-bold">
                  Recent Store Orders
                </h2>
                <Link href="/orders" className="text-xs font-semibold text-[var(--accent-text)] hover:underline">
                  Manage All Orders →
                </Link>
              </div>
              {recentOrders.length === 0 ? (
                <p className="text-xs text-[var(--muted)]">No orders placed yet.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-[var(--border)] uppercase text-[var(--muted)]">
                        <th scope="col" className="py-2 pr-3">Order #</th>
                        <th scope="col" className="py-2 pr-3">Customer</th>
                        <th scope="col" className="py-2 pr-3">Status</th>
                        <th scope="col" className="py-2 text-right">Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {recentOrders.map((o) => (
                        <tr key={o.id} className="border-b border-[var(--border)] last:border-none">
                          <td className="py-2 pr-3 font-mono font-semibold">{o.order_number}</td>
                          <td className="py-2 pr-3">{o.customer_name || o.customer_email || "—"}</td>
                          <td className="py-2 pr-3 uppercase">{o.status.replace("_", " ")}</td>
                          <td className="py-2 text-right font-bold tabular-nums">${o.total_amount.toFixed(2)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>

          <section aria-labelledby="catalog-sync-heading" className="card-surface space-y-4 p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 id="catalog-sync-heading" className="text-base font-bold">
                  Catalog Pricing, Visibility &amp; Inventory Sync
                </h2>
                <p className="text-xs text-[var(--muted)]">
                  {listings.filter((l) => l.is_published).length} published ·{" "}
                  {listings.filter((l) => !l.is_published).length} draft
                </p>
              </div>
              {hasScope("catalog:write") && (
                <button
                  type="button"
                  disabled={syncing}
                  aria-busy={syncing}
                  onClick={() => void handleSyncCatalog()}
                  className="touch-target inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold disabled:opacity-60"
                  style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`} aria-hidden="true" />
                  {syncing ? "Syncing..." : "Sync From Inventory API"}
                </button>
              )}
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-[var(--border)] text-xs uppercase text-[var(--muted)]">
                    <th scope="col" className="py-2 pr-4">SKU</th>
                    <th scope="col" className="py-2 pr-4">Title</th>
                    <th scope="col" className="py-2 pr-4">Status</th>
                    <th scope="col" className="py-2 pr-4 text-right">Cached Avail</th>
                    <th scope="col" className="py-2 pr-4">Price ($)</th>
                    {hasScope("catalog:write") && <th scope="col" className="py-2 text-right">Actions</th>}
                  </tr>
                </thead>
                <tbody>
                  {listings.map((l) => (
                    <tr key={l.id} className="border-b border-[var(--border)] last:border-none">
                      <td className="py-2.5 pr-4 font-mono text-xs">{l.sku}</td>
                      <td className="py-2.5 pr-4">
                        <p className="font-medium">{l.title}</p>
                        <p className="text-xs capitalize text-[var(--muted)]">{l.category}</p>
                      </td>
                      <td className="py-2.5 pr-4">
                        <span
                          className="inline-flex rounded-full px-2 py-0.5 text-[11px] font-bold uppercase"
                          style={
                            l.is_published
                              ? { backgroundColor: "var(--ok-soft)", color: "var(--ok-text)" }
                              : { backgroundColor: "var(--warn-soft)", color: "var(--warn-text)" }
                          }
                        >
                          {l.is_published ? "Published" : "Draft"}
                        </span>
                      </td>
                      <td className="py-2.5 pr-4 text-right tabular-nums">{l.cached_available}</td>
                      <td className="py-2.5 pr-4">
                        <input
                          aria-label={`Price for ${l.sku}`}
                          type="number"
                          step="0.01"
                          min="0"
                          value={priceDrafts[l.id] ?? String(l.price)}
                          onChange={(e) =>
                            setPriceDrafts((prev) => ({ ...prev, [l.id]: e.target.value }))
                          }
                          className="touch-target w-28 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-sm"
                        />
                      </td>
                      {hasScope("catalog:write") && (
                        <td className="py-2.5 text-right">
                          <div className="inline-flex gap-1.5">
                            <button
                              type="button"
                              disabled={savingId === l.id}
                              onClick={() => void handleTogglePublish(l)}
                              className="touch-target inline-flex items-center gap-1 rounded-lg border border-[var(--border)] px-2.5 py-1.5 text-xs font-semibold hover:bg-[var(--surface-muted)]"
                            >
                              {l.is_published ? (
                                <>
                                  <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                                  Unpublish
                                </>
                              ) : (
                                <>
                                  <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                                  Publish
                                </>
                              )}
                            </button>
                            <button
                              type="button"
                              disabled={savingId === l.id}
                              onClick={() => void handleUpdatePrice(l)}
                              className="touch-target rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-semibold"
                            >
                              {savingId === l.id ? "Saving..." : `Save (v${l.version})`}
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {hasScope("promotions:write") && (
            <section aria-labelledby="promos-heading" className="card-surface space-y-4 p-5">
              <h2 id="promos-heading" className="flex items-center gap-2 text-base font-bold">
                <Tag className="h-4 w-4 text-[var(--accent-text)]" aria-hidden="true" />
                Promotions &amp; Coupons
              </h2>
              <form onSubmit={handleCreatePromo} noValidate className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5 lg:items-start">
                <FormField id="promo-code" label="Code" required error={promoErrors.code}>
                  <input
                    id="promo-code"
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    placeholder="VIP20"
                    className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 font-mono text-sm uppercase"
                  />
                </FormField>

                <FormField id="promo-type" label="Type">
                  <select
                    id="promo-type"
                    value={discountType}
                    onChange={(e) => setDiscountType(e.target.value as "percent" | "fixed")}
                    className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
                  >
                    <option value="percent">Percent (%)</option>
                    <option value="fixed">Fixed ($)</option>
                  </select>
                </FormField>

                <FormField id="promo-val" label="Value" required error={promoErrors.discountValue}>
                  <input
                    id="promo-val"
                    type="number"
                    step="0.01"
                    value={discountValue}
                    onChange={(e) => setDiscountValue(e.target.value)}
                    className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
                  />
                </FormField>

                <FormField id="promo-min" label="Min Subtotal ($)" error={promoErrors.minSubtotal}>
                  <input
                    id="promo-min"
                    type="number"
                    step="0.01"
                    value={minSubtotal}
                    onChange={(e) => setMinSubtotal(e.target.value)}
                    className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
                  />
                </FormField>

                <div className="lg:pt-6">
                  <button
                    type="submit"
                    disabled={promoSubmitting}
                    aria-busy={promoSubmitting}
                    className="touch-target w-full rounded-lg px-4 py-2 text-sm font-semibold disabled:opacity-60"
                    style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
                  >
                    {promoSubmitting ? "Creating..." : "Create Promo"}
                  </button>
                </div>
              </form>

              {promotions.length > 0 && (
                <div className="grid grid-cols-1 gap-2.5 pt-2 sm:grid-cols-2 lg:grid-cols-3">
                  {promotions.map((p) => (
                    <div
                      key={p.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] px-3.5 py-2.5 text-xs"
                    >
                      <div>
                        <p className="font-mono font-bold">
                          {p.code}{" "}
                          <span
                            className="ml-1 rounded-full px-1.5 py-0.5 font-sans text-[10px] uppercase"
                            style={
                              p.is_active
                                ? { backgroundColor: "var(--ok-soft)", color: "var(--ok-text)" }
                                : { backgroundColor: "var(--danger-soft)", color: "var(--danger-text)" }
                            }
                          >
                            {p.is_active ? "Active" : "Paused"}
                          </span>
                        </p>
                        <p className="mt-0.5 text-[var(--muted)]">
                          {p.discount_type === "percent" ? `${p.discount_value}%` : `$${p.discount_value}`} off · min ${p.min_subtotal} · {p.used_count} uses
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleTogglePromo(p)}
                        className="touch-target rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-[11px] font-semibold"
                      >
                        {p.is_active ? "Pause" : "Activate"}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {(webhooks.length > 0 || auditLogs.length > 0) && (
            <section aria-labelledby="webhook-audit-heading" className="card-surface space-y-4 p-5">
              <h2 id="webhook-audit-heading" className="flex items-center gap-2 text-base font-bold">
                <ShieldCheck className="h-4 w-4 text-[var(--accent-text)]" aria-hidden="true" />
                Inbound Inventory Webhooks &amp; Audit Trail
              </h2>
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                <div>
                  <h3 className="mb-2 text-xs font-bold uppercase text-[var(--muted)]">
                    Inventory Webhook Events ({webhooks.length})
                  </h3>
                  {webhooks.length === 0 ? (
                    <p className="text-xs text-[var(--muted)]">No inbound webhook events yet.</p>
                  ) : (
                    <ul className="space-y-2 text-xs">
                      {webhooks.slice(0, 6).map((w) => (
                        <li key={w.id} className="rounded-lg border border-[var(--border)] p-2.5">
                          <span className="font-mono font-semibold">{w.event_type}</span> ·{" "}
                          <span>{w.signature_valid ? "HMAC valid" : "HMAC invalid"}</span>
                          <span className="block text-[var(--muted)]">
                            {new Date(w.received_at).toLocaleString()}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <div>
                  <h3 className="mb-2 text-xs font-bold uppercase text-[var(--muted)]">
                    Recent Audit Logs ({auditLogs.length})
                  </h3>
                  {auditLogs.length === 0 ? (
                    <p className="text-xs text-[var(--muted)]">No audit events recorded.</p>
                  ) : (
                    <ul className="space-y-2 text-xs">
                      {auditLogs.slice(0, 6).map((a) => (
                        <li key={a.id} className="rounded-lg border border-[var(--border)] p-2.5">
                          <span className="font-mono font-semibold">{a.action}</span> on{" "}
                          <span>{a.resource_type}</span>
                          <span className="block text-[var(--muted)]">
                            {new Date(a.created_at).toLocaleString()}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </section>
          )}
        </div>
      )}
    </StoreShell>
  );
}
