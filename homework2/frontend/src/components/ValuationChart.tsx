"use client";

import type { ValuationByLocation } from "@/lib/types";

export function ValuationChart({ data }: { data: ValuationByLocation[] }) {
  const maxValue = Math.max(...data.map((d) => d.total_value), 1);

  return (
    <div className="space-y-3" role="img" aria-label="Inventory valuation bar chart by location">
      {data.map((row) => {
        const pct = Math.max(2, Math.round((row.total_value / maxValue) * 100));
        return (
          <div key={row.location_code} className="space-y-1">
            <div className="flex items-center justify-between text-xs">
              <span className="font-mono font-semibold">
                {row.location_code} <span className="font-sans font-normal text-[var(--muted)]">({row.location_name})</span>
              </span>
              <span className="font-semibold tabular-nums">
                ${row.total_value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ({row.total_units} units)
              </span>
            </div>
            <svg viewBox="0 0 100 4" preserveAspectRatio="none" className="h-3 w-full overflow-hidden rounded-full bg-[var(--surface-muted)]" aria-hidden="true">
              <rect x="0" y="0" width={pct} height="4" rx="2" fill="var(--accent-bg)" />
            </svg>
          </div>
        );
      })}
    </div>
  );
}
