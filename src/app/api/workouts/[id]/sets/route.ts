import { NextRequest, NextResponse } from "next/server";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { exercises, workouts, workoutSets, type Workout } from "@/db/schema";
import { verifyRequestAuth } from "@/lib/auth";
import { recomputeDailySummary } from "@/lib/daily-summary";
import { generateId } from "@/lib/utils";
import { getWorkoutSets, readJsonBody, recalculateWorkoutStats } from "@/lib/workouts";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

const SetFields = {
  weightKg: z.number().min(0).max(1500),
  reps: z.number().int().min(0).max(1000),
  durationSec: z.number().int().min(0).max(86_400).nullable(),
  rpe: z.number().min(1).max(10).nullable(),
  setType: z.enum(["warmup", "working", "dropset", "failure"]),
};

const NewSetSchema = z.object({
  /** Client-generated ID; replaying the same ID updates instead of duplicating. */
  id: z.string().min(1).max(80).optional(),
  exerciseId: z.string().min(1),
  setOrder: z.number().int().min(1).optional(),
  weightKg: SetFields.weightKg.default(0),
  reps: SetFields.reps.default(0),
  durationSec: SetFields.durationSec.default(null),
  rpe: SetFields.rpe.default(null),
  setType: SetFields.setType.default("working"),
  completedAt: z.iso.datetime().optional(),
});

const PostSchema = z.union([
  z.object({ sets: z.array(NewSetSchema).min(1).max(200) }),
  NewSetSchema.transform((set) => ({ sets: [set] })),
]);

const PatchSchema = z.object({
  setId: z.string().min(1),
  weightKg: SetFields.weightKg.optional(),
  reps: SetFields.reps.optional(),
  durationSec: SetFields.durationSec.optional(),
  rpe: SetFields.rpe.optional(),
  setType: SetFields.setType.optional(),
});

async function findWorkout(id: string): Promise<Workout | undefined> {
  const [workout] = await db.select().from(workouts).where(eq(workouts.id, id));
  return workout;
}

async function respondWithUpdatedWorkout(
  workout: Workout,
  status = 200,
  extraExerciseIds: string[] = []
) {
  const updated = await recalculateWorkoutStats(workout.id, extraExerciseIds);
  await recomputeDailySummary(workout.localDate);
  return NextResponse.json(
    { workout: updated, sets: await getWorkoutSets(workout.id) },
    { status }
  );
}

const badRequest = (error: string) => NextResponse.json({ error }, { status: 400 });
const notFound = (what: string) =>
  NextResponse.json({ error: `${what} not found.` }, { status: 404 });

export async function POST(req: NextRequest, { params }: Context) {
  const authError = verifyRequestAuth(req);
  if (authError) return authError;

  const parsed = PostSchema.safeParse(await readJsonBody(req));
  if (!parsed.success) return badRequest(z.prettifyError(parsed.error));
  const workout = await findWorkout((await params).id);
  if (!workout) return notFound("Workout");

  const incoming = parsed.data.sets;
  const exerciseIds = [...new Set(incoming.map((s) => s.exerciseId))];
  const known = await db.select().from(exercises).where(inArray(exercises.id, exerciseIds));
  if (known.length !== exerciseIds.length) return badRequest("Unknown exercise in sets.");

  const ids = incoming.map((s) => s.id).filter((id): id is string => Boolean(id));
  const clashes = ids.length
    ? await db.select().from(workoutSets).where(inArray(workoutSets.id, ids))
    : [];
  if (clashes.some((s) => s.workoutId !== workout.id)) {
    return NextResponse.json({ error: "Set ID belongs to another workout." }, { status: 409 });
  }

  const existing = await getWorkoutSets(workout.id);
  let nextOrder = Math.max(0, ...existing.map((s) => s.setOrder)) + 1;
  const now = new Date().toISOString();

  db.transaction((tx) => {
    for (const set of incoming) {
      const values = {
        exerciseId: set.exerciseId,
        setOrder: set.setOrder ?? nextOrder++,
        setType: set.setType,
        weightKg: set.weightKg,
        reps: set.reps,
        durationSec: set.durationSec,
        rpe: set.rpe,
        completedAt: set.completedAt ?? now,
      };
      tx.insert(workoutSets)
        .values({ id: set.id ?? generateId("set"), workoutId: workout.id, ...values })
        .onConflictDoUpdate({ target: workoutSets.id, set: values })
        .run();
    }
  });
  return respondWithUpdatedWorkout(workout, 201);
}

export async function PATCH(req: NextRequest, { params }: Context) {
  const authError = verifyRequestAuth(req);
  if (authError) return authError;

  const parsed = PatchSchema.safeParse(await readJsonBody(req));
  if (!parsed.success) return badRequest(z.prettifyError(parsed.error));
  const workout = await findWorkout((await params).id);
  if (!workout) return notFound("Workout");

  const { setId, ...fields } = parsed.data;
  if (Object.keys(fields).length === 0) return badRequest("Nothing to update.");
  const updated = await db
    .update(workoutSets)
    .set(fields)
    .where(and(eq(workoutSets.id, setId), eq(workoutSets.workoutId, workout.id)))
    .returning();
  return updated.length ? respondWithUpdatedWorkout(workout) : notFound("Set");
}

/** Deleting a set that is already gone succeeds, so offline replays are safe. */
export async function DELETE(req: NextRequest, { params }: Context) {
  const authError = verifyRequestAuth(req);
  if (authError) return authError;

  const setId = req.nextUrl.searchParams.get("setId");
  if (!setId) return badRequest("Missing setId.");
  const workout = await findWorkout((await params).id);
  if (!workout) return notFound("Workout");

  const deleted = await db
    .delete(workoutSets)
    .where(and(eq(workoutSets.id, setId), eq(workoutSets.workoutId, workout.id)))
    .returning({ exerciseId: workoutSets.exerciseId });
  return respondWithUpdatedWorkout(
    workout,
    200,
    deleted.map((d) => d.exerciseId)
  );
}
