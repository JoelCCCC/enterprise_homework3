import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { CSRF_COOKIE_NAME, verifyCsrfRequest } from "@/lib/csrf";
import {
  ACCESS_COOKIE,
  clearAuthCookies,
  getInternalApiBase,
  REFRESH_COOKIE,
  refreshAccessToken,
  setAuthCookies,
} from "@/lib/server-api";

const STATE_CHANGING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

function isPublicCatalogGet(method: string, subPath: string): boolean {
  if (method !== "GET") return false;
  return subPath === "store" || /^catalog(\/[^/]+(\/availability)?)?$/.test(subPath);
}

async function handleProxy(
  request: Request,
  context: { params: Promise<{ path: string[] }> },
) {
  const { path } = await context.params;
  const subPath = path.map((seg) => encodeURIComponent(seg)).join("/");

  if (subPath.startsWith("auth/")) {
    return NextResponse.json(
      { code: "FORBIDDEN", title: "Forbidden", detail: "Use /api/auth/* endpoints" },
      { status: 403 },
    );
  }

  const cookieStore = await cookies();
  if (STATE_CHANGING_METHODS.has(request.method)) {
    const csrfCheck = verifyCsrfRequest(request, cookieStore.get(CSRF_COOKIE_NAME)?.value);
    if (!csrfCheck.ok) {
      return NextResponse.json(
        { code: "CSRF_ERROR", title: "Forbidden", detail: csrfCheck.reason },
        { status: 403, headers: { "Cache-Control": "no-store" } },
      );
    }
  }

  const allowAnonymous = isPublicCatalogGet(request.method, subPath);
  let accessToken = cookieStore.get(ACCESS_COOKIE)?.value || "";
  const refreshToken = cookieStore.get(REFRESH_COOKIE)?.value || "";
  let refreshed: Awaited<ReturnType<typeof refreshAccessToken>> = null;

  if (!accessToken && refreshToken) {
    refreshed = await refreshAccessToken(refreshToken);
    if (refreshed) accessToken = refreshed.accessToken;
  }

  if (!accessToken && !allowAnonymous) {
    const res = NextResponse.json(
      { code: "UNAUTHORIZED", title: "Unauthorized", detail: "Authentication required" },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    );
    clearAuthCookies(res);
    return res;
  }

  const incomingUrl = new URL(request.url);
  const targetUrl = `${getInternalApiBase()}/api/v1/${subPath}${incomingUrl.search}`;

  const bodyBuffer =
    request.method === "GET" || request.method === "HEAD"
      ? undefined
      : await request.arrayBuffer();

  const buildHeaders = (token: string): HeadersInit => {
    const headers: Record<string, string> = {};
    if (token) headers["Authorization"] = `Bearer ${token}`;
    const ct = request.headers.get("content-type");
    if (ct) headers["Content-Type"] = ct;
    const idem = request.headers.get("idempotency-key");
    if (idem) headers["Idempotency-Key"] = idem;
    const reqId = request.headers.get("x-request-id");
    if (reqId) headers["X-Request-ID"] = reqId;
    return headers;
  };

  try {
    let upstream = await fetch(targetUrl, {
      method: request.method,
      headers: buildHeaders(accessToken),
      body: bodyBuffer,
      cache: "no-store",
    });

    if (upstream.status === 401 && refreshToken && !refreshed) {
      refreshed = await refreshAccessToken(refreshToken);
      if (refreshed) {
        accessToken = refreshed.accessToken;
        upstream = await fetch(targetUrl, {
          method: request.method,
          headers: buildHeaders(accessToken),
          body: bodyBuffer,
          cache: "no-store",
        });
      }
    }

    const respBytes = await upstream.arrayBuffer();
    const contentType = upstream.headers.get("content-type") || "application/json; charset=utf-8";
    const response = new NextResponse(respBytes, {
      status: upstream.status,
      headers: {
        "Content-Type": contentType,
        "Cache-Control": "no-store, private",
      },
    });
    const disp = upstream.headers.get("content-disposition");
    if (disp) response.headers.set("Content-Disposition", disp);

    if (upstream.status === 401 && !allowAnonymous) {
      clearAuthCookies(response);
    } else if (refreshed) {
      setAuthCookies(response, refreshed.accessToken, refreshed.refreshToken, refreshed.expiresIn);
    }

    return response;
  } catch {
    return NextResponse.json(
      { code: "BACKEND_UNAVAILABLE", title: "Service Unavailable", detail: "Storefront API could not be reached." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}

export async function GET(request: Request, context: { params: Promise<{ path: string[] }> }) {
  return handleProxy(request, context);
}

export async function POST(request: Request, context: { params: Promise<{ path: string[] }> }) {
  return handleProxy(request, context);
}

export async function PATCH(request: Request, context: { params: Promise<{ path: string[] }> }) {
  return handleProxy(request, context);
}

export async function PUT(request: Request, context: { params: Promise<{ path: string[] }> }) {
  return handleProxy(request, context);
}

export async function DELETE(request: Request, context: { params: Promise<{ path: string[] }> }) {
  return handleProxy(request, context);
}
