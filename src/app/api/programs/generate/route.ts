import { NextRequest, NextResponse } from "next/server";
import { generateObject } from "ai";
import { z } from "zod";
import { getFlashModel, isGeminiConfigured, TrainingProgramSchema } from "@/lib/ai";
import { REQUEST_ID_RE } from "@/lib/ai-jobs";
import { verifyRequestAuth } from "@/lib/auth";
import { respondWithKeepalive } from "@/lib/ndjson-keepalive";
import {
  activateProgram,
  createProgramFromAI,
  getActiveProgramWithTemplates,
  getExerciseCatalogPrompt,
  getProgramDetail,
  readJsonBody,
} from "@/lib/workouts";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const textList = z
  .union([z.array(z.string()), z.string()])
  .nullish()
  .transform((v) => (Array.isArray(v) ? v.join(", ") : (v ?? "")).trim());

const IntakeSchema = z.object({
  requestId: z.string().regex(REQUEST_ID_RE).nullish(),
  goalFocus: z
    .enum(["recomp", "hypertrophy", "strength", "fat_loss_retention"])
    .default("recomp"),
  daysPerWeek: z.number().int().min(1).max(7).default(4),
  sessionMinutes: z.number().int().min(20).max(120).default(60),
  equipment: textList,
  experienceLevel: z.string().default("intermediate"),
  focusAreas: textList,
  injuriesOrConstraints: textList,
  preferredSplit: z.string().nullish(),
  notes: z.string().nullish(),
  autoActivate: z.boolean().optional(),
});

const GOAL_GUIDANCE: Record<string, string> = {
  recomp: "Body recomposition: build muscle while slowly losing fat. Moderate volume, mostly 6-15 reps.",
  hypertrophy: "Maximise muscle growth: 10-20 hard sets per muscle per week, mostly 6-15 reps.",
  strength: "Maximise strength on the main compound lifts: 3-6 reps on primaries, then accessories.",
  fat_loss_retention:
    "Retain muscle in a calorie deficit: keep intensity high and volume moderate so it stays recoverable.",
};

export async function POST(req: NextRequest) {
  const authError = verifyRequestAuth(req);
  if (authError) return authError;

  const parsed = IntakeSchema.safeParse(await readJsonBody(req));
  if (!parsed.success) {
    return NextResponse.json({ error: z.prettifyError(parsed.error) }, { status: 400 });
  }
  if (!isGeminiConfigured()) {
    return NextResponse.json(
      { error: "AI is not configured. Set OPENROUTER_API_KEY or GOOGLE_GENERATIVE_AI_API_KEY to generate plans." },
      { status: 503 }
    );
  }

  const { autoActivate, requestId, ...intake } = parsed.data;
  return respondWithKeepalive(
    req,
    async () => {
      const { object } = await generateObject({
        model: getFlashModel(),
        schema: TrainingProgramSchema,
        system: `You are an expert strength and hypertrophy coach designing a multi-week lifting mesocycle.

Rules:
- Return exactly the requested number of days, with dayIndex running 1..N in training order.
- Reuse exercises from the library. Set exerciseId to the library ID and exerciseName to its exact name. Only when nothing suitable exists, set exerciseId to null and give a clear exerciseName.
- substitutes: up to 2 library IDs that train the same muscle with different equipment, for when a station is taken.
- Never list the same exercise twice in one day.
- Only program exercises the lifter's equipment allows, substitutes included.
- Treat injuries and constraints as hard limits. Avoid aggravating movements and say in the rationale how you adapted.
- Fit each day in the session length, counting rest and warmups. Order compounds before isolation.
- Bounds: durationWeeks 4-16; estimatedMinutes 20-120; targetSets 1-8; reps 1-30; targetRir 0-5; restSeconds 30-300; weightIncrementLb 2.5-20 (typically 2.5 for isolation, 5 for upper-body compounds, 10 for lower-body compounds).
- deloadWeek: the week number to deload, or null.
- coachingCue: one short, specific technique cue. rationale: 3-5 plain sentences on why this plan fits this lifter.`,
        prompt: `Design a lifting program for this person.

Goal: ${GOAL_GUIDANCE[intake.goalFocus]}
Days per week: ${intake.daysPerWeek}
Session length: ${intake.sessionMinutes} minutes
Equipment: ${intake.equipment || "full commercial gym"}
Experience: ${intake.experienceLevel}
Focus areas: ${intake.focusAreas || "balanced"}
Injuries / constraints: ${intake.injuriesOrConstraints || "none"}
Preferred split: ${intake.preferredSplit || "your recommendation"}
Extra notes: ${intake.notes || "none"}

Exercise library (id | name | primary muscle | equipment):
${await getExerciseCatalogPrompt()}`,
      });

      const programId = await createProgramFromAI(object, intake);
      if (autoActivate || !(await getActiveProgramWithTemplates())) {
        activateProgram(programId, { restart: true });
      }
      return { program: await getProgramDetail(programId) };
    },
    {
      successStatus: 201,
      requestId: requestId ?? null,
      errorMessage: "Gemini could not generate a plan. Try again, or simplify your constraints.",
    }
  );
}
