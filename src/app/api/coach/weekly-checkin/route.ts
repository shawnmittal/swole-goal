import { NextRequest, NextResponse } from "next/server";
import { generateObject } from "ai";
import { and, asc, gte, lte } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { bodyMeasurements, goalPeriods, workouts } from "@/db/schema";
import { getProModel, isGeminiConfigured } from "@/lib/ai";
import { verifyRequestAuth } from "@/lib/auth";
import {
  assembleCoachContext,
  clampWeeklyCheckIn,
  COACH_SYSTEM_PROMPT,
  computeAdaptiveTdee,
  getGoalForDate,
  getUserSettings,
  MAX_WEEKLY_CALORIE_CHANGE,
  MIN_TARGET_CALORIES,
  WeeklyCheckInSchema,
  type WeeklyCheckIn,
} from "@/lib/coach";
import { recomputeDailySummary } from "@/lib/daily-summary";
import { displayWeightNumber, generateId, getLocalDateString, shiftLocalDate } from "@/lib/utils";

export const dynamic = "force-dynamic";

const ApplyTargetsSchema = z.object({
  targetCalories: z.number().min(MIN_TARGET_CALORIES).max(8000),
  targetProteinG: z.number().min(0).max(600),
  targetCarbsG: z.number().min(0).max(1200),
  targetFatG: z.number().min(0).max(400),
  estimatedTdeeKcal: z.number().min(800).max(10000).nullish(),
  notes: z.string().max(4000).nullish(),
});

async function runCheckIn() {
  const settings = await getUserSettings();
  const today = getLocalDateString(new Date(), settings?.timezone);
  const since = shiftLocalDate(today, -14);
  const goal = await getGoalForDate(today);
  const unitSystem = settings?.unitSystem ?? "imperial";

  const [context, stats, measurements, sessions] = await Promise.all([
    assembleCoachContext(),
    computeAdaptiveTdee(today, goal),
    db
      .select()
      .from(bodyMeasurements)
      .where(and(gte(bodyMeasurements.localDate, since), lte(bodyMeasurements.localDate, today)))
      .orderBy(asc(bodyMeasurements.localDate), asc(bodyMeasurements.measuredAt)),
    db
      .select()
      .from(workouts)
      .where(and(gte(workouts.localDate, since), lte(workouts.localDate, today)))
      .orderBy(asc(workouts.startedAt)),
  ]);

  const evidence = {
    ...stats,
    weeklyTrendDeltaKg: undefined,
    weeklyTrendDelta: displayWeightNumber(stats.weeklyTrendDeltaKg, unitSystem, 2),
    weighInRows: measurements.map((m) => [
      m.localDate.slice(5),
      displayWeightNumber(m.weightKg, unitSystem),
      displayWeightNumber(m.trendWeightKg, unitSystem),
      m.bodyFatPct,
      displayWeightNumber(m.leanMassKg, unitSystem),
    ]),
    workouts: sessions
      .filter((x) => x.endedAt)
      .map((x) => `${x.localDate.slice(5)} ${x.name}: volume ${displayWeightNumber(x.totalVolumeKg, unitSystem, 0)}`),
  };

  const { object } = await generateObject({
    model: getProModel(),
    schema: WeeklyCheckInSchema,
    system: COACH_SYSTEM_PROMPT,
    prompt: `Run this athlete's weekly adaptive check-in.

Recommending targets:
- Current target is ${goal?.targetCalories ?? 2200} kcal. Change it by at most ${MAX_WEEKLY_CALORIE_CHANGE} kcal, never below ${MIN_TARGET_CALORIES} kcal.
- ${
      stats.estimatedTdeeKcal
        ? `Expenditure calculated from their intake and trend weight is ${stats.estimatedTdeeKcal} kcal. Use it as estimatedTdeeKcal.`
        : `There is not enough data for a reliable expenditure estimate (needs 10+ logged days and 4+ weigh-ins over at least a week). Keep the current calorie and macro targets, keep estimatedTdeeKcal at ${goal?.estimatedTdeeKcal ?? "your best estimate"}, and say in the rationale what is missing.`
    }
- If the trend already matches the goal rate, keep the targets as they are.
- Protein grams x4 + carbs x4 + fat x9 should add up to the calories.

Base wins and focus areas only on the data below.

Last 14 finished days (weighInRows = date, weight, trend, bodyFatPct, leanMass):
${JSON.stringify(evidence)}

Briefing:
${JSON.stringify(context)}`,
  });

  return {
    review: clampWeeklyCheckIn(object, goal, stats.estimatedTdeeKcal),
    current: goal && {
      targetCalories: goal.targetCalories,
      targetProteinG: goal.targetProteinG,
      targetCarbsG: goal.targetCarbsG,
      targetFatG: goal.targetFatG,
    },
    data: {
      loggedDays: stats.loggedDays,
      weighIns: stats.weighIns,
      sufficient: stats.estimatedTdeeKcal != null,
    },
  };
}

export type WeeklyCheckInResponse = {
  review: WeeklyCheckIn;
} & Pick<Awaited<ReturnType<typeof runCheckIn>>, "current" | "data">;

export async function POST(req: NextRequest) {
  const denied = verifyRequestAuth(req);
  if (denied) return denied;

  if (!isGeminiConfigured()) {
    return NextResponse.json(
      {
        error:
          "Gemini isn't configured. Add GOOGLE_GENERATIVE_AI_API_KEY to .env and restart the server to run check-ins.",
      },
      { status: 503 }
    );
  }
  try {
    return NextResponse.json(await runCheckIn());
  } catch (error) {
    console.error("[coach/weekly-checkin] failed:", error);
    return NextResponse.json(
      { error: "Gemini couldn't complete the check-in. Please try again." },
      { status: 502 }
    );
  }
}

/** Applies approved targets as a new goal period from today, leaving past periods untouched. */
export async function PUT(req: NextRequest) {
  const denied = verifyRequestAuth(req);
  if (denied) return denied;

  const parsed = ApplyTargetsSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Those targets aren't valid.", issues: parsed.error.issues },
      { status: 400 }
    );
  }
  const input = parsed.data;
  const settings = await getUserSettings();
  const today = getLocalDateString(new Date(), settings?.timezone);
  const current = await getGoalForDate(today);

  const [goal] = await db
    .insert(goalPeriods)
    .values({
      id: generateId("goal"),
      effectiveFrom: today,
      goalType: current?.goalType ?? "recomp",
      targetCalories: Math.round(input.targetCalories),
      targetProteinG: Math.round(input.targetProteinG),
      targetCarbsG: Math.round(input.targetCarbsG),
      targetFatG: Math.round(input.targetFatG),
      targetFiberG: current?.targetFiberG ?? 30,
      targetWeeklyWeightDeltaKg: current?.targetWeeklyWeightDeltaKg ?? null,
      estimatedTdeeKcal: input.estimatedTdeeKcal
        ? Math.round(input.estimatedTdeeKcal)
        : (current?.estimatedTdeeKcal ?? null),
      notes: input.notes || "Weekly adaptive check-in",
      createdAt: new Date().toISOString(),
    })
    .returning();
  await recomputeDailySummary(today);
  return NextResponse.json({ goal });
}
