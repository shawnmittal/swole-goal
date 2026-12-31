import { and, asc, desc, eq, gte, inArray, lte } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { dayStatus, supplementLogs, supplements, userSettings, type Supplement } from "@/db/schema";
import {
  SUPPLEMENT_PRESETS,
  SUPPLEMENT_TIMINGS,
  TIMING_LABELS,
  TIMING_ORDER,
  type SupplementTiming,
} from "@/lib/supplements-shared";
import { daysBetweenLocalDates, getLocalDateString, isValidLocalDate, shiftLocalDate } from "@/lib/utils";

export { SUPPLEMENT_PRESETS, SUPPLEMENT_TIMINGS, TIMING_LABELS, TIMING_ORDER, type SupplementTiming };

export const CreateSupplementSchema = z.object({
  name: z.string().trim().min(1, "Enter a supplement name.").max(80),
  dosage: z
    .string()
    .trim()
    .max(40)
    .nullish()
    .transform((v) => (v ? v : null)),
  timing: z.enum(SUPPLEMENT_TIMINGS).default("anytime"),
});

export const UpdateSupplementSchema = z.object({
  name: z.string().trim().min(1, "Enter a supplement name.").max(80).optional(),
  dosage: z
    .string()
    .trim()
    .max(40)
    .nullish()
    .transform((v) => (v === undefined ? undefined : v ? v : null)),
  timing: z.enum(SUPPLEMENT_TIMINGS).optional(),
  active: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(1000).optional(),
});

export const ToggleSupplementLogSchema = z.union([
  z.object({
    takeAll: z.literal(true),
    taken: z.boolean().default(true),
    localDate: z.string().refine(isValidLocalDate, "Expected a valid YYYY-MM-DD date.").optional(),
  }),
  z.object({
    takeAll: z.literal(false).optional(),
    supplementId: z.string().min(1),
    taken: z.boolean(),
    localDate: z.string().refine(isValidLocalDate, "Expected a valid YYYY-MM-DD date.").optional(),
  }),
]);

export interface SupplementDayItem {
  id: string;
  name: string;
  dosage: string | null;
  timing: SupplementTiming;
  taken: boolean;
  takenAt: string | null;
}

export interface SupplementsDaySummary {
  localDate: string;
  items: SupplementDayItem[];
  takenCount: number;
  totalCount: number;
  allTaken: boolean;
  streakDays: number;
}

export interface SupplementAdherenceItem {
  id: string;
  name: string;
  dosage: string | null;
  timing: SupplementTiming;
  takenDays: number;
  totalDays: number;
  pct: number;
}

function sortSupplements(rows: Supplement[]): Supplement[] {
  return [...rows].sort((a, b) => {
    const ta = TIMING_ORDER[(a.timing as SupplementTiming) ?? "anytime"] ?? 3;
    const tb = TIMING_ORDER[(b.timing as SupplementTiming) ?? "anytime"] ?? 3;
    return ta - tb || a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt);
  });
}

async function getTimezone(): Promise<string | undefined> {
  const [settings] = await db
    .select({ timezone: userSettings.timezone })
    .from(userSettings)
    .where(eq(userSettings.id, 1));
  return settings?.timezone;
}

/**
 * Computes consecutive days up to `asOfDate` where all currently active supplements were taken.
 * If `asOfDate` isn't complete yet, keeps yesterday's streak alive.
 * Days marked as sick pause the streak without resetting it.
 */
async function computeSupplementStreak(
  activeIds: string[],
  asOfDate: string,
  asOfComplete: boolean
): Promise<number> {
  if (activeIds.length === 0) return 0;

  const since = shiftLocalDate(asOfDate, -365);
  const [logs, sickRows] = await Promise.all([
    db
      .select({ localDate: supplementLogs.localDate, supplementId: supplementLogs.supplementId })
      .from(supplementLogs)
      .where(
        and(
          inArray(supplementLogs.supplementId, activeIds),
          gte(supplementLogs.localDate, since),
          lte(supplementLogs.localDate, asOfDate)
        )
      ),
    db
      .select({ localDate: dayStatus.localDate })
      .from(dayStatus)
      .where(
        and(
          eq(dayStatus.isSick, true),
          gte(dayStatus.localDate, since),
          lte(dayStatus.localDate, asOfDate)
        )
      ),
  ]);

  const sickDates = new Set(sickRows.map((r) => r.localDate));
  const byDate = new Map<string, Set<string>>();
  for (const row of logs) {
    let set = byDate.get(row.localDate);
    if (!set) {
      set = new Set();
      byDate.set(row.localDate, set);
    }
    set.add(row.supplementId);
  }

  const needed = activeIds.length;
  let cursor = asOfComplete ? asOfDate : shiftLocalDate(asOfDate, -1);
  let streak = 0;
  let scanned = 0;
  while (scanned < 365) {
    if ((byDate.get(cursor)?.size ?? 0) >= needed) {
      streak += 1;
      cursor = shiftLocalDate(cursor, -1);
      scanned += 1;
    } else if (sickDates.has(cursor)) {
      cursor = shiftLocalDate(cursor, -1);
      scanned += 1;
    } else {
      break;
    }
  }
  return streak;
}

