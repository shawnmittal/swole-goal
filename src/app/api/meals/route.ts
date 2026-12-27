import { asc, eq, inArray } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { foodLogItems, foodLogs, savedMeals } from "@/db/schema";
import { verifyRequestAuth } from "@/lib/auth";
import { recomputeDailySummary } from "@/lib/daily-summary";
import {
  getTodayLocalDate,
  insertFoodLog,
  LocalDateSchema,
  MealImagePathSchema,
  MealInputModeSchema,
  MealItemInputSchema,
  MealTypeSchema,
  sumMealItems,
  toTotalColumns,
} from "@/lib/nutrition";
import { generateId } from "@/lib/utils";

export const runtime = "nodejs";

const CreateSchema = z.object({
  localDate: LocalDateSchema.optional(),
  loggedAt: z.iso.datetime({ offset: true }).optional(),
  mealType: MealTypeSchema.default("lunch"),
  title: z.string().trim().min(1, "Give this meal a name.").max(200),
  inputMode: MealInputModeSchema.default("text"),
  imagePath: MealImagePathSchema.nullish(),
  imagePaths: z.array(MealImagePathSchema).max(5).nullish(),
  userContextNote: z.string().trim().max(5000).nullish(),
  items: z.array(MealItemInputSchema).min(1, "Add at least one item.").max(100),
  aiConfidence: z.enum(["high", "medium", "low"]).nullish(),
  assumptions: z.array(z.string().max(1000)).max(50).nullish(),
  aiModelUsed: z.string().max(100).nullish(),
  saveAsFavorite: z.boolean().default(false),
});

export async function GET(req: NextRequest) {
  const denied = verifyRequestAuth(req);
  if (denied) return denied;

  const date = req.nextUrl.searchParams.get("date") ?? (await getTodayLocalDate());
  if (!LocalDateSchema.safeParse(date).success) {
    return NextResponse.json({ error: "date must be YYYY-MM-DD." }, { status: 400 });
  }

  const logs = await db
    .select()
    .from(foodLogs)
    .where(eq(foodLogs.localDate, date))
    .orderBy(asc(foodLogs.loggedAt));
  const items = logs.length
    ? await db
        .select()
        .from(foodLogItems)
        .where(
          inArray(
            foodLogItems.foodLogId,
            logs.map((l) => l.id)
          )
        )
    : [];

  return NextResponse.json({
    date,
    meals: logs.map((l) => ({ ...l, items: items.filter((i) => i.foodLogId === l.id) })),
  });
}

export async function POST(req: NextRequest) {
  const denied = verifyRequestAuth(req);
  if (denied) return denied;

  const parsed = CreateSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: z.prettifyError(parsed.error) }, { status: 400 });
  }
  const body = parsed.data;
  const localDate = body.localDate ?? (await getTodayLocalDate());
  const now = new Date().toISOString();

  const { mealId, savedMealId } = db.transaction((tx) => {
    let savedMealId: string | null = null;
    if (body.saveAsFavorite) {
      savedMealId = generateId("saved");
      tx.insert(savedMeals)
        .values({
          id: savedMealId,
          name: body.title,
          defaultMealType: body.mealType,
          itemsJson: JSON.stringify(body.items),
          ...toTotalColumns(sumMealItems(body.items)),
          useCount: 1,
          lastUsedAt: now,
          createdAt: now,
        })
        .run();
    }
    const allPaths = Array.from(
      new Set([...(body.imagePaths ?? []), ...(body.imagePath ? [body.imagePath] : [])])
    );
    const mealId = insertFoodLog(
      tx,
      {
        loggedAt: body.loggedAt ?? now,
        localDate,
        mealType: body.mealType,
        title: body.title,
        inputMode: body.inputMode,
        imagePath: allPaths[0] ?? null,
        imagePathsJson: allPaths.length > 0 ? JSON.stringify(allPaths) : null,
        userContextNote: body.userContextNote || null,
        aiConfidence: body.aiConfidence ?? null,
        aiAssumptionsJson: body.assumptions ? JSON.stringify(body.assumptions) : null,
        aiModelUsed: body.aiModelUsed ?? null,
        savedMealId,
      },
      body.items
    );
    return { mealId, savedMealId };
  });
  await recomputeDailySummary(localDate);

  const [meal] = await db.select().from(foodLogs).where(eq(foodLogs.id, mealId));
  const items = await db.select().from(foodLogItems).where(eq(foodLogItems.foodLogId, mealId));
  return NextResponse.json({ meal: { ...meal, items }, savedMealId }, { status: 201 });
}
