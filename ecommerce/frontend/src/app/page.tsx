import Image from "next/image";
import Link from "next/link";
import { CatalogBrowser } from "@/components/CatalogBrowser";
import { StoreShell } from "@/components/StoreShell";

export default function StorefrontHomePage() {
  return (
    <StoreShell>
      <div className="relative mb-6 overflow-hidden rounded-xl border border-[var(--border)]">
        <Image
          src="/images/store-hero.webp"
          alt="Acme Store hardware and accessories"
          width={960}
          height={300}
          priority
          sizes="(max-width: 768px) 100vw, (max-width: 1280px) 90vw, 1200px"
          className="h-44 w-full object-cover sm:h-52"
        />
        <div className="absolute inset-0 flex flex-col justify-center bg-gradient-to-r from-slate-950/90 via-slate-950/65 to-transparent p-6 sm:p-8">
          <p className="text-xs font-semibold uppercase tracking-wider text-sky-300">
            Real-Time Warehouse Sync
          </p>
          <h1 className="mt-1 max-w-xl text-2xl font-bold text-white sm:text-3xl">
            Enterprise Hardware &amp; Workspace Gear
          </h1>
          <p className="mt-1.5 max-w-lg text-xs text-slate-200 sm:text-sm">
            Every checkout creates an atomic 15-minute soft-lock reservation directly in our inventory control plane. Use promo code <code className="rounded bg-white/15 px-1.5 py-0.5 font-mono text-sky-200">WELCOME10</code> on orders $25+.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Link
              href="/cart"
              className="touch-target inline-flex items-center rounded-lg px-4 py-2 text-xs font-semibold"
              style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
            >
              View Cart &amp; Checkout
            </Link>
          </div>
        </div>
      </div>

      <CatalogBrowser />
    </StoreShell>
  );
}
