import Image from "next/image";
import Link from "next/link";
import { AppShell } from "@/components/AppShell";
import { OverviewClient } from "@/components/OverviewClient";

export default function HomePage() {
  return (
    <AppShell
      title="Inventory Overview"
      subtitle="Real-time warehouse valuation, stock health, and recent ledger activity."
    >
      <div className="relative mb-6 overflow-hidden rounded-xl border border-[var(--border)]">
        <Image
          src="/images/warehouse-hero.webp"
          alt="Multi-warehouse logistics network overview"
          width={960}
          height={280}
          priority
          sizes="(max-width: 768px) 100vw, (max-width: 1280px) 80vw, 960px"
          className="h-36 w-full object-cover sm:h-44"
        />
        <div className="absolute inset-0 flex flex-col justify-center bg-gradient-to-r from-slate-950/90 via-slate-950/65 to-transparent p-5 sm:p-7">
          <p className="text-xs font-semibold uppercase tracking-wider text-sky-300">
            Transactional Control Plane
          </p>
          <h2 className="mt-1 max-w-lg text-lg font-bold text-white sm:text-xl">
            Atomic Stock Integrity &amp; Multi-Location Fulfillment
          </h2>
          <div className="mt-3 flex flex-wrap gap-2">
            <Link
              href="/stock"
              className="touch-target inline-flex items-center rounded-lg px-4 py-2 text-xs font-semibold"
              style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
            >
              Manage Stock Levels
            </Link>
            <Link
              href="/orders"
              className="touch-target inline-flex items-center rounded-lg border border-white/30 bg-slate-900/70 px-4 py-2 text-xs font-semibold text-white"
            >
              POs &amp; Reservations
            </Link>
          </div>
        </div>
      </div>

      <OverviewClient />
    </AppShell>
  );
}
