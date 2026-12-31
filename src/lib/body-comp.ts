import fs from "node:fs/promises";
import path from "node:path";
import { generateObject } from "ai";
import { and, asc, desc, eq, gte, lte } from "drizzle-orm";
import sharp from "sharp";
import { db, getUploadsDir } from "@/db";
import {
  bodyMeasurements,
  dailySummaries,
  goalPeriods,
  userSettings,
  type BodyMeasurement,
  type GoalPeriod,
} from "@/db/schema";
import {
  FitProfileScreenshotSchema,
  getFlashModel,
  type FitProfileScreenshotResult,
} from "@/lib/ai";
import { recomputeDailySummary } from "@/lib/daily-summary";
import { deleteUploadIfUnreferenced, maybePruneAbandonedUploads } from "@/lib/uploads";
import {
  daysBetweenLocalDates,
  generateId,
  getLocalDateString,
  lbToKg,
  shiftLocalDate,
} from "@/lib/utils";

export type UnitSystem = "imperial" | "metric";
export type MassUnit = "lb" | "kg";
export type MeasurementSource = "apple_health_shortcut" | "ai_screenshot" | "manual";

const EWMA_BASE_ALPHA = 0.1;
const MERGE_WINDOW_MS = 60 * 60_000;
const KCAL_PER_KG = 7700;

const TDEE_WINDOW_DAYS = 14;
export const TDEE_REQUIRED_FOOD_DAYS = 10;
export const TDEE_REQUIRED_WEIGH_INS = 4;
/** Weigh-ins must span at least this long, or a few days of water weight dominates the estimate. */
const TDEE_MIN_TREND_SPAN_DAYS = 7;
/** Days logged below this are treated as partially logged and ignored. */
const TDEE_MIN_COMPLETE_DAY_KCAL = 800;
const TDEE_SMOOTHING_BETA = 0.25;
const MAX_WEEKLY_CALORIE_CHANGE = 150;

const round = (n: number, decimals = 0) => {
  const f = 10 ** decimals;
  return Math.round(n * f) / f;
};

export async function getUserContext(): Promise<{
  unitSystem: UnitSystem;
  timezone: string;
  biologicalSex: string | null;
}> {
  const [settings] = await db.select().from(userSettings).where(eq(userSettings.id, 1));
  return {
    unitSystem: settings?.unitSystem === "metric" ? "metric" : "imperial",
    timezone: settings?.timezone || process.env.DEFAULT_TIMEZONE || "America/New_York",
    biologicalSex: settings?.biologicalSex ?? null,
  };
}

// ---------------------------------------------------------------------------
// Screenshot capture
// ---------------------------------------------------------------------------

export async function saveScaleImage(buffer: Buffer): Promise<string> {
  void maybePruneAbandonedUploads();
  const filename = `${generateId("scale")}.webp`;
  const dir = path.join(getUploadsDir(), "scales");
  const webp = await sharp(buffer)
    .rotate()
    .resize({ width: 1280, height: 1280, fit: "inside", withoutEnlargement: true })
    .webp({ quality: 85 })
    .toBuffer();
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, filename), webp);
  return `scales/${filename}`;
}

export async function parseFitProfileScreenshot(
  imageBuffer: Buffer,
  mimeType: string
): Promise<FitProfileScreenshotResult> {
  const { timezone } = await getUserContext();
  const { object } = await generateObject({
    model: getFlashModel(),
    schema: FitProfileScreenshotSchema,
    temperature: 0,
    messages: [
      {
        role: "user",
        content: [
          {
            type: "text",
            text: `This is an iPhone screenshot of the GE "Fit Profile" smart-scale app. Transcribe the body composition reading.

Rules:
- Copy only values visibly shown. Use null for any metric that is not visible; never estimate or derive one.
- "unit" is the mass unit displayed next to the weight (lb or kg). weight, muscleMass, leanMass and boneMass must all be numbers in that unit.
- Percentages are plain percent numbers (21.3 means 21.3%).
- "Fat-free body weight" / "Fat-free mass" / "Lean body mass" => leanMass. "Muscle mass" => muscleMass. "Skeletal muscle" (%) => skeletalMusclePct. "Body water" => waterPct. "BMR" => bmrKcal. "Metabolic age" / "Body age" => metabolicAge.
- Use the current reading, not change-since-last-time values, goals or reference ranges.
- measuredAtLocal is the reading's own timestamp as YYYY-MM-DDTHH:mm, or null if no measurement date and time are shown. Do not use the phone's status-bar clock. Today is ${getLocalDateString(new Date(), timezone)}; use it to resolve a missing year or words such as "Today".`,
          },
          { type: "image", image: imageBuffer, mediaType: mimeType },
        ],
      },
    ],
  });
  return object;
}

