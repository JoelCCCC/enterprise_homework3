import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import {
  CSRF_COOKIE_NAME,
  createCsrfToken,
  isCookieSecure,
  verifyCsrfToken,
} from "@/lib/csrf";

export async function GET() {
  const cookieStore = await cookies();
  const existing = cookieStore.get(CSRF_COOKIE_NAME)?.value;
  const token = verifyCsrfToken(existing) ? existing! : createCsrfToken();

  const res = NextResponse.json(
    { csrfToken: token },
    {
      status: 200,
      headers: {
        "Cache-Control": "no-store, private",
      },
    },
  );

  if (token !== existing) {
    res.cookies.set({
      name: CSRF_COOKIE_NAME,
      value: token,
      httpOnly: true,
      secure: isCookieSecure(),
      sameSite: "strict",
      path: "/",
      maxAge: 24 * 3600,
    });
  }

  return res;
}
