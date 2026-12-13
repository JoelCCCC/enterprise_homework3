"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  ShoppingBag,
  ShoppingCart,
  ReceiptText,
  SlidersHorizontal,
  BarChart3,
  ExternalLink,
  LogIn,
  LogOut,
  Menu,
  X,
  Sun,
  Moon,
  Monitor,
  UserPlus,
  Truck,
  ShieldCheck,
  RotateCcw,
} from "lucide-react";
import { useAuth } from "./AuthContext";
import { useToast } from "./ToastContext";

type ThemePref = "system" | "light" | "dark";

export function StoreShell({
  title,
  subtitle,
  children,
}: {
  title?: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, cartCount, logout, isStaff, hasScope } = useAuth();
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
    router.push("/");
  };

  const canViewReports = isStaff && hasScope("reports:read");

  const navItems = [
    { href: "/", label: "Storefront", icon: ShoppingBag, show: true, badge: 0 },
    { href: "/cart", label: "Cart", icon: ShoppingCart, show: true, badge: cartCount },
    { href: "/orders", label: "Orders", icon: ReceiptText, show: Boolean(user), badge: 0 },
    { href: "/admin", label: "Merchant Console", icon: SlidersHorizontal, show: isStaff, badge: 0 },
  ].filter((item) => item.show);

  const ThemeIcon = theme === "dark" ? Moon : theme === "light" ? Sun : Monitor;

  return (
    <div className="flex min-h-screen flex-col bg-[var(--bg)] text-[var(--text)]">
      <div
        className="border-b border-[var(--border)] px-4 py-1.5 text-center text-xs font-medium"
        style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
      >
        Free shipping on orders $100+ · Use{" "}
        <code className="rounded bg-white/20 px-1.5 py-0.5 font-mono font-bold">WELCOME10</code> for 10% off $25+ or{" "}
        <code className="rounded bg-white/20 px-1.5 py-0.5 font-mono font-bold">SAVE20</code> for $20 off $150+
      </div>

      <header className="sticky top-0 z-30 border-b border-[var(--border)] bg-[var(--surface)]">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-2.5 sm:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen((o) => !o)}
              aria-label={mobileOpen ? "Close menu" : "Open menu"}
              aria-expanded={mobileOpen}
              aria-controls="store-mobile-nav"
              className="touch-target inline-flex items-center justify-center rounded-lg border border-[var(--border)] p-2 md:hidden"
            >
              {mobileOpen ? <X className="h-5 w-5" aria-hidden="true" /> : <Menu className="h-5 w-5" aria-hidden="true" />}
            </button>

            <Link href="/" className="touch-target flex items-center gap-2.5 rounded-lg pr-2">
              <Image
                src="/images/store-logo.webp"
                alt="Acme Commerce Storefront"
                width={36}
                height={36}
                priority
                sizes="36px"
                className="rounded-lg"
              />
              <div>
                <span className="block text-sm font-bold leading-tight">Acme Store</span>
                <span className="block text-xs text-[var(--muted)]">Enterprise Hardware</span>
              </div>
            </Link>
          </div>

          <nav aria-label="Primary navigation" className="hidden items-center gap-1 md:flex">
            {navItems.map((item) => {
              const active = pathname === item.href;
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className="touch-target inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium transition-colors"
                  style={
                    active
                      ? { backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }
                      : { color: "var(--text)" }
                  }
                >
                  <Icon className="h-4 w-4" aria-hidden="true" />
                  <span>{item.label}</span>
                  {item.badge > 0 && (
                    <span
                      className="inline-flex min-w-5 items-center justify-center rounded-full px-1.5 py-0.5 text-[11px] font-bold tabular-nums"
                      style={
                        active
                          ? { backgroundColor: "rgba(255,255,255,0.22)", color: "var(--accent-fg)" }
                          : { backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }
                      }
                    >
                      {item.badge}
                    </span>
                  )}
                </Link>
              );
            })}
            {canViewReports && (
              <a
                href="/api/reporting"
                target="_blank"
                rel="noopener noreferrer"
                className="touch-target inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-sm font-medium text-[var(--text)] transition-colors hover:bg-[var(--surface-muted)]"
              >
                <BarChart3 className="h-4 w-4 text-[var(--accent-text)]" aria-hidden="true" />
                <span>Reports</span>
                <ExternalLink className="h-3 w-3 text-[var(--muted)]" aria-hidden="true" />
              </a>
            )}
          </nav>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={cycleTheme}
              aria-label={`Theme: ${theme}. Activate to switch.`}
              className="touch-target inline-flex items-center justify-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] px-3 py-2 text-xs font-semibold"
            >
              <ThemeIcon className="h-4 w-4" aria-hidden="true" />
              <span className="hidden capitalize lg:inline">{theme}</span>
            </button>

            {user ? (
              <>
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
              </>
            ) : (
              <div className="flex items-center gap-2">
                <Link
                  href="/register"
                  className="touch-target hidden items-center gap-1.5 rounded-lg border border-[var(--border)] px-3 py-2 text-xs font-semibold sm:inline-flex"
                >
                  <UserPlus className="h-4 w-4" aria-hidden="true" />
                  Register
                </Link>
                <Link
                  href="/login"
                  className="touch-target inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold"
                  style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
                >
                  <LogIn className="h-4 w-4" aria-hidden="true" />
                  Sign In
                </Link>
              </div>
            )}
          </div>
        </div>
      </header>

      {mobileOpen && (
        <div
          id="store-mobile-nav"
          role="dialog"
          aria-modal="true"
          aria-label="Mobile storefront navigation"
          className="fixed inset-0 z-40 flex md:hidden"
        >
          <div className="fixed inset-0 bg-black/50" onClick={() => setMobileOpen(false)} aria-hidden="true" />
          <nav
            aria-label="Mobile navigation"
            className="relative z-10 flex w-72 max-w-[85vw] flex-col gap-1 border-r border-[var(--border)] bg-[var(--surface)] p-4"
          >
            <div className="mb-3 flex items-center justify-between border-b border-[var(--border)] pb-3">
              <span className="text-sm font-bold">Acme Store</span>
              <button
                type="button"
                onClick={() => setMobileOpen(false)}
                aria-label="Close navigation"
                className="touch-target inline-flex items-center justify-center rounded-lg p-2"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
            {navItems.map((item) => {
              const active = pathname === item.href;
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setMobileOpen(false)}
                  aria-current={active ? "page" : undefined}
                  className="touch-target flex items-center justify-between rounded-lg px-3.5 py-2.5 text-sm font-medium"
                  style={
                    active
                      ? { backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }
                      : { color: "var(--text)" }
                  }
                >
                  <span className="flex items-center gap-3">
                    <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{item.label}</span>
                  </span>
                  {item.badge > 0 && (
                    <span className="rounded-full bg-black/15 px-2 py-0.5 text-xs font-bold tabular-nums">
                      {item.badge}
                    </span>
                  )}
                </Link>
              );
            })}
            {canViewReports && (
              <a
                href="/api/reporting"
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => setMobileOpen(false)}
                className="touch-target flex items-center gap-3 rounded-lg px-3.5 py-2.5 text-sm font-medium text-[var(--text)]"
              >
                <BarChart3 className="h-4 w-4 shrink-0 text-[var(--accent-text)]" aria-hidden="true" />
                <span>Reporting Hub (Django)</span>
              </a>
            )}
            {!user && (
              <Link
                href="/register"
                onClick={() => setMobileOpen(false)}
                className="touch-target mt-2 flex items-center gap-3 rounded-lg border border-[var(--border)] px-3.5 py-2.5 text-sm font-medium"
              >
                <UserPlus className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Create Account</span>
              </Link>
            )}
          </nav>
        </div>
      )}

      <main id="main-content" className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6">
        {title && (
          <div className="mb-6">
            <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
            {subtitle && <p className="mt-1 text-sm text-[var(--muted)]">{subtitle}</p>}
          </div>
        )}
        {children}
      </main>

      <footer className="mt-12 border-t border-[var(--border)] bg-[var(--surface)]">
        <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
          <div className="mb-6 grid grid-cols-1 gap-4 border-b border-[var(--border)] pb-6 sm:grid-cols-3">
            <div className="flex items-start gap-3">
              <Truck className="mt-0.5 h-5 w-5 shrink-0 text-[var(--accent-text)]" aria-hidden="true" />
              <div>
                <p className="text-sm font-semibold">Free Shipping Over $100</p>
                <p className="text-xs text-[var(--muted)]">Flat $9.99 tracked ground shipping on smaller orders.</p>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-[var(--accent-text)]" aria-hidden="true" />
              <div>
                <p className="text-sm font-semibold">Live Warehouse Stock Lock</p>
                <p className="text-xs text-[var(--muted)]">15-minute atomic inventory hold at checkout prevents overselling.</p>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <RotateCcw className="mt-0.5 h-5 w-5 shrink-0 text-[var(--accent-text)]" aria-hidden="true" />
              <div>
                <p className="text-sm font-semibold">30-Day Hassle-Free Refunds</p>
                <p className="text-xs text-[var(--muted)]">Instant self-service order cancellation and refund tracking.</p>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 text-xs text-[var(--muted)]">
            <p>© {new Date().getFullYear()} Acme Store · Enterprise Hardware &amp; Workspace Commerce</p>
            <div className="flex flex-wrap items-center gap-4">
              <Link href="/" className="hover:underline">Catalog</Link>
              <Link href="/cart" className="hover:underline">Cart</Link>
              {user && <Link href="/orders" className="hover:underline">Orders</Link>}
              {isStaff && <Link href="/admin" className="hover:underline">Merchant Console</Link>}
              {canViewReports && (
                <a href="/api/reporting" target="_blank" rel="noopener noreferrer" className="font-semibold text-[var(--accent-text)] hover:underline">
                  Django Reporting Hub ↗
                </a>
              )}
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