// ---------------------------------------------------------------------------
// Payload normalization (shared by the webhook and the in-app form)
// ---------------------------------------------------------------------------

export class MeasurementInputError extends Error {}

/** Offset-less wall-clock time in `timeZone` (encoded as if it were UTC) -> real instant. */
function wallClockToDate(wallAsUtcMs: number, timeZone: string): Date {
  const offsetAt = (ms: number) => {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat("en-US", {
        timeZone,
        hourCycle: "h23",
        year: "numeric",
        month: "numeric",
        day: "numeric",
        hour: "numeric",
        minute: "numeric",
        second: "numeric",
      })
        .formatToParts(new Date(ms))
        .map((p) => [p.type, Number(p.value)])
    );
    return (
      Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second) - ms
    );
  };
  const first = wallAsUtcMs - offsetAt(wallAsUtcMs);
  return new Date(wallAsUtcMs - offsetAt(first));
}

/** Accepts ISO strings and the locale-style dates iOS Shortcuts produces ("Dec 25, 2026 at 8:15 AM"). */
function parseMeasuredAt(value: unknown, timeZone: string): Date {
  if (value == null || value === "") return new Date();
  let date = new Date(NaN);
  if (typeof value === "string") {
    const clean = value
      .replace(/[\u202f\u00a0]/g, " ")
      .replace(/ at /i, " ")
      .trim();
    if (/(Z|GMT|UTC|[+-]\d{2}:?\d{2})$/i.test(clean)) {
      date = new Date(clean);
    } else {
      const isIso = /^\d{4}-\d{2}-\d{2}/.test(clean);
      const iso = clean.replace(" ", "T");
      const wall = Date.parse(isIso ? (iso.includes("T") ? `${iso}Z` : iso) : `${clean} UTC`);
      if (!Number.isNaN(wall)) date = wallClockToDate(wall, timeZone);
    }
  }
  if (Number.isNaN(date.getTime())) {
    throw new MeasurementInputError("measuredAt is not a recognizable date.");
  }
  if (date.getTime() > Date.now() + MERGE_WINDOW_MS) {
    throw new MeasurementInputError("measuredAt is in the future.");
  }
  return date;
}

/** Tolerates "192.4 lb", "21.3%", "87,5" and blank strings from Shortcuts. */
function parseNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string") return null;
  const cleaned = /\d,\d{3}(\D|$)/.test(value) ? value.replace(/,/g, "") : value.replace(",", ".");
  const match = cleaned.match(/-?\d+(\.\d+)?/);
  return match ? Number(match[0]) : null;
}

function parseUnit(value: unknown): MassUnit | null {
  if (typeof value !== "string") return null;
  if (/\b(kgs?|kilograms?|kilos?)\b|\dkgs?\b/i.test(value)) return "kg";
  if (/\b(lbs?|pounds?)\b|\dlbs?\b/i.test(value)) return "lb";
  return null;
}

export interface MeasurementInput {
  measuredAt: string; // ISO UTC
  source: MeasurementSource;
  weightKg: number;
  bodyFatPct?: number | null;
  leanMassKg?: number | null;
  muscleMassKg?: number | null;
  skeletalMusclePct?: number | null;
  bmi?: number | null;
  visceralFat?: number | null;
  waterPct?: number | null;
  boneMassKg?: number | null;
  bmrKcal?: number | null;
  metabolicAge?: number | null;
  imagePath?: string | null;
  externalId?: string | null;
}

