import { NextRequest, NextResponse } from "next/server";
import { asc } from "drizzle-orm";
import { db } from "@/db";
import {
  alcoholLogs,
  alcoholSettings,
  bodyMeasurements,
  dailySummaries,
  exercises,
  foodLogItems,
  foodLogs,
  goalPeriods,
  trainingPrograms,
  userSettings,
  workouts,
  workoutSets,
} from "@/db/schema";
import { verifyRequestAuth } from "@/lib/auth";
import { getLocalDateString } from "@/lib/utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function csvCell(value: unknown): string {
  if (value == null) return "";
  let text = String(value);
  // Stop spreadsheets from evaluating free text as a formula.
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function toCsv(sections: Record<string, Record<string, unknown>[]>): string {
  return Object.entries(sections)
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
}

export async function GET(req: NextRequest) {
  const denied = verifyRequestAuth(req);
  if (denied) return denied;

  const format = req.nextUrl.searchParams.get("format") ?? "json";
  if (format !== "json" && format !== "csv") {
    return NextResponse.json({ error: "format must be json or csv." }, { status: 400 });
  }

  const settings = await db.select().from(userSettings);
  const sections = {
    dailySummaries: await db.select().from(dailySummaries).orderBy(asc(dailySummaries.localDate)),
    // The webhook credential is not user data and must not leave the server.
    userSettings: settings.map(({ webhookTokenHash: _h, webhookTokenPreview: _p, ...rest }) => rest),
    goalPeriods: await db.select().from(goalPeriods).orderBy(asc(goalPeriods.effectiveFrom)),
    foodLogs: await db.select().from(foodLogs).orderBy(asc(foodLogs.loggedAt)),
    foodLogItems: await db.select().from(foodLogItems),
    alcoholSettings: await db.select().from(alcoholSettings),
    alcoholLogs: await db.select().from(alcoholLogs).orderBy(asc(alcoholLogs.localDate)),
    bodyMeasurements: await db
      .select()
      .from(bodyMeasurements)
      .orderBy(asc(bodyMeasurements.measuredAt)),
    trainingPrograms: await db.select().from(trainingPrograms),
    workouts: await db.select().from(workouts).orderBy(asc(workouts.startedAt)),
    workoutSets: await db.select().from(workoutSets).orderBy(asc(workoutSets.completedAt)),
    // Included so workoutSets.exerciseId can be resolved to a name.
    exercises: await db.select().from(exercises),
  };

  const filename = `swole-goal-export-${getLocalDateString(new Date(), settings[0]?.timezone)}.${format}`;
  const body =
    format === "json"
      ? JSON.stringify({ exportedAt: new Date().toISOString(), ...sections }, null, 2)
      : `\uFEFF${toCsv(sections)}`;
  return new NextResponse(body, {
    headers: {
      "Content-Type": format === "json" ? "application/json; charset=utf-8" : "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}
