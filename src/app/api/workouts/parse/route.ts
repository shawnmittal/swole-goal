import { NextRequest, NextResponse } from "next/server";
import { generateObject } from "ai";
import { z } from "zod";
import { getFlashModel, isGeminiConfigured, ParsedWorkoutSetsSchema } from "@/lib/ai";
import { completeAiJob, createAiJob, failAiJob, REQUEST_ID_RE } from "@/lib/ai-jobs";
import { verifyRequestAuth } from "@/lib/auth";
import { lbToKg } from "@/lib/utils";
import {
  getExerciseCatalogPrompt,
  getUserPrefs,
  getWorkoutDetail,
  readJsonBody,
  resolveOrCreateExercise,
} from "@/lib/workouts";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const ParseSchema = z.object({
  requestId: z.string().regex(REQUEST_ID_RE).nullish(),
  text: z.string().trim().min(2).max(2000),
  workoutId: z.string().nullish(),
});

/** Parses dictated sets into matched exercises. Saves no sets; the client logs them. */
export async function POST(req: NextRequest) {
  const authError = verifyRequestAuth(req);
  if (authError) return authError;

  const parsed = ParseSchema.safeParse(await readJsonBody(req));
  if (!parsed.success) {
    return NextResponse.json({ error: "Describe the sets you did." }, { status: 400 });
  }
  if (!isGeminiConfigured()) {
    return NextResponse.json(
      { error: "AI is not configured. Set OPENROUTER_API_KEY or GOOGLE_GENERATIVE_AI_API_KEY to dictate sets." },
      { status: 503 }
    );
  }

  const { requestId, text, workoutId } = parsed.data;
  if (requestId) await createAiJob(requestId);
  const [{ unitSystem }, detail] = await Promise.all([
    getUserPrefs(),
    workoutId ? getWorkoutDetail(workoutId) : null,
  ]);
  const isMetric = unitSystem === "metric";
  const unit = isMetric ? "kg" : "lb";
  const currentExercises = (detail?.exercises ?? [])
    .map((e) => `${e.exercise.id} | ${e.exercise.name}`)
    .join("\n");

  try {
    const { object } = await generateObject({
      model: getFlashModel(),
      schema: ParsedWorkoutSetsSchema,
      system: `You turn a lifter's typed or dictated notes into structured sets.

Rules:
- Match each movement to the library. Set matchedExerciseId to the ID and exerciseName to its exact name. Prefer an exercise from today's workout when the text is ambiguous (e.g. "bench"). If nothing fits, set matchedExerciseId to null and name the movement.
- Weights are in ${unit}. Put the number exactly as spoken in weightLb, even when the unit is kg. Convert only when the user names a different unit.
- "185x8" is 185 ${unit} for 8 reps. "3x8 at 185" is 3 sets of 8. "65s for 10, 10, 8" is three sets at 65 each; dumbbell weight is per hand.
- For timed holds like planks ("plank 60 seconds" or "3x45s plank"), set durationSec to the seconds held (e.g. 60) and reps to 0; for rep-based sets set durationSec to null.
- Bodyweight movements with no added load have weight 0.
- setType is "working" unless the user says warmup, drop set, or to failure. rpe is null unless stated.
- Never invent sets. If the text contains none, return no entries.`,
      prompt: `Text: ${text}

Today's workout:
${currentExercises || "(no planned exercises)"}

Exercise library (id | name | primary muscle | equipment):
${await getExerciseCatalogPrompt()}`,
    });

    const entries = [];
    for (const entry of object.entries.filter((e) => e.sets.length > 0)) {
      entries.push({
        exercise: await resolveOrCreateExercise({
          exerciseId: entry.matchedExerciseId,
          exerciseName: entry.exerciseName,
        }),
        sets: entry.sets.map((set) => {
          const durationSec =
            set.durationSec != null && set.durationSec > 0 ? Math.round(set.durationSec) : null;
          return {
            weightKg: Math.max(0, isMetric ? set.weightLb : lbToKg(set.weightLb)),
            reps: durationSec ? 0 : Math.max(0, set.reps),
            durationSec,
            setType: set.setType,
            rpe: set.rpe,
          };
        }),
      });
    }
    const payload = { entries };
    if (requestId) await completeAiJob(requestId, payload);
    return NextResponse.json(payload);
  } catch (error) {
    console.error("Workout parsing failed", error);
    const msg = "Gemini could not read those sets. Try something like “bench 185x8, 185x7”.";
    if (requestId) await failAiJob(requestId, msg);
    return NextResponse.json({ error: msg }, { status: 502 });
  }
}
