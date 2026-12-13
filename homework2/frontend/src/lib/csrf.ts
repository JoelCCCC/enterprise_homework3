import crypto from "node:crypto";

export const CSRF_COOKIE_NAME = "inv_csrf";
export const CSRF_HEADER_NAME = "x-csrf-token";

const g = globalThis as typeof globalThis & { __invCsrfFallback?: string };
if (!g.__invCsrfFallback) {
  g.__invCsrfFallback = crypto.randomBytes(32).toString("hex");
}

function getCsrfSecret(): string {
  const configured = process.env.CSRF_SECRET?.trim();
  if (configured && configured.length >= 16) {
    return configured;
  }
  return g.__invCsrfFallback!;
}

export function isCookieSecure(): boolean {
  if (process.env.COOKIE_SECURE === "true") return true;
  if (process.env.COOKIE_SECURE === "false") return false;
  return process.env.NODE_ENV === "production";
}

function signNonce(nonce: string): string {
  return crypto.createHmac("sha256", getCsrfSecret()).update(nonce).digest("hex");
}

/**
 * Generates an HMAC-signed anti-CSRF token: "<nonce>.<signature>".
 */
export function createCsrfToken(): string {
  const nonce = crypto.randomBytes(24).toString("hex");
  const sig = signNonce(nonce);
  return `${nonce}.${sig}`;
}

/**
 * Verifies an HMAC-signed anti-CSRF token in constant time.
 */
export function verifyCsrfToken(token: string | undefined | null): boolean {
  if (!token) return false;
  const parts = token.split(".");
  if (parts.length !== 2) return false;
  const [nonce, sig] = parts;
  if (!nonce || !sig || nonce.length !== 48 || sig.length !== 64) return false;

  const expected = signNonce(nonce);
  try {
    return crypto.timingSafeEqual(Buffer.from(sig, "hex"), Buffer.from(expected, "hex"));
  } catch {
    return false;
  }
}

function isAllowedOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  const host = request.headers.get("x-forwarded-host") || request.headers.get("host");
  const configured = (process.env.APP_ORIGINS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  if (!origin) {
    // Same-origin fetch or non-browser client; check Referer if present
    const referer = request.headers.get("referer");
    if (!referer) return true;
    try {
      const refUrl = new URL(referer);
      if (host && refUrl.host === host) return true;
      return configured.includes(refUrl.origin);
    } catch {
      return false;
    }
  }

  try {
    const originUrl = new URL(origin);
    if (host && originUrl.host === host) return true;
    return configured.includes(originUrl.origin);
  } catch {
    return false;
  }
}

/**
 * Validates both Origin/Referer and signed double-submit CSRF cookie + header.
 */
export function verifyCsrfRequest(
  request: Request,
  cookieToken: string | undefined,
): { ok: true } | { ok: false; reason: string } {
  if (!isAllowedOrigin(request)) {
    return { ok: false, reason: "Untrusted request origin" };
  }

  const headerToken = request.headers.get(CSRF_HEADER_NAME)?.trim();
  if (!cookieToken || !headerToken) {
    return { ok: false, reason: "Missing CSRF token" };
  }
  if (!verifyCsrfToken(cookieToken) || !verifyCsrfToken(headerToken)) {
    return { ok: false, reason: "Invalid CSRF token signature" };
  }

  try {
    const a = Buffer.from(cookieToken, "utf8");
    const b = Buffer.from(headerToken, "utf8");
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return { ok: false, reason: "CSRF token mismatch" };
    }
  } catch {
    return { ok: false, reason: "CSRF token verification failed" };
  }

  return { ok: true };
}
