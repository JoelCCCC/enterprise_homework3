"use client";

import type { ProblemDetails } from "./types";

let cachedCsrfToken: string | null = null;
let csrfInflight: Promise<string> | null = null;

export class ApiError extends Error {
  status: number;
  code: string;
  title: string;
  detail: string;
  requestId?: string;
  isOffline: boolean;

  constructor(opts: {
    status: number;
    code: string;
    title: string;
    detail: string;
    requestId?: string;
    isOffline?: boolean;
  }) {
    super(opts.detail || opts.title || "Request failed");
    this.name = "ApiError";
    this.status = opts.status;
    this.code = opts.code;
    this.title = opts.title;
    this.detail = opts.detail;
    this.requestId = opts.requestId;
    this.isOffline = Boolean(opts.isOffline);
  }
}

export function setInMemoryCsrfToken(token: string | null): void {
  cachedCsrfToken = token;
}

export async function getCsrfToken(): Promise<string> {
  if (cachedCsrfToken) return cachedCsrfToken;
  if (csrfInflight) return csrfInflight;

  csrfInflight = fetch("/api/auth/csrf", {
    method: "GET",
    credentials: "same-origin",
    cache: "no-store",
  })
    .then(async (res) => {
      if (!res.ok) throw new Error("Unable to initialize CSRF protection");
      const data = (await res.json()) as { csrfToken?: string };
      if (!data.csrfToken) throw new Error("Missing CSRF token");
      cachedCsrfToken = data.csrfToken;
      return data.csrfToken;
    })
    .finally(() => {
      csrfInflight = null;
    });

  return csrfInflight;
}

export function generateIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export interface ClientFetchOptions extends Omit<RequestInit, "body"> {
  body?: unknown;
  idempotent?: boolean;
}

/**
 * Client-side API helper targeting our BFF endpoints (/api/auth/* and /api/v1/*).
 * Tokens remain strictly in HttpOnly cookies; anti-CSRF tokens stay in memory only.
 */
export async function apiFetch<T>(
  path: string,
  options: ClientFetchOptions = {},
): Promise<T> {
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    throw new ApiError({
      status: 0,
      code: "OFFLINE",
      title: "You are offline",
      detail: "Network connection is unavailable. Reconnect and try again.",
      isOffline: true,
    });
  }

  const method = (options.method || "GET").toUpperCase();
  const headers = new Headers(options.headers);
  headers.set("Accept", "application/json");

  let serializedBody: BodyInit | undefined;
  if (options.body !== undefined) {
    if (typeof options.body === "string") {
      serializedBody = options.body;
    } else {
      headers.set("Content-Type", "application/json");
      serializedBody = JSON.stringify(options.body);
    }
  }

  if (MUTATING_METHODS.has(method)) {
    const csrf = await getCsrfToken();
    headers.set("X-CSRF-Token", csrf);
    if (options.idempotent !== false && !headers.has("Idempotency-Key")) {
      headers.set("Idempotency-Key", generateIdempotencyKey());
    }
  }

  const target = path.startsWith("/api/") ? path : `/api/v1${path}`;

  let response: Response;
  try {
    response = await fetch(target, {
      ...options,
      method,
      headers,
      body: serializedBody,
      credentials: "same-origin",
      cache: "no-store",
    });
  } catch {
    throw new ApiError({
      status: 0,
      code: "NETWORK_ERROR",
      title: "Network Error",
      detail: "Unable to reach the server. Check your connection and retry.",
      isOffline: typeof navigator !== "undefined" ? !navigator.onLine : false,
    });
  }

  // If CSRF token rotated/expired, fetch fresh token once and retry
  if (response.status === 403 && MUTATING_METHODS.has(method)) {
    const errPreview = (await response.clone().json().catch(() => ({}))) as ProblemDetails;
    if (errPreview.code === "CSRF_ERROR") {
      cachedCsrfToken = null;
      const freshCsrf = await getCsrfToken();
      headers.set("X-CSRF-Token", freshCsrf);
      response = await fetch(target, {
        ...options,
        method,
        headers,
        body: serializedBody,
        credentials: "same-origin",
        cache: "no-store",
      });
    }
  }

  if (!response.ok) {
    const problem = (await response.json().catch(() => ({}))) as ProblemDetails;
    throw new ApiError({
      status: response.status,
      code: problem.code || `HTTP_${response.status}`,
      title: problem.title || "Request Failed",
      detail: problem.detail || `Server responded with status ${response.status}`,
      requestId: problem.request_id,
    });
  }

  const ct = response.headers.get("content-type") || "";
  if (ct.includes("application/json")) {
    return (await response.json()) as T;
  }
  return (await response.text()) as unknown as T;
}
