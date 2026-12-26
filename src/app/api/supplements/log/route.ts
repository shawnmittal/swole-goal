import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { supplementLogs, supplements, userSettings } from "@/db/schema";
import { verifyRequestAuth } from "@/lib/auth";
import { getSupplementsDay, ToggleSupplementLogSchema } from "@/lib/supplements";
import { generateId, getLocalDateString } from "@/lib/utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const denied = verifyRequestAuth(req);
  if (denied) return denied;

  const parsed = ToggleSupplementLogSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return NextResponse.json(
      { error: issue?.message ?? "Invalid supplement check-in." },
      { status: 400 }
    );
  }

  const [settings] = await db
    .select({ timezone: userSettings.timezone })
    .from(userSettings)
    .where(eq(userSettings.id, 1));
  const localDate =
    parsed.data.localDate ?? getLocalDateString(new Date(), settings?.timezone);
  const now = new Date().toISOString();

  if (parsed.data.takeAll) {
    const activeRows = await db.select().from(supplements).where(eq(supplements.active, true));
    if (parsed.data.taken) {
      for (const s of activeRows) {
        await db
          .insert(supplementLogs)
          .values({
            id: generateId("slog"),
            supplementId: s.id,
            localDate,
            takenAt: now,
          })
          .onConflictDoNothing();
      }
    } else {
      await db.delete(supplementLogs).where(eq(supplementLogs.localDate, localDate));
    }
  } else {
    const { supplementId, taken } = parsed.data;
    const [exists] = await db
      .select({ id: supplements.id })
      .from(supplements)
      .where(eq(supplements.id, supplementId));
    if (!exists) {
      return NextResponse.json({ error: "Supplement not found." }, { status: 404 });
    }

    if (taken) {
      await db
        .insert(supplementLogs)
        .values({
          id: generateId("slog"),
          supplementId,
          localDate,
          takenAt: now,
        })
        .onConflictDoNothing();
    } else {
      await db
        .delete(supplementLogs)
        .where(
          and(
            eq(supplementLogs.supplementId, supplementId),
            eq(supplementLogs.localDate, localDate)
          )
        );
    }
  }

  const summary = await getSupplementsDay(localDate);
  return NextResponse.json(summary);
}