export async function getSupplementsDay(localDate?: string): Promise<SupplementsDaySummary> {
  const tz = await getTimezone();
  const date = localDate ?? getLocalDateString(new Date(), tz);

  const [activeRows, dayLogs] = await Promise.all([
    db
      .select()
      .from(supplements)
      .where(eq(supplements.active, true))
      .orderBy(asc(supplements.sortOrder), asc(supplements.createdAt)),
    db.select().from(supplementLogs).where(eq(supplementLogs.localDate, date)),
  ]);

  const sorted = sortSupplements(activeRows);
  const logBySupplement = new Map(dayLogs.map((l) => [l.supplementId, l]));

  const items: SupplementDayItem[] = sorted.map((s) => {
    const log = logBySupplement.get(s.id);
    return {
      id: s.id,
      name: s.name,
      dosage: s.dosage ?? null,
      timing: (SUPPLEMENT_TIMINGS.includes(s.timing as SupplementTiming)
        ? s.timing
        : "anytime") as SupplementTiming,
      taken: Boolean(log),
      takenAt: log?.takenAt ?? null,
    };
  });

  const takenCount = items.filter((i) => i.taken).length;
  const totalCount = items.length;
  const allTaken = totalCount > 0 && takenCount === totalCount;
  const streakDays = await computeSupplementStreak(
    sorted.map((s) => s.id),
    date,
    allTaken
  );

  return {
    localDate: date,
    items,
    takenCount,
    totalCount,
    allTaken,
    streakDays,
  };
}

export async function getAllSupplements(): Promise<Supplement[]> {
  const rows = await db
    .select()
    .from(supplements)
    .orderBy(desc(supplements.active), asc(supplements.sortOrder), asc(supplements.createdAt));
  return rows;
}

/**
 * Per-supplement adherence over the last `rangeDays` days (bounded by each supplement's start date
 * so newly added supplements aren't unfairly penalized).
 */
export async function getSupplementAdherence(
  rangeDays: number,
  today?: string
): Promise<SupplementAdherenceItem[]> {
  const tz = await getTimezone();
  const end = today ?? getLocalDateString(new Date(), tz);
  const start = shiftLocalDate(end, -(rangeDays - 1));

  const activeRows = sortSupplements(
    await db.select().from(supplements).where(eq(supplements.active, true))
  );
  if (activeRows.length === 0) return [];

  const [logs, sickRows] = await Promise.all([
    db
      .select({ supplementId: supplementLogs.supplementId, localDate: supplementLogs.localDate })
      .from(supplementLogs)
      .where(
        and(
          inArray(
            supplementLogs.supplementId,
            activeRows.map((s) => s.id)
          ),
          gte(supplementLogs.localDate, start),
          lte(supplementLogs.localDate, end)
        )
      ),
    db
      .select({ localDate: dayStatus.localDate })
      .from(dayStatus)
      .where(
        and(
          eq(dayStatus.isSick, true),
          gte(dayStatus.localDate, start),
          lte(dayStatus.localDate, end)
        )
      ),
  ]);

  const sickDates = new Set(sickRows.map((r) => r.localDate));
  const datesBySupp = new Map<string, Set<string>>();
  for (const row of logs) {
    let set = datesBySupp.get(row.supplementId);
    if (!set) {
      set = new Set();
      datesBySupp.set(row.supplementId, set);
    }
    set.add(row.localDate);
  }

  return activeRows.map((s) => {
    const createdLocal = getLocalDateString(new Date(s.createdAt), tz);
    const effectiveStart = createdLocal > start && createdLocal <= end ? createdLocal : start;
    const rawTotalDays = Math.max(
      1,
      Math.min(rangeDays, daysBetweenLocalDates(effectiveStart, end) + 1)
    );
    const takenDates = datesBySupp.get(s.id);
    const excusedSickDays = [...sickDates].filter(
      (d) => d >= effectiveStart && d <= end && !takenDates?.has(d)
    ).length;
    const totalDays = Math.max(1, rawTotalDays - excusedSickDays);
    // Count all logged days in the requested window (even if user backfilled before createdAt).
    const takenDays = takenDates?.size ?? 0;
    const denominator = Math.max(totalDays, takenDays);
    return {
      id: s.id,
      name: s.name,
      dosage: s.dosage ?? null,
      timing: (SUPPLEMENT_TIMINGS.includes(s.timing as SupplementTiming)
        ? s.timing
        : "anytime") as SupplementTiming,
      takenDays,
      totalDays: denominator,
      pct: Math.min(100, Math.round((takenDays / denominator) * 100)),
    };
  });
}
