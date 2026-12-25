import { eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { alcoholLogs, alcoholSettings, foodLogs } from "@/db/schema";
import { verifyRequestAuth } from "@/lib/auth";
import { recomputeDailySummary } from "@/lib/daily-summary";
import { insertFoodLog } from "@/lib/nutrition";
import { getSobrietySummary, getTodayLocalDate, isValidLocalDate } from "@/lib/sobriety";
import { generateId } from "@/lib/utils";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ date: string }> };

const PutSchema = z.object({
  status: z.enum(["alcohol_free", "drank"]),
  drinkCount: z.number().positive().max(100).optional(),
  spendCents: z.number().int().min(0).max(10_000_000).optional(),
  calories: z.number().min(0).max(20_000).transform(Math.round).optional(),
  notes: z.string().trim().max(2000).nullish(),
  triggerTag: z.string().trim().max(50).nullish(),
  alsoLogCalories: z.boolean().default(false),
});

const badDate = () => NextResponse.json({ error: "date must be YYYY-MM-DD." }, { status: 400 });

/** The day's log plus the per-drink estimates the check-in form needs. */
export async function GET(req: NextRequest, { params }: Ctx) {
  const denied = verifyRequestAuth(req);
  if (denied) return denied;

  const { date } = await params;
  if (!isValidLocalDate(date)) return badDate();
  const [[log], [settings]] = await Promise.all([
    db.select().from(alcoholLogs).where(eq(alcoholLogs.localDate, date)),
    db.select().from(alcoholSettings).where(eq(alcoholSettings.id, 1)),
  ]);
  return NextResponse.json({
    date,
    log: log ?? null,
    avgCostPerDrinkCents: settings?.avgCostPerDrinkCents ?? 0,
    avgKcalPerDrink: settings?.avgKcalPerDrink ?? 150,
    currency: settings?.currency ?? "USD",
  });
}

export async function PUT(req: NextRequest, { params }: Ctx) {
  const denied = verifyRequestAuth(req);
  if (denied) return denied;

  const { date } = await params;
  if (!isValidLocalDate(date)) return badDate();
  if (date > (await getTodayLocalDate())) {
    return NextResponse.json({ error: "You can't check in for a future day." }, { status: 400 });
  }
  const parsed = PutSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: z.prettifyError(parsed.error) }, { status: 400 });
  }
  const body = parsed.data;
  const drank = body.status === "drank";

  const [settings] = await db.select().from(alcoholSettings).where(eq(alcoholSettings.id, 1));
  const drinkCount = drank ? (body.drinkCount ?? 1) : 0;
  // Omitted amounts fall back to the per-drink estimates from Settings.
  const spendCents = drank
    ? (body.spendCents ?? Math.round(drinkCount * (settings?.avgCostPerDrinkCents ?? 0)))
    : 0;
  const calories = drank
    ? (body.calories ?? Math.round(drinkCount * (settings?.avgKcalPerDrink ?? 150)))
    : 0;
  const now = new Date().toISOString();

  db.transaction((tx) => {
    // Replace any drink entry from an earlier check-in so re-logging never double counts.
    const previous = tx.select().from(alcoholLogs).where(eq(alcoholLogs.localDate, date)).get();
    let loggedAt = now;
    if (previous?.foodLogId) {
      const old = tx.delete(foodLogs).where(eq(foodLogs.id, previous.foodLogId)).returning().get();
      loggedAt = old?.loggedAt ?? now;
    }

    let foodLogId: string | null = null;
    if (drank && body.alsoLogCalories && calories > 0) {
      const portion = `${drinkCount} ${drinkCount === 1 ? "drink" : "drinks"}`;
      foodLogId = insertFoodLog(
        tx,
        {
          loggedAt,
          localDate: date,
          mealType: "drink",
          title: `Alcohol (${portion})`,
          inputMode: "text",
          aiConfidence: null,
          userContextNote: body.notes || null,
        },
        [
          {
            name: "Alcoholic drinks",
            portionDescription: portion,
            estimatedGrams: 0,
            calories,
            proteinG: 0,
            carbsG: 0,
            fatG: 0,
            fiberG: 0,
            confidence: "medium",
          },
        ]
      );
    }

    const values = {
      status: body.status,
      drinkCount,
      spendCents,
      calories,
      foodLogId,
      notes: body.notes || null,
      triggerTag: drank ? body.triggerTag || null : null,
      updatedAt: now,
    };
    tx.insert(alcoholLogs)
      .values({ id: generateId("alc"), localDate: date, ...values })
      .onConflictDoUpdate({ target: alcoholLogs.localDate, set: values })
      .run();
  });
  await recomputeDailySummary(date);

  return NextResponse.json(await getSobrietySummary());
}
