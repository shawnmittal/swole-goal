import { and, asc, desc, eq, gte, inArray, isNotNull, lt, lte } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import {
  alcoholLogs,
  alcoholSettings,
  bodyMeasurements,
  dailySummaries,
  exercises,
  foodLogs,
  goalPeriods,
  trainingPrograms,
  userSettings,
  workoutSets,
  workoutTemplateExercises,
  workoutTemplates,
  workouts,
  type AlcoholLog,
  type AlcoholSettings,
  type GoalPeriod,
  type TrainingProgram,
  type WorkoutTemplate,
} from "@/db/schema";
import {
  computeAdaptiveTdee as computeCanonicalAdaptiveTdee,
  getCalorieFloor,
  TDEE_MAX_WEEKLY_CALORIE_CHANGE,
  type AdaptiveTdeeResult,
} from "@/lib/body-comp";
import {
  daysBetweenLocalDates,
  displayWeightNumber,
  getLocalDateString,
  shiftLocalDate,
} from "@/lib/utils";

/* -------------------------------------------------------------------------- */
/* Shared read helpers (used by the dashboard, settings, and coach routes)     */
/* -------------------------------------------------------------------------- */

export async function getUserSettings() {
  const [settings] = await db.select().from(userSettings).where(eq(userSettings.id, 1));
  return settings;
}

/** The goal period in force on `localDate`, matching recomputeDailySummary's selection rules. */
export async function getGoalForDate(localDate: string): Promise<GoalPeriod | null> {
  const [goal] = await db
    .select()
    .from(goalPeriods)
    .where(lte(goalPeriods.effectiveFrom, localDate))
    .orderBy(desc(goalPeriods.effectiveFrom), desc(goalPeriods.createdAt))
    .limit(1);
  if (goal) return goal;
  const [fallback] = await db
    .select()
    .from(goalPeriods)
    .orderBy(desc(goalPeriods.createdAt))
    .limit(1);
  return fallback ?? null;
}

/** Monday of the week containing `localDate`. */
export function startOfLocalWeek(localDate: string): string {
  return shiftLocalDate(localDate, -((weekdayOf(localDate) + 6) % 7));
}

/** 0 = Sunday … 6 = Saturday */
function weekdayOf(localDate: string): number {
  return new Date(`${localDate}T00:00:00Z`).getUTCDay();
}

/** Streak and cumulative savings as of `localDate`. A slip resets the streak, never the savings. */
export function computeSobriety(
  settings: AlcoholSettings | undefined,
  logs: AlcoholLog[],
  localDate: string
) {
  if (!settings) {
    return { currentStreakDays: 0, netMoneySavedCents: 0, emptyKcalAvoided: 0 };
  }
  const start = settings.sobrietyStartDate;
  const days = Math.max(0, daysBetweenLocalDates(start, localDate) + 1);
  const relevant = logs.filter((l) => l.localDate >= start && l.localDate <= localDate);

  const spent = relevant.reduce((sum, l) => sum + l.spendCents, 0);
  const drankKcal = relevant.reduce((sum, l) => sum + l.calories, 0);
  const lastDrank = relevant
    .filter((l) => l.status === "drank")
    .reduce<string | null>((max, l) => (!max || l.localDate > max ? l.localDate : max), null);

  return {
    currentStreakDays: lastDrank ? daysBetweenLocalDates(lastDrank, localDate) : days,
    netMoneySavedCents: Math.max(
      0,
      Math.round((days * settings.baselineWeeklySpendCents) / 7) - spent
    ),
    emptyKcalAvoided: Math.max(
      0,
      Math.round((days * settings.baselineDrinksPerWeek * settings.avgKcalPerDrink) / 7) -
        drankKcal
    ),
  };
}