/**
 * Turns a loose JSON payload into metric MeasurementInput fields.
 * Implausible optional metrics (e.g. a 0% body fat from a failed BIA read) are dropped,
 * or rejected when `strict` is set so an in-app typo is surfaced to the user.
 */
export function normalizeMeasurementPayload(
  payload: unknown,
  opts: { source: MeasurementSource; unitSystem: UnitSystem; timezone: string; strict?: boolean }
): MeasurementInput {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new MeasurementInputError("Expected a JSON object.");
  }
  const body = payload as Record<string, unknown>;
  if (body.unit != null && body.unit !== "" && !parseUnit(body.unit)) {
    throw new MeasurementInputError("unit must be 'lb' or 'kg'.");
  }
  const defaultUnit =
    parseUnit(body.unit) ??
    parseUnit(body.weight) ??
    (opts.unitSystem === "metric" ? "kg" : "lb");

  const metric = (
    key: string,
    min: number,
    max: number,
    convert: (n: number, raw: unknown) => number = (n) => n
  ): number | null => {
    const raw = body[key];
    const parsed = parseNumber(raw);
    if (parsed == null) {
      if (opts.strict && raw != null && raw !== "") {
        throw new MeasurementInputError(`${key} must be a number.`);
      }
      return null;
    }
    const value = convert(parsed, raw);
    if (value < min || value > max) {
      if (opts.strict) throw new MeasurementInputError(`${key} is outside the plausible range.`);
      return null;
    }
    return value;
  };
  const mass = (n: number, raw: unknown) =>
    (parseUnit(raw) ?? defaultUnit) === "lb" ? lbToKg(n) : round(n, 3);
  // Apple Health reports percentages as fractions (0.213).
  const pct = (n: number) => round(n > 0 && n <= 1 ? n * 100 : n, 2);

  const weightKg = metric("weight", 20, 400, mass);
  if (weightKg == null) {
    throw new MeasurementInputError("weight is required and must be between 20 and 400 kg.");
  }
  const externalId =
    typeof body.externalId === "string" || typeof body.externalId === "number"
      ? String(body.externalId).trim().slice(0, 200)
      : "";

  return {
    measuredAt: parseMeasuredAt(body.measuredAt, opts.timezone).toISOString(),
    source: opts.source,
    weightKg,
    bodyFatPct: metric("bodyFatPct", 2, 75, pct),
    leanMassKg: metric("leanMass", 10, 300, mass),
    muscleMassKg: metric("muscleMass", 5, 300, mass),
    skeletalMusclePct: metric("skeletalMusclePct", 5, 80, pct),
    bmi: metric("bmi", 8, 100),
    visceralFat: metric("visceralFat", 0.5, 60),
    waterPct: metric("waterPct", 15, 85, pct),
    boneMassKg: metric("boneMass", 0.5, 15, mass),
    bmrKcal: metric("bmrKcal", 500, 6000, Math.round),
    metabolicAge: metric("metabolicAge", 5, 120, Math.round),
    externalId: externalId || null,
  };
}

// ---------------------------------------------------------------------------
// Trend weight
// ---------------------------------------------------------------------------

