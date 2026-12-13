import { NextResponse } from "next/server";

export async function GET() {
  const base = (process.env.REPORTING_PUBLIC_URL || "http://localhost:8000").replace(/\/+$/, "");
  return NextResponse.redirect(`${base}/`, 307);
}