/** Active program, its ordered templates, and whichever session comes next. */
export async function getActiveProgram(today: string): Promise<{
  program: TrainingProgram;
  templates: WorkoutTemplate[];
  upNext: WorkoutTemplate | null;
} | null> {
  const [program] = await db
    .select()
    .from(trainingPrograms)
    .where(eq(trainingPrograms.status, "active"))
    .orderBy(desc(trainingPrograms.startedAt), desc(trainingPrograms.createdAt))
    .limit(1);
  if (!program) return null;

  const [templates, [last]] = await Promise.all([
    db
      .select()
      .from(workoutTemplates)
      .where(eq(workoutTemplates.programId, program.id))
      .orderBy(asc(workoutTemplates.dayIndex), asc(workoutTemplates.sortOrder)),
    db
      .select()
      .from(workouts)
      .where(
        and(
          eq(workouts.programId, program.id),
          isNotNull(workouts.templateId),
          isNotNull(workouts.endedAt),
          gte(workouts.startedAt, program.startedAt ?? "")
        )
      )
      .orderBy(desc(workouts.endedAt))
      .limit(1),
  ]);

  let upNext: WorkoutTemplate | null = null;
  const scheduled = templates.filter((t) => t.preferredWeekday != null);
  if (program.scheduleMode === "fixed_weekdays" && scheduled.length > 0) {
    const weekday = weekdayOf(today);
    // A session already finished today moves to the back of the queue.
    const daysAway = (t: WorkoutTemplate) => {
      const away = (t.preferredWeekday! - weekday + 7) % 7;
      return away === 0 && last?.localDate === today && last.templateId === t.id ? 7 : away;
    };
    upNext = [...scheduled].sort((a, b) => daysAway(a) - daysAway(b))[0];
  } else if (templates.length > 0) {
    // findIndex gives -1 when nothing is logged yet, so this starts at day 1.
    const lastIndex = templates.findIndex((t) => t.id === last?.templateId);
    upNext = templates[(lastIndex + 1) % templates.length];
  }
  return { program, templates, upNext };
}

export async function getTemplateExercises(templateId: string) {
  return db
    .select({
      name: exercises.name,
      targetSets: workoutTemplateExercises.targetSets,
      targetRepMin: workoutTemplateExercises.targetRepMin,
      targetRepMax: workoutTemplateExercises.targetRepMax,
    })
    .from(workoutTemplateExercises)
    .innerJoin(exercises, eq(workoutTemplateExercises.exerciseId, exercises.id))
    .where(eq(workoutTemplateExercises.templateId, templateId))
    .orderBy(asc(workoutTemplateExercises.sortOrder));
}

/** Per-exercise working-set summaries, keyed by workout id. */
export async function getWorkoutSetSummaries(workoutIds: string[]) {
  const byWorkout = new Map<
    string,
    { exercise: string; sets: number; topWeightKg: number; topReps: number; e1rmKg: number; pr: boolean }[]
  >();
  if (workoutIds.length === 0) return byWorkout;

  const rows = await db
    .select({ set: workoutSets, exercise: exercises.name })
    .from(workoutSets)
    .innerJoin(exercises, eq(workoutSets.exerciseId, exercises.id))
    .where(inArray(workoutSets.workoutId, workoutIds))
    .orderBy(asc(workoutSets.completedAt), asc(workoutSets.setOrder));

  for (const { set, exercise } of rows) {
    if (set.setType === "warmup") continue;
    const list = byWorkout.get(set.workoutId) ?? [];
    byWorkout.set(set.workoutId, list);
    let entry = list.find((e) => e.exercise === exercise);
    if (!entry) {
      entry = { exercise, sets: 0, topWeightKg: 0, topReps: 0, e1rmKg: 0, pr: false };
      list.push(entry);
    }
    entry.sets += 1;
    entry.pr ||= set.isPr;
    entry.e1rmKg = Math.max(entry.e1rmKg, set.estimated1rmKg ?? 0);
    if (
      set.weightKg > entry.topWeightKg ||
      (set.weightKg === entry.topWeightKg && set.reps > entry.topReps)
    ) {
      entry.topWeightKg = set.weightKg;
      entry.topReps = set.reps;
    }
  }
  return byWorkout;
}

/* -------------------------------------------------------------------------- */
/* Coach context                                                               */
/* -------------------------------------------------------------------------- */

/**
 * Compact (~600–900 token) briefing of the user's real numbers. Weights use the user's own
 * unit, and per-day data is in positional rows so keys aren't repeated 14 times.
 */
