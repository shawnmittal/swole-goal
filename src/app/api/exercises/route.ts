import { NextRequest, NextResponse } from "next/server";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { exercises } from "@/db/schema";
import { verifyRequestAuth } from "@/lib/auth";
import {
  getPreviousExercisePerformance,
  readJsonBody,
  resolveOrCreateExercise,
} from "@/lib/workouts";

export const dynamic = "force-dynamic";

/**
 * Filters: `q`, `muscle`, `equipment`, `ids` (comma-separated).
 * `performance=1` with `ids` adds each exercise's history; `excludeWorkoutId` leaves out
 * the workout in progress.
 */
export async function GET(req: NextRequest) {
  const authError = verifyRequestAuth(req);
  if (authError) return authError;

  const params = req.nextUrl.searchParams;
  const q = params.get("q")?.trim().toLowerCase();
  const muscle = params.get("muscle")?.trim().toLowerCase();
  const equipment = params.get("equipment")?.trim().toLowerCase();
  const ids = params.get("ids")?.split(",").filter(Boolean);

  const rows = await db
    .select()
    .from(exercises)
    .where(
      and(
        q ? sql`instr(lower(${exercises.name}), ${q}) > 0` : undefined,
        muscle ? sql`lower(${exercises.primaryMuscle}) = ${muscle}` : undefined,
        equipment ? eq(exercises.equipment, equipment) : undefined,
        ids ? inArray(exercises.id, ids) : undefined
      )
    )
    .orderBy(asc(exercises.primaryMuscle), asc(exercises.name));

  if (ids && params.get("performance") === "1") {
    const excludeWorkoutId = params.get("excludeWorkoutId") ?? undefined;
    const performance = await Promise.all(
      rows.map(async (exercise) => ({
        exercise,
        previousPerformance: await getPreviousExercisePerformance(exercise.id, excludeWorkoutId),
      }))
    );
    return NextResponse.json({ exercises: rows, performance });
  }
  return NextResponse.json({ exercises: rows });
}

const CreateExerciseSchema = z.object({
  name: z.string().trim().min(1).max(120),
  primaryMuscle: z.string().trim().min(1).max(40),
  equipment: z
    .enum(["barbell", "dumbbell", "cable", "machine", "bodyweight", "other"])
    .default("other"),
  trackingType: z
    .enum(["weight_reps", "bodyweight_reps", "duration", "distance"])
    .default("weight_reps"),
});

/** Creates a custom exercise, or returns the existing one with the same name. */
export async function POST(req: NextRequest) {
  const authError = verifyRequestAuth(req);
  if (authError) return authError;

  const parsed = CreateExerciseSchema.safeParse(await readJsonBody(req));
  if (!parsed.success) {
    return NextResponse.json({ error: z.prettifyError(parsed.error) }, { status: 400 });
  }
  const { name, ...rest } = parsed.data;
  const exercise = await resolveOrCreateExercise({ exerciseName: name, ...rest });
  return NextResponse.json({ exercise }, { status: 201 });
}
