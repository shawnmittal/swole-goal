import { desc } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { savedMeals, type SavedMeal } from "@/db/schema";
import { verifyRequestAuth } from "@/lib/auth";
import {
  MealItemInputSchema,
  MealTypeSchema,
  sumMealItems,
  toTotalColumns,
} from "@/lib/nutrition";
import { generateId } from "@/lib/utils";

export const runtime = "nodejs";

const CreateSchema = z.object({
  name: z.string().trim().min(1, "Give this meal a name.").max(200),
  defaultMealType: MealTypeSchema.default("lunch"),
  items: z.array(MealItemInputSchema).min(1, "Add at least one item.").max(100),
});

const serialize = ({ itemsJson, ...meal }: SavedMeal) => ({
  ...meal,
  items: JSON.parse(itemsJson) as unknown[],
});

export async function GET(req: NextRequest) {
  const denied = verifyRequestAuth(req);
  if (denied) return denied;

  const rows = await db
    .select()
    .from(savedMeals)
    .orderBy(desc(savedMeals.useCount), desc(savedMeals.lastUsedAt));
  return NextResponse.json({ savedMeals: rows.map(serialize) });
}

export async function POST(req: NextRequest) {
  const denied = verifyRequestAuth(req);
  if (denied) return denied;

  const parsed = CreateSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: z.prettifyError(parsed.error) }, { status: 400 });
  }
  const { name, defaultMealType, items } = parsed.data;
  const [created] = await db
    .insert(savedMeals)
    .values({
      id: generateId("saved"),
      name,
      defaultMealType,
      itemsJson: JSON.stringify(items),
      ...toTotalColumns(sumMealItems(items)),
      createdAt: new Date().toISOString(),
    })
    .returning();
  return NextResponse.json({ savedMeal: serialize(created) }, { status: 201 });
}
