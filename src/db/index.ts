import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import * as schema from "./schema";
import { BUILTIN_EXERCISES } from "./seed-exercises";

const DATABASE_PATH = process.env.DATABASE_PATH || "./data/swole-goal.db";
const UPLOADS_DIR = process.env.UPLOADS_DIR || "./data/uploads";

function ensureDirectories() {
  const dbDir = path.dirname(path.resolve(DATABASE_PATH));
  fs.mkdirSync(dbDir, { recursive: true });
  fs.mkdirSync(path.resolve(UPLOADS_DIR, "meals"), { recursive: true });
  fs.mkdirSync(path.resolve(UPLOADS_DIR, "scales"), { recursive: true });
  fs.mkdirSync(path.resolve(dbDir, "backups"), { recursive: true });
}

function bootstrapSchema(sqlite: Database.Database) {
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = ON");
  sqlite.pragma("busy_timeout = 5000");

  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS user_settings (
      id INTEGER PRIMARY KEY DEFAULT 1,
      display_name TEXT NOT NULL DEFAULT 'Athlete',
      height_cm REAL DEFAULT 178,
      birth_date TEXT,
      biological_sex TEXT DEFAULT 'male',
      unit_system TEXT NOT NULL DEFAULT 'imperial',
      timezone TEXT NOT NULL DEFAULT 'America/New_York',
      webhook_token_hash TEXT,
      webhook_token_preview TEXT,
      onboarding_completed INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS goal_periods (
      id TEXT PRIMARY KEY,
      effective_from TEXT NOT NULL,
      goal_type TEXT NOT NULL DEFAULT 'recomp',
      target_calories INTEGER NOT NULL DEFAULT 2200,
      target_protein_g INTEGER NOT NULL DEFAULT 180,
      target_carbs_g INTEGER NOT NULL DEFAULT 210,
      target_fat_g INTEGER NOT NULL DEFAULT 70,
      target_fiber_g INTEGER NOT NULL DEFAULT 30,
      target_water_ml INTEGER NOT NULL DEFAULT 2957,
      target_weekly_weight_delta_kg REAL DEFAULT -0.35,
      estimated_tdee_kcal INTEGER DEFAULT 2600,
      notes TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS saved_meals (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      default_meal_type TEXT NOT NULL DEFAULT 'lunch',
      items_json TEXT NOT NULL,
      total_calories INTEGER NOT NULL,
      total_protein_g REAL NOT NULL,
      total_carbs_g REAL NOT NULL,
      total_fat_g REAL NOT NULL,
      total_fiber_g REAL NOT NULL DEFAULT 0,
      use_count INTEGER NOT NULL DEFAULT 0,
      last_used_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS food_logs (
      id TEXT PRIMARY KEY,
      logged_at TEXT NOT NULL,
      local_date TEXT NOT NULL,
      meal_type TEXT NOT NULL DEFAULT 'lunch',
      title TEXT NOT NULL,
      input_mode TEXT NOT NULL DEFAULT 'photo',
      image_path TEXT,
      image_paths_json TEXT,
      user_context_note TEXT,
      total_calories INTEGER NOT NULL,
      total_protein_g REAL NOT NULL,
      total_carbs_g REAL NOT NULL,
      total_fat_g REAL NOT NULL,
      total_fiber_g REAL NOT NULL DEFAULT 0,
      ai_confidence TEXT DEFAULT 'medium',
      ai_assumptions_json TEXT,
      ai_model_used TEXT,
      user_verified INTEGER NOT NULL DEFAULT 1,
      saved_meal_id TEXT REFERENCES saved_meals(id) ON DELETE SET NULL
    );
    CREATE INDEX IF NOT EXISTS idx_food_logs_local_date ON food_logs(local_date);

    CREATE TABLE IF NOT EXISTS food_log_items (
      id TEXT PRIMARY KEY,
      food_log_id TEXT NOT NULL REFERENCES food_logs(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      portion_description TEXT NOT NULL,
      estimated_grams REAL NOT NULL DEFAULT 0,
      calories INTEGER NOT NULL,
      protein_g REAL NOT NULL,
      carbs_g REAL NOT NULL,
      fat_g REAL NOT NULL,
      fiber_g REAL NOT NULL DEFAULT 0,
      confidence TEXT DEFAULT 'medium'
    );
    CREATE INDEX IF NOT EXISTS idx_food_log_items_food_log_id ON food_log_items(food_log_id);

    CREATE TABLE IF NOT EXISTS alcohol_settings (
      id INTEGER PRIMARY KEY DEFAULT 1,
      sobriety_start_date TEXT NOT NULL,
      baseline_weekly_spend_cents INTEGER NOT NULL DEFAULT 7500,
      baseline_drinks_per_week REAL NOT NULL DEFAULT 10,
      avg_cost_per_drink_cents INTEGER NOT NULL DEFAULT 750,
      avg_kcal_per_drink INTEGER NOT NULL DEFAULT 150,
      currency TEXT NOT NULL DEFAULT 'USD',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS alcohol_logs (
      id TEXT PRIMARY KEY,
      local_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'alcohol_free',
      drink_count REAL NOT NULL DEFAULT 0,
      spend_cents INTEGER NOT NULL DEFAULT 0,
      calories INTEGER NOT NULL DEFAULT 0,
      food_log_id TEXT REFERENCES food_logs(id) ON DELETE SET NULL,
      notes TEXT,
      trigger_tag TEXT,
      updated_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_alcohol_logs_local_date ON alcohol_logs(local_date);

    CREATE TABLE IF NOT EXISTS savings_milestones (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      target_cents INTEGER NOT NULL,
      unlocked_at TEXT,
      claimed INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS training_programs (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      goal_focus TEXT NOT NULL DEFAULT 'recomp',
      split_type TEXT NOT NULL,
      days_per_week INTEGER NOT NULL,
      duration_weeks INTEGER NOT NULL DEFAULT 8,
      current_week INTEGER NOT NULL DEFAULT 1,
      deload_week INTEGER,
      schedule_mode TEXT NOT NULL DEFAULT 'rolling',
      status TEXT NOT NULL DEFAULT 'draft',
      ai_intake_json TEXT,
      ai_rationale TEXT,
      started_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS exercises (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      primary_muscle TEXT NOT NULL,
      secondary_muscles_json TEXT NOT NULL DEFAULT '[]',
      equipment TEXT NOT NULL DEFAULT 'barbell',
      tracking_type TEXT NOT NULL DEFAULT 'weight_reps',
      is_custom INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS workout_templates (
      id TEXT PRIMARY KEY,
      program_id TEXT REFERENCES training_programs(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      day_index INTEGER NOT NULL DEFAULT 1,
      preferred_weekday INTEGER,
      estimated_minutes INTEGER NOT NULL DEFAULT 45,
      description TEXT,
      sort_order INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_workout_templates_program_id ON workout_templates(program_id);

    CREATE TABLE IF NOT EXISTS workout_template_exercises (
      id TEXT PRIMARY KEY,
      template_id TEXT NOT NULL REFERENCES workout_templates(id) ON DELETE CASCADE,
      exercise_id TEXT NOT NULL REFERENCES exercises(id) ON DELETE RESTRICT,
      sort_order INTEGER NOT NULL DEFAULT 0,
      target_sets INTEGER NOT NULL DEFAULT 3,
      target_rep_min INTEGER NOT NULL DEFAULT 8,
      target_rep_max INTEGER NOT NULL DEFAULT 12,
      target_rir INTEGER DEFAULT 2,
      rest_seconds INTEGER NOT NULL DEFAULT 120,
      progression_rule TEXT NOT NULL DEFAULT 'double_progression',
      weight_increment_lb REAL NOT NULL DEFAULT 5,
      coaching_cue TEXT,
      substitute_exercise_ids_json TEXT NOT NULL DEFAULT '[]'
    );
    CREATE INDEX IF NOT EXISTS idx_wte_template_id ON workout_template_exercises(template_id);

    CREATE TABLE IF NOT EXISTS workouts (
      id TEXT PRIMARY KEY,
      program_id TEXT REFERENCES training_programs(id) ON DELETE SET NULL,
      program_week INTEGER,
      template_id TEXT REFERENCES workout_templates(id) ON DELETE SET NULL,
      name TEXT NOT NULL,
      started_at TEXT NOT NULL,
      ended_at TEXT,
      local_date TEXT NOT NULL,
      total_volume_kg REAL NOT NULL DEFAULT 0,
      session_rpe REAL,
      notes TEXT,
      client_mutation_id TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_workouts_local_date ON workouts(local_date);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_workouts_client_mutation_id ON workouts(client_mutation_id);

    CREATE TABLE IF NOT EXISTS workout_sets (
      id TEXT PRIMARY KEY,
      workout_id TEXT NOT NULL REFERENCES workouts(id) ON DELETE CASCADE,
      exercise_id TEXT NOT NULL REFERENCES exercises(id) ON DELETE RESTRICT,
      set_order INTEGER NOT NULL DEFAULT 1,
      set_type TEXT NOT NULL DEFAULT 'working',
      weight_kg REAL NOT NULL DEFAULT 0,
      reps INTEGER NOT NULL DEFAULT 0,
      duration_sec INTEGER,
      rpe REAL,
      estimated_1rm_kg REAL DEFAULT 0,
      is_pr INTEGER NOT NULL DEFAULT 0,
      completed_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_workout_sets_workout_id ON workout_sets(workout_id);
    CREATE INDEX IF NOT EXISTS idx_workout_sets_exercise_id ON workout_sets(exercise_id);

    CREATE TABLE IF NOT EXISTS body_measurements (
      id TEXT PRIMARY KEY,
      measured_at TEXT NOT NULL,
      local_date TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT 'manual',
      weight_kg REAL NOT NULL,
      trend_weight_kg REAL,
      body_fat_pct REAL,
      lean_mass_kg REAL,
      muscle_mass_kg REAL,
      skeletal_muscle_pct REAL,
      bmi REAL,
      visceral_fat REAL,
      water_pct REAL,
      bone_mass_kg REAL,
      bmr_kcal INTEGER,
      metabolic_age INTEGER,
      image_path TEXT,
      external_id TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_body_measurements_local_date ON body_measurements(local_date);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_body_measurements_external_id ON body_measurements(external_id);

    CREATE TABLE IF NOT EXISTS daily_summaries (
      local_date TEXT PRIMARY KEY,
      calories INTEGER NOT NULL DEFAULT 0,
      protein_g REAL NOT NULL DEFAULT 0,
      carbs_g REAL NOT NULL DEFAULT 0,
      fat_g REAL NOT NULL DEFAULT 0,
      fiber_g REAL NOT NULL DEFAULT 0,
      hit_calorie_goal INTEGER NOT NULL DEFAULT 0,
      hit_protein_goal INTEGER NOT NULL DEFAULT 0,
      water_ml INTEGER NOT NULL DEFAULT 0,
      hit_water_goal INTEGER NOT NULL DEFAULT 0,
      is_sick INTEGER NOT NULL DEFAULT 0,
      alcohol_free INTEGER NOT NULL DEFAULT 1,
      net_money_saved_cents INTEGER NOT NULL DEFAULT 0,
      empty_kcal_avoided INTEGER NOT NULL DEFAULT 0,
      workout_completed INTEGER NOT NULL DEFAULT 0,
      workout_volume_kg REAL NOT NULL DEFAULT 0,
      weight_kg REAL,
      trend_weight_kg REAL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS water_logs (
      id TEXT PRIMARY KEY,
      local_date TEXT NOT NULL,
      logged_at TEXT NOT NULL,
      amount_ml INTEGER NOT NULL,
      drink_type TEXT NOT NULL DEFAULT 'water',
      note TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_water_logs_local_date ON water_logs(local_date);

    CREATE TABLE IF NOT EXISTS supplements (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      dosage TEXT,
      timing TEXT NOT NULL DEFAULT 'anytime',
      sort_order INTEGER NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS supplement_logs (
      id TEXT PRIMARY KEY,
      supplement_id TEXT NOT NULL REFERENCES supplements(id) ON DELETE CASCADE,
      local_date TEXT NOT NULL,
      taken_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_supplement_logs_unique ON supplement_logs(supplement_id, local_date);
    CREATE INDEX IF NOT EXISTS idx_supplement_logs_local_date ON supplement_logs(local_date);

    CREATE TABLE IF NOT EXISTS day_status (
      local_date TEXT PRIMARY KEY,
      is_sick INTEGER NOT NULL DEFAULT 0,
      note TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ai_jobs (
      id TEXT PRIMARY KEY,
      status TEXT NOT NULL DEFAULT 'pending',
      result_json TEXT,
      error_message TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS meal_analysis_jobs (
      id TEXT PRIMARY KEY,
      status TEXT NOT NULL DEFAULT 'pending',
      result_json TEXT,
      error_message TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ai_coach_messages (
      id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL DEFAULT 'default',
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      context_snapshot_json TEXT,
      tokens_used INTEGER,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_ai_coach_messages_thread_id ON ai_coach_messages(thread_id);
  `);

  const now = new Date().toISOString();

  // Safe idempotent column migrations for existing databases.
  const ensureColumn = (table: string, column: string, definition: string) => {
    const cols = sqlite.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
    if (!cols.some((c) => c.name === column)) {
      sqlite.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition};`);
    }
  };
  ensureColumn("goal_periods", "target_water_ml", "INTEGER NOT NULL DEFAULT 2957");
  ensureColumn("daily_summaries", "water_ml", "INTEGER NOT NULL DEFAULT 0");
  ensureColumn("daily_summaries", "hit_water_goal", "INTEGER NOT NULL DEFAULT 0");
  ensureColumn("daily_summaries", "is_sick", "INTEGER NOT NULL DEFAULT 0");
  ensureColumn("food_logs", "image_paths_json", "TEXT");

  // Safely ensure at most one active (ended_at IS NULL) workout exists before adding the partial unique index.
  try {
    const openWorkouts = sqlite
      .prepare(`SELECT id, started_at FROM workouts WHERE ended_at IS NULL ORDER BY started_at DESC, id DESC`)
      .all() as { id: string; started_at: string }[];
    if (openWorkouts.length > 1) {
      const cleanupTx = sqlite.transaction(() => {
        for (const stale of openWorkouts.slice(1)) {
          const lastSet = sqlite
            .prepare(`SELECT MAX(completed_at) as last_at, COUNT(*) as cnt FROM workout_sets WHERE workout_id = ?`)
            .get(stale.id) as { last_at: string | null; cnt: number };
          if (lastSet.cnt > 0) {
            sqlite
              .prepare(`UPDATE workouts SET ended_at = ? WHERE id = ?`)
              .run(lastSet.last_at ?? stale.started_at, stale.id);
          } else {
            sqlite.prepare(`DELETE FROM workouts WHERE id = ?`).run(stale.id);
          }
        }
      });
      cleanupTx();
    }
    sqlite.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_workouts_single_active
        ON workouts(COALESCE(ended_at, '__active__')) WHERE ended_at IS NULL;
    `);
  } catch (err) {
    console.error("[db] Failed to ensure idx_workouts_single_active:", err);
  }
  const tz = process.env.DEFAULT_TIMEZONE || "America/New_York";
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());

  // Ensure singleton user_settings exists
  sqlite
    .prepare(
      `INSERT OR IGNORE INTO user_settings (id, display_name, unit_system, timezone, updated_at)
       VALUES (1, 'Athlete', 'imperial', ?, ?)`
    )
    .run(tz, now);

  // Ensure initial goal_period exists
  const goalCount = sqlite.prepare(`SELECT COUNT(*) as c FROM goal_periods`).get() as {
    c: number;
  };
  if (goalCount.c === 0) {
    sqlite
      .prepare(
        `INSERT INTO goal_periods (id, effective_from, goal_type, target_calories, target_protein_g, target_carbs_g, target_fat_g, target_fiber_g, target_weekly_weight_delta_kg, estimated_tdee_kcal, notes, created_at)
         VALUES ('goal-default', ?, 'recomp', 2200, 180, 210, 70, 30, -0.35, NULL, 'Initial targets', ?)`
      )
      .run(today, now);
  }

  // Seed built-in exercise library
  const insertExercise = sqlite.prepare(
    `INSERT OR IGNORE INTO exercises (id, name, primary_muscle, secondary_muscles_json, equipment, tracking_type, is_custom)
     VALUES (?, ?, ?, ?, ?, ?, 0)`
  );
  const seedExercisesTx = sqlite.transaction(() => {
    for (const ex of BUILTIN_EXERCISES) {
      insertExercise.run(
        ex.id,
        ex.name,
        ex.primaryMuscle,
        JSON.stringify(ex.secondaryMuscles),
        ex.equipment,
        ex.trackingType
      );
    }
  });
  seedExercisesTx();
}

const globalForDb = globalThis as unknown as {
  __swoleSqlite?: Database.Database;
  __swoleDb?: ReturnType<typeof drizzle<typeof schema>>;
};

export function getSqlite(): Database.Database {
  if (!globalForDb.__swoleSqlite) {
    ensureDirectories();
    const sqlite = new Database(path.resolve(DATABASE_PATH));
    bootstrapSchema(sqlite);
    globalForDb.__swoleSqlite = sqlite;
  }
  return globalForDb.__swoleSqlite;
}

export function getDb() {
  if (!globalForDb.__swoleDb) {
    globalForDb.__swoleDb = drizzle(getSqlite(), { schema });
  }
  return globalForDb.__swoleDb;
}

export const db = new Proxy({} as ReturnType<typeof drizzle<typeof schema>>, {
  get(_target, prop, receiver) {
    const instance = getDb();
    const value = Reflect.get(instance, prop, receiver);
    return typeof value === "function" ? value.bind(instance) : value;
  },
});

export function getUploadsDir(): string {
  ensureDirectories();
  return path.resolve(UPLOADS_DIR);
}
