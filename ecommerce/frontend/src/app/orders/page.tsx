"use client";

import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { CreditCard, Eye, XCircle } from "lucide-react";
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

export default function OrdersPage() {
  const router = useRouter();
  const { user, loading: authLoading } = useAuth();
  const { notify } = useToast();

  const [orders, setOrders] = useState<OrderSummary[]>([]);
  const [detail, setDetail] = useState<OrderDetail | null>(null);
  const [payingOrder, setPayingOrder] = useState<OrderSummary | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ message: string; requestId?: string } | null>(null);

  const loadOrders = useCallback(async () => {
    if (!user) {
      setLoading(false);
      return;
    }
    setError(null);
    try {
      const res = await apiFetch<{ items: OrderSummary[] }>("/orders");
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
  }, [user]);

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
      notify(`Order ${order.order_number} cancelled/refunded.`, "info");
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
      title="Orders & Payments"
      subtitle="Complete pending payments before reservation TTL expires, or inspect/cancel existing orders."
    >
      {!authLoading && !user ? (
        <EmptyState
          title="Sign in to view your orders"
          description="Your order history and payment status are tied to your authenticated account."
          actionLabel="Sign In"
          onAction={() => router.push("/login")}
        />
      ) : loading ? (
        <SkeletonTable rows={5} cols={6} />
      ) : error ? (
        <ErrorState message={error.message} requestId={error.requestId} onRetry={loadOrders} />
      ) : orders.length === 0 ? (
        <EmptyState
          title="No orders yet"
          description="Add products to your cart and complete checkout to place your first order."
          actionLabel="Shop Catalog"
          onAction={() => router.push("/")}
        />
      ) : (
        <div className="space-y-6">
          <section aria-label="Orders Table" className="card-surface overflow-hidden p-5">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-[var(--border)] text-xs uppercase text-[var(--muted)]">
                    <th scope="col" className="py-2.5 pr-4">Order #</th>
                    <th scope="col" className="py-2.5 pr-4">Status</th>
                    <th scope="col" className="py-2.5 pr-4">Promo</th>
                    <th scope="col" className="py-2.5 pr-4 text-right">Total</th>
                    <th scope="col" className="py-2.5 pr-4">Placed</th>
                    <th scope="col" className="py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {orders.map((o) => (
                    <tr key={o.id} className="border-b border-[var(--border)] last:border-none">
                      <td className="py-3 pr-4 font-mono text-xs font-semibold">{o.order_number}</td>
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
                            className="touch-target inline-flex items-center gap-1 rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-semibold"
                          >
                            <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                            Items
                          </button>
                          {o.status === "pending_payment" && (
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
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {detail && (
            <section aria-labelledby="order-detail-heading" className="card-surface p-5">
              <div className="mb-3 flex items-center justify-between border-b border-[var(--border)] pb-3">
                <h2 id="order-detail-heading" className="text-base font-bold">
                  Order {detail.order_number} Breakdown
                </h2>
                <button
                  type="button"
                  onClick={() => setDetail(null)}
                  className="touch-target rounded-lg border border-[var(--border)] px-3 py-1 text-xs font-semibold"
                >
                  Close
                </button>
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
              <div className="mt-4 flex flex-wrap justify-end gap-6 border-t border-[var(--border)] pt-3 text-xs text-[var(--muted)]">
                <span>Subtotal: ${detail.subtotal.toFixed(2)}</span>
                <span>Discount: -${detail.discount_amount.toFixed(2)}</span>
                <span>Tax: ${detail.tax_amount.toFixed(2)}</span>
                <span>Shipping: ${detail.shipping_amount.toFixed(2)}</span>
                <span className="font-bold text-[var(--text)]">Total: ${detail.total_amount.toFixed(2)}</span>
              </div>
            </section>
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
