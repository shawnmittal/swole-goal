import { NextRequest, NextResponse } from "next/server";
import { asc } from "drizzle-orm";
import { db } from "@/db";
import {
  bodyMeasurements,
  dailySummaries,
  dayStatus,
  exercises,
  foodLogItems,
  foodLogs,
  goalPeriods,
  savedMeals,
  supplementLogs,
  supplements,
  trainingPrograms,
  userSettings,
  waterLogs,
  workouts,
  workoutSets,
  workoutTemplateExercises,
  workoutTemplates,
} from "@/db/schema";
import { verifyRequestAuth } from "@/lib/auth";
import { getLocalDateString } from "@/lib/utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const EXPORT_SCHEMA_VERSION = 2;
const EXPORT_NOTE =
  "Portable data export for personal analytics. Uploaded photos and webhook secrets are excluded; use scripts/backup-db.sh for a full binary SQLite backup.";

function csvCell(value: unknown): string {
  if (value == null) return "";
  let text = String(value);
  // Stop spreadsheets from evaluating free text as a formula.
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function toCsv(sections: Record<string, Record<string, unknown>[]>): string {
  const header = `# swole-goal-export schemaVersion=${EXPORT_SCHEMA_VERSION} (${EXPORT_NOTE})`;
  const body = Object.entries(sections)
    .map(([name, rows]) => {
      const lines = [`# ${name}`];
      if (rows.length) {
        const columns = Object.keys(rows[0]);
        lines.push(columns.join(","));
        for (const row of rows) lines.push(columns.map((c) => csvCell(row[c])).join(","));
      }
      return lines.join("\r\n");
    })
    .join("\r\n\r\n");
  return `${header}\r\n\r\n${body}`;
}

export async function GET(req: NextRequest) {
  const denied = verifyRequestAuth(req);
  if (denied) return denied;

  const format = req.nextUrl.searchParams.get("format") ?? "json";
  if (format !== "json" && format !== "csv") {
    return NextResponse.json({ error: "format must be json or csv." }, { status: 400 });
  }

  const settings = await db.select().from(userSettings);
  const rawDailySummaries = await db
    .select()
    .from(dailySummaries)
    .orderBy(asc(dailySummaries.localDate));
  const sections = {
    dailySummaries: rawDailySummaries.map(
      ({ alcoholFree: _af, netMoneySavedCents: _ms, emptyKcalAvoided: _ek, ...rest }) => rest
    ),
    dayStatus: await db.select().from(dayStatus).orderBy(asc(dayStatus.localDate)),
    // The webhook credential is not user data and must not leave the server.
    userSettings: settings.map(({ webhookTokenHash: _h, webhookTokenPreview: _p, ...rest }) => rest),
    goalPeriods: await db.select().from(goalPeriods).orderBy(asc(goalPeriods.effectiveFrom)),
    foodLogs: await db.select().from(foodLogs).orderBy(asc(foodLogs.loggedAt)),
    foodLogItems: await db.select().from(foodLogItems),
    savedMeals: await db.select().from(savedMeals).orderBy(asc(savedMeals.createdAt)),
    waterLogs: await db.select().from(waterLogs).orderBy(asc(waterLogs.loggedAt)),
    supplements: await db.select().from(supplements).orderBy(asc(supplements.sortOrder)),
    supplementLogs: await db.select().from(supplementLogs).orderBy(asc(supplementLogs.takenAt)),
    bodyMeasurements: await db
      .select()
      .from(bodyMeasurements)
      .orderBy(asc(bodyMeasurements.measuredAt)),
    trainingPrograms: await db.select().from(trainingPrograms).orderBy(asc(trainingPrograms.createdAt)),
    workoutTemplates: await db
      .select()
      .from(workoutTemplates)
      .orderBy(asc(workoutTemplates.sortOrder), asc(workoutTemplates.dayIndex)),
    workoutTemplateExercises: await db
      .select()
      .from(workoutTemplateExercises)
      .orderBy(asc(workoutTemplateExercises.sortOrder)),
    workouts: await db.select().from(workouts).orderBy(asc(workouts.startedAt)),
    workoutSets: await db.select().from(workoutSets).orderBy(asc(workoutSets.completedAt)),
    // Included so workoutSets.exerciseId and template exercises can be resolved to names.
    exercises: await db.select().from(exercises),
  };

  const filename = `swole-goal-export-${getLocalDateString(new Date(), settings[0]?.timezone)}.${format}`;
  const body =
    format === "json"
      ? JSON.stringify(
          {
            schemaVersion: EXPORT_SCHEMA_VERSION,
            exportNote: EXPORT_NOTE,
            exportedAt: new Date().toISOString(),
            ...sections,
          },
          null,
          2
        )
      : `\uFEFF${toCsv(sections)}`;
  return new NextResponse(body, {
    headers: {
      "Content-Type": format === "json" ? "application/json; charset=utf-8" : "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}
