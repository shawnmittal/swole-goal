import { NextResponse } from "next/server";
import { getSqlite } from "@/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Minimal unauthenticated health probe for Kubernetes readiness/liveness checks. */
export async function GET() {
  try {
    getSqlite().prepare("SELECT 1").get();
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("[health] SQLite probe failed:", error);
    return NextResponse.json({ ok: false }, { status: 503 });
  }
}
