import {
  sqliteTable,
  text,
  integer,
  real,
  uniqueIndex,
  index,
} from "drizzle-orm/sqlite-core";

export const userSettings = sqliteTable("user_settings", {
  id: integer("id").primaryKey().default(1),
  displayName: text("display_name").notNull().default("Athlete"),
  heightCm: real("height_cm").default(178),
  birthDate: text("birth_date"),
  biologicalSex: text("biological_sex").default("male"),
  unitSystem: text("unit_system").notNull().default("imperial"), // 'imperial' | 'metric'
  timezone: text("timezone").notNull().default("America/New_York"),
  webhookTokenHash: text("webhook_token_hash"),
  webhookTokenPreview: text("webhook_token_preview"),
  onboardingCompleted: integer("onboarding_completed", { mode: "boolean" })
    .notNull()
    .default(false),
  updatedAt: text("updated_at").notNull(),
});

export const goalPeriods = sqliteTable("goal_periods", {
  id: text("id").primaryKey(),
  effectiveFrom: text("effective_from").notNull(), // YYYY-MM-DD
  goalType: text("goal_type").notNull().default("recomp"), // 'cut' | 'recomp' | 'lean_bulk' | 'maintain'
  targetCalories: integer("target_calories").notNull().default(2200),
  targetProteinG: integer("target_protein_g").notNull().default(180),
  targetCarbsG: integer("target_carbs_g").notNull().default(210),
  targetFatG: integer("target_fat_g").notNull().default(70),
  targetFiberG: integer("target_fiber_g").notNull().default(30),
  targetWaterMl: integer("target_water_ml").notNull().default(2957), // ~100 fl oz / 3.0 L
  targetWeeklyWeightDeltaKg: real("target_weekly_weight_delta_kg").default(-0.35),
  estimatedTdeeKcal: integer("estimated_tdee_kcal").default(2600),
  notes: text("notes"),
  createdAt: text("created_at").notNull(),
});

export const savedMeals = sqliteTable("saved_meals", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  defaultMealType: text("default_meal_type").notNull().default("lunch"),
  itemsJson: text("items_json").notNull(),
  totalCalories: integer("total_calories").notNull(),
  totalProteinG: real("total_protein_g").notNull(),
  totalCarbsG: real("total_carbs_g").notNull(),
  totalFatG: real("total_fat_g").notNull(),
  totalFiberG: real("total_fiber_g").notNull().default(0),
  useCount: integer("use_count").notNull().default(0),
  lastUsedAt: text("last_used_at"),
  createdAt: text("created_at").notNull(),
});

export const foodLogs = sqliteTable(
  "food_logs",
  {
    id: text("id").primaryKey(),
    loggedAt: text("logged_at").notNull(),
    localDate: text("local_date").notNull(), // YYYY-MM-DD
    mealType: text("meal_type").notNull().default("lunch"), // 'breakfast' | 'lunch' | 'dinner' | 'snack' | 'drink'
    title: text("title").notNull(),
    inputMode: text("input_mode").notNull().default("photo"), // 'photo' | 'label_photo' | 'text' | 'voice' | 'saved_meal'
    imagePath: text("image_path"),
    imagePathsJson: text("image_paths_json"), // JSON string[] when multiple photos attached
    userContextNote: text("user_context_note"),
    totalCalories: integer("total_calories").notNull(),
    totalProteinG: real("total_protein_g").notNull(),
    totalCarbsG: real("total_carbs_g").notNull(),
    totalFatG: real("total_fat_g").notNull(),
    totalFiberG: real("total_fiber_g").notNull().default(0),
    aiConfidence: text("ai_confidence").default("medium"), // 'high' | 'medium' | 'low'
    aiAssumptionsJson: text("ai_assumptions_json"),
    aiModelUsed: text("ai_model_used"),
    userVerified: integer("user_verified", { mode: "boolean" }).notNull().default(true),
    savedMealId: text("saved_meal_id").references(() => savedMeals.id, {
      onDelete: "set null",
    }),
  },
  (table) => [index("idx_food_logs_local_date").on(table.localDate)]
);

