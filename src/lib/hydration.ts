import { asc, desc, eq, lte } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { dailySummaries, goalPeriods, userSettings, waterLogs, type WaterLog } from "@/db/schema";
import { getLocalDateString, isValidLocalDate, shiftLocalDate } from "@/lib/utils";

export const DEFAULT_TARGET_WATER_ML = 2957; // ~100 fl oz / 3.0 L

export const WATER_DRINK_TYPES = [
  "water",
  "electrolytes",
  "coffee",
  "tea",
  "other",
] as const;

export type WaterDrinkType = (typeof WATER_DRINK_TYPES)[number];

export const CreateWaterLogSchema = z.object({
  localDate: z
    .string()
    .refine(isValidLocalDate, "Expected a valid YYYY-MM-DD date.")
    .optional(),
  amountMl: z
    .number()
    .finite()
    .min(10, "Amount must be at least 10 ml.")
    .max(5000, "Single entry cannot exceed 5,000 ml.")
    .transform((v) => Math.round(v)),
  drinkType: z.enum(WATER_DRINK_TYPES).default("water"),
  note: z
    .string()
    .trim()
    .max(120)
    .nullish()
    .transform((v) => (v ? v : null)),
});

export interface HydrationDaySummary {
  localDate: string;
  totalMl: number;
  targetMl: number;
  remainingMl: number;
  progressPct: number;
  hitGoal: boolean;
  streakDays: number;
  entries: WaterLog[];
}

async function getWaterTargetForDate(localDate: string): Promise<number> {
  const [goal] = await db
    .select({ targetWaterMl: goalPeriods.targetWaterMl })
    .from(goalPeriods)
    .where(lte(goalPeriods.effectiveFrom, localDate))
    .orderBy(desc(goalPeriods.effectiveFrom), desc(goalPeriods.createdAt))
    .limit(1);
  if (goal?.targetWaterMl) return goal.targetWaterMl;

  const [fallback] = await db
    .select({ targetWaterMl: goalPeriods.targetWaterMl })
    .from(goalPeriods)
    .orderBy(desc(goalPeriods.createdAt))
    .limit(1);
  return fallback?.targetWaterMl ?? DEFAULT_TARGET_WATER_ML;
}

/**
 * Counts consecutive days meeting the daily hydration goal up to `asOfDate`.
 * If `asOfDate` isn't hit yet, checks if yesterday's streak is still alive.
 * Days marked as sick bridge the streak without breaking it.
 */
export async function getHydrationStreak(
  asOfDate: string,
  asOfHitGoal: boolean
): Promise<number> {
  const rows = await db
    .select({
      localDate: dailySummaries.localDate,
      hitWaterGoal: dailySummaries.hitWaterGoal,
      isSick: dailySummaries.isSick,
    })
    .from(dailySummaries)
    .where(lte(dailySummaries.localDate, asOfDate))
    .orderBy(desc(dailySummaries.localDate))
    .limit(365);

  const hitDates = new Set(rows.filter((r) => r.hitWaterGoal).map((r) => r.localDate));
  const sickDates = new Set(rows.filter((r) => r.isSick).map((r) => r.localDate));
  if (asOfHitGoal) hitDates.add(asOfDate);

  let cursor = asOfHitGoal ? asOfDate : shiftLocalDate(asOfDate, -1);
  let streak = 0;
  let scanned = 0;
  while (scanned < 365) {
    if (hitDates.has(cursor)) {
      streak += 1;
      cursor = shiftLocalDate(cursor, -1);
      scanned += 1;
    } else if (sickDates.has(cursor)) {
      // Sick days pause the streak without resetting it.
      cursor = shiftLocalDate(cursor, -1);
      scanned += 1;
    } else {
      break;
    }
  }
  return streak;
}

export async function getHydrationDay(localDate?: string): Promise<HydrationDaySummary> {
  const [settings] = await db
    .select({ timezone: userSettings.timezone })
    .from(userSettings)
    .where(eq(userSettings.id, 1));
  const date = localDate ?? getLocalDateString(new Date(), settings?.timezone);

  const [entries, targetMl] = await Promise.all([
    db
      .select()
      .from(waterLogs)
      .where(eq(waterLogs.localDate, date))
      .orderBy(asc(waterLogs.loggedAt)),
    getWaterTargetForDate(date),
  ]);

  const totalMl = entries.reduce((sum, e) => sum + e.amountMl, 0);
  const hitGoal = targetMl > 0 && totalMl >= targetMl;
  const streakDays = await getHydrationStreak(date, hitGoal);

  return {
    localDate: date,
    totalMl,
    targetMl,
    remainingMl: Math.max(0, targetMl - totalMl),
    progressPct: targetMl > 0 ? Math.min(100, Math.round((totalMl / targetMl) * 100)) : 0,
    hitGoal,
    streakDays,
    entries,
  };
}
