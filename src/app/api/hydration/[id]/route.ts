import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { waterLogs } from "@/db/schema";
import { verifyRequestAuth } from "@/lib/auth";
import { recomputeDailySummary } from "@/lib/daily-summary";
import { getHydrationDay } from "@/lib/hydration";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function DELETE(req: NextRequest, { params }: Ctx) {
  const denied = verifyRequestAuth(req);
  if (denied) return denied;

  const { id } = await params;
  const [existing] = await db.select().from(waterLogs).where(eq(waterLogs.id, id));
  if (!existing) {
    return NextResponse.json({ error: "Hydration entry not found." }, { status: 404 });
  }

  await db.delete(waterLogs).where(eq(waterLogs.id, id));
  await recomputeDailySummary(existing.localDate);
  const summary = await getHydrationDay(existing.localDate);

  return NextResponse.json({ deleted: true, summary });
}