export const foodLogItems = sqliteTable(
  "food_log_items",
  {
    id: text("id").primaryKey(),
    foodLogId: text("food_log_id")
      .notNull()
      .references(() => foodLogs.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    portionDescription: text("portion_description").notNull(),
    estimatedGrams: real("estimated_grams").notNull().default(0),
    calories: integer("calories").notNull(),
    proteinG: real("protein_g").notNull(),
    carbsG: real("carbs_g").notNull(),
    fatG: real("fat_g").notNull(),
    fiberG: real("fiber_g").notNull().default(0),
    confidence: text("confidence").default("medium"),
  },
  (table) => [index("idx_food_log_items_food_log_id").on(table.foodLogId)]
);

export const alcoholSettings = sqliteTable("alcohol_settings", {
  id: integer("id").primaryKey().default(1),
  sobrietyStartDate: text("sobriety_start_date").notNull(), // YYYY-MM-DD
  baselineWeeklySpendCents: integer("baseline_weekly_spend_cents").notNull().default(7500),
  baselineDrinksPerWeek: real("baseline_drinks_per_week").notNull().default(10),
  avgCostPerDrinkCents: integer("avg_cost_per_drink_cents").notNull().default(750),
  avgKcalPerDrink: integer("avg_kcal_per_drink").notNull().default(150),
  currency: text("currency").notNull().default("USD"),
  updatedAt: text("updated_at").notNull(),
});

export const alcoholLogs = sqliteTable(
  "alcohol_logs",
  {
    id: text("id").primaryKey(),
    localDate: text("local_date").notNull(), // YYYY-MM-DD
    status: text("status").notNull().default("alcohol_free"), // 'alcohol_free' | 'drank'
    drinkCount: real("drink_count").notNull().default(0),
    spendCents: integer("spend_cents").notNull().default(0),
    calories: integer("calories").notNull().default(0),
    foodLogId: text("food_log_id").references(() => foodLogs.id, {
      onDelete: "set null",
    }),
    notes: text("notes"),
    triggerTag: text("trigger_tag"),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [uniqueIndex("idx_alcohol_logs_local_date").on(table.localDate)]
);

export const savingsMilestones = sqliteTable("savings_milestones", {
  id: text("id").primaryKey(),
  title: text("title").notNull(),
  targetCents: integer("target_cents").notNull(),
  unlockedAt: text("unlocked_at"),
  claimed: integer("claimed", { mode: "boolean" }).notNull().default(false),
  createdAt: text("created_at").notNull(),
});

export const trainingPrograms = sqliteTable("training_programs", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  goalFocus: text("goal_focus").notNull().default("recomp"), // 'recomp' | 'hypertrophy' | 'strength' | 'fat_loss_retention'
  splitType: text("split_type").notNull(),
  daysPerWeek: integer("days_per_week").notNull(),
  durationWeeks: integer("duration_weeks").notNull().default(8),
  currentWeek: integer("current_week").notNull().default(1),
  deloadWeek: integer("deload_week"),
  scheduleMode: text("schedule_mode").notNull().default("rolling"), // 'rolling' | 'fixed_weekdays'
  status: text("status").notNull().default("draft"), // 'draft' | 'active' | 'completed' | 'archived'
  aiIntakeJson: text("ai_intake_json"),
  aiRationale: text("ai_rationale"),
  startedAt: text("started_at"),
  createdAt: text("created_at").notNull(),
});

export const exercises = sqliteTable("exercises", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  primaryMuscle: text("primary_muscle").notNull(),
  secondaryMusclesJson: text("secondary_muscles_json").notNull().default("[]"),
  equipment: text("equipment").notNull().default("barbell"), // 'barbell' | 'dumbbell' | 'cable' | 'machine' | 'bodyweight' | 'other'
  trackingType: text("tracking_type").notNull().default("weight_reps"), // 'weight_reps' | 'bodyweight_reps' | 'duration' | 'distance'
  isCustom: integer("is_custom", { mode: "boolean" }).notNull().default(false),
});

