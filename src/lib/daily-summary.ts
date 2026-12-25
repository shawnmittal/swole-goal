import { desc, eq, lte } from "drizzle-orm";
import { db } from "@/db";
import {
  alcoholLogs,
  alcoholSettings,
  bodyMeasurements,
  dailySummaries,
  foodLogs,
  goalPeriods,
  workouts,
} from "@/db/schema";

/**
 * Recomputes and upserts the pre-aggregated daily_summaries row for a given YYYY-MM-DD date.
 */
export async function recomputeDailySummary(localDate: string) {
  const [meals, [alcSettings], [alcLog], dayWorkouts, dayMeasurements, activeGoals] =
    await Promise.all([
      db.select().from(foodLogs).where(eq(foodLogs.localDate, localDate)),
      db.select().from(alcoholSettings).where(eq(alcoholSettings.id, 1)),
      db.select().from(alcoholLogs).where(eq(alcoholLogs.localDate, localDate)),
      db.select().from(workouts).where(eq(workouts.localDate, localDate)),
      db
        .select()
        .from(bodyMeasurements)
        .where(eq(bodyMeasurements.localDate, localDate))
        .orderBy(desc(bodyMeasurements.measuredAt))
        .limit(1),
      db
        .select()
        .from(goalPeriods)
        .where(lte(goalPeriods.effectiveFrom, localDate))
        .orderBy(desc(goalPeriods.effectiveFrom), desc(goalPeriods.createdAt))
        .limit(1),
    ]);

  let goal = activeGoals[0];
  if (!goal) {
    const fallback = await db
      .select()
      .from(goalPeriods)
      .orderBy(desc(goalPeriods.createdAt))
      .limit(1);
    goal = fallback[0];
  }

  const calories = meals.reduce((sum, m) => sum + (m.totalCalories || 0), 0);
  const proteinG = Math.round(meals.reduce((sum, m) => sum + (m.totalProteinG || 0), 0) * 10) / 10;
  const carbsG = Math.round(meals.reduce((sum, m) => sum + (m.totalCarbsG || 0), 0) * 10) / 10;
  const fatG = Math.round(meals.reduce((sum, m) => sum + (m.totalFatG || 0), 0) * 10) / 10;
  const fiberG = Math.round(meals.reduce((sum, m) => sum + (m.totalFiberG || 0), 0) * 10) / 10;

  const targetCals = goal?.targetCalories ?? 2200;
  const targetProtein = goal?.targetProteinG ?? 180;
  const hitCalorieGoal = calories > 0 && Math.abs(calories - targetCals) <= Math.max(150, targetCals * 0.1);
  const hitProteinGoal = proteinG >= targetProtein * 0.9;

  const alcoholFree = !alcLog || alcLog.status === "alcohol_free";
  const dailyBaselineSpend = alcSettings
    ? Math.round(alcSettings.baselineWeeklySpendCents / 7)
    : 0;
  const dailyBaselineKcal = alcSettings
    ? Math.round((alcSettings.baselineDrinksPerWeek * alcSettings.avgKcalPerDrink) / 7)
    : 0;
  const isAfterStart = !alcSettings || localDate >= alcSettings.sobrietyStartDate;
  // Keep signed daily net savings so summing across days matches cumulative sobriety savings.
  const netMoneySavedCents = isAfterStart
    ? dailyBaselineSpend - (alcLog?.spendCents ?? 0)
    : 0;
  const emptyKcalAvoided = isAfterStart
    ? dailyBaselineKcal - (alcLog?.calories ?? 0)
    : 0;

  const completedWorkouts = dayWorkouts.filter((w) => Boolean(w.endedAt));
  const workoutCompleted = completedWorkouts.length > 0;
  const workoutVolumeKg = Math.round(
    completedWorkouts.reduce((sum, w) => sum + (w.totalVolumeKg || 0), 0) * 10
  ) / 10;

  const latestMeasurement = dayMeasurements[0];
  const now = new Date().toISOString();

  await db
    .insert(dailySummaries)
    .values({
      localDate,
      calories,
      proteinG,
      carbsG,
      fatG,
      fiberG,
      hitCalorieGoal,
      hitProteinGoal,
      alcoholFree,
      netMoneySavedCents,
      emptyKcalAvoided,
      workoutCompleted,
      workoutVolumeKg,
      weightKg: latestMeasurement?.weightKg ?? null,
      trendWeightKg: latestMeasurement?.trendWeightKg ?? null,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: dailySummaries.localDate,
      set: {
        calories,
        proteinG,
        carbsG,
        fatG,
        fiberG,
        hitCalorieGoal,
        hitProteinGoal,
        alcoholFree,
        netMoneySavedCents,
        emptyKcalAvoided,
        workoutCompleted,
        workoutVolumeKg,
        weightKg: latestMeasurement?.weightKg ?? null,
        trendWeightKg: latestMeasurement?.trendWeightKg ?? null,
        updatedAt: now,
      },
    });
}
