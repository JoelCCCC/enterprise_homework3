import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { headers } from "next/headers";
import { AuthProvider } from "@/components/AuthContext";
import { OfflineBanner } from "@/components/OfflineBanner";
import { ToastProvider } from "@/components/ToastContext";
import { WebVitalsReporter } from "@/components/WebVitalsReporter";
import { serverApiGet } from "@/lib/server-api";
import type { AuthUser } from "@/lib/types";
import "./globals.css";

const sansFont = localFont({
  src: [
    { path: "./fonts/Carlito-Regular.ttf", weight: "400", style: "normal" },
    { path: "./fonts/Carlito-Bold.ttf", weight: "700", style: "normal" },
  ],
  variable: "--font-sans",
  display: "swap",
  preload: true,
});

const monoFont = localFont({
  src: [{ path: "./fonts/AdwaitaMono-Regular.ttf", weight: "400", style: "normal" }],
  variable: "--font-mono",
  display: "swap",
  preload: false,
});

export const metadata: Metadata = {
  title: {
    default: "Acme Inventory Control Plane",
    template: "%s | Acme Inventory",
  },
  description:
    "Enterprise inventory management system with transactional stock integrity, immutable ledger, RBAC, and multi-warehouse operations.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f8fafc" },
    { media: "(prefers-color-scheme: dark)", color: "#090d16" },
  ],
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // Reading x-nonce activates dynamic rendering so Next.js injects the per-request CSP nonce.
  const reqHeaders = await headers();
  const nonce = reqHeaders.get("x-nonce") ?? undefined;

  const meRes = await serverApiGet<AuthUser>("/auth/me");
  const initialUser = meRes.ok ? meRes.data : null;

  return (
    <html
      lang="en"
      className={`${sansFont.variable} ${monoFont.variable}`}
      suppressHydrationWarning
    >
      <body data-csp-nonce={nonce ? "active" : "none"}>
        <a href="#main-content" className="skip-link">
          Skip to main content
        </a>
        <ToastProvider>
          <AuthProvider initialUser={initialUser}>
            <OfflineBanner />
            <WebVitalsReporter />
            {children}
          </AuthProvider>
        </ToastProvider>
      </body>
    </html>
  );
}