export const workoutTemplates = sqliteTable(
  "workout_templates",
  {
    id: text("id").primaryKey(),
    programId: text("program_id").references(() => trainingPrograms.id, {
      onDelete: "cascade",
    }),
    name: text("name").notNull(),
    dayIndex: integer("day_index").notNull().default(1),
    preferredWeekday: integer("preferred_weekday"),
    estimatedMinutes: integer("estimated_minutes").notNull().default(45),
    description: text("description"),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (table) => [index("idx_workout_templates_program_id").on(table.programId)]
);

export const workoutTemplateExercises = sqliteTable(
  "workout_template_exercises",
  {
    id: text("id").primaryKey(),
    templateId: text("template_id")
      .notNull()
      .references(() => workoutTemplates.id, { onDelete: "cascade" }),
    exerciseId: text("exercise_id")
      .notNull()
      .references(() => exercises.id, { onDelete: "restrict" }),
    sortOrder: integer("sort_order").notNull().default(0),
    targetSets: integer("target_sets").notNull().default(3),
    targetRepMin: integer("target_rep_min").notNull().default(8),
    targetRepMax: integer("target_rep_max").notNull().default(12),
    targetRir: integer("target_rir").default(2),
    restSeconds: integer("rest_seconds").notNull().default(120),
    progressionRule: text("progression_rule").notNull().default("double_progression"),
    weightIncrementLb: real("weight_increment_lb").notNull().default(5),
    coachingCue: text("coaching_cue"),
    substituteExerciseIdsJson: text("substitute_exercise_ids_json").notNull().default("[]"),
  },
  (table) => [index("idx_wte_template_id").on(table.templateId)]
);

export const workouts = sqliteTable(
  "workouts",
  {
    id: text("id").primaryKey(),
    programId: text("program_id").references(() => trainingPrograms.id, {
      onDelete: "set null",
    }),
    programWeek: integer("program_week"),
    templateId: text("template_id").references(() => workoutTemplates.id, {
      onDelete: "set null",
    }),
    name: text("name").notNull(),
    startedAt: text("started_at").notNull(),
    endedAt: text("ended_at"),
    localDate: text("local_date").notNull(),
    totalVolumeKg: real("total_volume_kg").notNull().default(0),
    sessionRpe: real("session_rpe"),
    notes: text("notes"),
    clientMutationId: text("client_mutation_id"),
  },
  (table) => [
    index("idx_workouts_local_date").on(table.localDate),
    uniqueIndex("idx_workouts_client_mutation_id").on(table.clientMutationId),
  ]
);

export const workoutSets = sqliteTable(
  "workout_sets",
  {
    id: text("id").primaryKey(),
    workoutId: text("workout_id")
      .notNull()
      .references(() => workouts.id, { onDelete: "cascade" }),
    exerciseId: text("exercise_id")
      .notNull()
      .references(() => exercises.id, { onDelete: "restrict" }),
    setOrder: integer("set_order").notNull().default(1),
    setType: text("set_type").notNull().default("working"), // 'warmup' | 'working' | 'dropset' | 'failure'
    weightKg: real("weight_kg").notNull().default(0),
    reps: integer("reps").notNull().default(0),
    durationSec: integer("duration_sec"),
    rpe: real("rpe"),
    estimated1rmKg: real("estimated_1rm_kg").default(0),
    isPr: integer("is_pr", { mode: "boolean" }).notNull().default(false),
    completedAt: text("completed_at").notNull(),
  },
  (table) => [
    index("idx_workout_sets_workout_id").on(table.workoutId),
    index("idx_workout_sets_exercise_id").on(table.exerciseId),
  ]
);

export const bodyMeasurements = sqliteTable(
  "body_measurements",
  {
    id: text("id").primaryKey(),
    measuredAt: text("measured_at").notNull(),
    localDate: text("local_date").notNull(),
    source: text("source").notNull().default("manual"), // 'apple_health_shortcut' | 'ai_screenshot' | 'manual'
    weightKg: real("weight_kg").notNull(),
    trendWeightKg: real("trend_weight_kg"),
    bodyFatPct: real("body_fat_pct"),
    leanMassKg: real("lean_mass_kg"),
    muscleMassKg: real("muscle_mass_kg"),
    skeletalMusclePct: real("skeletal_muscle_pct"),
    bmi: real("bmi"),
    visceralFat: real("visceral_fat"),
    waterPct: real("water_pct"),
    boneMassKg: real("bone_mass_kg"),
    bmrKcal: integer("bmr_kcal"),
    metabolicAge: integer("metabolic_age"),
    imagePath: text("image_path"),
    externalId: text("external_id"),
  },
  (table) => [
    index("idx_body_measurements_local_date").on(table.localDate),
    uniqueIndex("idx_body_measurements_external_id").on(table.externalId),
  ]
);

export const dailySummaries = sqliteTable("daily_summaries", {
  localDate: text("local_date").primaryKey(),
  calories: integer("calories").notNull().default(0),
  proteinG: real("protein_g").notNull().default(0),
  carbsG: real("carbs_g").notNull().default(0),
  fatG: real("fat_g").notNull().default(0),
  fiberG: real("fiber_g").notNull().default(0),
  hitCalorieGoal: integer("hit_calorie_goal", { mode: "boolean" }).notNull().default(false),
  hitProteinGoal: integer("hit_protein_goal", { mode: "boolean" }).notNull().default(false),
  waterMl: integer("water_ml").notNull().default(0),
  hitWaterGoal: integer("hit_water_goal", { mode: "boolean" }).notNull().default(false),
  isSick: integer("is_sick", { mode: "boolean" }).notNull().default(false),
  alcoholFree: integer("alcohol_free", { mode: "boolean" }).notNull().default(true),
  netMoneySavedCents: integer("net_money_saved_cents").notNull().default(0),
  emptyKcalAvoided: integer("empty_kcal_avoided").notNull().default(0),
  workoutCompleted: integer("workout_completed", { mode: "boolean" }).notNull().default(false),
  workoutVolumeKg: real("workout_volume_kg").notNull().default(0),
  weightKg: real("weight_kg"),
  trendWeightKg: real("trend_weight_kg"),
  updatedAt: text("updated_at").notNull(),
});

export const waterLogs = sqliteTable(
  "water_logs",
  {
    id: text("id").primaryKey(),
    localDate: text("local_date").notNull(), // YYYY-MM-DD
    loggedAt: text("logged_at").notNull(),
    amountMl: integer("amount_ml").notNull(),
    drinkType: text("drink_type").notNull().default("water"), // 'water' | 'electrolytes' | 'coffee' | 'tea' | 'other'
    note: text("note"),
  },
  (table) => [index("idx_water_logs_local_date").on(table.localDate)]
);

export const supplements = sqliteTable("supplements", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  dosage: text("dosage"),
  timing: text("timing").notNull().default("anytime"), // 'morning' | 'workout' | 'evening' | 'anytime'
  sortOrder: integer("sort_order").notNull().default(0),
  active: integer("active", { mode: "boolean" }).notNull().default(true),
  createdAt: text("created_at").notNull(),
});