export async function recomputeAllTrendWeights(): Promise<void> {
  db.transaction((tx) => {
    const rows = tx
      .select({
        id: bodyMeasurements.id,
        localDate: bodyMeasurements.localDate,
        weightKg: bodyMeasurements.weightKg,
        trendWeightKg: bodyMeasurements.trendWeightKg,
      })
      .from(bodyMeasurements)
      .orderBy(asc(bodyMeasurements.measuredAt), asc(bodyMeasurements.id))
      .all();

    // Group weigh-ins by calendar date so multiple weigh-ins on one day advance EWMA once
    // (using that day's mean weight) instead of applying multiple full alpha steps.
    const byDate = new Map<string, typeof rows>();
    for (const row of rows) {
      const list = byDate.get(row.localDate) ?? [];
      list.push(row);
      byDate.set(row.localDate, list);
    }

    let trend: number | null = null;
    let previousDate: string | null = null;
    const lastOfDay = new Map<string, { weightKg: number; trendWeightKg: number }>();

    for (const [date, dayRows] of [...byDate.entries()].sort(([a], [b]) => a.localeCompare(b))) {
      const meanWeightKg = dayRows.reduce((sum, r) => sum + r.weightKg, 0) / dayRows.length;
      if (trend == null || previousDate == null) {
        trend = meanWeightKg;
      } else {
        const deltaDays = Math.max(1, daysBetweenLocalDates(previousDate, date));
        const alpha = 1 - Math.pow(1 - EWMA_BASE_ALPHA, deltaDays);
        trend = alpha * meanWeightKg + (1 - alpha) * trend;
      }
      previousDate = date;

      const trendWeightKg = round(trend, 3);
      for (const row of dayRows) {
        if (row.trendWeightKg !== trendWeightKg) {
          tx.update(bodyMeasurements)
            .set({ trendWeightKg })
            .where(eq(bodyMeasurements.id, row.id))
            .run();
        }
      }
      const latest = dayRows[dayRows.length - 1];
      lastOfDay.set(date, { weightKg: latest.weightKg, trendWeightKg });
    }

    const summaries = tx
      .select({
        localDate: dailySummaries.localDate,
        weightKg: dailySummaries.weightKg,
        trendWeightKg: dailySummaries.trendWeightKg,
      })
      .from(dailySummaries)
      .all();
    const updatedAt = new Date().toISOString();
    for (const summary of summaries) {
      const day = lastOfDay.get(summary.localDate);
      const weightKg = day?.weightKg ?? null;
      const trendWeightKg = day?.trendWeightKg ?? null;
      if (summary.weightKg !== weightKg || summary.trendWeightKg !== trendWeightKg) {
        tx.update(dailySummaries)
          .set({ weightKg, trendWeightKg, updatedAt })
          .where(eq(dailySummaries.localDate, summary.localDate))
          .run();
      }
    }
  });
}

// ---------------------------------------------------------------------------
// Upsert / merge
// ---------------------------------------------------------------------------

const SOURCE_RANK: Record<string, number> = {
  manual: 1,
  apple_health_shortcut: 2,
  ai_screenshot: 3,
};

function isMorning(iso: string, timeZone: string): boolean {
  const hour = Number(
    new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", hourCycle: "h23" }).format(
      new Date(iso)
    )
  );
  return hour >= 3 && hour < 12;
}

/**
 * Saves a weigh-in, merging it into an existing row when both describe the same one:
 * same externalId; or same local date and within ±60 min, both in the morning, or
 * (for screenshots, which often lack a timestamp) the same displayed weight.
 */
