import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { CSRF_COOKIE_NAME, verifyCsrfRequest } from "@/lib/csrf";
import { clearAuthCookies, getInternalApiBase, REFRESH_COOKIE } from "@/lib/server-api";

export async function POST(request: Request) {
  const cookieStore = await cookies();
  const csrfCheck = verifyCsrfRequest(request, cookieStore.get(CSRF_COOKIE_NAME)?.value);
  if (!csrfCheck.ok) {
    return NextResponse.json(
      { code: "CSRF_ERROR", title: "Forbidden", detail: csrfCheck.reason },
      { status: 403, headers: { "Cache-Control": "no-store" } },
    );
  }

  const refreshToken = cookieStore.get(REFRESH_COOKIE)?.value;
  if (refreshToken) {
    await fetch(`${getInternalApiBase()}/api/v1/auth/logout`, {
      method: "POST",
      headers: {
        Cookie: `refresh_token=${encodeURIComponent(refreshToken)}`,
      },
      cache: "no-store",
    }).catch(() => null);
  }

  const response = NextResponse.json(
    { status: "logged_out" },
    { status: 200, headers: { "Cache-Control": "no-store, private" } },
  );
  clearAuthCookies(response);
  return response;
}