export const supplementLogs = sqliteTable(
  "supplement_logs",
  {
    id: text("id").primaryKey(),
    supplementId: text("supplement_id")
      .notNull()
      .references(() => supplements.id, { onDelete: "cascade" }),
    localDate: text("local_date").notNull(), // YYYY-MM-DD
    takenAt: text("taken_at").notNull(),
  },
  (table) => [
    uniqueIndex("idx_supplement_logs_unique").on(table.supplementId, table.localDate),
    index("idx_supplement_logs_local_date").on(table.localDate),
  ]
);

export const dayStatus = sqliteTable("day_status", {
  localDate: text("local_date").primaryKey(), // YYYY-MM-DD
  isSick: integer("is_sick", { mode: "boolean" }).notNull().default(false),
  note: text("note"),
  updatedAt: text("updated_at").notNull(),
});

export const aiJobs = sqliteTable("ai_jobs", {
  id: text("id").primaryKey(),
  status: text("status").notNull().default("pending"), // 'pending' | 'done' | 'error'
  resultJson: text("result_json"),
  errorMessage: text("error_message"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const mealAnalysisJobs = sqliteTable("meal_analysis_jobs", {
  id: text("id").primaryKey(),
  status: text("status").notNull().default("pending"), // 'pending' | 'done' | 'error'
  resultJson: text("result_json"),
  errorMessage: text("error_message"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const aiCoachMessages = sqliteTable(
  "ai_coach_messages",
  {
    id: text("id").primaryKey(),
    threadId: text("thread_id").notNull().default("default"),
    role: text("role").notNull(), // 'user' | 'assistant'
    content: text("content").notNull(),
    contextSnapshotJson: text("context_snapshot_json"),
    tokensUsed: integer("tokens_used"),
    createdAt: text("created_at").notNull(),
  },
  (table) => [index("idx_ai_coach_messages_thread_id").on(table.threadId)]
);

export type UserSettings = typeof userSettings.$inferSelect;
export type GoalPeriod = typeof goalPeriods.$inferSelect;
export type FoodLog = typeof foodLogs.$inferSelect;
export type FoodLogItem = typeof foodLogItems.$inferSelect;
export type SavedMeal = typeof savedMeals.$inferSelect;
export type AlcoholSettings = typeof alcoholSettings.$inferSelect;
export type AlcoholLog = typeof alcoholLogs.$inferSelect;
export type SavingsMilestone = typeof savingsMilestones.$inferSelect;
export type TrainingProgram = typeof trainingPrograms.$inferSelect;
export type Exercise = typeof exercises.$inferSelect;
export type WorkoutTemplate = typeof workoutTemplates.$inferSelect;
export type WorkoutTemplateExercise = typeof workoutTemplateExercises.$inferSelect;
export type Workout = typeof workouts.$inferSelect;
export type WorkoutSet = typeof workoutSets.$inferSelect;
export type BodyMeasurement = typeof bodyMeasurements.$inferSelect;
export type WaterLog = typeof waterLogs.$inferSelect;
export type Supplement = typeof supplements.$inferSelect;
export type SupplementLog = typeof supplementLogs.$inferSelect;
export type DailySummary = typeof dailySummaries.$inferSelect;
export type DayStatus = typeof dayStatus.$inferSelect;
export type AiJob = typeof aiJobs.$inferSelect;
export type MealAnalysisJob = typeof mealAnalysisJobs.$inferSelect;
export type AiCoachMessage = typeof aiCoachMessages.$inferSelect;
