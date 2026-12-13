"use client";

import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import {
  Clock,
  CreditCard,
  Eye,
  MapPin,
  Printer,
  Search,
  XCircle,
} from "lucide-react";
import { useAuth } from "@/components/AuthContext";
import { EmptyState, ErrorState, SkeletonTable } from "@/components/StateViews";
import { StoreShell } from "@/components/StoreShell";
import { useToast } from "@/components/ToastContext";
import { ApiError, apiFetch } from "@/lib/client-api";
import type { OrderDetail, OrderSummary } from "@/lib/types";

const PayOrderModal = dynamic(
  () => import("@/components/PayOrderModal").then((m) => m.PayOrderModal),
  { ssr: false },
);

const STATUS_TABS = [
  { key: "", label: "All Orders" },
  { key: "pending_payment", label: "Pending Payment" },
  { key: "fulfilled", label: "Fulfilled" },
  { key: "cancelled", label: "Cancelled" },
  { key: "refunded", label: "Refunded" },
] as const;

function formatCountdown(expiresAt: string | null, nowMs: number): { label: string; expired: boolean } | null {
  if (!expiresAt) return null;
  const diff = new Date(expiresAt).getTime() - nowMs;
  if (diff <= 0) return { label: "Reservation expired", expired: true };
  const mins = Math.floor(diff / 60000);
  const secs = Math.floor((diff % 60000) / 1000);
  return { label: `Expires in ${mins}m ${String(secs).padStart(2, "0")}s`, expired: false };
}

