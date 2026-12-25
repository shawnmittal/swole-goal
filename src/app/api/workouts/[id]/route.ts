import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { workouts, workoutSets } from "@/db/schema";
import { verifyRequestAuth } from "@/lib/auth";
import { recomputeDailySummary } from "@/lib/daily-summary";
import {
  getWorkoutDetail,
  patchAndFinishWorkoutAtomic,
  readJsonBody,
  recomputeExercisePrs,
} from "@/lib/workouts";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

const notFound = () => NextResponse.json({ error: "Workout not found." }, { status: 404 });

export async function GET(req: NextRequest, { params }: Context) {
  const authError = verifyRequestAuth(req);
  if (authError) return authError;

  const detail = await getWorkoutDetail((await params).id);
  return detail ? NextResponse.json(detail) : notFound();
}

const PatchSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  notes: z.string().max(4000).nullable().optional(),
  sessionRpe: z.number().min(1).max(10).nullable().optional(),
  finish: z.boolean().optional(),
  /** When the session ended on the device, for finishes synced later. */
  endedAt: z.iso.datetime().optional(),
});

const STALE_SESSION_MS = 3 * 60 * 60 * 1000;

export async function PATCH(req: NextRequest, { params }: Context) {
  const authError = verifyRequestAuth(req);
  if (authError) return authError;

  const parsed = PatchSchema.safeParse(await readJsonBody(req));
  if (!parsed.success) {
    return NextResponse.json({ error: z.prettifyError(parsed.error) }, { status: 400 });
  }
  const { id } = await params;
  const { finish, endedAt, ...fields } = parsed.data;

  const result = patchAndFinishWorkoutAtomic(id, {
    fields,
    finish,
    endedAt,
    staleSessionMs: STALE_SESSION_MS,
  });

  if (result.kind === "not_found") return notFound();
  if (result.kind === "no_sets") {
    return NextResponse.json(
      { error: "Log at least one set before finishing, or discard the workout." },
      { status: 400 }
    );
  }

  if (finish) {
    await recomputeDailySummary(result.workout.localDate);
  }

  return NextResponse.json({
    workout: result.workout,
    sets: result.sets,
    weekAdvanced: result.weekAdvanced,
    programCompleted: result.programCompleted,
  });
}

export async function DELETE(req: NextRequest, { params }: Context) {
  const authError = verifyRequestAuth(req);
  if (authError) return authError;

  const { id } = await params;
  const affectedSets = await db
    .select({ exerciseId: workoutSets.exerciseId })
    .from(workoutSets)
    .where(eq(workoutSets.workoutId, id));

  const [deleted] = await db.delete(workouts).where(eq(workouts.id, id)).returning();
  if (!deleted) return notFound();

  if (affectedSets.length > 0) {
    await recomputeExercisePrs(affectedSets.map((s) => s.exerciseId));
  }
  await recomputeDailySummary(deleted.localDate);
  return NextResponse.json({ ok: true });
}
