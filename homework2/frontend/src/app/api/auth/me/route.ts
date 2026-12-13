import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import {
  ACCESS_COOKIE,
  clearAuthCookies,
  getInternalApiBase,
  REFRESH_COOKIE,
  refreshAccessToken,
  setAuthCookies,
} from "@/lib/server-api";

export async function GET() {
  const cookieStore = await cookies();
  let accessToken = cookieStore.get(ACCESS_COOKIE)?.value || "";
  const refreshToken = cookieStore.get(REFRESH_COOKIE)?.value || "";

  if (!accessToken && !refreshToken) {
    return NextResponse.json(
      { code: "UNAUTHORIZED", title: "Unauthorized", detail: "No active session" },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    );
  }

  let refreshed: Awaited<ReturnType<typeof refreshAccessToken>> = null;
  if (!accessToken && refreshToken) {
    refreshed = await refreshAccessToken(refreshToken);
    if (refreshed) accessToken = refreshed.accessToken;
  }

  if (!accessToken) {
    const res = NextResponse.json(
      { code: "UNAUTHORIZED", title: "Unauthorized", detail: "Session expired" },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    );
    clearAuthCookies(res);
    return res;
  }

  try {
    let apiRes = await fetch(`${getInternalApiBase()}/api/v1/auth/me`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: "no-store",
    });

    if (apiRes.status === 401 && refreshToken && !refreshed) {
      refreshed = await refreshAccessToken(refreshToken);
      if (refreshed) {
        accessToken = refreshed.accessToken;
        apiRes = await fetch(`${getInternalApiBase()}/api/v1/auth/me`, {
          headers: { Authorization: `Bearer ${accessToken}` },
          cache: "no-store",
        });
      }
    }

    const data = await apiRes.json().catch(() => ({}));
    const response = NextResponse.json(data, {
      status: apiRes.status,
      headers: { "Cache-Control": "no-store, private" },
    });

    if (!apiRes.ok) {
      if (apiRes.status === 401) clearAuthCookies(response);
      return response;
    }

    if (refreshed) {
      setAuthCookies(response, refreshed.accessToken, refreshed.refreshToken, refreshed.expiresIn);
    }
    return response;
  } catch {
    return NextResponse.json(
      { code: "BACKEND_UNAVAILABLE", title: "Service Unavailable", detail: "API unreachable" },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
