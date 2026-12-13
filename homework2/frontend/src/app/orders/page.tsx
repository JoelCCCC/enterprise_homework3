"use client";

import dynamic from "next/dynamic";
import { FormEvent, useCallback, useEffect, useState } from "react";
import { Check, ClipboardList, PackagePlus, Unlock } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useAuth } from "@/components/AuthContext";
import { EmptyState, ErrorState, FormField, SkeletonTable } from "@/components/StateViews";
import { useToast } from "@/components/ToastContext";
import { ApiError, apiFetch } from "@/lib/client-api";
import type { LocationItem, Product, PurchaseOrder, Reservation, Supplier } from "@/lib/types";
import { FieldErrors, validateReservationFields } from "@/lib/validation";

const ReceivePoModal = dynamic(
  () => import("@/components/ReceivePoModal").then((m) => m.ReceivePoModal),
  { ssr: false },
);

export default function OrdersPage() {
  const { user, hasScope } = useAuth();
  const { notify } = useToast();

  const [tab, setTab] = useState<"reservations" | "pos">("reservations");
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [pos, setPos] = useState<PurchaseOrder[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [locations, setLocations] = useState<LocationItem[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ message: string; requestId?: string } | null>(null);

  // Reservation form
  const [orderRef, setOrderRef] = useState("");
  const [resProdId, setResProdId] = useState("");
  const [resLocId, setResLocId] = useState("");
  const [resQty, setResQty] = useState("2");
  const [resTtl, setResTtl] = useState("15");
  const [resStrat, setResStrat] = useState<"FIFO" | "FEFO" | "LIFO">("FEFO");
  const [resTouched, setResTouched] = useState<Record<string, boolean>>({});
  const [resErrors, setResErrors] = useState<FieldErrors>({});
  const [resSubmitting, setResSubmitting] = useState(false);
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);

  // PO form
  const [poSupId, setPoSupId] = useState("");
  const [poLocId, setPoLocId] = useState("");
  const [poProdId, setPoProdId] = useState("");
  const [poQty, setPoQty] = useState("20");
  const [poAsn, setPoAsn] = useState("");
  const [poSubmitting, setPoSubmitting] = useState(false);
  const [receivingPo, setReceivingPo] = useState<PurchaseOrder | null>(null);

  const loadAll = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError(null);
    try {
      const tasks: Promise<void>[] = [
        apiFetch<{ items: Product[] }>("/products?limit=100").then((r) => {
          const items = r.items || [];
          setProducts(items);
          setResProdId((p) => p || items[0]?.id || "");
          setPoProdId((p) => p || items[0]?.id || "");
        }),
        apiFetch<{ items: LocationItem[] }>("/locations?limit=100").then((r) => {
          const items = r.items || [];
          setLocations(items);
          setResLocId((p) => p || items[0]?.id || "");
          setPoLocId((p) => p || items[0]?.id || "");
        }),
      ];

      if (hasScope("orders:read")) {
        tasks.push(
          apiFetch<{ items: Reservation[] }>("/reservations").then((r) =>
            setReservations(r.items || []),
          ),
        );
      }
      if (hasScope("stock:read")) {
        tasks.push(
          apiFetch<{ items: PurchaseOrder[] }>("/purchase-orders").then((r) =>
            setPos(r.items || []),
          ),
        );
      }
      if (hasScope("suppliers:read")) {
        tasks.push(
          apiFetch<{ items: Supplier[] }>("/suppliers").then((r) => {
            const items = r.items || [];
            setSuppliers(items);
            setPoSupId((p) => p || items[0]?.id || "");
          }),
        );
      }
      await Promise.all(tasks);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? { message: err.detail, requestId: err.requestId }
          : { message: "Failed to load orders and reservations." },
      );
    } finally {
      setLoading(false);
    }
  }, [user, hasScope]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadAll();
    }, 0);
    return () => clearTimeout(timer);
  }, [loadAll]);

  const handleCreateReservation = async (e: FormEvent) => {
    e.preventDefault();
    setResTouched({ orderReference: true, productId: true, locationId: true, quantity: true, ttlMinutes: true });
    const errs = validateReservationFields({
      orderReference: orderRef,
      productId: resProdId,
      locationId: resLocId,
      quantity: resQty,
      ttlMinutes: resTtl,
    });
    setResErrors(errs);
    if (Object.keys(errs).length > 0) return;

    setResSubmitting(true);
    try {
      await apiFetch("/reservations", {
        method: "POST",
        body: {
          order_reference: orderRef.trim(),
          product_id: resProdId,
          location_id: resLocId,
          quantity: parseInt(resQty, 10),
          ttl_minutes: parseInt(resTtl, 10),
          allocation_strategy: resStrat,
        },
      });
      notify("Stock reserved with soft-lock.", "success");
      setOrderRef("");
      setResTouched({});
      await loadAll();
    } catch (err) {
      notify(err instanceof ApiError ? err.detail : "Could not reserve stock.", "error");
    } finally {
      setResSubmitting(false);
    }
  };

  const handleReservationAction = async (id: string, action: "fulfill" | "release") => {
    setActionBusyId(id);
    try {
      await apiFetch(`/reservations/${id}/${action}`, {
        method: "POST",
        idempotent: action === "fulfill",
      });
      notify(action === "fulfill" ? "Reservation fulfilled." : "Reservation released.", "success");
      await loadAll();
    } catch (err) {
      notify(err instanceof ApiError ? err.detail : `Failed to ${action} reservation.`, "error");
    } finally {
      setActionBusyId(null);
    }
  };

  const handleCreatePo = async (e: FormEvent) => {
    e.preventDefault();
    const qty = parseInt(poQty, 10);
    if (!poSupId || !poLocId || !poProdId || !Number.isInteger(qty) || qty <= 0) {
      notify("Select supplier, location, product, and a positive quantity.", "error");
      return;
    }

    setPoSubmitting(true);
    try {
      await apiFetch("/purchase-orders", {
        method: "POST",
        idempotent: false,
        body: {
          supplier_id: poSupId,
          location_id: poLocId,
          asn_reference: poAsn.trim(),
          items: [{ product_id: poProdId, quantity: qty }],
        },
      });
      notify("Purchase Order submitted.", "success");
      setPoAsn("");
      await loadAll();
    } catch (err) {
      notify(err instanceof ApiError ? err.detail : "Could not create Purchase Order.", "error");
    } finally {
      setPoSubmitting(false);
    }
  };

  return (
    <AppShell
      title="Inbound POs & Outbound Reservations"
      subtitle="Manage FIFO/FEFO/LIFO soft-lock reservations and supplier purchase order receiving."
    >
      <div className="space-y-6">
        <div role="tablist" aria-label="Order workflows" className="flex flex-wrap gap-2">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "reservations"}
            onClick={() => setTab("reservations")}
            className="touch-target rounded-lg border px-4 py-2 text-sm font-semibold"
            style={
              tab === "reservations"
                ? { backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)", borderColor: "var(--accent-bg)" }
                : { backgroundColor: "var(--surface)", borderColor: "var(--border)", color: "var(--text)" }
            }
          >
            Outbound Reservations ({reservations.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "pos"}
            onClick={() => setTab("pos")}
            className="touch-target rounded-lg border px-4 py-2 text-sm font-semibold"
            style={
              tab === "pos"
                ? { backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)", borderColor: "var(--accent-bg)" }
                : { backgroundColor: "var(--surface)", borderColor: "var(--border)", color: "var(--text)" }
            }
          >
            Inbound Purchase Orders ({pos.length})
          </button>
        </div>

        {loading ? (
          <SkeletonTable rows={5} cols={6} />
        ) : error ? (
          <ErrorState message={error.message} requestId={error.requestId} onRetry={loadAll} />
        ) : tab === "reservations" ? (
          <div className="space-y-6">
            {hasScope("orders:write") && (
              <section aria-labelledby="new-res-heading" className="card-surface p-5">
                <h2 id="new-res-heading" className="mb-4 flex items-center gap-2 text-base font-bold">
                  <ClipboardList className="h-4 w-4 text-[var(--accent-text)]" aria-hidden="true" />
                  Create Stock Reservation
                </h2>
                <form onSubmit={handleCreateReservation} noValidate className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-6 lg:items-start">
                  <FormField id="res-order" label="Order Reference" required error={resTouched.orderReference ? resErrors.orderReference : undefined}>
                    <input
                      id="res-order"
                      value={orderRef}
                      onChange={(e) => setOrderRef(e.target.value)}
                      onBlur={() => {
                        setResTouched((t) => ({ ...t, orderReference: true }));
                        setResErrors(validateReservationFields({ orderReference: orderRef, productId: resProdId, locationId: resLocId, quantity: resQty, ttlMinutes: resTtl }));
                      }}
                      placeholder="ORD-5001"
                      className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
                    />
                  </FormField>

                  <FormField id="res-prod" label="Product" required>
                    <select
                      id="res-prod"
                      value={resProdId}
                      onChange={(e) => setResProdId(e.target.value)}
                      className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
                    >
                      {products.map((p) => (
                        <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>
                      ))}
                    </select>
                  </FormField>

                  <FormField id="res-loc" label="Location" required>
                    <select
                      id="res-loc"
                      value={resLocId}
                      onChange={(e) => setResLocId(e.target.value)}
                      className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
                    >
                      {locations.map((l) => (
                        <option key={l.id} value={l.id}>{l.code}</option>
                      ))}
                    </select>
                  </FormField>

                  <FormField id="res-qty" label="Qty" required error={resTouched.quantity ? resErrors.quantity : undefined}>
                    <input
                      id="res-qty"
                      type="number"
                      min="1"
                      value={resQty}
                      onChange={(e) => setResQty(e.target.value)}
                      className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
                    />
                  </FormField>

                  <FormField id="res-strat" label="Strategy (TTL m)">
                    <div className="flex gap-2">
                      <select
                        id="res-strat"
                        value={resStrat}
                        onChange={(e) => setResStrat(e.target.value as "FIFO" | "FEFO" | "LIFO")}
                        className="touch-target flex-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-2 text-sm"
                      >
                        <option value="FEFO">FEFO</option>
                        <option value="FIFO">FIFO</option>
                        <option value="LIFO">LIFO</option>
                      </select>
                      <input
                        aria-label="TTL Minutes"
                        type="number"
                        min="1"
                        max="1440"
                        value={resTtl}
                        onChange={(e) => setResTtl(e.target.value)}
                        className="touch-target w-16 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-2 text-sm"
                      />
                    </div>
                  </FormField>

                  <div className="lg:pt-6">
                    <button
                      type="submit"
                      disabled={resSubmitting}
                      aria-busy={resSubmitting}
                      className="touch-target w-full rounded-lg px-4 py-2 text-sm font-semibold disabled:opacity-60"
                      style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
                    >
                      {resSubmitting ? "Reserving..." : "Reserve"}
                    </button>
                  </div>
                </form>
              </section>
            )}

            {reservations.length === 0 ? (
              <EmptyState title="No reservations found" description="Create an outbound order reservation above to soft-lock inventory." />
            ) : (
              <section aria-label="Reservations Table" className="card-surface overflow-hidden p-5">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-[var(--border)] text-xs uppercase text-[var(--muted)]">
                        <th scope="col" className="py-2.5 pr-4">Order Ref</th>
                        <th scope="col" className="py-2.5 pr-4">SKU</th>
                        <th scope="col" className="py-2.5 pr-4">Location</th>
                        <th scope="col" className="py-2.5 pr-4 text-right">Qty</th>
                        <th scope="col" className="py-2.5 pr-4">Status</th>
                        <th scope="col" className="py-2.5 pr-4">Expires</th>
                        {hasScope("orders:write") && <th scope="col" className="py-2.5 text-right">Actions</th>}
                      </tr>
                    </thead>
                    <tbody>
                      {reservations.map((r) => (
                        <tr key={r.id} className="border-b border-[var(--border)] last:border-none">
                          <td className="py-3 pr-4 font-medium">{r.order_reference}</td>
                          <td className="py-3 pr-4 font-mono text-xs">{r.sku}</td>
                          <td className="py-3 pr-4 font-mono text-xs">{r.location_code}</td>
                          <td className="py-3 pr-4 text-right tabular-nums">{r.quantity}</td>
                          <td className="py-3 pr-4">
                            <span
                              className="inline-flex rounded-full px-2.5 py-0.5 text-xs font-bold uppercase"
                              style={{
                                backgroundColor: r.status === "active" ? "var(--warn-soft)" : "var(--ok-soft)",
                                color: r.status === "active" ? "var(--warn-text)" : "var(--ok-text)",
                              }}
                            >
                              {r.status}
                            </span>
                          </td>
                          <td className="py-3 pr-4 text-xs text-[var(--muted)]">
                            {new Date(r.expires_at).toLocaleString()}
                          </td>
                          {hasScope("orders:write") && (
                            <td className="py-3 text-right">
                              {r.status === "active" ? (
                                <div className="inline-flex gap-1.5">
                                  <button
                                    type="button"
                                    disabled={actionBusyId === r.id}
                                    onClick={() => void handleReservationAction(r.id, "fulfill")}
                                    className="touch-target inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
                                    style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
                                  >
                                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                                    Fulfill
                                  </button>
                                  <button
                                    type="button"
                                    disabled={actionBusyId === r.id}
                                    onClick={() => void handleReservationAction(r.id, "release")}
                                    className="touch-target inline-flex items-center gap-1 rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
                                    style={{ color: "var(--danger-text)" }}
                                  >
                                    <Unlock className="h-3.5 w-3.5" aria-hidden="true" />
                                    Release
                                  </button>
                                </div>
                              ) : (
                                <span className="text-xs text-[var(--muted)]">—</span>
                              )}
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            )}
          </div>
        ) : (
          <div className="space-y-6">
            {hasScope("stock:write") && (
              <section aria-labelledby="new-po-heading" className="card-surface p-5">
                <h2 id="new-po-heading" className="mb-4 flex items-center gap-2 text-base font-bold">
                  <PackagePlus className="h-4 w-4 text-[var(--accent-text)]" aria-hidden="true" />
                  Create Inbound Purchase Order
                </h2>
                <form onSubmit={handleCreatePo} className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-6 lg:items-end">
                  <FormField id="po-sup" label="Supplier" required>
                    <select
                      id="po-sup"
                      value={poSupId}
                      onChange={(e) => setPoSupId(e.target.value)}
                      className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
                    >
                      {suppliers.map((s) => (
                        <option key={s.id} value={s.id}>{s.name}</option>
                      ))}
                    </select>
                  </FormField>

                  <FormField id="po-loc" label="Destination" required>
                    <select
                      id="po-loc"
                      value={poLocId}
                      onChange={(e) => setPoLocId(e.target.value)}
                      className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
                    >
                      {locations.map((l) => (
                        <option key={l.id} value={l.id}>{l.code}</option>
                      ))}
                    </select>
                  </FormField>

                  <FormField id="po-prod" label="Product" required>
                    <select
                      id="po-prod"
                      value={poProdId}
                      onChange={(e) => setPoProdId(e.target.value)}
                      className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
                    >
                      {products.map((p) => (
                        <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>
                      ))}
                    </select>
                  </FormField>

                  <FormField id="po-qty" label="Qty" required>
                    <input
                      id="po-qty"
                      type="number"
                      min="1"
                      value={poQty}
                      onChange={(e) => setPoQty(e.target.value)}
                      className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
                    />
                  </FormField>

                  <FormField id="po-asn" label="ASN Reference">
                    <input
                      id="po-asn"
                      value={poAsn}
                      onChange={(e) => setPoAsn(e.target.value)}
                      placeholder="ASN-9001"
                      className="touch-target w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
                    />
                  </FormField>

                  <button
                    type="submit"
                    disabled={poSubmitting}
                    aria-busy={poSubmitting}
                    className="touch-target w-full rounded-lg px-4 py-2 text-sm font-semibold disabled:opacity-60"
                    style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
                  >
                    {poSubmitting ? "Submitting..." : "Submit PO"}
                  </button>
                </form>
              </section>
            )}

            {pos.length === 0 ? (
              <EmptyState title="No purchase orders yet" description="Create an inbound purchase order above to schedule supplier deliveries." />
            ) : (
              <section aria-label="Purchase Orders Table" className="card-surface overflow-hidden p-5">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-[var(--border)] text-xs uppercase text-[var(--muted)]">
                        <th scope="col" className="py-2.5 pr-4">PO Number</th>
                        <th scope="col" className="py-2.5 pr-4">ASN Ref</th>
                        <th scope="col" className="py-2.5 pr-4">Status</th>
                        <th scope="col" className="py-2.5 pr-4">Inspection</th>
                        <th scope="col" className="py-2.5 pr-4">Created</th>
                        {hasScope("stock:write") && <th scope="col" className="py-2.5 text-right">Actions</th>}
                      </tr>
                    </thead>
                    <tbody>
                      {pos.map((po) => (
                        <tr key={po.id} className="border-b border-[var(--border)] last:border-none">
                          <td className="py-3 pr-4 font-mono text-xs font-semibold">{po.po_number}</td>
                          <td className="py-3 pr-4 text-xs text-[var(--muted)]">{po.asn_reference || "—"}</td>
                          <td className="py-3 pr-4">
                            <span
                              className="inline-flex rounded-full px-2.5 py-0.5 text-xs font-bold uppercase"
                              style={{
                                backgroundColor: po.status === "received" ? "var(--ok-soft)" : "var(--warn-soft)",
                                color: po.status === "received" ? "var(--ok-text)" : "var(--warn-text)",
                              }}
                            >
                              {po.status.replace("_", " ")}
                            </span>
                          </td>
                          <td className="py-3 pr-4 text-xs capitalize">{po.inspection_status}</td>
                          <td className="py-3 pr-4 text-xs text-[var(--muted)]">
                            {new Date(po.created_at).toLocaleDateString()}
                          </td>
                          {hasScope("stock:write") && (
                            <td className="py-3 text-right">
                              {po.status !== "received" ? (
                                <button
                                  type="button"
                                  onClick={() => setReceivingPo(po)}
                                  className="touch-target rounded-lg px-3.5 py-1.5 text-xs font-semibold"
                                  style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
                                >
                                  Receive
                                </button>
                              ) : (
                                <span className="text-xs text-[var(--muted)]">Completed</span>
                              )}
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            )}
          </div>
        )}
      </div>

      {receivingPo && (
        <ReceivePoModal
          po={receivingPo}
          onClose={() => setReceivingPo(null)}
          onSuccess={() => void loadAll()}
        />
      )}
    </AppShell>
  );
}
