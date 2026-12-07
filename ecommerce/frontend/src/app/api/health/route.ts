import { NextResponse } from "next/server";
import { getInternalApiBase } from "@/lib/server-api";

export async function GET() {
  try {
    const res = await fetch(`${getInternalApiBase()}/health/ready`, {
      cache: "no-store",
    });
    const data = await res.json().catch(() => ({ status: "unknown" }));
    return NextResponse.json(
      { frontend: "ok", api: data },
      { status: res.ok ? 200 : 503, headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return NextResponse.json(
      { frontend: "ok", api: { status: "unreachable" } },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
