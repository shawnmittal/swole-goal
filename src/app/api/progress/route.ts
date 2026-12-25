import { NextRequest, NextResponse } from "next/server";
import { and, asc, eq, gte, lte, ne } from "drizzle-orm";
import { db } from "@/db";
import {
  bodyMeasurements,
  dailySummaries,
  exercises,
  goalPeriods,
  workouts,
  workoutSets,
  type DailySummary,
} from "@/db/schema";
import { verifyRequestAuth } from "@/lib/auth";
import {
  computeAdaptiveTdee,
  getUserContext,
  goalForDate,
  resolveLeanMassKg,
  type ProgressResponse,
  type SobrietyBucket,
} from "@/lib/body-comp";
import {
  calculateE1RM,
  displayWeightNumber,
  getLocalDateString,
  shiftLocalDate,
} from "@/lib/utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const RANGES = [30, 90, 180];
/** Exercises that list a secondary muscle in the library but are still isolation work. */
const ISOLATION =
  /\b(fly|flye|curl|raise|extension|pushdown|kickback|pullover|face pull|straight-arm|shrug|crunch|plank)s?\b/i;

function isCompound(name: string, secondaryMusclesJson: string): boolean {
  if (ISOLATION.test(name)) return false;
  try {
    const secondary: unknown = JSON.parse(secondaryMusclesJson);
    return Array.isArray(secondary) && secondary.length > 0;
  } catch {
    return false;
  }
}

function summarizeDays(
  days: Array<{ calories: number; proteinG: number; workoutCompleted: boolean }>
): SobrietyBucket {
  const withFood = days.filter((d) => d.calories > 0);
  const workoutDays = days.filter((d) => d.workoutCompleted).length;
  const avg = (pick: (d: { calories: number; proteinG: number }) => number) =>
    withFood.length
      ? Math.round(withFood.reduce((sum, d) => sum + pick(d), 0) / withFood.length)
      : null;
  return {
    days: days.length,
    foodLoggedDays: withFood.length,
    avgProteinG: avg((d) => d.proteinG),
    avgCalories: avg((d) => d.calories),
    workoutDays,
    workoutsPerWeek: days.length ? Math.round((workoutDays / days.length) * 70) / 10 : null,
  };
}