export async function assembleCoachContext() {
  const settings = await getUserSettings();
  const timezone = settings?.timezone;
  const today = getLocalDateString(new Date(), timezone);
  const unitSystem = settings?.unitSystem ?? "imperial";
  const unit = unitSystem === "metric" ? "kg" : "lb";
  const w = (kg: number | null | undefined) => displayWeightNumber(kg, unitSystem);
  // Finished days only: today's partial totals are reported separately in todayNutrition.
  const since = shiftLocalDate(today, -14);

  const [goal, meals, summaries, measurements, recentWorkouts, active, [alcSettings], alcLogs] =
    await Promise.all([
      getGoalForDate(today),
      db
        .select()
        .from(foodLogs)
        .where(eq(foodLogs.localDate, today))
        .orderBy(asc(foodLogs.loggedAt)),
      db
        .select()
        .from(dailySummaries)
        .where(and(gte(dailySummaries.localDate, since), lt(dailySummaries.localDate, today)))
        .orderBy(asc(dailySummaries.localDate)),
      db
        .select()
        .from(bodyMeasurements)
        .orderBy(desc(bodyMeasurements.localDate), desc(bodyMeasurements.measuredAt))
        .limit(5),
      db.select().from(workouts).orderBy(desc(workouts.startedAt)).limit(5),
      getActiveProgram(today),
      db.select().from(alcoholSettings).where(eq(alcoholSettings.id, 1)),
      db.select().from(alcoholLogs).orderBy(desc(alcoholLogs.localDate)),
    ]);

  const [setSummaries, upNextExercises] = await Promise.all([
    getWorkoutSetSummaries(recentWorkouts.map((x) => x.id)),
    active?.upNext ? getTemplateExercises(active.upNext.id) : Promise.resolve([]),
  ]);

  const sum = (pick: (m: (typeof meals)[number]) => number) =>
    Math.round(meals.reduce((total, m) => total + pick(m), 0));
  const eaten = {
    kcal: sum((m) => m.totalCalories),
    proteinG: sum((m) => m.totalProteinG),
    carbsG: sum((m) => m.totalCarbsG),
    fatG: sum((m) => m.totalFatG),
    fiberG: sum((m) => m.totalFiberG),
  };

  let localTime: string;
  try {
    localTime = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      weekday: "short",
      hour: "numeric",
      minute: "2-digit",
    }).format(new Date());
  } catch {
    localTime = new Date().toISOString();
  }

  return {
    today,
    localTime,
    weightUnit: unit,
    athlete: {
      name: settings?.displayName ?? "Athlete",
      heightCm: settings?.heightCm ?? null,
      sex: settings?.biologicalSex ?? null,
      birthDate: settings?.birthDate ?? null,
    },
    goal: goal && {
      mode: goal.goalType,
      since: goal.effectiveFrom,
      kcal: goal.targetCalories,
      proteinG: goal.targetProteinG,
      carbsG: goal.targetCarbsG,
      fatG: goal.targetFatG,
      fiberG: goal.targetFiberG,
      weeklyWeightChange: w(goal.targetWeeklyWeightDeltaKg),
      estTdeeKcal: goal.estimatedTdeeKcal,
    },
    todayNutrition: {
      eaten,
      remaining: goal && {
        kcal: goal.targetCalories - eaten.kcal,
        proteinG: goal.targetProteinG - eaten.proteinG,
        carbsG: goal.targetCarbsG - eaten.carbsG,
        fatG: goal.targetFatG - eaten.fatG,
      },
      meals: meals.map(
        (m) => `${m.mealType}: ${m.title} (${m.totalCalories} kcal, ${Math.round(m.totalProteinG)}g P)`
      ),
    },
    last14Days: {
      columns: "date,kcal,proteinG,alcoholFree,trained (null kcal = nothing logged)",
      rows: summaries.map((s) => {
        const logged = s.calories > 0;
        return [
          s.localDate.slice(5),
          logged ? s.calories : null,
          logged ? Math.round(s.proteinG) : null,
          s.alcoholFree ? 1 : 0,
          s.workoutCompleted ? 1 : 0,
        ];
      }),
    },
    geScale: {
      columns: "date,weight,trendWeight,bodyFatPct,leanMass,visceralFat (newest first)",
      rows: measurements.map((m) => [
        m.localDate.slice(5),
        w(m.weightKg),
        w(m.trendWeightKg),
        m.bodyFatPct,
        w(m.leanMassKg),
        m.visceralFat,
      ]),
    },
    recentWorkouts: recentWorkouts.map((x) => ({
      date: x.localDate,
      name: x.name,
      ...(x.endedAt ? {} : { inProgress: true }),
      ...(x.sessionRpe ? { rpe: x.sessionRpe } : {}),
      topSets: (setSummaries.get(x.id) ?? [])
        .slice(0, 4)
        .map(
          (e) =>
            `${e.exercise} ${w(e.topWeightKg)}x${e.topReps}, ${e.sets} sets, e1RM ${Math.round(w(e.e1rmKg) ?? 0)}${e.pr ? ", PR" : ""}`
        ),
    })),
    program: active && {
      name: active.program.name,
      split: active.program.splitType,
      week: `${active.program.currentWeek}/${active.program.durationWeeks}`,
      deloadWeek: active.program.deloadWeek,
      sessions: active.templates.map((t) => `${t.name} (${t.estimatedMinutes}m)`),
      upNext: active.upNext && {
        name: active.upNext.name,
        exercises: upNextExercises.map(
          (e) => `${e.name} ${e.targetSets}x${e.targetRepMin}-${e.targetRepMax}`
        ),
      },
    },
    sobriety: alcSettings
      ? {
          startDate: alcSettings.sobrietyStartDate,
          ...computeSobrietyForCoach(alcSettings, alcLogs, today),
          baseline: `${alcSettings.baselineDrinksPerWeek} drinks/wk, $${(alcSettings.baselineWeeklySpendCents / 100).toFixed(0)}/wk`,
          recentDrinkingDays: alcLogs
            .filter((l) => l.status === "drank" && l.localDate >= since && l.localDate <= today)
            .map((l) => `${l.localDate.slice(5)}: ${l.drinkCount} drinks, ${l.calories} kcal`),
        }
      : null,
  };
}

