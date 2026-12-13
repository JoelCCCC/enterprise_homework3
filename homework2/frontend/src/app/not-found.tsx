import Link from "next/link";

export default function NotFound() {
  return (
    <main id="main-content" className="mx-auto flex min-h-[70vh] max-w-lg flex-col items-center justify-center px-4 text-center">
      <p className="font-mono text-sm font-bold text-[var(--accent-text)]">404</p>
      <h1 className="mt-2 text-2xl font-bold">Page not found</h1>
      <p className="mt-2 text-sm text-[var(--muted)]">
        The requested inventory view does not exist or has been moved.
      </p>
      <Link
        href="/"
        className="touch-target mt-6 inline-flex items-center justify-center rounded-lg px-5 py-2.5 text-sm font-semibold"
        style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
      >
        Return to Overview
      </Link>
    </main>
  );
}
