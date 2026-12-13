"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useState } from "react";
import { Download, ExternalLink, RefreshCw } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useAuth } from "@/components/AuthContext";
import { EmptyState, ErrorState, SkeletonCards, SkeletonTable } from "@/components/StateViews";
import { ApiError, apiFetch } from "@/lib/client-api";
import type {
  DeadStockItem,
  LowStockAlert,
  TurnoverItem,
  ValuationReport,
} from "@/lib/types";

const ValuationChart = dynamic(
  () => import("@/components/ValuationChart").then((m) => m.ValuationChart),
  {
    ssr: false,
    loading: () => <div className="h-32 animate-pulse rounded-lg bg-[var(--surface-muted)]" />,
  },
);

export default function ReportsPage() {
  const { user } = useAuth();
  const [valuation, setValuation] = useState<ValuationReport | null>(null);
  const [lowStock, setLowStock] = useState<LowStockAlert[]>([]);
  const [deadStock, setDeadStock] = useState<DeadStockItem[]>([]);
  const [turnover, setTurnover] = useState<TurnoverItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ message: string; requestId?: string } | null>(null);

  const loadReports = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError(null);
    try {
      const [val, low, dead, turn] = await Promise.all([
        apiFetch<ValuationReport>("/reports/valuation"),
        apiFetch<{ items: LowStockAlert[] }>("/reports/low-stock"),
        apiFetch<{ items: DeadStockItem[] }>("/reports/dead-stock"),
        apiFetch<{ items: TurnoverItem[] }>("/reports/turnover"),
      ]);
      setValuation(val);
      setLowStock(low.items || []);
      setDeadStock(dead.items || []);
      setTurnover(turn.items || []);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? { message: err.detail, requestId: err.requestId }
          : { message: "Failed to load inventory analytics." },
      );
    } finally {
      setLoading(false);
    }
  }, [user]);

  const downloadCsv = async (endpoint: string, filename: string) => {
    try {
      const csvText = await apiFetch<string>(`${endpoint}?format=csv`);
      const blob = new Blob([csvText], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? { message: err.detail, requestId: err.requestId }
          : { message: "Failed to download CSV report." },
      );
    }
  };

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadReports();
    }, 0);
    return () => clearTimeout(timer);
  }, [loadReports]);

  return (
    <AppShell
      title="Analytics & Inventory Reports"
      subtitle="Location valuation, low-stock reorder alerts, 90-day dead stock, and 30-day turnover ratios."
    >
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-2">
            <a
              href="/api/reporting/system"
              target="_blank"
              rel="noopener noreferrer"
              className="touch-target inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold"
              style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
            >
              Open Django Reporting Hub
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
            <button
              type="button"
              onClick={() => void downloadCsv("/reports/valuation", "valuation-report.csv")}
              className="touch-target inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs font-semibold"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              Valuation CSV
            </button>
            <button
              type="button"
              onClick={() => void downloadCsv("/reports/low-stock", "low-stock-report.csv")}
              className="touch-target inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs font-semibold"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              Low Stock CSV
            </button>
            <button
              type="button"
              onClick={() => void downloadCsv("/reports/orders", "inventory-orders-report.csv")}
              className="touch-target inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs font-semibold"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              Orders CSV
            </button>
          </div>
          <button
            type="button"
            onClick={() => void loadReports()}
            className="touch-target inline-flex items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-xs font-semibold"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Refresh Reports
          </button>
        </div>

        {loading ? (
          <div className="space-y-6">
            <SkeletonCards count={2} />
            <SkeletonTable rows={5} cols={4} />
          </div>
        ) : error ? (
          <ErrorState message={error.message} requestId={error.requestId} onRetry={loadReports} />
        ) : (
          <>
            <section aria-labelledby="val-heading" className="card-surface p-5">
              <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
                <h2 id="val-heading" className="text-base font-bold">
                  Inventory Valuation by Location
                </h2>
                <p className="text-lg font-bold tabular-nums text-[var(--accent-text)]">
                  Total: $
                  {(valuation?.total_valuation ?? 0).toLocaleString(undefined, {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}
                </p>
              </div>
              {valuation && valuation.by_location.length > 0 ? (
                <ValuationChart data={valuation.by_location} />
              ) : (
                <EmptyState title="No valuation data" description="Add products and stock to see location valuation." />
              )}
            </section>

            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              <section aria-labelledby="low-rep-heading" className="card-surface p-5">
                <h2 id="low-rep-heading" className="mb-3 text-base font-bold">
                  Low Stock Reorder Alerts ({lowStock.length})
                </h2>
                {lowStock.length === 0 ? (
                  <p className="text-sm text-[var(--muted)]">All products exceed their reorder point.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead>
                        <tr className="border-b border-[var(--border)] text-xs uppercase text-[var(--muted)]">
                          <th scope="col" className="py-2 pr-3">SKU</th>
                          <th scope="col" className="py-2 pr-3">Product</th>
                          <th scope="col" className="py-2 pr-3 text-right">Available</th>
                          <th scope="col" className="py-2 text-right">Reorder</th>
                        </tr>
                      </thead>
                      <tbody>
                        {lowStock.map((item) => (
                          <tr key={item.product_id} className="border-b border-[var(--border)] last:border-none">
                            <td className="py-2.5 pr-3 font-mono text-xs">{item.sku}</td>
                            <td className="py-2.5 pr-3">{item.name}</td>
                            <td className="py-2.5 pr-3 text-right font-bold" style={{ color: "var(--warn-text)" }}>
                              {item.total_available}
                            </td>
                            <td className="py-2.5 text-right">{item.reorder_point}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              <section aria-labelledby="dead-rep-heading" className="card-surface p-5">
                <h2 id="dead-rep-heading" className="mb-3 text-base font-bold">
                  Dead Stock (90+ Days No Outbound) ({deadStock.length})
                </h2>
                {deadStock.length === 0 ? (
                  <p className="text-sm text-[var(--muted)]">No stagnant inventory detected.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead>
                        <tr className="border-b border-[var(--border)] text-xs uppercase text-[var(--muted)]">
                          <th scope="col" className="py-2 pr-3">SKU</th>
                          <th scope="col" className="py-2 pr-3">Product</th>
                          <th scope="col" className="py-2 pr-3 text-right">On-Hand</th>
                          <th scope="col" className="py-2">Last Outbound</th>
                        </tr>
                      </thead>
                      <tbody>
                        {deadStock.map((d) => (
                          <tr key={d.product_id} className="border-b border-[var(--border)] last:border-none">
                            <td className="py-2.5 pr-3 font-mono text-xs">{d.sku}</td>
                            <td className="py-2.5 pr-3">{d.name}</td>
                            <td className="py-2.5 pr-3 text-right tabular-nums">{d.on_hand}</td>
                            <td className="py-2.5 text-xs text-[var(--muted)]">
                              {d.last_movement_at ? new Date(d.last_movement_at).toLocaleDateString() : "Never"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </div>

            <section aria-labelledby="turnover-heading" className="card-surface p-5">
              <h2 id="turnover-heading" className="mb-3 text-base font-bold">
                30-Day Inventory Turnover
              </h2>
              {turnover.length === 0 ? (
                <p className="text-sm text-[var(--muted)]">No turnover data available yet.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-[var(--border)] text-xs uppercase text-[var(--muted)]">
                        <th scope="col" className="py-2 pr-4">SKU</th>
                        <th scope="col" className="py-2 pr-4">Product</th>
                        <th scope="col" className="py-2 pr-4 text-right">Units Out (30d)</th>
                        <th scope="col" className="py-2 pr-4 text-right">Current On-Hand</th>
                        <th scope="col" className="py-2 text-right">Turnover Ratio</th>
                      </tr>
                    </thead>
                    <tbody>
                      {turnover.map((t) => (
                        <tr key={t.sku} className="border-b border-[var(--border)] last:border-none">
                          <td className="py-2.5 pr-4 font-mono text-xs">{t.sku}</td>
                          <td className="py-2.5 pr-4">{t.name}</td>
                          <td className="py-2.5 pr-4 text-right tabular-nums">{t.units_out_30d}</td>
                          <td className="py-2.5 pr-4 text-right tabular-nums">{t.current_on_hand}</td>
                          <td className="py-2.5 text-right font-semibold tabular-nums">{t.turnover_ratio_30d}x</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </AppShell>
  );
}