export async function upsertBodyMeasurement(input: MeasurementInput): Promise<BodyMeasurement> {
  const { timezone } = await getUserContext();
  const measuredAt = new Date(input.measuredAt).toISOString();
  const localDate = getLocalDateString(new Date(measuredAt), timezone);
  const incomingMs = Date.parse(measuredAt);

  const metrics = {
    weightKg: input.weightKg,
    bodyFatPct: input.bodyFatPct,
    leanMassKg: input.leanMassKg,
    muscleMassKg: input.muscleMassKg,
    skeletalMusclePct: input.skeletalMusclePct,
    bmi: input.bmi,
    visceralFat: input.visceralFat,
    waterPct: input.waterPct,
    boneMassKg: input.boneMassKg,
    bmrKcal: input.bmrKcal == null ? null : Math.round(input.bmrKcal),
    metabolicAge: input.metabolicAge == null ? null : Math.round(input.metabolicAge),
    imagePath: input.imagePath,
  };

  const { id, previousDate, replacedImagePath } = db.transaction((tx) => {
    let existing: BodyMeasurement | undefined;
    let matchedExternalId = false;

    if (input.externalId) {
      existing = tx
        .select()
        .from(bodyMeasurements)
        .where(eq(bodyMeasurements.externalId, input.externalId))
        .get();
      matchedExternalId = Boolean(existing);
    }
    if (!existing) {
      const distance = (m: BodyMeasurement) => Math.abs(Date.parse(m.measuredAt) - incomingMs);
      const incomingIsMorning = isMorning(measuredAt, timezone);
      const candidates = tx
        .select()
        .from(bodyMeasurements)
        .where(eq(bodyMeasurements.localDate, localDate))
        .all()
        .filter((m) => {
          // Never collapse two records that carry distinct non-empty external IDs.
          if (input.externalId && m.externalId && input.externalId !== m.externalId) {
            return false;
          }
          const isComplementarySource = input.source !== m.source;
          const hasScreenshot = input.source === "ai_screenshot" || m.source === "ai_screenshot";
          // Complementary sources (e.g. Fit Profile screenshot enriching Apple Health) can merge same morning or same weight.
          if (isComplementarySource) {
            if (distance(m) <= MERGE_WINDOW_MS) return true;
            if (incomingIsMorning && isMorning(m.measuredAt, timezone)) return true;
            return hasScreenshot && Math.abs(m.weightKg - input.weightKg) <= 0.06;
          }
          // Same source without distinct external IDs only merges within the short duplicate window.
          return !input.externalId && !m.externalId && distance(m) <= MERGE_WINDOW_MS;
        });

      // For screenshots (which often lack an exact timestamp), prefer a matching weight over timestamp proximity.
      existing = candidates.sort((a, b) => {
        if (input.source === "ai_screenshot") {
          const wDiffA = Math.abs(a.weightKg - input.weightKg);
          const wDiffB = Math.abs(b.weightKg - input.weightKg);
          if (Math.abs(wDiffA - wDiffB) > 0.02) return wDiffA - wDiffB;
        }
        return distance(a) - distance(b);
      })[0];
    }

    if (!existing) {
      const newId = generateId("bm");
      tx.insert(bodyMeasurements)
        .values({
          id: newId,
          measuredAt,
          localDate,
          source: input.source,
          externalId: input.externalId ?? null,
          ...metrics,
        })
        .run();
      return { id: newId, previousDate: null, replacedImagePath: null };
    }

    const patch = Object.fromEntries(
      Object.entries(metrics).filter(([, value]) => value != null)
    ) as Partial<BodyMeasurement>;
    // When a screenshot enriches an Apple Health weigh-in, preserve the scale's exact Apple Health weight.
    if (input.source === "ai_screenshot" && existing.source === "apple_health_shortcut") {
      delete patch.weightKg;
    }
    // Apple Health carries the scale's own timestamp; screenshots and manual entries may not.
    if (matchedExternalId || input.source === "apple_health_shortcut") {
      patch.measuredAt = measuredAt;
      patch.localDate = localDate;
    }
    if (!existing.externalId && input.externalId) patch.externalId = input.externalId;
    if ((SOURCE_RANK[input.source] ?? 0) > (SOURCE_RANK[existing.source] ?? 0)) {
      patch.source = input.source;
    }
    const replacedImagePath =
      patch.imagePath && existing.imagePath && patch.imagePath !== existing.imagePath
        ? existing.imagePath
        : null;
    tx.update(bodyMeasurements).set(patch).where(eq(bodyMeasurements.id, existing.id)).run();
    return { id: existing.id, previousDate: existing.localDate, replacedImagePath };
  });

  if (replacedImagePath) await deleteUploadIfUnreferenced(replacedImagePath);
  await recomputeAllTrendWeights();
  await recomputeDailySummary(localDate);
  if (previousDate && previousDate !== localDate) await recomputeDailySummary(previousDate);

  const [saved] = await db.select().from(bodyMeasurements).where(eq(bodyMeasurements.id, id));
  return saved;
}

export async function deleteBodyMeasurement(id: string): Promise<boolean> {
  const [deleted] = await db
    .delete(bodyMeasurements)
    .where(eq(bodyMeasurements.id, id))
    .returning({ localDate: bodyMeasurements.localDate, imagePath: bodyMeasurements.imagePath });
  if (!deleted) return false;
  await deleteUploadIfUnreferenced(deleted.imagePath);
  await recomputeAllTrendWeights();
  await recomputeDailySummary(deleted.localDate);
  return true;
}

// ---------------------------------------------------------------------------
// Deltas
// ---------------------------------------------------------------------------

export interface MeasurementDelta {
  sinceDate: string;
  weightKg: number;
  trendWeightKg: number | null;
  bodyFatPct: number | null;
  leanMassKg: number | null;
}

