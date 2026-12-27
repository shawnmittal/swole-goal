import { NextRequest, NextResponse } from "next/server";
import { generateObject } from "ai";
import { z } from "zod";
import { getFlashModel, isGeminiConfigured, TrainingProgramSchema } from "@/lib/ai";
import { REQUEST_ID_RE } from "@/lib/ai-jobs";
import { verifyRequestAuth } from "@/lib/auth";
import { respondWithKeepalive } from "@/lib/ndjson-keepalive";
import {
  applyRefinedProgram,
  getExerciseCatalogPrompt,
  getProgramDetail,
  readJsonBody,
  type ProgramDetail,
} from "@/lib/workouts";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const RefineSchema = z.object({
  requestId: z.string().regex(REQUEST_ID_RE).nullish(),
  instruction: z.string().trim().min(3).max(2000),
});

/** Serialises a program in the same shape Gemini must return. */
function toAIShape(program: ProgramDetail) {
  return {
    programName: program.name,
    splitType: program.splitType,
    durationWeeks: program.durationWeeks,
    deloadWeek: program.deloadWeek,
    rationale: program.aiRationale ?? "",
    days: program.templates.map((template) => ({
      dayIndex: template.dayIndex,
      name: template.name,
      estimatedMinutes: template.estimatedMinutes,
      description: template.description ?? "",
      exercises: template.exercises.map((item) => ({
        exerciseId: item.exerciseId,
        exerciseName: item.exercise.name,
        primaryMuscle: item.exercise.primaryMuscle,
        equipment: item.exercise.equipment,
        targetSets: item.targetSets,
        targetRepMin: item.targetRepMin,
        targetRepMax: item.targetRepMax,
        targetRir: item.targetRir ?? 2,
        restSeconds: item.restSeconds,
        progressionRule: item.progressionRule,
        weightIncrementLb: item.weightIncrementLb,
        coachingCue: item.coachingCue ?? "",
        substitutes: item.substitutes.map((s) => s.id),
      })),
    })),
  };
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const authError = verifyRequestAuth(req);
  if (authError) return authError;

  const parsed = RefineSchema.safeParse(await readJsonBody(req));
  if (!parsed.success) {
    return NextResponse.json({ error: "Describe the change you want." }, { status: 400 });
  }
  const { id } = await params;
  const program = await getProgramDetail(id);
  if (!program) return NextResponse.json({ error: "Program not found." }, { status: 404 });
  if (!isGeminiConfigured()) {
    return NextResponse.json(
      { error: "AI is not configured. Set OPENROUTER_API_KEY or GOOGLE_GENERATIVE_AI_API_KEY to adjust plans." },
      { status: 503 }
    );
  }

  const { instruction, requestId } = parsed.data;
  return respondWithKeepalive(
    req,
    async () => {
      const { object } = await generateObject({
        model: getFlashModel(),
        schema: TrainingProgramSchema,
        system: `You are an expert strength coach editing an existing lifting program.

Rules:
- Return the complete program, not a diff. Change only what the request needs; copy everything else through unchanged, including the program name, day order and exercise IDs.
- Keep the same number of days unless asked to change it.
- Reuse library exercises: set exerciseId to the library ID and exerciseName to its exact name. Use a null exerciseId only when nothing suitable exists.
- substitutes: up to 2 library IDs that train the same muscle with different equipment.
- Never list the same exercise twice in one day.
- Keep honouring the original equipment and injury constraints unless the request overrides them.
- Keep estimatedMinutes realistic for the edited day. Update the rationale to mention the change.
- Bounds: durationWeeks 4-16; estimatedMinutes 20-120; at least 2 exercises per day; targetSets 1-8; reps 1-30; targetRir 0-5; restSeconds 30-300; weightIncrementLb 2.5-20.`,
        prompt: `Requested change: ${instruction}

Original intake and earlier refinements:
${program.aiIntakeJson ?? "{}"}

Current program:
${JSON.stringify(toAIShape(program))}

Exercise library (id | name | primary muscle | equipment):
${await getExerciseCatalogPrompt()}`,
      });

      if (!(await applyRefinedProgram(id, object, instruction))) {
        const err = new Error("Program not found.");
        err.name = "ClientVisibleError";
        throw err;
      }
      return { program: await getProgramDetail(id) };
    },
    {
      requestId: requestId ?? null,
      errorMessage: "Gemini could not apply that change. The plan was not modified.",
    }
  );
}
