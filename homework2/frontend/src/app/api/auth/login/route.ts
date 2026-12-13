import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import {
  CSRF_COOKIE_NAME,
  createCsrfToken,
  isCookieSecure,
  verifyCsrfRequest,
} from "@/lib/csrf";
import { getInternalApiBase, setAuthCookies } from "@/lib/server-api";

export async function POST(request: Request) {
  const cookieStore = await cookies();
  const csrfCheck = verifyCsrfRequest(request, cookieStore.get(CSRF_COOKIE_NAME)?.value);
  if (!csrfCheck.ok) {
    return NextResponse.json(
      { code: "CSRF_ERROR", title: "Forbidden", detail: csrfCheck.reason },
      { status: 403, headers: { "Cache-Control": "no-store" } },
    );
  }

  let body: { email?: string; password?: string };
  try {
    body = (await request.json()) as { email?: string; password?: string };
  } catch {
    return NextResponse.json(
      { code: "VALIDATION_ERROR", title: "Bad Request", detail: "Invalid JSON body" },
      { status: 400 },
    );
  }

  const email = typeof body.email === "string" ? body.email.trim() : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (!email || !password) {
    return NextResponse.json(
      { code: "VALIDATION_ERROR", title: "Validation Failed", detail: "Email and password are required." },
      { status: 400 },
    );
  }

  try {
    const apiRes = await fetch(`${getInternalApiBase()}/api/v1/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
      cache: "no-store",
    });

    const payload = (await apiRes.json().catch(() => ({}))) as Record<string, unknown>;
    if (!apiRes.ok) {
      return NextResponse.json(payload, {
        status: apiRes.status,
        headers: { "Cache-Control": "no-store" },
      });
    }

    const accessToken = String(payload.access_token || "");
    const refreshToken = String(payload.refresh_token || "");
    const expiresIn = Number(payload.expires_in || 900);

    // Fetch RBAC scopes from /auth/me using the freshly issued token
    let user = (payload.user as Record<string, unknown>) || {};
    if (accessToken) {
      const meRes = await fetch(`${getInternalApiBase()}/api/v1/auth/me`, {
        headers: { Authorization: `Bearer ${accessToken}` },
        cache: "no-store",
      }).catch(() => null);
      if (meRes && meRes.ok) {
        const meData = (await meRes.json().catch(() => ({}))) as Record<string, unknown>;
        user = { ...meData, ...user };
      }
    }

    // Rotate CSRF token on login to prevent session fixation
    const nextCsrf = createCsrfToken();

    // Never return raw JWT or refresh_token to browser JavaScript
    const response = NextResponse.json(
      { user, csrfToken: nextCsrf },
      { status: 200, headers: { "Cache-Control": "no-store, private" } },
    );
    setAuthCookies(response, accessToken, refreshToken, expiresIn);
    response.cookies.set({
      name: CSRF_COOKIE_NAME,
      value: nextCsrf,
      httpOnly: true,
      secure: isCookieSecure(),
      sameSite: "strict",
      path: "/",
      maxAge: 24 * 3600,
    });
    return response;
  } catch {
    return NextResponse.json(
      {
        code: "BACKEND_UNAVAILABLE",
        title: "Service Unavailable",
        detail: "Inventory API service is currently unreachable.",
      },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
