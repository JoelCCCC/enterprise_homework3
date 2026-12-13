"use client";

import { useCallback, useEffect, useState } from "react";
import { ChevronRight, RefreshCw } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useAuth } from "@/components/AuthContext";
import { EmptyState, ErrorState, SkeletonTable } from "@/components/StateViews";
import { ApiError, apiFetch } from "@/lib/client-api";
import type { StockLedgerEntry } from "@/lib/types";

export default function LedgerPage() {
  const { user } = useAuth();
  const [entries, setEntries] = useState<StockLedgerEntry[]>([]);
  const [nextCursor, setNextCursor] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<{ message: string; requestId?: string } | null>(null);

  const loadInitial = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{ items: StockLedgerEntry[]; next_cursor: string }>(
        "/stock/ledger?limit=25",
      );
      setEntries(res.items || []);
      setNextCursor(res.next_cursor || "");
    } catch (err) {
      setError(
        err instanceof ApiError
          ? { message: err.detail, requestId: err.requestId }
          : { message: "Failed to load stock ledger." },
      );
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadInitial();
    }, 0);
    return () => clearTimeout(timer);
  }, [loadInitial]);

  const loadMore = async () => {
    if (!nextCursor) return;
    setLoadingMore(true);
    try {
      const res = await apiFetch<{ items: StockLedgerEntry[]; next_cursor: string }>(
        `/stock/ledger?limit=25&cursor=${encodeURIComponent(nextCursor)}`,
      );
      setEntries((prev) => [...prev, ...(res.items || [])]);
      setNextCursor(res.next_cursor || "");
    } catch (err) {
      setError(
        err instanceof ApiError
          ? { message: err.detail, requestId: err.requestId }
          : { message: "Failed to load older ledger entries." },
      );
    } finally {
      setLoadingMore(false);
    }
  };

  return (
    <AppShell
      title="Immutable Stock Ledger"
      subtitle="Append-only cryptographic movement history with cursor pagination."
    >
      <div className="space-y-4">
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => void loadInitial()}
            className="touch-target inline-flex items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-xs font-semibold"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Refresh Ledger
          </button>
        </div>

        {loading ? (
          <SkeletonTable rows={8} cols={7} />
        ) : error ? (
          <ErrorState message={error.message} requestId={error.requestId} onRetry={loadInitial} />
        ) : entries.length === 0 ? (
          <EmptyState title="Ledger is empty" description="No stock movements have been recorded yet." />
        ) : (
          <section aria-label="Stock Ledger Table" className="card-surface overflow-hidden p-5">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-[var(--border)] text-xs uppercase text-[var(--muted)]">
                    <th scope="col" className="py-2.5 pr-4">Timestamp</th>
                    <th scope="col" className="py-2.5 pr-4">SKU</th>
                    <th scope="col" className="py-2.5 pr-4">Location</th>
                    <th scope="col" className="py-2.5 pr-4">Movement</th>
                    <th scope="col" className="py-2.5 pr-4 text-right">Delta</th>
                    <th scope="col" className="py-2.5 pr-4 text-right">Balance After</th>
                    <th scope="col" className="py-2.5 pr-4">Reason</th>
                    <th scope="col" className="py-2.5">Actor</th>
                  </tr>
                </thead>
                <tbody>
                  {entries.map((l) => (
                    <tr key={l.id} className="border-b border-[var(--border)] last:border-none">
                      <td className="py-2.5 pr-4 text-xs text-[var(--muted)] whitespace-nowrap">
                        {new Date(l.created_at).toLocaleString()}
                      </td>
                      <td className="py-2.5 pr-4 font-mono text-xs">{l.sku}</td>
                      <td className="py-2.5 pr-4 font-mono text-xs">{l.location_code}</td>
                      <td className="py-2.5 pr-4 text-xs">{l.movement_type}</td>
                      <td
                        className="py-2.5 pr-4 text-right font-mono text-xs font-bold"
                        style={{
                          color: l.quantity_delta >= 0 ? "var(--ok-text)" : "var(--danger-text)",
                        }}
                      >
                        {l.quantity_delta > 0 ? `+${l.quantity_delta}` : l.quantity_delta}
                      </td>
                      <td className="py-2.5 pr-4 text-right font-mono text-xs tabular-nums">
                        {l.balance_after}
                      </td>
                      <td className="py-2.5 pr-4 font-mono text-xs text-[var(--muted)]">
                        {l.reason_code || "—"}
                      </td>
                      <td className="py-2.5 font-mono text-xs text-[var(--muted)]">
                        {l.actor_id.slice(0, 8)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {nextCursor && (
              <div className="mt-4 flex justify-center border-t border-[var(--border)] pt-4">
                <button
                  type="button"
                  disabled={loadingMore}
                  aria-busy={loadingMore}
                  onClick={() => void loadMore()}
                  className="touch-target inline-flex items-center gap-2 rounded-lg border border-[var(--border)] px-4 py-2 text-sm font-semibold disabled:opacity-60"
                >
                  <span>{loadingMore ? "Loading..." : "Load Older Entries"}</span>
                  <ChevronRight className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            )}
          </section>
        )}
      </div>
    </AppShell>
  );
}
