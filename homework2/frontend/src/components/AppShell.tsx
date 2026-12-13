"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  LayoutDashboard,
  Boxes,
  Package,
  MapPin,
  ClipboardList,
  ArrowLeftRight,
  ScrollText,
  BarChart3,
  ShieldCheck,
  LogOut,
  Menu,
  X,
  Sun,
  Moon,
  Monitor,
} from "lucide-react";
import { useAuth } from "./AuthContext";
import { useToast } from "./ToastContext";

type ThemePref = "system" | "light" | "dark";

interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string; "aria-hidden"?: boolean }>;
  requiredScope?: string;
}

const NAV_ITEMS: NavItem[] = [
  { href: "/", label: "Overview", icon: LayoutDashboard },
  { href: "/stock", label: "Stock Levels", icon: Boxes, requiredScope: "stock:read" },
  { href: "/products", label: "Products", icon: Package, requiredScope: "products:read" },
  { href: "/locations", label: "Locations & Suppliers", icon: MapPin, requiredScope: "locations:read" },
  { href: "/orders", label: "POs & Reservations", icon: ClipboardList, requiredScope: "orders:read" },
  { href: "/transfers", label: "Transfers", icon: ArrowLeftRight, requiredScope: "transfers:read" },
  { href: "/ledger", label: "Stock Ledger", icon: ScrollText, requiredScope: "stock:read" },
  { href: "/reports", label: "Reports", icon: BarChart3, requiredScope: "reports:read" },
  { href: "/settings", label: "Security & Audit", icon: ShieldCheck, requiredScope: "audit:read" },
];

export function AppShell({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, loading, logout, hasScope } = useAuth();
  const { notify } = useToast();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [theme, setTheme] = useState<ThemePref>("system");

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    if (!loading && !user) {
      router.replace("/login");
    }
  }, [loading, user, router]);

  const cycleTheme = () => {
    const next: ThemePref = theme === "system" ? "dark" : theme === "dark" ? "light" : "system";
    setTheme(next);
    if (next === "system") {
      delete document.documentElement.dataset.theme;
    } else {
      document.documentElement.dataset.theme = next;
    }
  };

  const handleLogout = async () => {
    await logout();
    notify("Signed out securely.", "info");
    router.replace("/login");
  };

  const visibleNav = NAV_ITEMS.filter((item) => {
    if (!item.requiredScope) return true;
    return hasScope(item.requiredScope) || (item.href === "/settings" && hasScope("webhooks:write"));
  });

  if (loading || !user) {
    return (
      <div className="mx-auto max-w-7xl px-4 py-8">
        <div className="card-surface h-16 animate-pulse" />
        <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="card-surface h-28 animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  const ThemeIcon = theme === "dark" ? Moon : theme === "light" ? Sun : Monitor;

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <header className="sticky top-0 z-30 border-b border-[var(--border)] bg-[var(--surface)]">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-2.5 sm:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen((o) => !o)}
              aria-label={mobileOpen ? "Close navigation menu" : "Open navigation menu"}
              aria-expanded={mobileOpen}
              aria-controls="mobile-nav-drawer"
              className="touch-target inline-flex items-center justify-center rounded-lg border border-[var(--border)] p-2 lg:hidden"
            >
              {mobileOpen ? <X className="h-5 w-5" aria-hidden="true" /> : <Menu className="h-5 w-5" aria-hidden="true" />}
            </button>
            <Link href="/" className="touch-target flex items-center gap-2.5 rounded-lg pr-2">
              <Image
                src="/images/brand-mark.webp"
                alt="Acme Inventory Control Plane"
                width={36}
                height={36}
                priority
                sizes="36px"
                className="rounded-lg"
              />
              <div>
                <span className="block text-sm font-bold leading-tight">Acme Inventory</span>
                <span className="block text-xs text-[var(--muted)]">Control Plane</span>
              </div>
            </Link>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={cycleTheme}
              aria-label={`Theme preference: ${theme}. Activate to switch.`}
              title={`Theme: ${theme}`}
              className="touch-target inline-flex items-center justify-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] px-3 py-2 text-xs font-semibold"
            >
              <ThemeIcon className="h-4 w-4" aria-hidden="true" />
              <span className="hidden capitalize sm:inline">{theme}</span>
            </button>

            <div className="hidden rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] px-3 py-1.5 text-right sm:block">
              <p className="text-xs font-semibold leading-tight">
                {user.full_name || user.email || user.actor_id?.slice(0, 8)}
              </p>
              <p className="text-[11px] uppercase tracking-wide text-[var(--muted)]">
                {user.role.replace("_", " ")}
              </p>
            </div>

            <button
              type="button"
              onClick={handleLogout}
              className="touch-target inline-flex items-center justify-center gap-1.5 rounded-lg border border-[var(--border)] px-3 py-2 text-xs font-semibold hover:bg-[var(--surface-muted)]"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
              <span className="hidden sm:inline">Sign Out</span>
            </button>
          </div>
        </div>
      </header>

      <div className="mx-auto flex max-w-7xl gap-6 px-4 py-6 sm:px-6">
        <aside className="hidden w-60 shrink-0 lg:block">
          <nav aria-label="Primary navigation" className="sticky top-20 flex flex-col gap-1">
            {visibleNav.map((item) => {
              const active = pathname === item.href;
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setMobileOpen(false)}
                  aria-current={active ? "page" : undefined}
                  className="touch-target flex items-center gap-3 rounded-lg px-3.5 py-2.5 text-sm font-medium transition-colors"
                  style={
                    active
                      ? { backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }
                      : { color: "var(--text)" }
                  }
                >
                  <Icon className="h-4 w-4 shrink-0" aria-hidden={true} />
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </nav>
        </aside>

        {mobileOpen && (
          <div
            id="mobile-nav-drawer"
            role="dialog"
            aria-modal="true"
            aria-label="Mobile navigation"
            className="fixed inset-0 z-40 flex lg:hidden"
          >
            <div
              className="fixed inset-0 bg-black/50"
              onClick={() => setMobileOpen(false)}
              aria-hidden="true"
            />
            <nav
              aria-label="Mobile primary navigation"
              className="relative z-10 flex w-72 max-w-[85vw] flex-col gap-1 border-r border-[var(--border)] bg-[var(--surface)] p-4"
            >
              <div className="mb-3 flex items-center justify-between border-b border-[var(--border)] pb-3">
                <span className="text-sm font-bold">Navigation</span>
                <button
                  type="button"
                  onClick={() => setMobileOpen(false)}
                  aria-label="Close navigation menu"
                  className="touch-target inline-flex items-center justify-center rounded-lg p-2"
                >
                  <X className="h-5 w-5" aria-hidden="true" />
                </button>
              </div>
              {visibleNav.map((item) => {
                const active = pathname === item.href;
                const Icon = item.icon;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    aria-current={active ? "page" : undefined}
                    className="touch-target flex items-center gap-3 rounded-lg px-3.5 py-2.5 text-sm font-medium"
                    style={
                      active
                        ? { backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }
                        : { color: "var(--text)" }
                    }
                  >
                    <Icon className="h-4 w-4 shrink-0" aria-hidden={true} />
                    <span>{item.label}</span>
                  </Link>
                );
              })}
            </nav>
          </div>
        )}

        <main id="main-content" className="min-w-0 flex-1">
          <div className="mb-6">
            <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
            {subtitle && <p className="mt-1 text-sm text-[var(--muted)]">{subtitle}</p>}
          </div>
          {children}
        </main>
      </div>
    </div>
  );
}
