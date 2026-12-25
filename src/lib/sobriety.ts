import { asc, eq } from "drizzle-orm";
import { db } from "@/db";
import {
  alcoholLogs,
  alcoholSettings,
  savingsMilestones,
  userSettings,
  type AlcoholLog,
} from "@/db/schema";
import { daysBetweenLocalDates, getLocalDateString, shiftLocalDate } from "@/lib/utils";

const KCAL_PER_LB_FAT = 3500;
const CALENDAR_DAYS = 35;
const RECENT_EVENTS_LIMIT = 20;

export type SobrietyDayStatus = "alcohol_free" | "drank" | "untracked";

export interface SobrietyCalendarDay {
  date: string;
  status: SobrietyDayStatus;
  /** True when the user explicitly checked in; false when dry is only assumed. */
  confirmed: boolean;
  drinkCount: number;
  spendCents: number;
  calories: number;
}

export interface SobrietyMilestone {
  id: string;
  title: string;
  targetCents: number;
  progressPct: number;
  remainingCents: number;
  unlockedAt: string | null;
  claimed: boolean;
  createdAt: string;
}

export interface SobrietySummary {
  today: string;
  sobrietyStartDate: string;
  currency: string;
  currentStreakDays: number;
  longestStreakDays: number;
  totalDays: number;
  drinkingDays: number;
  grossBaselineCents: number;
  actualSpendCents: number;
  netMoneySavedCents: number;
  emptyKcalAvoided: number;
  fatLbsAvoided: number;
  dailyBaselineSpendCents: number;
  dailyBaselineKcal: number;
  baselineWeeklySpendCents: number;
  baselineDrinksPerWeek: number;
  avgCostPerDrinkCents: number;
  avgKcalPerDrink: number;
  todayLog: AlcoholLog | null;
  milestones: SobrietyMilestone[];
  calendar: SobrietyCalendarDay[];
  recentEvents: AlcoholLog[];
}

export function isValidLocalDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  try {
    return shiftLocalDate(value, 0) === value;
  } catch {
    return false;
  }
}

/** Today's YYYY-MM-DD in the timezone chosen in Settings. */
export async function getTodayLocalDate(): Promise<string> {
  const [settings] = await db
    .select({ timezone: userSettings.timezone })
    .from(userSettings)
    .where(eq(userSettings.id, 1));
  return getLocalDateString(new Date(), settings?.timezone);
}

/**
 * Days since the start date count inclusively and are dry unless a 'drank' log exists
 * (opt-out model), matching how daily_summaries credits each day's savings.
 */
export async function getSobrietySummary(todayLocalDate?: string): Promise<SobrietySummary> {
  const today = todayLocalDate ?? (await getTodayLocalDate());
  const [[settings], logs, milestoneRows] = await Promise.all([
    db.select().from(alcoholSettings).where(eq(alcoholSettings.id, 1)),
    db.select().from(alcoholLogs).orderBy(asc(alcoholLogs.localDate)),
    db.select().from(savingsMilestones).orderBy(asc(savingsMilestones.targetCents)),
  ]);

  const startDate = settings?.sobrietyStartDate ?? today;
  const baselineWeeklySpendCents = settings?.baselineWeeklySpendCents ?? 0;
  const baselineDrinksPerWeek = settings?.baselineDrinksPerWeek ?? 0;
  const avgKcalPerDrink = settings?.avgKcalPerDrink ?? 150;
  const baselineWeeklyKcal = baselineDrinksPerWeek * avgKcalPerDrink;

  const totalDays = Math.max(0, daysBetweenLocalDates(startDate, today) + 1);
  const trackedLogs = logs.filter((l) => l.localDate >= startDate && l.localDate <= today);
  const drinkingLogs = trackedLogs.filter((l) => l.status === "drank");

  // Streaks are the gaps between drinking days, bounded by the start date and today.
  let longestStreakDays = 0;
  let currentStreakDays = totalDays;
  let segmentStart = startDate;
  for (const log of drinkingLogs) {
    longestStreakDays = Math.max(
      longestStreakDays,
      daysBetweenLocalDates(segmentStart, log.localDate)
    );
    segmentStart = shiftLocalDate(log.localDate, 1);
    currentStreakDays = daysBetweenLocalDates(log.localDate, today);
  }
  longestStreakDays = Math.max(longestStreakDays, currentStreakDays);

  // Multiply before dividing so long spans don't accumulate per-day rounding error.
  const grossBaselineCents = Math.round((totalDays * baselineWeeklySpendCents) / 7);
  const actualSpendCents = trackedLogs.reduce((sum, l) => sum + l.spendCents, 0);
  const netMoneySavedCents = Math.max(0, grossBaselineCents - actualSpendCents);
  const actualKcal = trackedLogs.reduce((sum, l) => sum + l.calories, 0);
  const emptyKcalAvoided = Math.max(
    0,
    Math.round((totalDays * baselineWeeklyKcal) / 7) - actualKcal
  );

  const now = new Date().toISOString();
  const milestones: SobrietyMilestone[] = [];
  for (const m of milestoneRows) {
    let unlockedAt = m.unlockedAt;
    if (!unlockedAt && netMoneySavedCents >= m.targetCents) {
      unlockedAt = now;
      await db.update(savingsMilestones).set({ unlockedAt }).where(eq(savingsMilestones.id, m.id));
    }
    milestones.push({
      ...m,
      unlockedAt,
      progressPct:
        m.targetCents > 0
          ? Math.min(100, Math.floor((netMoneySavedCents / m.targetCents) * 100))
          : 100,
      remainingCents: Math.max(0, m.targetCents - netMoneySavedCents),
    });
  }

  const logsByDate = new Map(logs.map((l) => [l.localDate, l]));
  const calendar: SobrietyCalendarDay[] = Array.from({ length: CALENDAR_DAYS }, (_, i) => {
    const date = shiftLocalDate(today, i - (CALENDAR_DAYS - 1));
    const log = logsByDate.get(date);
    const status: SobrietyDayStatus = log
      ? log.status === "drank"
        ? "drank"
        : "alcohol_free"
      : date >= startDate
        ? "alcohol_free"
        : "untracked";
    return {
      date,
      status,
      confirmed: Boolean(log),
      drinkCount: log?.drinkCount ?? 0,
      spendCents: log?.spendCents ?? 0,
      calories: log?.calories ?? 0,
    };
  });

  return {
    today,
    sobrietyStartDate: startDate,
    currency: settings?.currency ?? "USD",
    currentStreakDays,
    longestStreakDays,
    totalDays,
    drinkingDays: drinkingLogs.length,
    grossBaselineCents,
    actualSpendCents,
    netMoneySavedCents,
    emptyKcalAvoided,
    fatLbsAvoided: Math.round((emptyKcalAvoided / KCAL_PER_LB_FAT) * 100) / 100,
    dailyBaselineSpendCents: Math.round(baselineWeeklySpendCents / 7),
    dailyBaselineKcal: Math.round(baselineWeeklyKcal / 7),
    baselineWeeklySpendCents,
    baselineDrinksPerWeek,
    avgCostPerDrinkCents: settings?.avgCostPerDrinkCents ?? 0,
    avgKcalPerDrink,
    todayLog: logsByDate.get(today) ?? null,
    milestones,
    calendar,
    recentEvents: logs
      .filter((l) => l.status === "drank" && l.localDate <= today)
      .slice(-RECENT_EVENTS_LIMIT)
      .reverse(),
  };
}
