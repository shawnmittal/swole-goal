import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { userSettings, waterLogs } from "@/db/schema";
import { verifyRequestAuth } from "@/lib/auth";
import { recomputeDailySummary } from "@/lib/daily-summary";
import { CreateWaterLogSchema, getHydrationDay } from "@/lib/hydration";
import { generateId, getLocalDateString, isValidLocalDate } from "@/lib/utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const denied = verifyRequestAuth(req);
  if (denied) return denied;

  const requested = req.nextUrl.searchParams.get("date");
  if (requested && !isValidLocalDate(requested)) {
    return NextResponse.json({ error: "date must be a valid YYYY-MM-DD date." }, { status: 400 });
  }

  const [settings] = await db
    .select({ unitSystem: userSettings.unitSystem })
    .from(userSettings)
    .where(eq(userSettings.id, 1));
  const summary = await getHydrationDay(requested || undefined);

  return NextResponse.json({
    ...summary,
    unitSystem: settings?.unitSystem ?? "imperial",
  });
}

export async function POST(req: NextRequest) {
  const denied = verifyRequestAuth(req);
  if (denied) return denied;

  const parsed = CreateWaterLogSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return NextResponse.json(
      { error: issue?.message ?? "Invalid hydration entry." },
      { status: 400 }
    );
  }

  const [settings] = await db
    .select({ timezone: userSettings.timezone, unitSystem: userSettings.unitSystem })
    .from(userSettings)
    .where(eq(userSettings.id, 1));

  const localDate =
    parsed.data.localDate ?? getLocalDateString(new Date(), settings?.timezone);
  const now = new Date().toISOString();

  const [entry] = await db
    .insert(waterLogs)
    .values({
      id: generateId("water"),
      localDate,
      loggedAt: now,
      amountMl: parsed.data.amountMl,
      drinkType: parsed.data.drinkType,
      note: parsed.data.note ?? null,
    })
    .returning();

  await recomputeDailySummary(localDate);
  const summary = await getHydrationDay(localDate);

  return NextResponse.json(
    {
      entry,
      summary,
      unitSystem: settings?.unitSystem ?? "imperial",
    },
    { status: 201 }
  );
}
