"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Boxes, DollarSign, RefreshCw, ScrollText } from "lucide-react";
import { useAuth } from "./AuthContext";
import { EmptyState, ErrorState, SkeletonCards, SkeletonTable } from "./StateViews";
import { ApiError, apiFetch } from "@/lib/client-api";
import type {
  LowStockAlert,
  Reservation,
  StockLedgerEntry,
  ValuationReport,
} from "@/lib/types";

export function OverviewClient() {
  const { user, hasScope } = useAuth();
  const [valuation, setValuation] = useState<ValuationReport | null>(null);
  const [lowStock, setLowStock] = useState<LowStockAlert[]>([]);
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [ledger, setLedger] = useState<StockLedgerEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ message: string; requestId?: string } | null>(null);

  const loadDashboard = useCallback(async (showSpinner = true) => {
    if (!user) return;
    if (showSpinner) setLoading(true);
    setError(null);
    try {
      const tasks: Promise<void>[] = [];
      if (hasScope("reports:read")) {
        tasks.push(
          apiFetch<ValuationReport>("/reports/valuation").then((d) => setValuation(d)),
          apiFetch<{ items: LowStockAlert[] }>("/reports/low-stock").then((d) =>
            setLowStock(d.items || []),
          ),
        );
      }
      if (hasScope("orders:read")) {
        tasks.push(
          apiFetch<{ items: Reservation[] }>("/reservations").then((d) =>
            setReservations(d.items || []),
          ),
        );
      }
      if (hasScope("stock:read")) {
        tasks.push(
          apiFetch<{ items: StockLedgerEntry[] }>("/stock/ledger?limit=8").then((d) =>
            setLedger(d.items || []),
          ),
        );
      }
      await Promise.all(tasks);
    } catch (err) {
      if (err instanceof ApiError) {
        setError({ message: err.detail, requestId: err.requestId });
      } else {
        setError({ message: "Could not load dashboard metrics." });
      }
    } finally {
      setLoading(false);
    }
  }, [user, hasScope]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadDashboard(false);
    }, 0);
    return () => clearTimeout(timer);
  }, [loadDashboard]);

  if (loading) {
    return (
      <div className="space-y-6">
        <SkeletonCards count={4} />
        <SkeletonTable rows={5} cols={4} />
      </div>
    );
  }

  if (error) {
    return <ErrorState message={error.message} requestId={error.requestId} onRetry={loadDashboard} />;
  }

  const activeReservations = reservations.filter((r) => r.status === "active").length;
  const totalUnits = valuation?.by_location.reduce((sum, l) => sum + l.total_units, 0) ?? 0;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-end">
        <button
          type="button"
          onClick={() => void loadDashboard()}
          className="touch-target inline-flex items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-xs font-semibold hover:bg-[var(--surface-muted)]"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          Refresh Metrics
        </button>
      </div>

      <section aria-label="Key Inventory Metrics" className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="card-surface p-5">
          <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">
            <span>Total Valuation</span>
            <DollarSign className="h-4 w-4 text-[var(--accent-text)]" aria-hidden="true" />
          </div>
          <p className="mt-2 text-2xl font-bold tabular-nums">
            {valuation ? `$${valuation.total_valuation.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : "—"}
          </p>
        </div>

        <div className="card-surface p-5">
          <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">
            <span>On-Hand Units</span>
            <Boxes className="h-4 w-4 text-[var(--accent-text)]" aria-hidden="true" />
          </div>
          <p className="mt-2 text-2xl font-bold tabular-nums">{totalUnits.toLocaleString()}</p>
        </div>

        <div className="card-surface p-5">
          <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">
            <span>Low Stock Alerts</span>
            <AlertTriangle className="h-4 w-4 text-amber-500" aria-hidden="true" />
          </div>
          <p className="mt-2 text-2xl font-bold tabular-nums">{lowStock.length}</p>
        </div>

        <div className="card-surface p-5">
          <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">
            <span>Active Reservations</span>
            <ScrollText className="h-4 w-4 text-[var(--accent-text)]" aria-hidden="true" />
          </div>
          <p className="mt-2 text-2xl font-bold tabular-nums">{activeReservations}</p>
        </div>
      </section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section aria-labelledby="low-stock-heading" className="card-surface p-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 id="low-stock-heading" className="text-base font-bold">
              Low Stock Alerts
            </h2>
            <Link href="/stock?low_stock=true" className="touch-target inline-flex items-center text-xs font-semibold text-[var(--accent-text)] hover:underline">
              View All
            </Link>
          </div>
          {lowStock.length === 0 ? (
            <EmptyState
              title="All stock levels healthy"
              description="No products are currently at or below their configured reorder points."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-[var(--border)] text-xs uppercase text-[var(--muted)]">
                    <th scope="col" className="py-2 pr-3">SKU</th>
                    <th scope="col" className="py-2 pr-3">Product</th>
                    <th scope="col" className="py-2 pr-3 text-right">Available</th>
                    <th scope="col" className="py-2 text-right">Reorder Pt</th>
                  </tr>
                </thead>
                <tbody>
                  {lowStock.slice(0, 6).map((item) => (
                    <tr key={item.product_id} className="border-b border-[var(--border)] last:border-none">
                      <td className="py-2.5 pr-3 font-mono text-xs">{item.sku}</td>
                      <td className="py-2.5 pr-3 font-medium">{item.name}</td>
                      <td className="py-2.5 pr-3 text-right font-bold" style={{ color: "var(--warn-text)" }}>
                        {item.total_available}
                      </td>
                      <td className="py-2.5 text-right text-[var(--muted)]">{item.reorder_point}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section aria-labelledby="recent-ledger-heading" className="card-surface p-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 id="recent-ledger-heading" className="text-base font-bold">
              Recent Ledger Movements
            </h2>
            <Link href="/ledger" className="touch-target inline-flex items-center text-xs font-semibold text-[var(--accent-text)] hover:underline">
              Full Ledger
            </Link>
          </div>
          {ledger.length === 0 ? (
            <EmptyState
              title="No ledger entries yet"
              description="Stock adjustments, receipts, and fulfillments appear here as an immutable audit trail."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-[var(--border)] text-xs uppercase text-[var(--muted)]">
                    <th scope="col" className="py-2 pr-3">SKU</th>
                    <th scope="col" className="py-2 pr-3">Location</th>
                    <th scope="col" className="py-2 pr-3">Type</th>
                    <th scope="col" className="py-2 text-right">Delta</th>
                  </tr>
                </thead>
                <tbody>
                  {ledger.map((entry) => (
                    <tr key={entry.id} className="border-b border-[var(--border)] last:border-none">
                      <td className="py-2.5 pr-3 font-mono text-xs">{entry.sku}</td>
                      <td className="py-2.5 pr-3 text-xs text-[var(--muted)]">{entry.location_code}</td>
                      <td className="py-2.5 pr-3 text-xs">{entry.movement_type}</td>
                      <td
                        className="py-2.5 text-right font-mono text-xs font-bold"
                        style={{
                          color: entry.quantity_delta >= 0 ? "var(--ok-text)" : "var(--danger-text)",
                        }}
                      >
                        {entry.quantity_delta > 0 ? `+${entry.quantity_delta}` : entry.quantity_delta}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