export async function GET(req: NextRequest) {
  const denied = verifyRequestAuth(req);
  if (denied) return denied;

  const requested = Number(req.nextUrl.searchParams.get("range"));
  const range = RANGES.includes(requested) ? requested : 90;
  const { unitSystem, timezone } = await getUserContext();
  const today = getLocalDateString(new Date(), timezone);
  const since = shiftLocalDate(today, -(range - 1));

  const [measurements, summaries, goals, sets, adaptiveTdee] = await Promise.all([
    db
      .select()
      .from(bodyMeasurements)
      .where(and(gte(bodyMeasurements.localDate, since), lte(bodyMeasurements.localDate, today)))
      .orderBy(asc(bodyMeasurements.measuredAt)),
    db
      .select()
      .from(dailySummaries)
      .where(and(gte(dailySummaries.localDate, since), lte(dailySummaries.localDate, today)))
      .orderBy(asc(dailySummaries.localDate)),
    db.select().from(goalPeriods).orderBy(asc(goalPeriods.effectiveFrom), asc(goalPeriods.createdAt)),
    db
      .select({
        date: workouts.localDate,
        exerciseId: exercises.id,
        name: exercises.name,
        primaryMuscle: exercises.primaryMuscle,
        secondaryMusclesJson: exercises.secondaryMusclesJson,
        weightKg: workoutSets.weightKg,
        reps: workoutSets.reps,
        estimated1rmKg: workoutSets.estimated1rmKg,
      })
      .from(workoutSets)
      .innerJoin(workouts, eq(workoutSets.workoutId, workouts.id))
      .innerJoin(exercises, eq(workoutSets.exerciseId, exercises.id))
      .where(
        and(
          gte(workouts.localDate, since),
          lte(workouts.localDate, today),
          ne(workoutSets.setType, "warmup")
        )
      )
      .orderBy(asc(workouts.localDate)),
    computeAdaptiveTdee(),
  ]);

  // Keep the last weigh-in of each day, matching daily_summaries.
  const byDay = new Map(measurements.map((m) => [m.localDate, m]));
  const bodySeries = [...byDay.values()].map((m) => ({
    date: m.localDate,
    weight: displayWeightNumber(m.weightKg, unitSystem),
    trendWeight: displayWeightNumber(m.trendWeightKg, unitSystem),
    bodyFatPct: m.bodyFatPct,
    leanMass: displayWeightNumber(resolveLeanMassKg(m), unitSystem),
    muscleMass: displayWeightNumber(m.muscleMassKg, unitSystem),
  }));

  // One entry per calendar day from the first logged day, so gaps stay visible.
  const summaryByDate = new Map(summaries.map((s) => [s.localDate, s]));
  const nutritionSeries: ProgressResponse["nutritionSeries"] = [];
  const firstFoodDay = summaries.find((s) => s.calories > 0)?.localDate;
  if (firstFoodDay) {
    for (let date = firstFoodDay; date <= today; date = shiftLocalDate(date, 1)) {
      const summary = summaryByDate.get(date);
      const goal = goalForDate(goals, date);
      const logged = summary != null && summary.calories > 0;
      nutritionSeries.push({
        date,
        calories: logged ? summary.calories : null,
        targetCalories: goal?.targetCalories ?? 2200,
        proteinG: logged ? Math.round(summary.proteinG) : null,
        targetProteinG: goal?.targetProteinG ?? 180,
        alcoholFree: summary?.alcoholFree ?? true,
      });
    }
  }

  const lifts = new Map<string, { name: string; setCount: number; best: Map<string, number> }>();
  const muscleSets = new Map<string, number>();
  const weekStart = shiftLocalDate(today, -6);
  for (const set of sets) {
    if (set.date >= weekStart) {
      muscleSets.set(set.primaryMuscle, (muscleSets.get(set.primaryMuscle) ?? 0) + 1);
    }
    const e1rmKg = set.estimated1rmKg || calculateE1RM(set.weightKg, set.reps);
    if (e1rmKg <= 0 || !isCompound(set.name, set.secondaryMusclesJson)) continue;
    const lift = lifts.get(set.exerciseId) ?? { name: set.name, setCount: 0, best: new Map() };
    lift.setCount += 1;
    lift.best.set(set.date, Math.max(lift.best.get(set.date) ?? 0, e1rmKg));
    lifts.set(set.exerciseId, lift);
  }

  // Build full calendar-day array across the requested range so days with no logs count as
  // alcohol-free rest days instead of inflating workouts/week.
  const alcoholFreeCalendar: Array<{ calories: number; proteinG: number; workoutCompleted: boolean }> = [];
  const drinkingCalendar: Array<{ calories: number; proteinG: number; workoutCompleted: boolean }> = [];
  for (let i = 0; i < range; i++) {
    const d = shiftLocalDate(since, i);
    const row = summaryByDate.get(d);
    const entry = {
      calories: row?.calories ?? 0,
      proteinG: row?.proteinG ?? 0,
      workoutCompleted: row?.workoutCompleted ?? false,
    };
    if (row && !row.alcoholFree) {
      drinkingCalendar.push(entry);
    } else {
      alcoholFreeCalendar.push(entry);
    }
  }

  const response: ProgressResponse = {
    range,
    unitSystem,
    bodySeries,
    nutritionSeries,
    topLiftsSeries: [...lifts.entries()]
      .sort(([, a], [, b]) => b.setCount - a.setCount || a.name.localeCompare(b.name))
      .slice(0, 4)
      .map(([exerciseId, lift]) => ({
        exerciseId,
        name: lift.name,
        setCount: lift.setCount,
        points: [...lift.best.entries()].map(([date, kg]) => ({
          date,
          e1rm: displayWeightNumber(kg, unitSystem) ?? 0,
        })),
      })),
    weeklyMuscleVolume: [...muscleSets.entries()]
      .map(([muscle, count]) => ({ muscle, sets: count }))
      .sort((a, b) => b.sets - a.sets || a.muscle.localeCompare(b.muscle)),
    sobrietyCorrelation: {
      alcoholFree: summarizeDays(alcoholFreeCalendar),
      drinking: summarizeDays(drinkingCalendar),
    },
    adaptiveTdee,
  };
  return NextResponse.json(response);
}
