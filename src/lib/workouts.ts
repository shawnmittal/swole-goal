import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lt, ne } from "drizzle-orm";
import { db } from "@/db";
import {
  exercises,
  trainingPrograms,
  userSettings,
  workouts,
  workoutSets,
  workoutTemplateExercises,
  workoutTemplates,
  type Exercise,
  type TrainingProgram,
  type Workout,
  type WorkoutSet,
  type WorkoutTemplate,
  type WorkoutTemplateExercise,
} from "@/db/schema";
import type { TrainingProgramAIResult } from "@/lib/ai";
import {
  calculateE1RM,
  displayWeightNumber,
  generateId,
  getLocalDateString,
  lbToKg,
  shiftLocalDate,
} from "@/lib/utils";

/* -------------------------------------------------------------------------- */
/* Types                                                                      */
/* -------------------------------------------------------------------------- */

export type SetType = "warmup" | "working" | "dropset" | "failure";

/** Sets that represent straight-set performance (used for PRs and progression). */
const PERFORMANCE_SET_TYPES: SetType[] = ["working", "failure"];

export interface TemplateExerciseDetail extends WorkoutTemplateExercise {
  exercise: Exercise;
  substitutes: Exercise[];
}

export interface TemplateDetail extends WorkoutTemplate {
  exercises: TemplateExerciseDetail[];
}

export interface MuscleSets {
  muscle: string;
  sets: number;
}

export interface ProgramDetail extends TrainingProgram {
  templates: TemplateDetail[];
  plannedSetsByMuscle: MuscleSets[];
}

export interface ActiveProgramSummary {
  program: TrainingProgram;
  templates: TemplateDetail[];
  /** Finished sessions logged in the program's current week. */
  completedThisWeek: number;
  /** Sessions needed to finish one weekly rotation. */
  sessionsPerWeek: number;
  upNextTemplate: TemplateDetail | null;
  /** Finished sessions since the program was (last) activated. */
  totalProgramWorkouts: number;
}

export interface ProgressionTarget {
  targetRepMin: number;
  targetRepMax: number;
  weightIncrementLb: number;
  progressionRule?: string;
}

export interface ProgressionSuggestion {
  type: "increase_weight" | "add_reps" | "add_time";
  weightKg: number;
  reps: number;
  durationSec: number | null;
  /** Ready-to-render text in the user's unit system. */
  label: string;
}

export interface PreviousPerformance {
  exerciseId: string;
  workoutId: string;
  localDate: string;
  /** All-time best estimated 1RM before the excluded workout. */
  bestE1rmKg: number;
  sets: Pick<
    WorkoutSet,
    "id" | "setOrder" | "setType" | "weightKg" | "reps" | "durationSec" | "rpe" | "estimated1rmKg"
  >[];
  progressionSuggestion: ProgressionSuggestion | null;
}

export interface ExerciseWithPerformance {
  exercise: Exercise;
  previousPerformance: PreviousPerformance | null;
}

export interface WorkoutExerciseDetail extends ExerciseWithPerformance {
  /** Null for exercises logged in the workout that are not on its template. */
  templateExerciseId: string | null;
  progressionSuggestion: ProgressionSuggestion | null;
  targets: Pick<
    WorkoutTemplateExercise,
    | "targetSets"
    | "targetRepMin"
    | "targetRepMax"
    | "targetRir"
    | "restSeconds"
    | "progressionRule"
    | "weightIncrementLb"
    | "coachingCue"
  > | null;
  substitutes: ExerciseWithPerformance[];
}

export interface WorkoutDetail {
  workout: Workout;
  program: TrainingProgram | null;
  sets: WorkoutSet[];
  exercises: WorkoutExerciseDetail[];
  unitSystem: string;
}

export interface WorkoutWithSets extends Workout {
  sets: (WorkoutSet & { exerciseName: string })[];
}

export interface ResolvableExercise {
  exerciseId?: string | null;
  exerciseName: string;
  primaryMuscle?: string | null;
  equipment?: string | null;
  trackingType?: string | null;
}

/* -------------------------------------------------------------------------- */
/* Small helpers                                                              */
/* -------------------------------------------------------------------------- */

export async function getUserPrefs(): Promise<{ unitSystem: string; timezone: string }> {
  const [row] = await db.select().from(userSettings).where(eq(userSettings.id, 1));
  return {
    unitSystem: row?.unitSystem ?? "imperial",
    timezone: row?.timezone ?? "America/New_York",
  };
}

/** Reads a JSON request body, returning null when it is missing or malformed. */
export async function readJsonBody(req: Request): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    return null;
  }
}

