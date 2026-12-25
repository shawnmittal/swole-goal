import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { workouts } from "@/db/schema";
import { verifyRequestAuth } from "@/lib/auth";
import { recomputeDailySummary } from "@/lib/daily-summary";
import {
  advanceProgramAfterWorkout,
  getWorkoutDetail,
  getWorkoutSets,
  readJsonBody,
  recalculateWorkoutStats,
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
  const [existing] = await db.select().from(workouts).where(eq(workouts.id, id));
  if (!existing) return notFound();

  const { finish, endedAt, ...fields } = parsed.data;
  // Offline sync may replay a finish; only the first one may advance the program.
  const finishingNow = finish === true && !existing.endedAt;

  let finishedAt: string | undefined;
  if (finishingNow) {
    const sets = await getWorkoutSets(id);
    if (sets.length === 0) {
      return NextResponse.json(
        { error: "Log at least one set before finishing, or discard the workout." },
        { status: 400 }
      );
    }
    finishedAt = endedAt ?? new Date().toISOString();
    // A session left open for hours really ended at its last set.
    const lastSetAt = sets.map((s) => s.completedAt).sort().at(-1)!;
    if (Date.parse(finishedAt) - Date.parse(lastSetAt) > STALE_SESSION_MS) finishedAt = lastSetAt;
  }

  const updates = { ...fields, ...(finishedAt ? { endedAt: finishedAt } : {}) };
  if (Object.keys(updates).length) {
    await db.update(workouts).set(updates).where(eq(workouts.id, id));
  }

  let progress = { weekAdvanced: false, programCompleted: false };
  if (finish) {
    const workout = await recalculateWorkoutStats(id);
    if (workout && finishingNow) progress = await advanceProgramAfterWorkout(workout);
    await recomputeDailySummary(existing.localDate);
  }
  const [workout] = await db.select().from(workouts).where(eq(workouts.id, id));
  return NextResponse.json({ workout, sets: await getWorkoutSets(id), ...progress });
}

export async function DELETE(req: NextRequest, { params }: Context) {
  const authError = verifyRequestAuth(req);
  if (authError) return authError;

  const [deleted] = await db
    .delete(workouts)
    .where(eq(workouts.id, (await params).id))
    .returning();
  if (!deleted) return notFound();
  await recomputeDailySummary(deleted.localDate);
  return NextResponse.json({ ok: true });
}