/** Fat-free mass follows directly from weight and body fat when the scale did not report it. */
export function resolveLeanMassKg(
  m: Pick<BodyMeasurement, "leanMassKg" | "bodyFatPct" | "weightKg">
): number | null {
  if (m.leanMassKg != null) return m.leanMassKg;
  return m.bodyFatPct == null ? null : round(m.weightKg * (1 - m.bodyFatPct / 100), 3);
}

/** Change from roughly `days` before the latest weigh-in; null when nothing was logged around then. */
export async function computeMeasurementDelta(
  latest: BodyMeasurement,
  days: number
): Promise<MeasurementDelta | null> {
  const [base] = await db
    .select()
    .from(bodyMeasurements)
    .where(
      and(
        lte(bodyMeasurements.localDate, shiftLocalDate(latest.localDate, -days)),
        gte(bodyMeasurements.localDate, shiftLocalDate(latest.localDate, -days - 7))
      )
    )
    .orderBy(desc(bodyMeasurements.measuredAt))
    .limit(1);
  if (!base) return null;
  const diff = (a: number | null, b: number | null) =>
    a == null || b == null ? null : round(a - b, 3);
  return {
    sinceDate: base.localDate,
    weightKg: round(latest.weightKg - base.weightKg, 3),
    trendWeightKg: diff(latest.trendWeightKg, base.trendWeightKg),
    bodyFatPct: diff(latest.bodyFatPct, base.bodyFatPct),
    leanMassKg: diff(resolveLeanMassKg(latest), resolveLeanMassKg(base)),
  };
}

// ---------------------------------------------------------------------------
// Adaptive TDEE
// ---------------------------------------------------------------------------

export interface AdaptiveTdeeResult {
  hasEnoughData: boolean;
  loggedDaysCount: number;
  requiredLoggedDays: number;
  weighInCount: number;
  requiredWeighIns: number;
  avgIntakeKcal: number | null;
  trendDeltaKg14d: number | null;
  estimatedTdeeKcal: number | null;
  currentTargetCalories: number;
  calorieFloor: number;
  goalId: string | null;
  recommendedCalories: number | null;
  weeklyRateKg: number | null;
  explanation: string;
}

export function getCalorieFloor(biologicalSex: string | null | undefined): number {
  return biologicalSex === "female" ? 1200 : 1500;
}

export const TDEE_MAX_WEEKLY_CALORIE_CHANGE = MAX_WEEKLY_CALORIE_CHANGE;

/** `goals` sorted by effectiveFrom then createdAt, ascending. */
export function goalForDate(goals: GoalPeriod[], localDate: string): GoalPeriod | undefined {
  let match = goals[0];
  for (const goal of goals) {
    if (goal.effectiveFrom <= localDate) match = goal;
  }
  return match;
}