function computeSobrietyForCoach(settings: AlcoholSettings, logs: AlcoholLog[], today: string) {
  const s = computeSobriety(settings, logs, today);
  return {
    streakDays: s.currentStreakDays,
    moneySavedUsd: Math.round(s.netMoneySavedCents / 100),
    kcalAvoided: s.emptyKcalAvoided,
  };
}

export type CoachContext = Awaited<ReturnType<typeof assembleCoachContext>>;

export const COACH_SYSTEM_PROMPT = `You are the Swole Goal coach: a concise, motivating, evidence-based personal fitness and nutrition coach for one person. Every message comes with a JSON briefing of their real data: macro targets and intake, GE smart-scale body composition, lifting log and program, and alcohol-free savings.

Ground rules:
- Use their actual numbers. Quote the specific calories, grams, weights, reps, dates or dollars behind your advice. Never give generic boilerplate when the briefing has the figure.
- Never invent data. If something is missing or too sparse to judge, say so in one sentence and name what to log next. Days with null kcal were not logged; they are not fasting days.
- Protein first, then calories, then carbs and fat. For meal ideas, give 2-3 concrete options with portions and approximate kcal and protein that fit what is REMAINING today, and account for the local time.
- Judge body weight by the trend weight, not single weigh-ins. Consumer scale body fat and lean mass readings are noisy (hydration, time of day), so only draw conclusions from multi-week direction.
- For lifting, reason from logged top sets and e1RM. Prefer small changes: add reps before load, adjust sets, manage fatigue, check sleep, protein and calories, or swap a variation.
- On alcohol, celebrate the streak, money saved and calories avoided. If they slipped, be matter-of-fact and supportive, never shaming; their cumulative savings still count.
- Use the weight unit given in the briefing.
- Do not recommend crash diets or fewer than 1400 kcal per day. For injury pain, disordered eating, or alcohol withdrawal symptoms, recommend a qualified professional.

Style: lead with the answer. Usually under 200 words. Plain, warm and direct. Light Markdown only: short paragraphs, **bold** for key numbers, and "-" bullets. No tables. End with one clear next action when it helps.`;

/* -------------------------------------------------------------------------- */
/* Weekly adaptive check-in                                                    */
/* -------------------------------------------------------------------------- */

export const WeeklyCheckInSchema = z.object({
  headline: z.string().describe("One-sentence verdict on the week, citing a real number"),
  wins: z.array(z.string()).describe("2-4 specific wins backed by their data"),
  focusAreas: z.array(z.string()).describe("1-3 specific, actionable priorities for next week"),
  estimatedTdeeKcal: z.number(),
  recommendedCalories: z.number(),
  recommendedProteinG: z.number(),
  recommendedCarbsG: z.number(),
  recommendedFatG: z.number(),
  rationale: z.string().describe("2-4 sentences explaining the target recommendation"),
  trainingNote: z.string().describe("1-3 sentences on lifting for the coming week"),
});

