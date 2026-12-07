"use client";

import type { SalesReport } from "@/lib/types";

export function SalesChart({ products }: { products: SalesReport["top_products"] }) {
  const maxRev = Math.max(...products.map((p) => p.revenue), 1);

  return (
    <div className="space-y-3" role="img" aria-label="Top selling products revenue chart">
      {products.map((p) => {
        const pct = Math.max(3, Math.round((p.revenue / maxRev) * 100));
        return (
          <div key={p.sku} className="space-y-1">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium">
                <code className="mr-1.5 font-mono text-[var(--muted)]">{p.sku}</code>
                {p.title}
              </span>
              <span className="font-semibold tabular-nums">
                ${p.revenue.toFixed(2)} ({p.units_sold} sold)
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