export async function computeAdaptiveTdee(): Promise<AdaptiveTdeeResult> {
  const { timezone, unitSystem, biologicalSex } = await getUserContext();
  const today = getLocalDateString(new Date(), timezone);
  const windowStart = shiftLocalDate(today, -TDEE_WINDOW_DAYS);
  const windowEnd = shiftLocalDate(today, -1);

  const [goals, days, measurements] = await Promise.all([
    db.select().from(goalPeriods).orderBy(asc(goalPeriods.effectiveFrom), asc(goalPeriods.createdAt)),
    // Today is still in progress, so intake uses the 14 completed non-sick days before it.
    db
      .select({ calories: dailySummaries.calories })
      .from(dailySummaries)
      .where(
        and(
          gte(dailySummaries.localDate, windowStart),
          lte(dailySummaries.localDate, windowEnd),
          gte(dailySummaries.calories, TDEE_MIN_COMPLETE_DAY_KCAL),
          eq(dailySummaries.isSick, false)
        )
      ),
    // One extra week before the window so trend can start from a baseline weigh-in just before it.
    // Excludes today so intake and weigh-in windows align strictly on completed days.
    db
      .select()
      .from(bodyMeasurements)
      .where(
        and(
          gte(bodyMeasurements.localDate, shiftLocalDate(windowStart, -7)),
          lte(bodyMeasurements.localDate, windowEnd)
        )
      )
      .orderBy(asc(bodyMeasurements.measuredAt)),
  ]);

  const goal = goalForDate(goals, today);
  const currentTargetCalories = goal?.targetCalories ?? 2200;
  const calorieFloor = getCalorieFloor(biologicalSex);
  const loggedDaysCount = days.length;

  // Deduplicate to daily mean scale weight per localDate so multiple weigh-ins in one day
  // cannot inflate weigh-in day counts or skew the slope.
  const weightsByDate = new Map<string, number[]>();
  for (const m of measurements) {
    const list = weightsByDate.get(m.localDate) ?? [];
    list.push(m.weightKg);
    weightsByDate.set(m.localDate, list);
  }
  const orderedDaily = [...weightsByDate.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([localDate, weights]) => ({
      localDate,
      meanWeightKg: weights.reduce((s, w) => s + w, 0) / weights.length,
    }));
  const inWindowDaily = orderedDaily.filter((d) => d.localDate >= windowStart);
  const weighInCount = inWindowDaily.length;
  const avgIntakeKcal = loggedDaysCount
    ? Math.round(days.reduce((sum, d) => sum + d.calories, 0) / loggedDaysCount)
    : null;

  // Include at most one pre-window anchor point (closest date <= windowStart) plus all in-window
  // daily means, and compute an unbiased OLS linear regression slope (kg/day) so EWMA startup lag
  // never understates early fat loss or lean bulk rate.
  const preWindowAnchor = orderedDaily.filter((d) => d.localDate <= windowStart).at(-1);
  const regressionPoints =
    preWindowAnchor && preWindowAnchor.localDate < (inWindowDaily[0]?.localDate ?? "")
      ? [preWindowAnchor, ...inWindowDaily]
      : inWindowDaily;

  const firstPoint = regressionPoints[0];
  const lastPoint = regressionPoints.at(-1);
  const spanDays =
    firstPoint && lastPoint ? daysBetweenLocalDates(firstPoint.localDate, lastPoint.localDate) : 0;

  let dailyDeltaKg: number | null = null;
  if (firstPoint && regressionPoints.length >= 2 && spanDays > 0) {
    const xs = regressionPoints.map((p) => daysBetweenLocalDates(firstPoint.localDate, p.localDate));
    const ys = regressionPoints.map((p) => p.meanWeightKg);
    const meanX = xs.reduce((s, x) => s + x, 0) / xs.length;
    const meanY = ys.reduce((s, y) => s + y, 0) / ys.length;
    let num = 0;
    let den = 0;
    for (let i = 0; i < xs.length; i++) {
      const dx = xs[i] - meanX;
      num += dx * (ys[i] - meanY);
      den += dx * dx;
    }
    if (den > 0) dailyDeltaKg = num / den;
  }

  const shared = {
    loggedDaysCount,
    requiredLoggedDays: TDEE_REQUIRED_FOOD_DAYS,
    weighInCount,
    requiredWeighIns: TDEE_REQUIRED_WEIGH_INS,
    avgIntakeKcal,
    trendDeltaKg14d: dailyDeltaKg == null ? null : round(dailyDeltaKg * TDEE_WINDOW_DAYS, 2),
    currentTargetCalories,
    calorieFloor,
    goalId: goal?.id ?? null,
    weeklyRateKg: dailyDeltaKg == null ? null : round(dailyDeltaKg * 7, 2),
  };

  if (
    avgIntakeKcal == null ||
    dailyDeltaKg == null ||
    loggedDaysCount < TDEE_REQUIRED_FOOD_DAYS ||
    weighInCount < TDEE_REQUIRED_WEIGH_INS ||
    spanDays < TDEE_MIN_TREND_SPAN_DAYS
  ) {
    const foodLeft = TDEE_REQUIRED_FOOD_DAYS - loggedDaysCount;
    const weighLeft = TDEE_REQUIRED_WEIGH_INS - weighInCount;
    const needs = [
      foodLeft > 0 && `${foodLeft} more full food-log day${foodLeft === 1 ? "" : "s"}`,
      weighLeft > 0 && `${weighLeft} more weigh-in day${weighLeft === 1 ? "" : "s"}`,
    ].filter(Boolean);
    return {
      ...shared,
      hasEnoughData: false,
      estimatedTdeeKcal: null,
      recommendedCalories: null,
      explanation: needs.length
        ? `Log ${needs.join(" and ")} within a 14-day window to unlock adaptive TDEE. Today counts once it is complete.`
        : "Almost there: weigh-ins need to span at least 7 days before the trend is reliable.",
    };
  }

  // Observed 14-day expenditure is already smoothed by EWMA trend weight and 14-day intake averaging,
  // so use it directly instead of anchoring 75% to an arbitrary seeded or stale prior.
  const observedTdee = avgIntakeKcal - dailyDeltaKg * KCAL_PER_KG;
  const estimatedTdeeKcal = Math.round(observedTdee);

  const targetWeeklyKg = goal?.targetWeeklyWeightDeltaKg ?? 0;
  const idealCalories = estimatedTdeeKcal + (targetWeeklyKg * KCAL_PER_KG) / 7;
  const capped = Math.min(
    currentTargetCalories + MAX_WEEKLY_CALORIE_CHANGE,
    Math.max(currentTargetCalories - MAX_WEEKLY_CALORIE_CHANGE, idealCalories)
  );
  const rounded = Math.max(calorieFloor, Math.round(capped / 10) * 10);
  // Differences this small are within logging error, so keep the current target.
  const recommendedCalories =
    Math.abs(rounded - currentTargetCalories) < 25 ? currentTargetCalories : rounded;

  const rate = (kg: number) => {
    const value = unitSystem === "metric" ? kg : kg * 2.2046226218;
    return `${value > 0 ? "+" : ""}${value.toFixed(2)} ${unitSystem === "metric" ? "kg" : "lb"}/week`;
  };
  const change = recommendedCalories - currentTargetCalories;
  const advice =
    change === 0
      ? "Your current target is on track, so no change is needed."
      : `${change > 0 ? "Raise" : "Lower"} your target by ${Math.abs(change)} kcal to ${recommendedCalories} kcal/day (changes are capped at ${MAX_WEEKLY_CALORIE_CHANGE} kcal per week).`;

  return {
    ...shared,
    hasEnoughData: true,
    estimatedTdeeKcal,
    recommendedCalories,
    explanation: `You averaged ${avgIntakeKcal} kcal/day while your trend weight moved ${rate(dailyDeltaKg * 7)}, against a goal of ${rate(targetWeeklyKg)}. ${advice}`,
  };
}

