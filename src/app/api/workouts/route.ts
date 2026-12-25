import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { trainingPrograms, workouts, workoutTemplates } from "@/db/schema";
import { verifyRequestAuth } from "@/lib/auth";
import { generateId, getLocalDateString } from "@/lib/utils";
import {
  getActiveProgramWithTemplates,
  getActiveWorkout,
  getRecentWorkouts,
  getStandaloneTemplates,
  getUserPrefs,
  getWeeklyMuscleVolume,
  getWorkoutSets,
  readJsonBody,
} from "@/lib/workouts";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const authError = verifyRequestAuth(req);
  if (authError) return authError;

  const [active, activeProgram, standaloneTemplates, recentWorkouts, weeklyMuscleVolume, prefs] =
    await Promise.all([
      getActiveWorkout(),
      getActiveProgramWithTemplates(),
      getStandaloneTemplates(),
      getRecentWorkouts(),
      getWeeklyMuscleVolume(),
      getUserPrefs(),
    ]);

  return NextResponse.json({
    activeWorkout: active && { ...active, sets: await getWorkoutSets(active.id) },
    upNext: activeProgram?.upNextTemplate ?? null,
    activeProgram,
    standaloneTemplates,
    recentWorkouts,
    weeklyMuscleVolume,
    unitSystem: prefs.unitSystem,
  });
}

const StartSchema = z.object({
  templateId: z.string().nullish(),
  name: z.string().trim().max(120).nullish(),
  localDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullish(),
  clientMutationId: z.string().min(1).nullish(),
});

export async function POST(req: NextRequest) {
  const authError = verifyRequestAuth(req);
  if (authError) return authError;

  const parsed = StartSchema.safeParse((await readJsonBody(req)) ?? {});
  if (!parsed.success) {
    return NextResponse.json({ error: z.prettifyError(parsed.error) }, { status: 400 });
  }
  const { templateId, name, localDate, clientMutationId } = parsed.data;

  if (clientMutationId) {
    const [existing] = await db
      .select()
      .from(workouts)
      .where(eq(workouts.clientMutationId, clientMutationId));
    if (existing) return NextResponse.json({ workout: existing });
  }

  const active = await getActiveWorkout();
  if (active) {
    return NextResponse.json(
      {
        error: `"${active.name}" is still in progress. Finish or discard it first.`,
        activeWorkout: active,
      },
      { status: 409 }
    );
  }

  const [source] = templateId
    ? await db
        .select({ template: workoutTemplates, program: trainingPrograms })
        .from(workoutTemplates)
        .leftJoin(trainingPrograms, eq(workoutTemplates.programId, trainingPrograms.id))
        .where(eq(workoutTemplates.id, templateId))
    : [];
  if (templateId && !source) {
    return NextResponse.json({ error: "Workout template not found." }, { status: 404 });
  }

  const { timezone } = await getUserPrefs();
  const [workout] = await db
    .insert(workouts)
    .values({
      id: generateId("wo"),
      programId: source?.program?.id ?? null,
      programWeek: source?.program?.status === "active" ? source.program.currentWeek : null,
      templateId: source?.template.id ?? null,
      name: name || source?.template.name || "Custom Workout",
      startedAt: new Date().toISOString(),
      localDate: localDate ?? getLocalDateString(new Date(), timezone),
      clientMutationId: clientMutationId ?? null,
    })
    .returning();
  return NextResponse.json({ workout }, { status: 201 });
}
