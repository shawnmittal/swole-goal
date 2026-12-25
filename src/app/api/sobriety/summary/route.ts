import { NextRequest, NextResponse } from "next/server";
import { verifyRequestAuth } from "@/lib/auth";
import { getSobrietySummary } from "@/lib/sobriety";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const denied = verifyRequestAuth(req);
  if (denied) return denied;
  return NextResponse.json(await getSobrietySummary());
}
