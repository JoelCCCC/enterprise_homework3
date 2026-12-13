import { NextResponse } from "next/server";

const ALLOWED_SECTIONS = new Set(["sales", "orders", "system", "admin"]);

export async function GET(
  _request: Request,
  context: { params: Promise<{ path: string[] }> },
) {
  const { path } = await context.params;
  const first = (path[0] || "").toLowerCase();
  const base = (process.env.REPORTING_PUBLIC_URL || "http://localhost:8000").replace(/\/+$/, "");
  const suffix = ALLOWED_SECTIONS.has(first) ? `/${first}/` : "/";
  return NextResponse.redirect(`${base}${suffix}`, 307);
}
