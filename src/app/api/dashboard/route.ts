import { NextRequest, NextResponse } from "next/server";
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lte } from "drizzle-orm";
import { db } from "@/db";
import {
  alcoholLogs,
  alcoholSettings,
  bodyMeasurements,
  foodLogItems,
  foodLogs,
  savingsMilestones,
  workouts,
  type FoodLogItem,
} from "@/db/schema";
import { isGeminiConfigured } from "@/lib/ai";
import { verifyRequestAuth } from "@/lib/auth";
import {
  computeSobriety,
  getActiveProgram,
  getGoalForDate,
  getTemplateExercises,
  getUserSettings,
  getWorkoutSetSummaries,
  startOfLocalWeek,
} from "@/lib/coach";
import { getLocalDateString, shiftLocalDate } from "@/lib/utils";

export const dynamic = "force-dynamic";

const round1 = (n: number) => Math.round(n * 10) / 10;

function isValidLocalDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

async function loadNutrition(localDate: string, targetCalories: number, targetProteinG: number) {
  const logs = await db
    .select()
    .from(foodLogs)
    .where(eq(foodLogs.localDate, localDate))
    .orderBy(asc(foodLogs.loggedAt));
  const items: FoodLogItem[] = logs.length
    ? await db
        .select()
        .from(foodLogItems)
        .where(inArray(foodLogItems.foodLogId, logs.map((l) => l.id)))
    : [];

  const calories = logs.reduce((sum, m) => sum + m.totalCalories, 0);
  const proteinG = round1(logs.reduce((sum, m) => sum + m.totalProteinG, 0));
  return {
    calories,
    proteinG,
    carbsG: round1(logs.reduce((sum, m) => sum + m.totalCarbsG, 0)),
    fatG: round1(logs.reduce((sum, m) => sum + m.totalFatG, 0)),
    fiberG: round1(logs.reduce((sum, m) => sum + m.totalFiberG, 0)),
    remainingCalories: targetCalories - calories,
    remainingProteinG: round1(targetProteinG - proteinG),
    meals: logs.map((m) => ({ ...m, items: items.filter((i) => i.foodLogId === m.id) })),
  };
}

async function loadSobriety(localDate: string) {
  const [[settings], logs, milestones] = await Promise.all([
    db.select().from(alcoholSettings).where(eq(alcoholSettings.id, 1)),
    db.select().from(alcoholLogs).where(lte(alcoholLogs.localDate, localDate)),
    db.select().from(savingsMilestones).orderBy(asc(savingsMilestones.targetCents)),
  ]);
  const totals = computeSobriety(settings, logs, localDate);
  const todayLog = logs.find((l) => l.localDate === localDate);
  return {
    ...totals,
    todayStatus: (todayLog?.status ?? null) as "alcohol_free" | "drank" | null,
    nextMilestone: milestones.find((m) => m.targetCents > totals.netMoneySavedCents) ?? null,
    baselineWeeklySpendCents: settings?.baselineWeeklySpendCents ?? 0,
  };
}

async function loadBodyComp(localDate: string) {
  const [latest] = await db
    .select()
    .from(bodyMeasurements)
    .where(lte(bodyMeasurements.localDate, localDate))
    .orderBy(desc(bodyMeasurements.localDate), desc(bodyMeasurements.measuredAt))
    .limit(1);
  if (!latest) return { latestMeasurement: null, trendWeightKg: null, weightDelta7dKg: null };

  // Compare with the closest weigh-in at least a week earlier, but not so old it misleads.
  const [weekAgo] = await db
    .select()
    .from(bodyMeasurements)
    .where(
      and(
        lte(bodyMeasurements.localDate, shiftLocalDate(latest.localDate, -7)),
        gte(bodyMeasurements.localDate, shiftLocalDate(latest.localDate, -14))
      )
    )
    .orderBy(desc(bodyMeasurements.localDate), desc(bodyMeasurements.measuredAt))
    .limit(1);
  const trend = latest.trendWeightKg ?? latest.weightKg;
  return {
    latestMeasurement: latest,
    trendWeightKg: trend,
    weightDelta7dKg: weekAgo
      ? Math.round((trend - (weekAgo.trendWeightKg ?? weekAgo.weightKg)) * 100) / 100
      : null,
  };
}

async function loadLifting(localDate: string, today: string) {
  const weekStart = startOfLocalWeek(localDate);
  const active = await getActiveProgram(today);
  const [upNextExercises, weekWorkouts, dayWorkouts, [unfinished]] = await Promise.all([
    active?.upNext ? getTemplateExercises(active.upNext.id) : Promise.resolve([]),
    db
      .select({ id: workouts.id, programId: workouts.programId })
      .from(workouts)
      .where(
        and(
          gte(workouts.localDate, weekStart),
          lte(workouts.localDate, shiftLocalDate(weekStart, 6)),
          isNotNull(workouts.endedAt)
        )
      ),
    db
      .select()
      .from(workouts)
      .where(and(eq(workouts.localDate, localDate), isNotNull(workouts.endedAt)))
      .orderBy(asc(workouts.startedAt)),
    db
      .select()
      .from(workouts)
      .where(isNull(workouts.endedAt))
      .orderBy(desc(workouts.startedAt))
      .limit(1),
  ]);
  const setSummaries = await getWorkoutSetSummaries(dayWorkouts.map((x) => x.id));

  const programWeekWorkouts = active
    ? await db
        .select({ id: workouts.id })
        .from(workouts)
        .where(
          and(
            eq(workouts.programId, active.program.id),
            eq(workouts.programWeek, active.program.currentWeek),
            isNotNull(workouts.endedAt),
            gte(workouts.startedAt, active.program.startedAt ?? "")
          )
        )
    : [];

  return {
    activeProgram: active?.program ?? null,
    upNextTemplate: active?.upNext ? { ...active.upNext, exercises: upNextExercises } : null,
    completedThisWeek: active ? programWeekWorkouts.length : weekWorkouts.length,
    todayWorkouts: dayWorkouts.map((x) => ({ ...x, exercises: setSummaries.get(x.id) ?? [] })),
    activeUnfinishedWorkout: unfinished ?? null,
  };
}

async function buildDashboard(requestedDate: string | null) {
  const settings = await getUserSettings();
  const today = getLocalDateString(new Date(), settings?.timezone);
  const localDate = requestedDate ?? today;
  const goal = await getGoalForDate(localDate);

  const [nutrition, sobriety, bodyComp, lifting] = await Promise.all([
    loadNutrition(localDate, goal?.targetCalories ?? 2200, goal?.targetProteinG ?? 180),
    loadSobriety(localDate),
    loadBodyComp(localDate),
    loadLifting(localDate, today),
  ]);

  return {
    localDate,
    today,
    settings: {
      displayName: settings?.displayName ?? "Athlete",
      unitSystem: settings?.unitSystem ?? "imperial",
      timezone: settings?.timezone ?? "America/New_York",
      onboardingCompleted: settings?.onboardingCompleted ?? false,
    },
    goal,
    geminiConfigured: isGeminiConfigured(),
    nutrition,
    sobriety,
    bodyComp,
    lifting,
  };
}

export type DashboardPayload = Awaited<ReturnType<typeof buildDashboard>>;

export async function GET(req: NextRequest) {
  const denied = verifyRequestAuth(req);
  if (denied) return denied;

  const date = req.nextUrl.searchParams.get("date");
  if (date && !isValidLocalDate(date)) {
    return NextResponse.json({ error: "date must be a valid YYYY-MM-DD date." }, { status: 400 });
  }
  return NextResponse.json(await buildDashboard(date || null));
}