// ---------------------------------------------------------------------------
// API response shapes (type-only imports from client components are safe)
// ---------------------------------------------------------------------------

export interface MeasurementsResponse {
  measurements: BodyMeasurement[]; // newest first
  latest: BodyMeasurement | null;
  deltas: { d7: MeasurementDelta | null; d30: MeasurementDelta | null };
  adaptiveTdee: AdaptiveTdeeResult;
  unitSystem: UnitSystem;
}

export interface ProgressResponse {
  range: number;
  unitSystem: UnitSystem;
  bodySeries: {
    date: string;
    weight: number | null;
    trendWeight: number | null;
    bodyFatPct: number | null;
    leanMass: number | null;
    muscleMass: number | null;
  }[];
  nutritionSeries: {
    date: string;
    calories: number | null; // null = nothing logged
    targetCalories: number;
    proteinG: number | null;
    targetProteinG: number;
  }[];
  hydrationSeries: {
    date: string;
    water: number | null; // null = nothing logged; oz (imperial) or ml (metric)
    targetWater: number;
  }[];
  topLiftsSeries: {
    exerciseId: string;
    name: string;
    setCount: number;
    points: { date: string; e1rm: number }[];
  }[];
  weeklyMuscleVolume: { muscle: string; sets: number }[];
  supplementAdherence: {
    id: string;
    name: string;
    dosage: string | null;
    takenDays: number;
    totalDays: number;
    pct: number;
  }[];
  adaptiveTdee: AdaptiveTdeeResult;
}
