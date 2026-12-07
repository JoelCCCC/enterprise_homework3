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

  let body: { email?: string; password?: string; full_name?: string };
  try {
    body = (await request.json()) as { email?: string; password?: string; full_name?: string };
  } catch {
    return NextResponse.json(
      { code: "VALIDATION_ERROR", title: "Bad Request", detail: "Invalid JSON body" },
      { status: 400 },
    );
  }

  const email = typeof body.email === "string" ? body.email.trim() : "";
  const password = typeof body.password === "string" ? body.password : "";
  const fullName = typeof body.full_name === "string" ? body.full_name.trim() : "";
  if (!email || password.length < 8 || !fullName) {
    return NextResponse.json(
      { code: "VALIDATION_ERROR", title: "Validation Failed", detail: "Full name, email, and password (min 8 characters) are required." },
      { status: 400 },
    );
  }

  try {
    const regRes = await fetch(`${getInternalApiBase()}/api/v1/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password, full_name: fullName }),
      cache: "no-store",
    });

    const regPayload = (await regRes.json().catch(() => ({}))) as Record<string, unknown>;
    if (!regRes.ok) {
      return NextResponse.json(regPayload, { status: regRes.status, headers: { "Cache-Control": "no-store" } });
    }

    // Auto sign-in to issue HttpOnly session cookies cleanly
    const loginRes = await fetch(`${getInternalApiBase()}/api/v1/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
      cache: "no-store",
    });

    if (!loginRes.ok) {
      return NextResponse.json({ user: regPayload }, { status: 201, headers: { "Cache-Control": "no-store" } });
    }

    const loginData = (await loginRes.json()) as Record<string, unknown>;
    const accessToken = String(loginData.access_token || "");
    const refreshToken = String(loginData.refresh_token || "");
    const expiresIn = Number(loginData.expires_in || 900);
    const nextCsrf = createCsrfToken();

    const response = NextResponse.json(
      { user: loginData.user || regPayload, csrfToken: nextCsrf },
      { status: 201, headers: { "Cache-Control": "no-store, private" } },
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
      { code: "BACKEND_UNAVAILABLE", title: "Service Unavailable", detail: "Storefront API is unreachable." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
