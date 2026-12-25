import { eq, sql } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { foodLogItems, foodLogs, savedMeals } from "@/db/schema";
import { verifyRequestAuth } from "@/lib/auth";
import { recomputeDailySummary } from "@/lib/daily-summary";
import {
  insertFoodLog,
  LocalDateSchema,
  MealItemInputSchema,
  MealTypeSchema,
} from "@/lib/nutrition";
import { getTodayLocalDate } from "@/lib/sobriety";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

const LogSchema = z.object({
  localDate: LocalDateSchema.optional(),
  mealType: MealTypeSchema.optional(),
});

const notFound = () => NextResponse.json({ error: "Saved meal not found." }, { status: 404 });

/** 1-tap log: copies the saved meal into the food log for the given (or current) day. */
export async function POST(req: NextRequest, { params }: Ctx) {
  const denied = verifyRequestAuth(req);
  if (denied) return denied;

  const { id } = await params;
  const rawBody = await req.text();
  let json: unknown = {};
  try {
    if (rawBody) json = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  const parsed = LogSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: z.prettifyError(parsed.error) }, { status: 400 });
  }

  const [saved] = await db.select().from(savedMeals).where(eq(savedMeals.id, id));
  if (!saved) return notFound();

  const items = z.array(MealItemInputSchema).min(1).parse(JSON.parse(saved.itemsJson));
  const localDate = parsed.data.localDate ?? (await getTodayLocalDate());
  const now = new Date().toISOString();

  const mealId = db.transaction((tx) => {
    tx.update(savedMeals)
      .set({ useCount: sql`${savedMeals.useCount} + 1`, lastUsedAt: now })
      .where(eq(savedMeals.id, id))
      .run();
    return insertFoodLog(
      tx,
      {
        loggedAt: now,
        localDate,
        mealType: parsed.data.mealType ?? saved.defaultMealType,
        title: saved.name,
        inputMode: "saved_meal",
        aiConfidence: "high",
        savedMealId: id,
      },
      items
    );
  });
  await recomputeDailySummary(localDate);

  const [meal] = await db.select().from(foodLogs).where(eq(foodLogs.id, mealId));
  const mealItems = await db.select().from(foodLogItems).where(eq(foodLogItems.foodLogId, mealId));
  return NextResponse.json({ meal: { ...meal, items: mealItems } }, { status: 201 });
}

export async function DELETE(req: NextRequest, { params }: Ctx) {
  const denied = verifyRequestAuth(req);
  if (denied) return denied;

  const { id } = await params;
  const [deleted] = await db.delete(savedMeals).where(eq(savedMeals.id, id)).returning();
  return deleted ? NextResponse.json({ ok: true }) : notFound();
}
