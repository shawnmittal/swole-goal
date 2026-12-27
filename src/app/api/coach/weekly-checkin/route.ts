import { NextRequest, NextResponse } from "next/server";
import { generateObject } from "ai";
import { and, asc, gte, lte } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { bodyMeasurements, goalPeriods, workouts } from "@/db/schema";
import { getProModel, isGeminiConfigured } from "@/lib/ai";
import { parseRequestId } from "@/lib/ai-jobs";
import { verifyRequestAuth } from "@/lib/auth";
import { getCalorieFloor } from "@/lib/body-comp";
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
import { DEFAULT_TARGET_WATER_ML } from "@/lib/hydration";
import { respondWithKeepalive } from "@/lib/ndjson-keepalive";
import {
  daysBetweenLocalDates,
  displayWeightNumber,
  generateId,
  getLocalDateString,
  shiftLocalDate,
} from "@/lib/utils";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const CHECKIN_COOLDOWN_DAYS = 6;

const ApplyTargetsSchema = z.object({
  baseGoalId: z.string().min(1).nullish(),
  targetCalories: z.number().min(MIN_TARGET_CALORIES).max(8000),
  targetProteinG: z.number().min(0).max(600),
  targetCarbsG: z.number().min(0).max(1200),
  targetFatG: z.number().min(0).max(400),
  measuredTdeeKcal: z.number().min(800).max(10000).nullish(),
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
      .map(
        (x) =>
          `${x.localDate.slice(5)} ${x.name}: volume ${displayWeightNumber(x.totalVolumeKg, unitSystem, 0)}`
      ),
  };

  const { object } = await generateObject({
    model: getProModel(),
    schema: WeeklyCheckInSchema,
    system: COACH_SYSTEM_PROMPT,
    prompt: `Run this athlete's weekly adaptive check-in.

Recommending targets:
- Current target is ${goal?.targetCalories ?? 2200} kcal. Change it by at most ${MAX_WEEKLY_CALORIE_CHANGE} kcal, never below ${stats.calorieFloor} kcal.
- ${
      stats.hasEnoughData && stats.estimatedTdeeKcal
        ? `Expenditure calculated from their intake and trend weight is ${stats.estimatedTdeeKcal} kcal (baseline recommended target: ${stats.recommendedCalories} kcal). Use ${stats.estimatedTdeeKcal} as estimatedTdeeKcal.`
        : `There is not enough data for a reliable expenditure estimate (needs 10+ logged days and 4+ weigh-in days over at least a week). Keep the current calorie and macro targets unchanged, keep estimatedTdeeKcal at ${goal?.estimatedTdeeKcal ?? "your best estimate"}, and say in the rationale what is missing.`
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
    review: clampWeeklyCheckIn(object, goal, stats),
    current: goal && {
      goalId: goal.id,
      targetCalories: goal.targetCalories,
      targetProteinG: goal.targetProteinG,
      targetCarbsG: goal.targetCarbsG,
      targetFatG: goal.targetFatG,
    },
    data: {
      loggedDays: stats.loggedDays,
      weighIns: stats.weighIns,
      sufficient: stats.hasEnoughData,
      measuredTdeeKcal: stats.estimatedTdeeKcal,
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
          "AI provider isn't configured. Add OPENROUTER_API_KEY or GOOGLE_GENERATIVE_AI_API_KEY and restart to run check-ins.",
      },
      { status: 503 }
    );
  }
  const body = (await req.json().catch(() => null)) as { requestId?: unknown } | null;
  const requestId = parseRequestId(body?.requestId);
  return respondWithKeepalive(req, runCheckIn, {
    requestId,
    errorMessage: "Gemini couldn't complete the check-in. Please try again.",
  });
}

/** Applies approved targets as a new goal period from today, enforcing deterministic guardrails. */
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

  if (current) {
    if (!input.baseGoalId || input.baseGoalId !== current.id) {
      return NextResponse.json(
        {
          error:
            "Your calorie/macro goals changed after this check-in was generated. Re-run the check-in before applying.",
        },
        { status: 409 }
      );
    }

    const isPriorCheckIn = /^Weekly (adaptive )?check-in/i.test(current.notes ?? "");
    const daysSinceLast = daysBetweenLocalDates(current.effectiveFrom, today);
    if (isPriorCheckIn && daysSinceLast < CHECKIN_COOLDOWN_DAYS) {
      return NextResponse.json(
        {
          error: `Targets were already updated by a weekly check-in ${daysSinceLast === 0 ? "today" : `${daysSinceLast} day(s) ago`}. Wait until next week or adjust manually in Settings.`,
        },
        { status: 409 }
      );
    }
  }

  // Re-verify data sufficiency & enforce bounds + macro reconciliation deterministically on the server.
  const stats = await computeAdaptiveTdee(today, current);
  if (!stats.hasEnoughData) {
    return NextResponse.json(
      {
        error:
          "Not enough data yet (need 10+ full food days and 4+ weigh-in days over at least 7 days). Keeping current targets.",
      },
      { status: 400 }
    );
  }

  const floor = getCalorieFloor(settings?.biologicalSex);
  const currentCalories = current?.targetCalories ?? 2200;
  const currentProtein = current?.targetProteinG ?? 180;
  const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

  const clampedCalories = Math.max(
    floor,
    Math.round(
      clamp(
        input.targetCalories,
        currentCalories - MAX_WEEKLY_CALORIE_CHANGE,
        currentCalories + MAX_WEEKLY_CALORIE_CHANGE
      )
    )
  );
  const protein = Math.round(
    Math.min(
      clamp(input.targetProteinG, currentProtein * 0.8, currentProtein * 1.2),
      (clampedCalories * 0.5) / 4
    )
  );
  const fat = Math.round(
    clamp(input.targetFatG, (clampedCalories * 0.2) / 9, (clampedCalories * 0.4) / 9)
  );
  const carbs = Math.max(0, Math.round((clampedCalories - protein * 4 - fat * 9) / 4));

  const nextEstimatedTdee =
    stats.estimatedTdeeKcal != null
      ? Math.round(stats.estimatedTdeeKcal)
      : (current?.estimatedTdeeKcal ?? null);

  const [goal] = await db
    .insert(goalPeriods)
    .values({
      id: generateId("goal"),
      effectiveFrom: today,
      goalType: current?.goalType ?? "recomp",
      targetCalories: clampedCalories,
      targetProteinG: protein,
      targetCarbsG: carbs,
      targetFatG: fat,
      targetFiberG: current?.targetFiberG ?? 30,
      targetWaterMl: current?.targetWaterMl ?? DEFAULT_TARGET_WATER_ML,
      targetWeeklyWeightDeltaKg: current?.targetWeeklyWeightDeltaKg ?? null,
      estimatedTdeeKcal: nextEstimatedTdee,
      notes: input.notes || "Weekly adaptive check-in",
      createdAt: new Date().toISOString(),
    })
    .returning();
  await recomputeDailySummary(today);
  return NextResponse.json({ goal });
}