export default function OrdersPage() {
  const router = useRouter();
  const { user, loading: authLoading, isStaff } = useAuth();
  const { notify } = useToast();

  const [orders, setOrders] = useState<OrderSummary[]>([]);
  const [statusFilter, setStatusFilter] = useState("");
  const [search, setSearch] = useState("");
  const [detail, setDetail] = useState<OrderDetail | null>(null);
  const [payingOrder, setPayingOrder] = useState<OrderSummary | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ message: string; requestId?: string } | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    const interval = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(interval);
  }, []);

  const loadOrders = useCallback(async () => {
    if (!user) {
      setLoading(false);
      return;
    }
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (statusFilter) qs.set("status", statusFilter);
      if (search.trim()) qs.set("q", search.trim());
      const res = await apiFetch<{ items: OrderSummary[] }>(`/orders?${qs.toString()}`);
      setOrders(res.items || []);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? { message: err.detail, requestId: err.requestId }
          : { message: "Could not load orders." },
      );
    } finally {
      setLoading(false);
    }
  }, [user, statusFilter, search]);

  useEffect(() => {
    if (!authLoading) {
      const t = setTimeout(() => {
        void loadOrders();
      }, 0);
      return () => clearTimeout(t);
    }
  }, [authLoading, loadOrders]);

  const viewDetail = async (id: string) => {
    try {
      const res = await apiFetch<OrderDetail>(`/orders/${id}`);
      setDetail(res);
    } catch (err) {
      notify(err instanceof ApiError ? err.detail : "Could not load order details.", "error");
    }
  };

  const handleCancel = async (order: OrderSummary) => {
    setBusyId(order.id);
    try {
      await apiFetch(`/orders/${order.id}/cancel`, { method: "POST" });
      notify(
        order.status === "pending_payment"
          ? `Order ${order.order_number} cancelled and stock reservation released.`
          : `Order ${order.order_number} refunded.`,
        "info",
      );
      if (detail?.id === order.id) setDetail(null);
      await loadOrders();
    } catch (err) {
      notify(err instanceof ApiError ? err.detail : "Cancellation failed.", "error");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <StoreShell
      title={isStaff ? "Store Orders & Payments" : "My Orders & Payments"}
      subtitle="Complete pending payments before reservation TTL expires, inspect receipts, or request cancellations."
    >
      {!authLoading && !user ? (
        <EmptyState
          title="Sign in to view your orders"
          description="Your order history and payment status are tied to your authenticated account."
          actionLabel="Sign In"
          onAction={() => router.push("/login")}
        />
      ) : (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Filter orders by status">
              {STATUS_TABS.map((tab) => (
                <button
                  key={tab.key || "all"}
                  type="button"
                  role="tab"
                  aria-selected={statusFilter === tab.key}
                  onClick={() => setStatusFilter(tab.key)}
                  className="touch-target rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-colors"
                  style={
                    statusFilter === tab.key
                      ? { backgroundColor: "var(--accent-bg)", borderColor: "var(--accent-bg)", color: "var(--accent-fg)" }
                      : { borderColor: "var(--border)", backgroundColor: "var(--surface)", color: "var(--text)" }
                  }
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void loadOrders();
              }}
              className="flex items-center gap-2"
            >
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--muted)]" aria-hidden="true" />
                <input
                  aria-label="Search orders"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Order #, SKU, email..."
                  className="touch-target rounded-lg border border-[var(--border)] bg-[var(--surface)] py-1.5 pl-8 pr-3 text-xs"
                />
              </div>
              <button
                type="submit"
                className="touch-target rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] px-3 py-1.5 text-xs font-semibold"
              >
                Search
              </button>
            </form>
          </div>

          {loading ? (
            <SkeletonTable rows={5} cols={6} />
          ) : error ? (
            <ErrorState message={error.message} requestId={error.requestId} onRetry={loadOrders} />
          ) : orders.length === 0 ? (
            <EmptyState
              title="No matching orders"
              description={
                statusFilter || search
                  ? "No orders matched your current search or status filter."
                  : "Add products to your cart and complete checkout to place your first order."
              }
              actionLabel={statusFilter || search ? "Clear Filters" : "Shop Catalog"}
              onAction={() => {
                if (statusFilter || search) {
                  setStatusFilter("");
                  setSearch("");
                } else {
                  router.push("/");
                }
              }}
            />
          ) : (
            <div className="space-y-6">
              <section aria-label="Orders Table" className="card-surface overflow-hidden p-5">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-[var(--border)] text-xs uppercase text-[var(--muted)]">
                        <th scope="col" className="py-2.5 pr-4">Order #</th>
                        {isStaff && <th scope="col" className="py-2.5 pr-4">Customer</th>}
                        <th scope="col" className="py-2.5 pr-4">Status</th>
                        <th scope="col" className="py-2.5 pr-4">Promo</th>
                        <th scope="col" className="py-2.5 pr-4 text-right">Total</th>
                        <th scope="col" className="py-2.5 pr-4">Placed</th>
                        <th scope="col" className="py-2.5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {orders.map((o) => {
                        const countdown =
                          o.status === "pending_payment"
                            ? formatCountdown(o.reservation_expires_at, nowMs)
                            : null;
                        return (
                          <tr key={o.id} className="border-b border-[var(--border)] last:border-none">
                            <td className="py-3 pr-4">
                              <p className="font-mono text-xs font-semibold">{o.order_number}</p>
                              {typeof o.units_count === "number" && (
                                <p className="text-[11px] text-[var(--muted)]">
                                  {o.units_count} unit{o.units_count === 1 ? "" : "s"}
                                </p>
                              )}
                            </td>
                            {isStaff && (
                              <td className="py-3 pr-4 text-xs">
                                <p className="font-medium">{o.customer_name || "—"}</p>
                                <p className="text-[var(--muted)]">{o.customer_email || ""}</p>
                              </td>
                            )}
                            <td className="py-3 pr-4">
                              <span
                                className="inline-flex rounded-full px-2.5 py-0.5 text-xs font-bold uppercase"
                                style={{
                                  backgroundColor:
                                    o.status === "fulfilled" || o.status === "paid"
                                      ? "var(--ok-soft)"
                                      : o.status === "pending_payment"
                                        ? "var(--warn-soft)"
                                        : "var(--danger-soft)",
                                  color:
                                    o.status === "fulfilled" || o.status === "paid"
                                      ? "var(--ok-text)"
                                      : o.status === "pending_payment"
                                        ? "var(--warn-text)"
                                        : "var(--danger-text)",
                                }}
                              >
                                {o.status.replace("_", " ")}
                              </span>
                              {countdown && (
                                <p
                                  className="mt-1 flex items-center gap-1 text-[11px] font-medium"
                                  style={{ color: countdown.expired ? "var(--danger-text)" : "var(--warn-text)" }}
                                >
                                  <Clock className="h-3 w-3" aria-hidden="true" />
                                  {countdown.label}
                                </p>
                              )}
                            </td>
                            <td className="py-3 pr-4 font-mono text-xs text-[var(--muted)]">
                              {o.promo_code || "—"}
                            </td>
                            <td className="py-3 pr-4 text-right font-bold tabular-nums">
                              ${o.total_amount.toFixed(2)}
                            </td>
                            <td className="py-3 pr-4 text-xs text-[var(--muted)]">
                              {new Date(o.created_at).toLocaleString()}
                            </td>
                            <td className="py-3 text-right">
                              <div className="inline-flex flex-wrap justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => void viewDetail(o.id)}
                                  className="touch-target inline-flex items-center gap-1 rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-semibold hover:bg-[var(--surface-muted)]"
                                >
                                  <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                                  Receipt
                                </button>
                                {o.status === "pending_payment" && (!countdown || !countdown.expired) && (
                                  <button
                                    type="button"
                                    onClick={() => setPayingOrder(o)}
                                    className="touch-target inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold"
                                    style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
                                  >
                                    <CreditCard className="h-3.5 w-3.5" aria-hidden="true" />
                                    Pay Now
                                  </button>
                                )}
                                {o.status !== "cancelled" && o.status !== "refunded" && (
                                  <button
                                    type="button"
                                    disabled={busyId === o.id}
                                    onClick={() => void handleCancel(o)}
                                    className="touch-target inline-flex items-center gap-1 rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
                                    style={{ color: "var(--danger-text)" }}
                                  >
                                    <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                                    {o.status === "pending_payment" ? "Cancel" : "Refund"}
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>

              {detail && (
                <section aria-labelledby="order-detail-heading" className="card-surface space-y-5 p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] pb-3">
                    <div>
                      <h2 id="order-detail-heading" className="text-base font-bold">
                        Order Receipt · {detail.order_number}
                      </h2>
                      <p className="text-xs text-[var(--muted)]">
                        Placed {new Date(detail.created_at).toLocaleString()}
                        {detail.customer_name ? ` · ${detail.customer_name} (${detail.customer_email})` : ""}
                      </p>
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => window.print()}
                        className="touch-target inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-semibold"
                      >
                        <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                        Print Receipt
                      </button>
                      <button
                        type="button"
                        onClick={() => setDetail(null)}
                        className="touch-target rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-semibold"
                      >
                        Close
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] p-3.5 text-xs">
                      <p className="mb-1.5 flex items-center gap-1.5 font-bold uppercase text-[var(--muted)]">
                        <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                        Shipping Destination
                      </p>
                      {detail.shipping_address?.line1 ? (
                        <div className="space-y-0.5 text-[var(--text)]">
                          <p className="font-semibold">{detail.shipping_address.recipient_name}</p>
                          <p>
                            {detail.shipping_address.line1}
                            {detail.shipping_address.line2 ? `, ${detail.shipping_address.line2}` : ""}
                          </p>
                          <p>
                            {detail.shipping_address.city}, {detail.shipping_address.state}{" "}
                            {detail.shipping_address.postal_code} {detail.shipping_address.country || "US"}
                          </p>
                        </div>
                      ) : (
                        <p className="text-[var(--muted)]">Standard fulfillment / no street address recorded.</p>
                      )}
                    </div>

                    <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] p-3.5 text-xs">
                      <p className="mb-1.5 flex items-center gap-1.5 font-bold uppercase text-[var(--muted)]">
                        <CreditCard className="h-3.5 w-3.5" aria-hidden="true" />
                        Payment Receipt
                      </p>
                      {detail.payment ? (
                        <div className="space-y-0.5">
                          <p className="font-semibold uppercase">
                            {detail.payment.method} •••• {detail.payment.last4}{" "}
                            <span className="ml-1 rounded bg-[var(--surface)] px-1.5 py-0.5 text-[10px]">
                              {detail.payment.status}
                            </span>
                          </p>
                          <p className="font-mono text-[11px] text-[var(--muted)]">
                            Ref: {detail.payment.provider_ref}
                          </p>
                          <p className="text-[var(--muted)]">
                            Captured: ${detail.payment.amount.toFixed(2)} on{" "}
                            {new Date(detail.payment.created_at).toLocaleString()}
                          </p>
                        </div>
                      ) : (
                        <p className="text-[var(--muted)]">Awaiting payment capture.</p>
                      )}
                    </div>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead>
                        <tr className="border-b border-[var(--border)] text-xs uppercase text-[var(--muted)]">
                          <th scope="col" className="py-2 pr-4">SKU</th>
                          <th scope="col" className="py-2 pr-4">Product</th>
                          <th scope="col" className="py-2 pr-4 text-right">Qty</th>
                          <th scope="col" className="py-2 pr-4 text-right">Unit Price</th>
                          <th scope="col" className="py-2 text-right">Line Total</th>
                        </tr>
                      </thead>
                      <tbody>
                        {detail.items.map((it) => (
                          <tr key={it.id} className="border-b border-[var(--border)] last:border-none">
                            <td className="py-2.5 pr-4 font-mono text-xs">{it.sku}</td>
                            <td className="py-2.5 pr-4">{it.title}</td>
                            <td className="py-2.5 pr-4 text-right tabular-nums">{it.quantity}</td>
                            <td className="py-2.5 pr-4 text-right tabular-nums">${it.unit_price.toFixed(2)}</td>
                            <td className="py-2.5 text-right font-semibold tabular-nums">
                              ${it.line_total.toFixed(2)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div className="flex flex-wrap justify-end gap-6 border-t border-[var(--border)] pt-3 text-xs text-[var(--muted)]">
                    <span>Subtotal: ${detail.subtotal.toFixed(2)}</span>
                    <span>Discount: -${detail.discount_amount.toFixed(2)}</span>
                    <span>Tax: ${detail.tax_amount.toFixed(2)}</span>
                    <span>Shipping: ${detail.shipping_amount.toFixed(2)}</span>
                    <span className="font-bold text-[var(--text)]">Total: ${detail.total_amount.toFixed(2)}</span>
                  </div>

                  {detail.events && detail.events.length > 0 && (
                    <div className="border-t border-[var(--border)] pt-4">
                      <h3 className="mb-2 text-xs font-bold uppercase text-[var(--muted)]">Order Timeline</h3>
                      <ol className="space-y-1.5 text-xs">
                        {detail.events.map((ev) => (
                          <li key={ev.id} className="flex items-center justify-between rounded-lg bg-[var(--surface-muted)] px-3 py-2">
                            <span className="font-mono font-semibold">{ev.event_type}</span>
                            <span className="text-[var(--muted)]">{new Date(ev.created_at).toLocaleString()}</span>
                          </li>
                        ))}
                      </ol>
                    </div>
                  )}
                </section>
              )}
            </div>
          )}
        </div>
      )}

      {payingOrder && (
        <PayOrderModal
          order={payingOrder}
          onClose={() => setPayingOrder(null)}
          onSuccess={() => void loadOrders()}
        />
      )}
    </StoreShell>
  );
}