function parseIdList(json: string): string[] {
  try {
    const value: unknown = JSON.parse(json);
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

function toSortedMuscleSets(totals: Map<string, number>): MuscleSets[] {
  return [...totals]
    .map(([muscle, sets]) => ({ muscle, sets }))
    .sort((a, b) => b.sets - a.sets || a.muscle.localeCompare(b.muscle));
}

/* -------------------------------------------------------------------------- */
/* Exercise library                                                           */
/* -------------------------------------------------------------------------- */

const MUSCLE_ALIASES: Record<string, string> = {
  lats: "Back",
  "upper back": "Back",
  "lower back": "Back",
  traps: "Back",
  delts: "Shoulders",
  "side delts": "Shoulders",
  "rear delts": "Shoulders",
  "front delts": "Shoulders",
  abs: "Core",
  abdominals: "Core",
  obliques: "Core",
  quadriceps: "Quads",
  pecs: "Chest",
  "upper chest": "Chest",
};

function normalizeMuscle(muscle: string | null | undefined): string {
  const trimmed = muscle?.trim();
  if (!trimmed) return "Other";
  const alias = MUSCLE_ALIASES[trimmed.toLowerCase()];
  if (alias) return alias;
  return trimmed.replace(/\b\w/g, (c) => c.toUpperCase());
}

const EQUIPMENT = ["barbell", "dumbbell", "cable", "machine", "bodyweight", "other"];
const TRACKING_TYPES = ["weight_reps", "bodyweight_reps", "duration", "distance"];

function nameKey(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/**
 * Matches an AI-returned movement by ID, then by case-insensitive name (ignoring
 * punctuation). Unknown movements become custom exercises so a plan never fails on them.
 */
export async function resolveOrCreateExercise(item: ResolvableExercise): Promise<Exercise> {
  const library = await db.select().from(exercises);
  const name = item.exerciseName.trim();

  // Models sometimes put the library ID in the name field, so check both.
  const byId = library.find((e) => e.id === item.exerciseId || e.id === name);
  if (byId) return byId;

  const lower = name.toLowerCase();
  const key = nameKey(name);
  const byName =
    library.find((e) => e.name.toLowerCase() === lower) ??
    (key ? library.find((e) => nameKey(e.name) === key) : undefined);
  if (byName) return byName;

  const equipment = item.equipment?.toLowerCase() ?? "other";
  const [created] = await db
    .insert(exercises)
    .values({
      id: generateId("ex"),
      name: name || "Custom Exercise",
      primaryMuscle: normalizeMuscle(item.primaryMuscle),
      equipment: EQUIPMENT.includes(equipment) ? equipment : "other",
      trackingType: TRACKING_TYPES.includes(item.trackingType ?? "")
        ? item.trackingType!
        : "weight_reps",
      isCustom: true,
    })
    .returning();
  return created;
}

/** Compact `id | name | muscle | equipment` catalog for AI prompts. */
export async function getExerciseCatalogPrompt(): Promise<string> {
  const library = await db
    .select()
    .from(exercises)
    .orderBy(asc(exercises.primaryMuscle), asc(exercises.name));
  return library
    .map((e) => `${e.id} | ${e.name} | ${e.primaryMuscle} | ${e.equipment}`)
    .join("\n");
}

/* -------------------------------------------------------------------------- */
/* Programs & templates                                                       */
/* -------------------------------------------------------------------------- */

async function hydrateTemplates(templates: WorkoutTemplate[]): Promise<TemplateDetail[]> {
  if (templates.length === 0) return [];
  const rows = await db
    .select({ item: workoutTemplateExercises, exercise: exercises })
    .from(workoutTemplateExercises)
    .innerJoin(exercises, eq(workoutTemplateExercises.exerciseId, exercises.id))
    .where(
      inArray(
        workoutTemplateExercises.templateId,
        templates.map((t) => t.id)
      )
    )
    .orderBy(asc(workoutTemplateExercises.sortOrder));

  const substituteIds = [
    ...new Set(rows.flatMap((r) => parseIdList(r.item.substituteExerciseIdsJson))),
  ];
  const substituteRows = substituteIds.length
    ? await db.select().from(exercises).where(inArray(exercises.id, substituteIds))
    : [];
  const substituteById = new Map(substituteRows.map((e) => [e.id, e]));

  return templates.map((template) => ({
    ...template,
    exercises: rows
      .filter((r) => r.item.templateId === template.id)
      .map((r) => ({
        ...r.item,
        exercise: r.exercise,
        substitutes: parseIdList(r.item.substituteExerciseIdsJson)
          .map((id) => substituteById.get(id))
          .filter((e): e is Exercise => Boolean(e)),
      })),
  }));
}

async function loadProgramTemplates(programId: string): Promise<TemplateDetail[]> {
  const templates = await db
    .select()
    .from(workoutTemplates)
    .where(eq(workoutTemplates.programId, programId))
    .orderBy(asc(workoutTemplates.dayIndex), asc(workoutTemplates.sortOrder));
  return hydrateTemplates(templates);
}

export async function getStandaloneTemplates(): Promise<TemplateDetail[]> {
  const templates = await db
    .select()
    .from(workoutTemplates)
    .where(isNull(workoutTemplates.programId))
    .orderBy(asc(workoutTemplates.sortOrder), asc(workoutTemplates.name));
  return hydrateTemplates(templates);
}

async function toProgramDetail(program: TrainingProgram): Promise<ProgramDetail> {
  const templates = await loadProgramTemplates(program.id);
  const totals = new Map<string, number>();
  for (const item of templates.flatMap((t) => t.exercises)) {
    const muscle = item.exercise.primaryMuscle;
    totals.set(muscle, (totals.get(muscle) ?? 0) + item.targetSets);
  }
  return { ...program, templates, plannedSetsByMuscle: toSortedMuscleSets(totals) };
}

export async function getProgramDetail(programId: string): Promise<ProgramDetail | null> {
  const [program] = await db
    .select()
    .from(trainingPrograms)
    .where(eq(trainingPrograms.id, programId));
  return program ? toProgramDetail(program) : null;
}

export async function getAllProgramDetails(): Promise<ProgramDetail[]> {
  const programs = await db
    .select()
    .from(trainingPrograms)
    .orderBy(desc(trainingPrograms.createdAt));
  return Promise.all(programs.map(toProgramDetail));
}

export async function getActiveProgramWithTemplates(): Promise<ActiveProgramSummary | null> {
  const [program] = await db
    .select()
    .from(trainingPrograms)
    .where(eq(trainingPrograms.status, "active"))
    .orderBy(desc(trainingPrograms.startedAt))
    .limit(1);
  if (!program) return null;

  const templates = await loadProgramTemplates(program.id);

  // Only count sessions from the current run, so restarting a plan starts from zero.
  const finished = await db
    .select()
    .from(workouts)
    .where(
      and(
        eq(workouts.programId, program.id),
        isNotNull(workouts.endedAt),
        gte(workouts.startedAt, program.startedAt ?? "")
      )
    )
    .orderBy(desc(workouts.endedAt));

  const lastDone = finished
    .map((w) => templates.findIndex((t) => t.id === w.templateId))
    .find((index) => index >= 0);
  const upNextTemplate = templates.length
    ? templates[lastDone === undefined ? 0 : (lastDone + 1) % templates.length]
    : null;

  return {
    program,
    templates,
    completedThisWeek: finished.filter((w) => w.programWeek === program.currentWeek).length,
    sessionsPerWeek: templates.length || program.daysPerWeek,
    upNextTemplate,
    totalProgramWorkouts: finished.length,
  };
}

/**
 * Makes a program the only active one. `restart` resets it to week 1; otherwise an
 * archived program resumes at the week it was left on.
 */
export function activateProgram(programId: string, { restart }: { restart: boolean }): boolean {
  return db.transaction((tx) => {
    const program = tx
      .select()
      .from(trainingPrograms)
      .where(eq(trainingPrograms.id, programId))
      .get();
    if (!program) return false;

    tx.update(trainingPrograms)
      .set({ status: "archived" })
      .where(and(eq(trainingPrograms.status, "active"), ne(trainingPrograms.id, programId)))
      .run();

    const reset = restart || !program.startedAt;
    tx.update(trainingPrograms)
      .set({
        status: "active",
        ...(reset ? { startedAt: new Date().toISOString(), currentWeek: 1 } : {}),
      })
      .where(eq(trainingPrograms.id, programId))
      .run();
    return true;
  });
}

type ResolvedTemplateExercise = Omit<
  typeof workoutTemplateExercises.$inferInsert,
  "id" | "templateId"
>;

interface ResolvedDay {
  dayIndex: number;
  name: string;
  estimatedMinutes: number;
  description: string;
  exercises: ResolvedTemplateExercise[];
}

const clampInt = (n: number, min: number, max: number) =>
  Math.min(max, Math.max(min, Math.round(n)));
const clampNum = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

/** Turns AI output into insertable rows, mapping every movement to a library exercise. */
async function resolveProgramDays(result: TrainingProgramAIResult): Promise<ResolvedDay[]> {
  const days: ResolvedDay[] = [];
  const ordered = [...result.days].sort((a, b) => a.dayIndex - b.dayIndex);

  for (const [index, day] of ordered.entries()) {
    const items: ResolvedTemplateExercise[] = [];
    for (const ai of day.exercises) {
      const exercise = await resolveOrCreateExercise(ai);
      const sets = clampInt(ai.targetSets, 1, 8);
      const repA = clampInt(ai.targetRepMin, 1, 40);
      const repB = clampInt(ai.targetRepMax, 1, 40);

      // Sets are logged per exercise, so a movement may appear only once per day.
      const duplicate = items.find((i) => i.exerciseId === exercise.id);
      if (duplicate) {
        duplicate.targetSets = Math.min(8, (duplicate.targetSets ?? 0) + sets);
        continue;
      }

      const substituteIds: string[] = [];
      for (const substitute of ai.substitutes.slice(0, 2)) {
        if (!substitute.trim()) continue;
        const match = await resolveOrCreateExercise({
          exerciseName: substitute,
          primaryMuscle: exercise.primaryMuscle,
        });
        if (match.id !== exercise.id && !substituteIds.includes(match.id)) {
          substituteIds.push(match.id);
        }
      }

      items.push({
        exerciseId: exercise.id,
        sortOrder: items.length,
        targetSets: sets,
        targetRepMin: Math.min(repA, repB),
        targetRepMax: Math.max(repA, repB),
        targetRir: clampInt(ai.targetRir, 0, 5),
        restSeconds: clampInt(ai.restSeconds, 30, 300),
        progressionRule: ai.progressionRule,
        weightIncrementLb: clampNum(ai.weightIncrementLb, 2.5, 20),
        coachingCue: ai.coachingCue,
        substituteExerciseIdsJson: JSON.stringify(substituteIds),
      });
    }
    days.push({
      dayIndex: index + 1,
      name: day.name,
      estimatedMinutes: clampInt(day.estimatedMinutes, 20, 120),
      description: day.description,
      exercises: items,
    });
  }
  return days;
}

function sanitizeDeloadWeek(week: number | null, durationWeeks: number): number | null {
  return week !== null && week >= 1 && week <= durationWeeks ? week : null;
}

/** Persists a freshly generated plan as a draft and returns its ID. */
export async function createProgramFromAI(
  result: TrainingProgramAIResult,
  intake: { goalFocus: string } & Record<string, unknown>
): Promise<string> {
  const days = await resolveProgramDays(result);
  const programId = generateId("prog");

  const durationWeeks = clampInt(result.durationWeeks, 4, 16);
  db.transaction((tx) => {
    tx.insert(trainingPrograms)
      .values({
        id: programId,
        name: result.programName,
        goalFocus: intake.goalFocus,
        splitType: result.splitType,
        daysPerWeek: days.length,
        durationWeeks,
        deloadWeek: sanitizeDeloadWeek(result.deloadWeek, durationWeeks),
        aiIntakeJson: JSON.stringify(intake),
        aiRationale: result.rationale,
        createdAt: new Date().toISOString(),
      })
      .run();

    for (const { exercises: items, ...day } of days) {
      const templateId = generateId("tpl");
      tx.insert(workoutTemplates)
        .values({ id: templateId, programId, sortOrder: day.dayIndex, ...day })
        .run();
      tx.insert(workoutTemplateExercises)
        .values(items.map((item) => ({ id: generateId("wte"), templateId, ...item })))
        .run();
    }
  });
  return programId;
}

/**
 * Applies a refined plan to an existing program. Template rows are updated in place
 * (matched by day) so past workouts keep their template link and rotation still works.
 */
export async function applyRefinedProgram(
  programId: string,
  result: TrainingProgramAIResult,
  instruction: string
): Promise<boolean> {
  const days = await resolveProgramDays(result);

  return db.transaction((tx) => {
    const program = tx
      .select()
      .from(trainingPrograms)
      .where(eq(trainingPrograms.id, programId))
      .get();
    if (!program) return false;

    let intake: Record<string, unknown> = {};
    try {
      intake = (JSON.parse(program.aiIntakeJson ?? "{}") as Record<string, unknown>) ?? {};
    } catch {
      // A malformed intake only loses prompt context.
    }
    const refinements = Array.isArray(intake.refinements) ? intake.refinements : [];

    const durationWeeks = clampInt(result.durationWeeks, 4, 16);
    tx.update(trainingPrograms)
      .set({
        name: result.programName,
        splitType: result.splitType,
        daysPerWeek: days.length,
        durationWeeks,
        currentWeek: Math.min(program.currentWeek, durationWeeks),
        deloadWeek: sanitizeDeloadWeek(result.deloadWeek, durationWeeks),
        aiRationale: result.rationale,
        aiIntakeJson: JSON.stringify({ ...intake, refinements: [...refinements, instruction] }),
      })
      .where(eq(trainingPrograms.id, programId))
      .run();

    const existing = tx
      .select()
      .from(workoutTemplates)
      .where(eq(workoutTemplates.programId, programId))
      .orderBy(asc(workoutTemplates.dayIndex), asc(workoutTemplates.sortOrder))
      .all();

    for (const [index, { exercises: items, ...day }] of days.entries()) {
      const current = existing[index];
      const templateId = current?.id ?? generateId("tpl");
      if (current) {
        tx.update(workoutTemplates)
          .set({ ...day, sortOrder: day.dayIndex })
          .where(eq(workoutTemplates.id, templateId))
          .run();
        tx.delete(workoutTemplateExercises)
          .where(eq(workoutTemplateExercises.templateId, templateId))
          .run();
      } else {
        tx.insert(workoutTemplates)
          .values({ id: templateId, programId, sortOrder: day.dayIndex, ...day })
          .run();
      }
      tx.insert(workoutTemplateExercises)
        .values(items.map((item) => ({ id: generateId("wte"), templateId, ...item })))
        .run();
    }

    const removed = existing.slice(days.length).map((t) => t.id);
    if (removed.length) {
      tx.delete(workoutTemplates).where(inArray(workoutTemplates.id, removed)).run();
    }
    return true;
  });
}

/* -------------------------------------------------------------------------- */
/* Performance history & progression                                          */
/* -------------------------------------------------------------------------- */

const DEFAULT_TARGET: ProgressionTarget = {
  targetRepMin: 8,
  targetRepMax: 12,
  weightIncrementLb: 5,
  progressionRule: "double_progression",
};

/** The active program's targets for an exercise, or sensible hypertrophy defaults. */
async function findProgressionTarget(exerciseId: string): Promise<ProgressionTarget> {
  const [row] = await db
    .select({ item: workoutTemplateExercises })
    .from(workoutTemplateExercises)
    .innerJoin(workoutTemplates, eq(workoutTemplateExercises.templateId, workoutTemplates.id))
    .innerJoin(trainingPrograms, eq(workoutTemplates.programId, trainingPrograms.id))
    .where(
      and(
        eq(workoutTemplateExercises.exerciseId, exerciseId),
        eq(trainingPrograms.status, "active")
      )
    )
    .limit(1);
  return row?.item ?? DEFAULT_TARGET;
}

function buildProgressionSuggestion(
  sets: Pick<WorkoutSet, "weightKg" | "reps" | "durationSec">[],
  target: ProgressionTarget,
  trackingType: string,
  unitSystem: string
): ProgressionSuggestion | null {
  if (trackingType === "duration") {
    const timed = sets.map((s) => s.durationSec ?? 0).filter((sec) => sec > 0);
    if (timed.length === 0) return null;
    const durationSec = Math.min(...timed) + 5;
    return {
      type: "add_time",
      weightKg: 0,
      reps: 0,
      durationSec,
      label: `Hold ${durationSec}s on every set`,
    };
  }

  const topWeightKg = Math.max(...sets.map((s) => s.weightKg));
  const unit = unitSystem === "metric" ? "kg" : "lb";
  const format = (kg: number) => `${displayWeightNumber(kg, unitSystem)} ${unit}`;

  // Linear progression adds load once the minimum is met; double progression waits for the top.
  const threshold =
    target.progressionRule === "linear" ? target.targetRepMin : target.targetRepMax;
  const hitTarget = sets.every((s) => s.reps >= threshold);

  if (hitTarget && trackingType !== "bodyweight_reps") {
    // Plates come in 5 lb or 2.5 kg jumps, so 5 lb maps to 2.5 kg rather than 2.27 kg.
    const incrementKg =
      unitSystem === "metric"
        ? target.weightIncrementLb / 2
        : lbToKg(target.weightIncrementLb);
    const weightKg = Math.round((topWeightKg + incrementKg) * 1000) / 1000;
    const increment = unitSystem === "metric" ? incrementKg : target.weightIncrementLb;
    return {
      type: "increase_weight",
      weightKg,
      reps: target.targetRepMin,
      durationSec: null,
      label: `Add ${increment} ${unit} → ${format(weightKg)} × ${target.targetRepMin}`,
    };
  }

  const reps = Math.min(...sets.filter((s) => s.weightKg === topWeightKg).map((s) => s.reps)) + 1;
  return {
    type: "add_reps",
    weightKg: topWeightKg,
    reps,
    durationSec: null,
    label: `${topWeightKg > 0 ? format(topWeightKg) : "Bodyweight"} × ${reps} on every set`,
  };
}

/**
 * Most recent working sets for an exercise plus a deterministic overload target.
 * Pass `target` to use a specific template's rep range and increment.
 */
export async function getPreviousExercisePerformance(
  exerciseId: string,
  excludeWorkoutId?: string,
  target?: ProgressionTarget
): Promise<PreviousPerformance | null> {
  const [excluded] = excludeWorkoutId
    ? await db.select().from(workouts).where(eq(workouts.id, excludeWorkoutId))
    : [];

  const rows = await db
    .select({
      set: workoutSets,
      localDate: workouts.localDate,
      trackingType: exercises.trackingType,
    })
    .from(workoutSets)
    .innerJoin(workouts, eq(workoutSets.workoutId, workouts.id))
    .innerJoin(exercises, eq(workoutSets.exerciseId, exercises.id))
    .where(
      and(
        eq(workoutSets.exerciseId, exerciseId),
        inArray(workoutSets.setType, PERFORMANCE_SET_TYPES),
        excluded ? ne(workouts.id, excluded.id) : undefined,
        excluded ? lt(workouts.startedAt, excluded.startedAt) : undefined
      )
    )
    .orderBy(desc(workouts.startedAt), asc(workoutSets.setOrder));
  if (rows.length === 0) return null;

  const { workoutId } = rows[0].set;
  const lastSets = rows.filter((r) => r.set.workoutId === workoutId).map((r) => r.set);
  const { unitSystem } = await getUserPrefs();

  return {
    exerciseId,
    workoutId,
    localDate: rows[0].localDate,
    bestE1rmKg: Math.max(...rows.map((r) => r.set.estimated1rmKg ?? 0)),
    sets: lastSets.map((s) => ({
      id: s.id,
      setOrder: s.setOrder,
      setType: s.setType,
      weightKg: s.weightKg,
      reps: s.reps,
      durationSec: s.durationSec,
      rpe: s.rpe,
      estimated1rmKg: s.estimated1rmKg,
    })),
    progressionSuggestion: buildProgressionSuggestion(
      lastSets,
      target ?? (await findProgressionTarget(exerciseId)),
      rows[0].trackingType,
      unitSystem
    ),
  };
}

/** Non-warmup sets per primary muscle over the past `daysBack` days, today included. */
export async function getWeeklyMuscleVolume(daysBack = 7): Promise<MuscleSets[]> {
  const { timezone } = await getUserPrefs();
  const since = shiftLocalDate(getLocalDateString(new Date(), timezone), 1 - daysBack);
  const rows = await db
    .select({ muscle: exercises.primaryMuscle })
    .from(workoutSets)
    .innerJoin(workouts, eq(workoutSets.workoutId, workouts.id))
    .innerJoin(exercises, eq(workoutSets.exerciseId, exercises.id))
    .where(and(gte(workouts.localDate, since), ne(workoutSets.setType, "warmup")));

  const totals = new Map<string, number>();
  for (const { muscle } of rows) totals.set(muscle, (totals.get(muscle) ?? 0) + 1);
  return toSortedMuscleSets(totals);
}

/**
 * Recomputes e1RM and PR flags chronologically across all workouts for the given exercises.
 * Only finished workouts contribute to historical baselines for subsequent sessions; an open
 * active workout is evaluated against finished prior sessions without poisoning future ones.
 */
function recomputeExercisePrsInTx(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  exerciseIds: string[]
) {
  const uniqueIds = [...new Set(exerciseIds.filter(Boolean))];
  if (uniqueIds.length === 0) return;

  const rows = tx
    .select({
      set: workoutSets,
      startedAt: workouts.startedAt,
      endedAt: workouts.endedAt,
    })
    .from(workoutSets)
    .innerJoin(workouts, eq(workoutSets.workoutId, workouts.id))
    .where(inArray(workoutSets.exerciseId, uniqueIds))
    .orderBy(
      asc(workouts.startedAt),
      asc(workouts.id),
      asc(workoutSets.setOrder),
      asc(workoutSets.completedAt)
    )
    .all();

  // Track running bests from finished sessions per exercise.
  const finishedBest = new Map<
    string,
    { e1rm: number; weight: number; bodyweightReps: number; duration: number; hasHistory: boolean }
  >();
  // Track in-workout bests so later sets in the same session must beat earlier sets in it.
  const sessionBest = new Map<
    string,
    { e1rm: number; weight: number; bodyweightReps: number; duration: number; hasHistory: boolean }
  >();

  // Process workout-by-workout so a session's baseline comes strictly from prior finished sessions.
  let idx = 0;
  while (idx < rows.length) {
    const workoutId = rows[idx].set.workoutId;
    const isFinished = Boolean(rows[idx].endedAt);
    const chunk: typeof rows = [];
    while (idx < rows.length && rows[idx].set.workoutId === workoutId) {
      chunk.push(rows[idx]);
      idx += 1;
    }

    const touchedExercises = new Set(chunk.map((r) => r.set.exerciseId));
    for (const exId of touchedExercises) {
      const base = finishedBest.get(exId) ?? {
        e1rm: 0,
        weight: 0,
        bodyweightReps: 0,
        duration: 0,
        hasHistory: false,
      };
      sessionBest.set(exId, { ...base });
    }

    for (const { set } of chunk) {
      const estimated1rmKg = calculateE1RM(set.weightKg, set.reps);
      const duration = set.durationSec ?? 0;
      const best = sessionBest.get(set.exerciseId)!;
      let isPr = false;

      if (PERFORMANCE_SET_TYPES.includes(set.setType as SetType)) {
        const isWeighted = set.weightKg > 0;
        isPr =
          best.hasHistory &&
          (estimated1rmKg > best.e1rm ||
            (set.reps > 0 && set.weightKg > best.weight) ||
            (!isWeighted && best.weight === 0 && set.reps > best.bodyweightReps) ||
            duration > best.duration);
        best.e1rm = Math.max(best.e1rm, estimated1rmKg);
        if (set.reps > 0) best.weight = Math.max(best.weight, set.weightKg);
        if (!isWeighted) best.bodyweightReps = Math.max(best.bodyweightReps, set.reps);
        best.duration = Math.max(best.duration, duration);
      }

      if (set.estimated1rmKg !== estimated1rmKg || set.isPr !== isPr) {
        tx.update(workoutSets)
          .set({ estimated1rmKg, isPr })
          .where(eq(workoutSets.id, set.id))
          .run();
      }
    }

    // Only finished sessions update the permanent historical baseline for later workouts.
    if (isFinished) {
      for (const exId of touchedExercises) {
        const updated = sessionBest.get(exId)!;
        const hadPerformanceSet = chunk.some(
          (r) =>
            r.set.exerciseId === exId &&
            PERFORMANCE_SET_TYPES.includes(r.set.setType as SetType)
        );
        if (hadPerformanceSet) {
          finishedBest.set(exId, { ...updated, hasHistory: true });
        }
      }
    }
  }
}

export async function recomputeExercisePrs(exerciseIds: string[]): Promise<void> {
  if (exerciseIds.length === 0) return;
  db.transaction((tx) => {
    recomputeExercisePrsInTx(tx, exerciseIds);
  });
}

/**
 * Recomputes total volume for a workout plus chronological e1RM and PR flags across
 * all affected exercises (including extraExerciseIds, e.g. after deleting a set).
 */
export async function recalculateWorkoutStats(
  workoutId: string,
  extraExerciseIds: string[] = []
): Promise<Workout | null> {
  return db.transaction((tx) => {
    const workout = tx.select().from(workouts).where(eq(workouts.id, workoutId)).get();
    if (!workout) return null;

    const sets = tx
      .select()
      .from(workoutSets)
      .where(eq(workoutSets.workoutId, workoutId))
      .all();

    let totalVolumeKg = 0;
    for (const set of sets) {
      if (set.setType !== "warmup") totalVolumeKg += set.weightKg * set.reps;
    }

    recomputeExercisePrsInTx(tx, [...sets.map((s) => s.exerciseId), ...extraExerciseIds]);

    return tx
      .update(workouts)
      .set({ totalVolumeKg: Math.round(totalVolumeKg * 10) / 10 })
      .where(eq(workouts.id, workoutId))
      .returning()
      .get();
  });
}

/**
 * Atomically updates a workout, finalizes completion (`endedAt`), recalculates volume & PRs,
 * and advances the active program week in a single SQLite transaction.
 */
export function patchAndFinishWorkoutAtomic(
  workoutId: string,
  options: {
    fields: { name?: string; notes?: string | null; sessionRpe?: number | null };
    finish?: boolean;
    endedAt?: string;
    staleSessionMs?: number;
  }
):
  | { kind: "not_found" }
  | { kind: "no_sets" }
  | {
      kind: "ok";
      workout: Workout;
      sets: WorkoutSet[];
      weekAdvanced: boolean;
      programCompleted: boolean;
    } {
  const staleMs = options.staleSessionMs ?? 3 * 60 * 60 * 1000;
  return db.transaction((tx) => {
    const existing = tx.select().from(workouts).where(eq(workouts.id, workoutId)).get();
    if (!existing) return { kind: "not_found" as const };

    const existingSets = tx
      .select()
      .from(workoutSets)
      .where(eq(workoutSets.workoutId, workoutId))
      .orderBy(asc(workoutSets.setOrder), asc(workoutSets.completedAt))
      .all();

    const finishingNow = options.finish === true && !existing.endedAt;
    let finishedAt: string | undefined;
    if (finishingNow) {
      if (existingSets.length === 0) return { kind: "no_sets" as const };
      finishedAt = options.endedAt ?? new Date().toISOString();
      const lastSetAt = existingSets.map((s) => s.completedAt).sort().at(-1)!;
      if (Date.parse(finishedAt) - Date.parse(lastSetAt) > staleMs) finishedAt = lastSetAt;
    }

    const updates = {
      ...options.fields,
      ...(finishedAt ? { endedAt: finishedAt } : {}),
    };
    if (Object.keys(updates).length > 0) {
      tx.update(workouts).set(updates).where(eq(workouts.id, workoutId)).run();
    }

    let weekAdvanced = false;
    let programCompleted = false;
    if (options.finish) {
      let totalVolumeKg = 0;
      for (const set of existingSets) {
        if (set.setType !== "warmup") totalVolumeKg += set.weightKg * set.reps;
      }
      tx.update(workouts)
        .set({ totalVolumeKg: Math.round(totalVolumeKg * 10) / 10 })
        .where(eq(workouts.id, workoutId))
        .run();

      recomputeExercisePrsInTx(
        tx,
        existingSets.map((s) => s.exerciseId)
      );

      const updatedWorkout = tx.select().from(workouts).where(eq(workouts.id, workoutId)).get()!;
      // Idempotent program reconciliation inside the same transaction.
      if (updatedWorkout.programId && updatedWorkout.programWeek != null) {
        const program = tx
          .select()
          .from(trainingPrograms)
          .where(
            and(
              eq(trainingPrograms.id, updatedWorkout.programId),
              eq(trainingPrograms.status, "active")
            )
          )
          .get();
        if (program && updatedWorkout.programWeek === program.currentWeek) {
          const templates = tx
            .select({ id: workoutTemplates.id })
            .from(workoutTemplates)
            .where(eq(workoutTemplates.programId, program.id))
            .all();
          const sessionsPerWeek = Math.max(1, templates.length || program.daysPerWeek);
          const finishedThisWeek = tx
            .select({ id: workouts.id })
            .from(workouts)
            .where(
              and(
                eq(workouts.programId, program.id),
                eq(workouts.programWeek, program.currentWeek),
                isNotNull(workouts.endedAt),
                gte(workouts.startedAt, program.startedAt ?? "")
              )
            )
            .all();
          if (finishedThisWeek.length >= sessionsPerWeek) {
            programCompleted = program.currentWeek >= program.durationWeeks;
            weekAdvanced = !programCompleted;
            tx.update(trainingPrograms)
              .set(
                programCompleted
                  ? { status: "completed" }
                  : { currentWeek: program.currentWeek + 1 }
              )
              .where(eq(trainingPrograms.id, program.id))
              .run();
          }
        }
      }
    }

    const workout = tx.select().from(workouts).where(eq(workouts.id, workoutId)).get()!;
    const sets = tx
      .select()
      .from(workoutSets)
      .where(eq(workoutSets.workoutId, workoutId))
      .orderBy(asc(workoutSets.setOrder), asc(workoutSets.completedAt))
      .all();

    return { kind: "ok" as const, workout, sets, weekAdvanced, programCompleted };
  });
}

/* -------------------------------------------------------------------------- */
/* Workouts                                                                   */
/* -------------------------------------------------------------------------- */

export async function getWorkoutSets(workoutId: string): Promise<WorkoutSet[]> {
  return db
    .select()
    .from(workoutSets)
    .where(eq(workoutSets.workoutId, workoutId))
    .orderBy(asc(workoutSets.setOrder), asc(workoutSets.completedAt));
}

export async function getActiveWorkout(): Promise<Workout | null> {
  const [workout] = await db
    .select()
    .from(workouts)
    .where(isNull(workouts.endedAt))
    .orderBy(desc(workouts.startedAt))
    .limit(1);
  return workout ?? null;
}

export async function getRecentWorkouts(limit = 20): Promise<WorkoutWithSets[]> {
  const recent = await db
    .select()
    .from(workouts)
    .where(isNotNull(workouts.endedAt))
    .orderBy(desc(workouts.startedAt))
    .limit(limit);
  if (recent.length === 0) return [];

  const rows = await db
    .select({ set: workoutSets, exerciseName: exercises.name })
    .from(workoutSets)
    .innerJoin(exercises, eq(workoutSets.exerciseId, exercises.id))
    .where(
      inArray(
        workoutSets.workoutId,
        recent.map((w) => w.id)
      )
    )
    .orderBy(asc(workoutSets.setOrder));

  return recent.map((workout) => ({
    ...workout,
    sets: rows
      .filter((r) => r.set.workoutId === workout.id)
      .map((r) => ({ ...r.set, exerciseName: r.exerciseName })),
  }));
}

export async function getWorkoutDetail(workoutId: string): Promise<WorkoutDetail | null> {
  const [workout] = await db.select().from(workouts).where(eq(workouts.id, workoutId));
  if (!workout) return null;

  const [sets, prefs, programRows, templateRows] = await Promise.all([
    getWorkoutSets(workoutId),
    getUserPrefs(),
    workout.programId
      ? db.select().from(trainingPrograms).where(eq(trainingPrograms.id, workout.programId))
      : [],
    workout.templateId
      ? db.select().from(workoutTemplates).where(eq(workoutTemplates.id, workout.templateId))
      : [],
  ]);
  const [template] = await hydrateTemplates(templateRows);

  const planned: WorkoutExerciseDetail[] = await Promise.all(
    (template?.exercises ?? []).map(async (item) => {
      const previousPerformance = await getPreviousExercisePerformance(
        item.exerciseId,
        workoutId,
        item
      );
      return {
        templateExerciseId: item.id,
        exercise: item.exercise,
        previousPerformance,
        progressionSuggestion: previousPerformance?.progressionSuggestion ?? null,
        targets: {
          targetSets: item.targetSets,
          targetRepMin: item.targetRepMin,
          targetRepMax: item.targetRepMax,
          targetRir: item.targetRir,
          restSeconds: item.restSeconds,
          progressionRule: item.progressionRule,
          weightIncrementLb: item.weightIncrementLb,
          coachingCue: item.coachingCue,
        },
        substitutes: await Promise.all(
          item.substitutes.map(async (exercise) => ({
            exercise,
            previousPerformance: await getPreviousExercisePerformance(exercise.id, workoutId, item),
          }))
        ),
      };
    })
  );

  const plannedIds = new Set(planned.map((p) => p.exercise.id));
  const extraIds = [...new Set(sets.map((s) => s.exerciseId))].filter((id) => !plannedIds.has(id));
  const extraRows = extraIds.length
    ? await db.select().from(exercises).where(inArray(exercises.id, extraIds))
    : [];
  const extras: WorkoutExerciseDetail[] = await Promise.all(
    extraRows
      .sort((a, b) => extraIds.indexOf(a.id) - extraIds.indexOf(b.id))
      .map(async (exercise) => {
        const previousPerformance = await getPreviousExercisePerformance(exercise.id, workoutId);
        return {
          templateExerciseId: null,
          exercise,
          previousPerformance,
          progressionSuggestion: previousPerformance?.progressionSuggestion ?? null,
          targets: null,
          substitutes: [],
        };
      })
  );

  return {
    workout,
    program: programRows[0] ?? null,
    sets,
    exercises: [...planned, ...extras],
    unitSystem: prefs.unitSystem,
  };
}

/**
 * Moves the active program to its next week once a full rotation is done, or marks it
 * completed after the final week. Call exactly once, when a workout is first finished.
 */
export async function advanceProgramAfterWorkout(
  workout: Workout
): Promise<{ weekAdvanced: boolean; programCompleted: boolean }> {
  const active = await getActiveProgramWithTemplates();
  if (
    !active ||
    active.program.id !== workout.programId ||
    workout.programWeek !== active.program.currentWeek ||
    active.completedThisWeek < active.sessionsPerWeek
  ) {
    return { weekAdvanced: false, programCompleted: false };
  }

  const { program } = active;
  const programCompleted = program.currentWeek >= program.durationWeeks;
  await db
    .update(trainingPrograms)
    .set(
      programCompleted
        ? { status: "completed" }
        : { currentWeek: program.currentWeek + 1 }
    )
    .where(eq(trainingPrograms.id, program.id));
  return { weekAdvanced: !programCompleted, programCompleted };
}
