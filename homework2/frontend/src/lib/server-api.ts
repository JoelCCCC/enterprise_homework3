import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { isCookieSecure } from "./csrf";

export const ACCESS_COOKIE = "inv_access_token";
export const REFRESH_COOKIE = "inv_refresh_token";

export function getInternalApiBase(): string {
  return (process.env.INTERNAL_API_URL || "http://localhost:8080").replace(/\/+$/, "");
}

export function setAuthCookies(
  response: NextResponse,
  accessToken: string,
  refreshToken: string,
  expiresInSeconds = 900,
): void {
  const secure = isCookieSecure();
  response.cookies.set({
    name: ACCESS_COOKIE,
    value: accessToken,
    httpOnly: true,
    secure,
    sameSite: "lax",
    path: "/",
    maxAge: expiresInSeconds,
  });
  if (refreshToken) {
    response.cookies.set({
      name: REFRESH_COOKIE,
      value: refreshToken,
      httpOnly: true,
      secure,
      sameSite: "lax",
      path: "/",
      maxAge: 7 * 24 * 3600,
    });
  }
}

export function clearAuthCookies(response: NextResponse): void {
  const secure = isCookieSecure();
  response.cookies.set({
    name: ACCESS_COOKIE,
    value: "",
    httpOnly: true,
    secure,
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
  response.cookies.set({
    name: REFRESH_COOKIE,
    value: "",
    httpOnly: true,
    secure,
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
}

export interface RefreshResult {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

export async function refreshAccessToken(refreshToken: string): Promise<RefreshResult | null> {
  if (!refreshToken) return null;
  try {
    const res = await fetch(`${getInternalApiBase()}/api/v1/auth/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: refreshToken }),
      cache: "no-store",
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
    };
    if (!data.access_token) return null;
    return {
      accessToken: data.access_token,
      refreshToken: data.refresh_token || refreshToken,
      expiresIn: data.expires_in || 900,
    };
  } catch {
    return null;
  }
}

/**
 * Server-side authenticated fetch for Server Components using HttpOnly cookies.
 */
export async function serverApiGet<T>(apiPath: string): Promise<{ ok: true; data: T } | { ok: false; status: number }> {
  const cookieStore = await cookies();
  const token = cookieStore.get(ACCESS_COOKIE)?.value;
  if (!token) {
    return { ok: false, status: 401 };
  }
  try {
    const res = await fetch(`${getInternalApiBase()}/api/v1${apiPath}`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
      },
      cache: "no-store",
    });
    if (!res.ok) {
      return { ok: false, status: res.status };
    }
    const data = (await res.json()) as T;
    return { ok: true, data };
  } catch {
    return { ok: false, status: 503 };
  }
}
