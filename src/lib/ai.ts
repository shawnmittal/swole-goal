import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { z } from "zod";

function hasValidKey(val: string | undefined): boolean {
  return Boolean(
    val &&
      val.trim().length > 10 &&
      !val.includes("your-gemini-api-key") &&
      !val.includes("your-openrouter-api-key")
  );
}

export function isOpenRouterConfigured(): boolean {
  return hasValidKey(process.env.OPENROUTER_API_KEY);
}

export function isDirectGeminiConfigured(): boolean {
  return hasValidKey(process.env.GOOGLE_GENERATIVE_AI_API_KEY);
}

export function isGeminiConfigured(): boolean {
  return isOpenRouterConfigured() || isDirectGeminiConfigured();
}

export const FLASH_MODEL_ID = isOpenRouterConfigured()
  ? process.env.OPENROUTER_FLASH_MODEL || "google/gemini-3.8-flash"
  : process.env.GEMINI_FLASH_MODEL || "gemini-2.5-flash";

export const PRO_MODEL_ID = isOpenRouterConfigured()
  ? process.env.OPENROUTER_PRO_MODEL || "google/gemini-4-neon"
  : process.env.GEMINI_PRO_MODEL || "gemini-2.5-pro";

export function getAiProviderLabel(): string {
  if (isOpenRouterConfigured()) return "OpenRouter (Gemini)";
  if (isDirectGeminiConfigured()) return "Google Gemini Direct";
  return "Not configured";
}

function getOpenRouterProvider() {
  const apiKey = process.env.OPENROUTER_API_KEY!;
  return createOpenAICompatible({
    name: "openrouter",
    baseURL: process.env.OPENROUTER_BASE_URL || "https://openrouter.ai/api/v1",
    apiKey,
    headers: {
      "HTTP-Referer": "https://swole-goal.local",
      "X-Title": "Swole Goal",
    },
    supportsStructuredOutputs: true,
  });
}

function getGoogleProvider() {
  const apiKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY!;
  return createGoogleGenerativeAI({ apiKey });
}

/**
 * Provider selection is configuration-based: OpenRouter is used whenever OPENROUTER_API_KEY
 * is set; direct Google Gemini is used when only GOOGLE_GENERATIVE_AI_API_KEY is configured.
 * (No automatic cross-provider failover at runtime so requests never silently route to a
 * different billing account or privacy boundary.)
 */
export function getFlashModel() {
  if (isOpenRouterConfigured()) {
    const modelId = process.env.OPENROUTER_FLASH_MODEL || "google/gemini-3.8-flash";
    return getOpenRouterProvider().chatModel(modelId);
  }
  if (isDirectGeminiConfigured()) {
    const modelId = process.env.GEMINI_FLASH_MODEL || "gemini-2.5-flash";
    return getGoogleProvider()(modelId);
  }
  throw new Error(
    "No AI API key configured. Set OPENROUTER_API_KEY or GOOGLE_GENERATIVE_AI_API_KEY to enable AI features."
  );
}

export function getProModel() {
  if (isOpenRouterConfigured()) {
    const modelId = process.env.OPENROUTER_PRO_MODEL || "google/gemini-4-neon";
    return getOpenRouterProvider().chatModel(modelId);
  }
  if (isDirectGeminiConfigured()) {
    const modelId = process.env.GEMINI_PRO_MODEL || "gemini-2.5-pro";
    return getGoogleProvider()(modelId);
  }
  throw new Error(
    "No AI API key configured. Set OPENROUTER_API_KEY or GOOGLE_GENERATIVE_AI_API_KEY to enable AI features."
  );
}

export const MealItemSchema = z.object({
  name: z.string(),
  portionDescription: z.string(),
  estimatedGrams: z.number(),
  calories: z.number(),
  proteinG: z.number(),
  carbsG: z.number(),
  fatG: z.number(),
  fiberG: z.number(),
  confidence: z.enum(["high", "medium", "low"]),
});

export const MealAnalysisSchema = z.object({
  mealTitle: z.string(),
  overallConfidence: z.enum(["high", "medium", "low"]),
  items: z.array(MealItemSchema).min(1),
  assumptions: z.array(z.string()),
  clarifyingQuestion: z.string().nullable(),
});

export type MealAnalysisResult = z.infer<typeof MealAnalysisSchema>;

export const FitProfileScreenshotSchema = z.object({
  measuredAtLocal: z.string().nullable(),
  unit: z.enum(["lb", "kg"]),
  weight: z.number(),
  bodyFatPct: z.number().nullable(),
  bmi: z.number().nullable(),
  muscleMass: z.number().nullable(),
  skeletalMusclePct: z.number().nullable(),
  leanMass: z.number().nullable(),
  waterPct: z.number().nullable(),
  boneMass: z.number().nullable(),
  visceralFat: z.number().nullable(),
  bmrKcal: z.number().nullable(),
  metabolicAge: z.number().nullable(),
});

export type FitProfileScreenshotResult = z.infer<typeof FitProfileScreenshotSchema>;

export const TrainingProgramExerciseSchema = z.object({
  exerciseId: z.string().nullable(),
  exerciseName: z.string(),
  primaryMuscle: z.string(),
  equipment: z.enum(["barbell", "dumbbell", "cable", "machine", "bodyweight", "other"]),
  targetSets: z.number().int().min(1).max(15),
  targetRepMin: z.number().int().min(1).max(100),
  targetRepMax: z.number().int().min(1).max(120),
  targetRir: z.number().int().min(0).max(10),
  restSeconds: z.number().int().min(10).max(600),
  progressionRule: z.enum(["double_progression", "linear", "rir_based"]),
  weightIncrementLb: z.number().min(0).max(50),
  coachingCue: z.string(),
  substitutes: z.array(z.string()).max(4),
});

export const TrainingProgramSchema = z.object({
  programName: z.string(),
  splitType: z.string(),
  durationWeeks: z.number().int().min(1).max(24),
  deloadWeek: z.number().int().nullable(),
  rationale: z.string(),
  days: z
    .array(
      z.object({
        dayIndex: z.number().int().min(1),
        name: z.string(),
        estimatedMinutes: z.number().int().min(10).max(180),
        description: z.string(),
        exercises: z.array(TrainingProgramExerciseSchema).min(1),
      })
    )
    .min(1),
});

export type TrainingProgramAIResult = z.infer<typeof TrainingProgramSchema>;

export const ParsedWorkoutSetsSchema = z.object({
  entries: z.array(
    z.object({
      exerciseName: z.string(),
      matchedExerciseId: z.string().nullable(),
      sets: z.array(
        z.object({
          weightLb: z.number().min(0),
          reps: z.number().int().min(0),
          durationSec: z.number().int().min(0).max(86_400).nullable().optional(),
          setType: z.enum(["warmup", "working", "dropset", "failure"]).default("working"),
          rpe: z.number().min(1).max(10).nullable(),
        })
      ),
    })
  ),
});

export type ParsedWorkoutSetsResult = z.infer<typeof ParsedWorkoutSetsSchema>;