export type WeeklyCheckIn = z.infer<typeof WeeklyCheckInSchema>;

export const MIN_TARGET_CALORIES = 1200;
export const MAX_WEEKLY_CALORIE_CHANGE = TDEE_MAX_WEEKLY_CALORIE_CHANGE;

const MIN_COMPLETE_DAY_KCAL = 800;

/**
 * Unified weekly check-in stats backed by the single canonical `computeAdaptiveTdee()`
 * implementation in `src/lib/body-comp.ts`, so Progress and Coach never disagree.
 */
export async function computeAdaptiveTdee(today: string, _goal: GoalPeriod | null) {
  const [canonical, days] = await Promise.all([
    computeCanonicalAdaptiveTdee(),
    db
      .select()
      .from(dailySummaries)
      .where(
        and(
          gte(dailySummaries.localDate, shiftLocalDate(today, -14)),
          lte(dailySummaries.localDate, shiftLocalDate(today, -1))
        )
      )
      .orderBy(asc(dailySummaries.localDate)),
  ]);

  const logged = days.filter((d) => d.calories >= MIN_COMPLETE_DAY_KCAL);
  const avgProteinG =
    logged.length > 0
      ? Math.round(logged.reduce((sum, d) => sum + d.proteinG, 0) / logged.length)
      : null;

  return {
    loggedDays: canonical.loggedDaysCount,
    weighIns: canonical.weighInCount,
    avgCalories: canonical.avgIntakeKcal,
    avgProteinG,
    weeklyTrendDeltaKg: canonical.weeklyRateKg,
    workoutsCompleted: days.filter((d) => d.workoutCompleted).length,
    alcoholFreeDays: days.filter((d) => d.alcoholFree).length,
    daysTracked: days.length,
    estimatedTdeeKcal: canonical.estimatedTdeeKcal,
    hasEnoughData: canonical.hasEnoughData,
    calorieFloor: canonical.calorieFloor,
    goalId: canonical.goalId,
    recommendedCalories: canonical.recommendedCalories,
  };
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/**
 * Enforces deterministic safety rails on Gemini's proposal:
 * - If data is insufficient, holds current targets strictly unchanged.
 * - Otherwise moves calories at most ±150 kcal and never below the sex-aware floor.
 * - Reconciles macros to match the calorie target.
 */
export function clampWeeklyCheckIn(
  review: WeeklyCheckIn,
  goal: GoalPeriod | null,
  tdee: Pick<AdaptiveTdeeResult, "hasEnoughData" | "estimatedTdeeKcal" | "calorieFloor">
): WeeklyCheckIn {
  const current = goal?.targetCalories ?? 2200;
  const currentProtein = goal?.targetProteinG ?? 180;
  const currentCarbs = goal?.targetCarbsG ?? 210;
  const currentFat = goal?.targetFatG ?? 70;

  if (!tdee.hasEnoughData) {
    return {
      ...review,
      estimatedTdeeKcal: Math.round(goal?.estimatedTdeeKcal ?? review.estimatedTdeeKcal),
      recommendedCalories: current,
      recommendedProteinG: currentProtein,
      recommendedCarbsG: currentCarbs,
      recommendedFatG: currentFat,
    };
  }

  const floor = tdee.calorieFloor ?? getCalorieFloor(null);
  const calories = Math.max(
    floor,
    Math.round(
      clamp(
        review.recommendedCalories,
        current - MAX_WEEKLY_CALORIE_CHANGE,
        current + MAX_WEEKLY_CALORIE_CHANGE
      )
    )
  );
  const protein = Math.round(
    Math.min(
      clamp(review.recommendedProteinG, currentProtein * 0.8, currentProtein * 1.2),
      (calories * 0.5) / 4
    )
  );
  const fat = Math.round(clamp(review.recommendedFatG, (calories * 0.2) / 9, (calories * 0.4) / 9));
  const carbs = Math.max(0, Math.round((calories - protein * 4 - fat * 9) / 4));

  return {
    ...review,
    estimatedTdeeKcal: Math.round(
      tdee.estimatedTdeeKcal ?? goal?.estimatedTdeeKcal ?? review.estimatedTdeeKcal
    ),
    recommendedCalories: calories,
    recommendedProteinG: protein,
    recommendedCarbsG: carbs,
    recommendedFatG: fat,
  };
}
