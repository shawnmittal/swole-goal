import { eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { foodLogItems, foodLogs } from "@/db/schema";
import { verifyRequestAuth } from "@/lib/auth";
import { recomputeDailySummary } from "@/lib/daily-summary";
import { deleteUploadIfUnreferenced } from "@/lib/uploads";
import {
  insertFoodLogItems,
  LocalDateSchema,
  MealItemInputSchema,
  MealTypeSchema,
  sumMealItems,
  toTotalColumns,
} from "@/lib/nutrition";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

const PatchSchema = z.object({
  localDate: LocalDateSchema.optional(),
  mealType: MealTypeSchema.optional(),
  title: z.string().trim().min(1, "Give this meal a name.").max(200).optional(),
  userContextNote: z.string().trim().max(5000).nullable().optional(),
  items: z.array(MealItemInputSchema).min(1, "Add at least one item.").max(100).optional(),
});

const notFound = () => NextResponse.json({ error: "Meal not found." }, { status: 404 });

export async function PATCH(req: NextRequest, { params }: Ctx) {
  const denied = verifyRequestAuth(req);
  if (denied) return denied;

  const { id } = await params;
  const parsed = PatchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: z.prettifyError(parsed.error) }, { status: 400 });
  }
  const { items, ...fields } = parsed.data;

  const [existing] = await db.select().from(foodLogs).where(eq(foodLogs.id, id));
  if (!existing) return notFound();

  db.transaction((tx) => {
    tx.update(foodLogs)
      .set({
        ...fields,
        ...(items ? toTotalColumns(sumMealItems(items)) : {}),
        userVerified: true,
      })
      .where(eq(foodLogs.id, id))
      .run();
    if (items) {
      tx.delete(foodLogItems).where(eq(foodLogItems.foodLogId, id)).run();
      insertFoodLogItems(tx, id, items);
    }
  });

  await recomputeDailySummary(existing.localDate);
  if (fields.localDate && fields.localDate !== existing.localDate) {
    await recomputeDailySummary(fields.localDate);
  }

  const [meal] = await db.select().from(foodLogs).where(eq(foodLogs.id, id));
  const savedItems = await db.select().from(foodLogItems).where(eq(foodLogItems.foodLogId, id));
  return NextResponse.json({ meal: { ...meal, items: savedItems } });
}

export async function DELETE(req: NextRequest, { params }: Ctx) {
  const denied = verifyRequestAuth(req);
  if (denied) return denied;

  const { id } = await params;
  const [deleted] = await db.delete(foodLogs).where(eq(foodLogs.id, id)).returning();
  if (!deleted) return notFound();
  const pathsToClean = new Set<string>();
  if (deleted.imagePath) pathsToClean.add(deleted.imagePath);
  if (deleted.imagePathsJson) {
    try {
      const parsed = JSON.parse(deleted.imagePathsJson);
      if (Array.isArray(parsed)) {
        for (const p of parsed) if (typeof p === "string" && p) pathsToClean.add(p);
      }
    } catch {
      // Ignore malformed JSON.
    }
  }
  await Promise.all([...pathsToClean].map((p) => deleteUploadIfUnreferenced(p)));
  await recomputeDailySummary(deleted.localDate);
  return NextResponse.json({ ok: true });
}
