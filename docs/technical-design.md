# Swole Goal — Technical Design Document

**Version:** 1.2  
**Status:** Architecture & Scope Locked  
**Target Audience:** Personal use (single-user, local-hosted over Tailscale)

### Confirmed Decisions
- **Client:** Responsive Installable **PWA** supporting both **iOS mobile** (gym & quick photo capture) and **desktop web** (analytics, planning, and coaching).
- **Phone Ecosystem:** **iOS** (Safari Add-to-Home-Screen PWA + Apple Health + iOS Shortcuts automation).
- **Smart Scale:** **GE Smart Scale** via the **Fit Profile** iOS app (primary sync via Apple Health -> iOS Shortcut webhook; secondary full-metric capture via AI screenshot parser).
- **AI Model:** **Google Gemini** (`gemini-2.5-flash` for fast multimodal photo/screenshot parsing & quick edits; `gemini-2.5-pro` for AI lifting plan design, weekly adaptive TDEE check-ins, and deep coaching) via Vercel AI SDK (`@ai-sdk/google`).
- **Hosting & Access:** **Self-hosted locally** (Docker Compose / local Node + SQLite WAL + local disk image storage) accessed privately over **Tailscale (`tailscale serve`)** with automatic HTTPS.

---

## 1. Overview & Product Vision

**Swole Goal** is a personal, AI-assisted fitness application designed to make getting in shape sustainable by removing the friction from daily tracking. Most fitness apps fail because manual food entry, fragmented workout logs, and disconnected smart-scale data feel like a second job. Swole Goal unifies nutrition, sobriety savings, resistance training, and body composition into one cohesive, low-friction, private application running on your own hardware.

### Core Goals
1. **Effortless Nutrition Tracking:** Snap a photo of a meal (or nutrition label) on your iPhone—or drop an image/text on desktop—get an instant calorie and macro breakdown from AI, and refine it via quick natural-language edits.
2. **Alcohol-Free Savings & Health Motivation:** Track alcohol-free streaks, visualize cumulative **money saved** and **empty calories avoided**, and connect sobriety directly to body composition and gym performance.
3. **Macro & Goal Adherence:** Real-time visibility into daily calorie and protein/carb/fat targets, with smart suggestions on how to close remaining macro gaps.
4. **AI-Designed Weightlifting Plans & Gym Tracking:** Let Gemini configure a personalized multi-week lifting program tailored to your schedule, equipment, goals, and any injuries—then track adherence week by week with 1-tap "Next Up" workouts, progressive overload cues, rest timer, and automatic PR tracking.
5. **GE Body Composition Scale Integration:** Automatically ingest weight, body fat %, lean/muscle mass, and bone/water metrics from your **GE scale (Fit Profile -> Apple Health)** via an iOS Shortcut over Tailscale, with a 1-tap AI screenshot parser for extra BIA metrics (visceral fat, metabolic age, BMR).
6. **Proactive AI Coaching:** An AI assistant grounded in *your actual local logs* that answers questions, suggests meals to hit protein, and runs weekly adaptive calorie/macro check-ins.

### Design Principles
- **Under-10-Second Capture:** Logging a meal, set, weigh-in, or daily check-in should take seconds on iPhone.
- **AI Assists, User Confirms:** AI drafts structured entries with explicit assumptions and confidence levels; you confirm in one tap or tweak naturally.
- **Trend Over Noise:** Emphasize rolling averages (trend weight, weekly protein average, volume progression) over single-day fluctuations.
- **Local-First Privacy:** Every meal photo, weigh-in, and workout stays on your own machine—accessible only over your private Tailscale tailnet. Only the specific image/prompt needed for an AI call is sent to the configured LLM provider.

---

## 2. Feature Specification

### 2.1 AI Photo Calorie & Macro Logging
- **Capture Modes:**
  - **Meal Photo (iOS Camera / Desktop Drag-and-Drop):** Snap or pick a photo with an optional short caption (e.g., *"homemade, cooked in 1 tbsp olive oil, half cup rice"*).
  - **Nutrition Label Photo:** Snap a food label for exact per-serving extraction.
  - **Text / Voice Quick-Log:** Type or use iOS dictation (*"2 scoops whey isolate, 1 medium banana, 8 oz skim milk"*).
  - **1-Tap Repeat ("My Meals"):** Save frequent meals as reusable templates to log instantly with zero AI latency or API cost.
- **AI Analysis Output:**
  - Breaks the meal into individual detected items with estimated portion sizes (grams/household units), calories, protein, carbs, fat, and fiber.
  - Flags low-confidence items and displays key assumptions (e.g., *"Assumed grilled chicken breast ~6 oz; dressing ~2 tbsp"*).
  - Asks at most **one** high-leverage clarifying question when hidden calories matter (oils, sauces, milk type).
- **Conversational Refinement:**
  - Instead of editing 6 numeric inputs, reply *"It was chicken thigh, and I only ate half the rice"*—the AI recalculates and updates the structured entry.
- **Macro Dashboard:**
  - Remaining calories and Protein / Carbs / Fat progress bars/rings, with protein-first visual emphasis.

### 2.2 Alcohol-Free Money & Calorie Savings Tracker
- **Baseline Configuration:**
  - Configure typical prior drinking habits: average drinks/week (or weekly spend), average cost per drink (home vs. bar), average calories per drink (default ~150 kcal), and sobriety start date.
  - Optional **Reward Milestones** (e.g., *"Save $150 -> Lifting shoes"*, *"Save $500 -> Weekend trip"*).
- **Daily Tracking (Low-Friction Default):**
  - Passive/opt-out streak model with an optional evening check-in (*"Alcohol-free today?"* -> Yes / Log Drinks).
  - If drinks are logged, enter count, type (or snap a photo to also log its calories), approximate spend, and optional context/trigger note.
- **Dashboard Metrics:**
  - Current & longest alcohol-free streak (days).
  - **Total Money Saved ($)** (live counter, monthly breakdown, and milestone progress bar).
  - **Empty Calories Avoided** (shown in kcal and equivalent lbs of body fat avoided, `3,500 kcal ≈ 1 lb`).
  - **Impact Correlation:** Compare average weight trend, protein adherence, and lifting volume on alcohol-free weeks vs. drinking weeks.

### 2.3 AI-Configured Weightlifting Plans & Progressive Overload Tracker
- **AI Lifting Plan Generator & Editor:**
  - **Guided Setup or Freeform Prompt:** Tell Gemini your goal focus (fat loss/muscle retention, hypertrophy, strength, recomposition), days/week (e.g., 3–6), session length (e.g., 45 or 60 min), available equipment (commercial gym, home rack/dumbbells, cables/machines), experience level, target focus areas, and any joint/injury constraints.
  - **Structured Mesocycle Output:** Gemini generates a complete multi-week program (e.g., 8–12 weeks with an optional deload week), creating linked workout templates (e.g., *Upper A / Lower A / Upper B / Lower B*) mapped directly to the exercise library—complete with target sets, rep ranges, rest durations, target RIR/RPE, progression rule (e.g., double progression), coaching cues, and 1-tap gym-busy swap alternatives.
  - **Conversational Tweaking:** Refine the generated or active plan anytime via natural language (*"Swap barbell rows for chest-supported rows, shorten Thursday to 40 minutes, and add more side-delt work"*)—Gemini updates the program cleanly without altering past logged workouts.
- **Active Program Tracking:**
  - Tracks active program progress (`Week 3 of 8`, `2 / 4 workouts completed this week`), automatically surfaces **"Up Next"** on the Today dashboard and Lift tab, and supports flexible scheduling (rolling rotation or fixed weekdays so missing a day never breaks the plan).
  - End-of-block AI review analyzes strength progression, adherence, and body-comp changes to propose the next training block.
- **Active Workout Mode (iOS Gym-Optimized):**
  - Large touch targets, dark mode friendly, sticky rest timer, minimal typing.
  - Displays **Previous Performance** inline next to each set (`Last: 185 lb × 8`) and an automatic **Progressive Overload Target** driven by the plan's progression rule (`Goal: 185 × 9` or `Add 5 lb -> 190 × 8` once you hit the top of the rep range).
  - 1-tap **Substitute Exercise** button (pre-populated with AI-suggested equivalents when equipment is taken at the gym).
  - Supports set tags: `Warmup`, `Working`, `Drop Set`, `Failure`, plus optional RPE (1–10) or RIR.
  - **Offline-Resilient Logging:** Active sets persist immediately to IndexedDB on the iPhone and sync to the local server over Tailscale automatically if gym Wi-Fi/cellular drops mid-session.
  - **Natural Language / Dictation Quick-Entry:** Dictate *"Incline DB press 65s for 10, 10, 8"* and let Gemini populate structured sets.
- **Progress Analytics:**
  - Automatic **Estimated 1RM (e1RM)** via Epley formula: $\text{e1RM} = w \times (1 + r / 30)$.
  - Automatic **PR Detection** (weight PR, rep PR at weight, e1RM PR, volume PR).
  - Weekly working sets per muscle group vs. program targets (tracking effective hypertrophy volume, e.g., 10–20 sets/muscle/week).

### 2.4 GE Smart Scale Body Composition Integration
GE smart body composition scales (Fit Plus / Fit Prime) sync via Bluetooth to the **Fit Profile** iOS app, which writes core metrics (Weight, Body Fat %, BMI, Lean Body Mass / Muscle Mass, Bone Mass, Water %) to **Apple Health**. Because some GE-specific BIA readings (e.g., Visceral Fat, Metabolic Age, BMR) may not have standard Apple Health categories or may be skipped depending on model/permissions, Swole Goal uses a **two-path iOS integration**:

1. **Primary Path (Zero-Tap Automation): GE Scale -> Fit Profile -> Apple Health -> iOS Shortcut -> Tailscale**
   - Enable Apple Health write permissions inside **Fit Profile** (`Profile -> Settings -> Apple Health -> Allow All`).
   - Configure an **iOS Shortcuts Personal Automation** triggered **"When Fit Profile is Closed"** (plus a fallback daily 9:00 AM trigger):
     1. Reads the most recent Apple Health samples (Weight, Body Fat %, Lean Body Mass, BMI).
     2. Sends an HTTPS `POST` over Tailscale to `https://<host>.<tailnet>.ts.net/api/webhooks/health-sync` with your personal Bearer token.
   - Because the endpoint deduplicates by timestamp window, weighing in with Fit Profile open and swiping the app closed syncs your weigh-in to Swole Goal automatically with zero extra taps.
2. **Enrichment / Fallback Path: Fit Profile Screenshot -> AI Vision Parser**
   - Snap a screenshot of the Fit Profile measurement summary screen and upload it (or send via iOS Share Sheet).
   - Vision AI extracts **every** metric displayed by Fit Profile (Weight, Body Fat %, Skeletal Muscle %, Muscle Mass, Water %, Bone Mass, Visceral Fat, BMR, Metabolic Age) and merges them into that day's `body_measurements` record.

- **Trend Weight Smoothing:** Computes an Exponentially Weighted Moving Average (EWMA) alongside raw scale readings to filter out daily sodium/carb/water fluctuations.

### 2.5 AI Fitness Coach & Weekly Adaptive Check-In
- **Context-Aware Chat (Mobile & Desktop):** Grounded in compact summaries of your last 14–30 days (macro adherence, trend weight, GE scale body-comp delta, recent workouts, alcohol-free streak):
  - *"I have 520 calories and 55g of protein left tonight — what should I make?"*
  - *"My bench stalled for 2 weeks; what should I adjust?"*
  - *"Am I losing fat while preserving muscle based on my scale trends?"*
- **Weekly Adaptive Check-In (Expenditure Engine):**
  - Computes rolling TDEE from logged calorie intake and EWMA trend weight changes.
  - Suggests gentle weekly calorie/macro adjustments (±100–150 kcal max) with 1-tap approval.

---

## 3. System Architecture & Local Tailscale Deployment

### System Architecture Diagram

```mermaid
flowchart TD
    subgraph Devices["User Devices (Over Private Tailscale Tailnet)"]
        iPhone["iPhone (iOS Safari PWA)\nCamera, Gym Mode, Offline Queue"]
        Shortcut["iOS Shortcuts Automation\nFit Profile -> Apple Health -> Webhook"]
        Desktop["Desktop Browser (PWA / Web)\nAnalytics, Routine Builder, AI Coach"]
    end

    subgraph Tailscale["Tailscale Layer (Zero-Trust + Automatic HTTPS)"]
        TS["tailscale serve\nhttps://swole.<tailnet>.ts.net\nTLS Cert + Tailscale Identity Headers"]
    end

    subgraph LocalHost["Local Host Machine (Docker Compose / Node)"]
        App["Next.js App Router (Frontend + API)\n127.0.0.1:3000"]
        MealSvc["Nutrition & Vision Service"]
        WorkoutSvc["Workout & PR Engine"]
        BodySvc["Body Comp & TDEE Engine"]
        SobrietySvc["Alcohol Savings Engine"]
        CoachSvc["AI Coach Context Assembler"]
        SQLite[("SQLite DB (WAL Mode)\n./data/swole-goal.db")]
        Disk[("Local Media Storage\n./data/uploads/")]
    end

    subgraph ExternalAI["Google Gemini API (via Vercel AI SDK)"]
        Flash["Gemini 2.5 Flash\nMeal Photos, Labels, Fit Profile OCR, Edits"]
        Pro["Gemini 2.5 Pro\nLifting Plan Design, Coach, Adaptive TDEE"]
    end

    iPhone -->|HTTPS via Tailnet| TS
    Shortcut -->|HTTPS + Bearer Token| TS
    Desktop -->|HTTPS via Tailnet| TS
    TS -->|Reverse Proxy + Identity Header| App

    App --> MealSvc
    App --> WorkoutSvc
    App --> BodySvc
    App --> SobrietySvc
    App --> CoachSvc

    MealSvc --> SQLite
    MealSvc --> Disk
    WorkoutSvc --> SQLite
    BodySvc --> SQLite
    BodySvc --> Disk
    SobrietySvc --> SQLite
    CoachSvc --> SQLite

    MealSvc -->|Compressed Photo + Schema| Flash
    BodySvc -->|Scale Screenshot + Schema| Flash
    WorkoutSvc -->|Plan Intake & Tweaks| Pro
    CoachSvc -->|Compact JSON Context| Pro
```

### Why Tailscale Serve + Local Hosting Works So Well Here
1. **Trusted HTTPS for iOS PWA (Zero Port Forwarding):** iOS Safari *requires* valid HTTPS to install a PWA, register a Service Worker, use offline caching, and access the camera smoothly. Running `tailscale serve --bg http://127.0.0.1:3000` automatically provisions a trusted Let's Encrypt certificate on `https://<machine-name>.<tailnet-name>.ts.net` without exposing any ports to the public internet.
2. **Zero-Friction Authentication:** Because only devices on your private Tailscale tailnet can reach the server, `tailscale serve` injects `Tailscale-User-Login` headers on every browser request. Swole Goal trusts requests coming from `127.0.0.1` carrying your allowed Tailscale identity (or a local dev fallback), eliminating repetitive logins on iPhone and desktop. The `/api/webhooks/health-sync` endpoint additionally validates a static personal `Bearer` token for defense in depth.
3. **Single-Folder Ownership & Backups:** Both the SQLite database (`./data/swole-goal.db`) and uploaded photos (`./data/uploads/`) live in a single `./data` directory, making automated daily backups (`sqlite3 .backup` + `rsync`/Syncthing/Time Machine) trivial.

### Concrete Tech Stack Recommendation

| Layer | Technology | Rationale |
| :--- | :--- | :--- |
| **Full-Stack App** | **Next.js (App Router) + TypeScript** | Single unified process (`next start`), easy to run locally or in one Docker container, great PWA + responsive desktop support. |
| **Styling & UI** | **Tailwind CSS + shadcn/ui + Recharts** | Responsive mobile-first & desktop multi-column layouts, crisp dark mode, clean trend & macro charts. |
| **Database** | **SQLite (`better-sqlite3`, WAL mode) + Drizzle ORM** | Zero external DB service to manage, sub-millisecond local reads, ACID transactions, trivial single-file backups, clean migration path to Postgres if ever desired. |
| **Image Storage** | **Local Filesystem (`./data/uploads/`)** | Zero cloud buckets or egress fees; served via authenticated Next.js route `/api/media/[...path]` with `sharp` thumbnail/WebP compression. |
| **AI Orchestration** | **Google Gemini (`@ai-sdk/google`) + Vercel AI SDK + Zod** | `gemini-2.5-flash` for low-latency, low-cost vision parsing & refinements; `gemini-2.5-pro` for AI training program design & coaching; strict Zod JSON schemas (`generateObject`). |
| **Offline Gym Sync** | **Dexie.js (IndexedDB) + TanStack Query** | Ensures iPhone workout logging and meal drafts survive basement-gym dead zones and sync automatically once Tailscale reconnects. |
| **Reverse Proxy & TLS** | **Tailscale Serve (`tailscale serve`)** | Automatic Let's Encrypt HTTPS, MagicDNS hostname, private tailnet-only access, identity headers. |
| **Runtime Packaging** | **Docker Compose** (or native Node + `systemd`) | Single container with a mounted `./data` volume and `restart: unless-stopped`. |

---

## 4. Data Model & Database Schema (SQLite + Drizzle)

### Entity Relationship Diagram

```mermaid
erDiagram
    user_settings ||--o{ goal_periods : defines
    user_settings ||--o{ alcohol_settings : configures
    food_logs ||--|{ food_log_items : contains
    saved_meals ||--o{ food_logs : spawns
    training_programs ||--|{ workout_templates : schedules
    workout_templates ||--|{ workout_template_exercises : includes
    exercises ||--o{ workout_template_exercises : referenced_by
    training_programs ||--o{ workouts : tracks
    workouts ||--|{ workout_sets : records
    exercises ||--o{ workout_sets : performed_in
```

### Core Tables
*(Timestamps stored as ISO-8601 UTC strings or Unix epoch ms; `local_date` stored as `'YYYY-MM-DD'` in user's local timezone for unambiguous daily rollups.)*

#### 1. `user_settings` & `goal_periods`
- `user_settings`: `id` (singleton `1`), `display_name`, `height_cm`, `birth_date`, `biological_sex`, `unit_system` (`'imperial'` | `'metric'`), `timezone`, `webhook_token_hash`, `updated_at`
- `goal_periods`: `id`, `effective_from` (date), `goal_type` (`'cut'` | `'recomp'` | `'lean_bulk'` | `'maintain'`), `target_calories`, `target_protein_g`, `target_carbs_g`, `target_fat_g`, `target_fiber_g`, `target_weekly_weight_delta_kg`, `estimated_tdee_kcal`, `notes`

#### 2. `food_logs`, `food_log_items`, & `saved_meals`
- `food_logs`: `id`, `logged_at`, `local_date`, `meal_type` (`'breakfast'` | `'lunch'` | `'dinner'` | `'snack'` | `'drink'`), `title`, `input_mode` (`'photo'` | `'label_photo'` | `'text'` | `'voice'` | `'saved_meal'`), `image_path`, `user_context_note`, `total_calories`, `total_protein_g`, `total_carbs_g`, `total_fat_g`, `total_fiber_g`, `ai_confidence` (`'high'` | `'medium'` | `'low'`), `ai_assumptions_json`, `ai_model_used`, `user_verified` (boolean), `saved_meal_id` (nullable FK)
- `food_log_items`: `id`, `food_log_id`, `name`, `portion_description`, `estimated_grams`, `calories`, `protein_g`, `carbs_g`, `fat_g`, `fiber_g`, `confidence`
- `saved_meals`: `id`, `name`, `default_meal_type`, `items_json`, `total_calories`, `total_protein_g`, `total_carbs_g`, `total_fat_g`, `use_count`, `last_used_at`

#### 3. `alcohol_settings`, `alcohol_logs`, & `savings_milestones`
- `alcohol_settings`: `id` (singleton `1`), `sobriety_start_date`, `baseline_weekly_spend_cents`, `baseline_drinks_per_week`, `avg_cost_per_drink_cents`, `avg_kcal_per_drink`, `currency` (`'USD'`), `updated_at`
- `alcohol_logs`: `id`, `local_date` (unique), `status` (`'alcohol_free'` | `'drank'`), `drink_count`, `spend_cents`, `calories`, `food_log_id` (nullable FK), `notes`, `trigger_tag`
- `savings_milestones`: `id`, `title`, `target_cents`, `unlocked_at` (nullable), `claimed` (boolean)

#### 4. `training_programs`, `exercises`, `workout_templates`, `workouts`, & `workout_sets`
- `training_programs`: `id`, `name`, `goal_focus` (`'recomp'` | `'hypertrophy'` | `'strength'` | `'fat_loss_retention'`), `split_type`, `days_per_week`, `duration_weeks`, `current_week`, `deload_week` (nullable int), `schedule_mode` (`'rolling'` | `'fixed_weekdays'`), `status` (`'draft'` | `'active'` | `'completed'` | `'archived'`), `ai_intake_json`, `ai_rationale`, `started_at`, `created_at`
- `exercises`: `id`, `name`, `primary_muscle`, `secondary_muscles_json`, `equipment` (`'barbell'` | `'dumbbell'` | `'cable'` | `'machine'` | `'bodyweight'` | `'other'`), `tracking_type` (`'weight_reps'` | `'bodyweight_reps'` | `'duration'` | `'distance'`), `is_custom` (boolean)
- `workout_templates`: `id`, `program_id` (nullable FK), `name`, `day_index` (1..N within program), `preferred_weekday` (nullable 0..6), `estimated_minutes`, `description`, `sort_order`
- `workout_template_exercises`: `id`, `template_id`, `exercise_id`, `sort_order`, `target_sets`, `target_rep_min`, `target_rep_max`, `target_rir`, `rest_seconds`, `progression_rule` (`'double_progression'` | `'linear'` | `'rir_based'`), `weight_increment_lb`, `coaching_cue`, `substitute_exercise_ids_json`
- `workouts`: `id`, `program_id` (nullable FK), `program_week` (nullable int), `template_id` (nullable FK), `name`, `started_at`, `ended_at`, `local_date`, `total_volume_kg`, `session_rpe`, `notes`, `client_mutation_id` (unique nullable for idempotent offline sync)
- `workout_sets`: `id`, `workout_id`, `exercise_id`, `set_order`, `set_type` (`'warmup'` | `'working'` | `'dropset'` | `'failure'`), `weight_kg`, `reps`, `duration_sec`, `rpe`, `estimated_1rm_kg`, `is_pr` (boolean), `completed_at`

#### 5. `body_measurements`
- `body_measurements`: `id`, `measured_at`, `local_date`, `source` (`'apple_health_shortcut'` | `'ai_screenshot'` | `'manual'`), `weight_kg`, `trend_weight_kg` (EWMA), `body_fat_pct`, `lean_mass_kg`, `muscle_mass_kg`, `skeletal_muscle_pct`, `bmi`, `visceral_fat`, `water_pct`, `bone_mass_kg`, `bmr_kcal`, `metabolic_age`, `image_path` (nullable), `external_id` (unique nullable for idempotent Apple Health sync)

#### 6. `daily_summaries` & `ai_coach_messages`
- `daily_summaries`: Pre-computed daily rollup keyed by `local_date` (`calories`, `protein_g`, `carbs_g`, `fat_g`, `hit_calorie_goal`, `hit_protein_goal`, `alcohol_free`, `net_money_saved_cents`, `empty_kcal_avoided`, `workout_completed`, `workout_volume_kg`, `weight_kg`, `trend_weight_kg`). Keeps both mobile and desktop dashboards instant and gives the AI coach compact context.
- `ai_coach_messages`: `id`, `thread_id`, `role` (`'user'` | `'assistant'`), `content`, `context_snapshot_json`, `tokens_used`, `created_at`

---

## 5. AI Pipeline Architecture

### 5.1 Meal Photo-to-Macro Flow

```mermaid
sequenceDiagram
    actor User
    participant PWA as iOS / Desktop PWA
    participant API as Local Next.js Server
    participant Disk as Local Disk (./data/uploads)
    participant AI as Vision LLM API
    participant DB as SQLite (WAL)

    User->>PWA: Captures meal photo (+ optional note)
    PWA->>PWA: Client resize to max 1024px (WebP/JPEG ~150KB)
    PWA->>API: POST /api/meals/analyze (over Tailscale HTTPS)
    par Save Image Locally & Analyze
        API->>Disk: Write compressed image to ./data/uploads/meals/
        API->>AI: Prompt + Image + Strict Zod JSON Schema
    end
    AI-->>API: Structured items, macros, assumptions, confidence
    API-->>PWA: Return unverified FoodLog draft
    PWA->>User: Display item cards & macro impact preview

    alt User taps "Confirm"
        User->>PWA: 1-tap Save
        PWA->>API: POST /api/meals
        API->>DB: Insert food_logs + items + upsert daily_summaries
    else User refines ("half the rice, chicken thigh")
        User->>PWA: Sends natural-language tweak
        PWA->>API: POST /api/meals/refine (draft JSON + tweak)
        API->>AI: Recalculate structured JSON
        AI-->>API: Revised FoodLog draft
        API-->>PWA: Show updated breakdown for 1-tap Save
    end
```

### 5.2 Structured AI Output Contracts
Using strict schema validation (Zod + Vercel AI SDK `generateObject`) guarantees reliable UI rendering:

```typescript
const MealAnalysisSchema = z.object({
  mealTitle: z.string(),
  overallConfidence: z.enum(["high", "medium", "low"]),
  items: z.array(
    z.object({
      name: z.string(),
      portionDescription: z.string(), // e.g., "6 oz grilled chicken breast"
      estimatedGrams: z.number(),
      calories: z.number(),
      proteinG: z.number(),
      carbsG: z.number(),
      fatG: z.number(),
      fiberG: z.number(),
      confidence: z.enum(["high", "medium", "low"]),
    })
  ),
  assumptions: z.array(z.string()),
  clarifyingQuestion: z.string().nullable(),
});

const FitProfileScreenshotSchema = z.object({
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

const TrainingProgramSchema = z.object({
  programName: z.string(),
  splitType: z.string(), // e.g., "Upper / Lower (4-Day)"
  durationWeeks: z.number().int().min(4).max(16),
  deloadWeek: z.number().int().nullable(),
  rationale: z.string(),
  days: z.array(
    z.object({
      dayIndex: z.number().int(),
      name: z.string(), // e.g., "Upper A - Chest & Back Focus"
      estimatedMinutes: z.number().int(),
      exercises: z.array(
        z.object({
          exerciseId: z.string().nullable(), // Matches canonical library ID when available
          exerciseName: z.string(),
          primaryMuscle: z.string(),
          equipment: z.enum(["barbell", "dumbbell", "cable", "machine", "bodyweight", "other"]),
          targetSets: z.number().int(),
          targetRepMin: z.number().int(),
          targetRepMax: z.number().int(),
          targetRir: z.number().int().min(0).max(5),
          restSeconds: z.number().int(),
          progressionRule: z.enum(["double_progression", "linear", "rir_based"]),
          weightIncrementLb: z.number(),
          coachingCue: z.string(),
          substitutes: z.array(z.string()).max(2),
        })
      ),
    })
  ),
});
```

### 5.3 Accuracy & Reliability Guardrails
1. **Explicit Cooking-Fat & Sauce Check:** Prompt explicitly surfaces assumptions about oils, butter, dressings, and drinks so hidden calories are caught during the 1-second review.
2. **Macro-Calorie Sanity Validation:** Server verifies $\text{calories} \approx 4P + 4C + 9F$ (within ±15% tolerance for fiber/alcohol) and flags outliers before returning the draft.
3. **Personal Meal Memory:** Verified recurring meals can be promoted to `saved_meals` for instant 1-tap logging with consistent macros.
4. **AI Coach Context Budget:** `CoachSvc` compiles a deterministic ~600–900 token JSON briefing (current goals, today's remaining macros, last 14 `daily_summaries`, last 5 `body_measurements`, last 5 `workouts`, and sobriety stats) so advice is always grounded in your actual numbers.

---

## 6. Key Domain Calculations & Algorithms

### 6.1 Trend Weight (EWMA)
Daily scale weight fluctuates 1–4 lbs from sodium, carbs, and hydration. Trend weight smooths noise using an Exponentially Weighted Moving Average:

$$\text{Trend}_t = \alpha_{\Delta d} \cdot \text{Weight}_t + (1 - \alpha_{\Delta d}) \cdot \text{Trend}_{t-1}, \quad \alpha_{\Delta d} = 1 - (1 - 0.1)^{\Delta d}$$

where $\Delta d$ is days elapsed since the previous weigh-in ($\alpha = 0.1$ for daily weigh-ins).

### 6.2 Adaptive TDEE & Weekly Check-In
When at least 10 of the last 14 days have complete food logs and at least 4 weigh-ins exist:
1. Compute average daily intake $\bar{C}_{\text{in}}$ and daily trend weight change $\Delta w_{\text{day}} = (\text{Trend}_{\text{now}} - \text{Trend}_{14\text{d ago}}) / 14$.
2. Estimate rolling expenditure: $\widehat{\text{TDEE}} = \bar{C}_{\text{in}} - (\Delta w_{\text{day}} \times 7700)$ (for kg; `3500` for lb).
3. Smooth $\widehat{\text{TDEE}}$ against the prior estimate ($\beta = 0.25$) and recommend a new daily calorie target capped at ±150 kcal/week (and never below safe minimum floors). User approves with 1 tap.

### 6.3 Alcohol Savings Calculation
Let $R_{\text{day}} = \text{baseline\_weekly\_spend\_cents} / 7$ and $K_{\text{day}} = (\text{baseline\_drinks\_per\_week} \times \text{avg\_kcal\_per\_drink}) / 7$:
- **Net money saved:** $\max\left(0,\ (N_{\text{days}} \times R_{\text{day}}) - \sum \text{alcohol\_logs.spend\_cents}\right)$
- **Net empty calories avoided:** $\max\left(0,\ (N_{\text{days}} \times K_{\text{day}}) - \sum \text{alcohol\_logs.calories}\right)$
- A slip resets the *current streak* honestly without erasing cumulative money saved or overall progress.

---

## 7. API Design & iOS / GE Scale Webhook Specification

### Core API Endpoints

| Domain | Endpoint | Purpose |
| :--- | :--- | :--- |
| **Nutrition** | `POST /api/meals/analyze` | Compress/save photo + AI structured macro draft |
| | `POST /api/meals/refine` | Apply natural-language correction to a draft |
| | `POST /api/meals` / `PATCH /api/meals/:id` | Persist or edit a meal log & update `daily_summaries` |
| | `GET/POST /api/saved-meals` | Manage 1-tap favorite meals |
| **Sobriety** | `GET /api/sobriety/summary` | Streak, money saved, calories avoided, milestones |
| | `PUT /api/sobriety/day/:date` | Log alcohol-free confirmation or drinking event |
| **Lifting & Plans** | `POST /api/programs/generate` | Gemini 2.5 Pro designs a structured lifting plan from user goals/equipment/constraints |
| | `POST /api/programs/:id/refine` | Apply natural-language tweaks to a draft or active program via Gemini |
| | `POST /api/programs/:id/activate` | Activate plan, schedule templates, and set "Up Next" tracking |
| | `GET/POST /api/workouts` | Start/list workouts, fetch "Up Next" session & previous-session progression targets |
| | `POST /api/workouts/:id/sets` | Log/update/delete sets (supports batch offline sync) |
| | `POST /api/workouts/parse` | Gemini Flash parses natural-language/dictated sets |
| **Body Comp** | `POST /api/webhooks/health-sync` | Bearer-token webhook for iOS Shortcut (GE Fit Profile -> Apple Health) |
| | `POST /api/body/parse-screenshot` | Vision AI parser for GE Fit Profile screenshots |
| | `POST /api/body/measurements` | Save/merge weigh-in & recompute EWMA trend |
| **Media & Core** | `GET /api/media/[...path]` | Authenticated local image serving from `./data/uploads/` |
| | `GET /api/dashboard?date=YYYY-MM-DD` | Aggregated Home screen payload |
| | `POST /api/coach/chat` | Streaming context-aware AI coach |
| | `POST /api/coach/weekly-checkin` | Generate adaptive TDEE & macro check-in |
| | `GET /api/export` | Download full JSON/CSV backup of all logs |

### GE Scale + iOS Shortcuts Automation Payload
When **Fit Profile** closes on your iPhone, the iOS Shortcut queries Apple Health's latest samples (within the last 24h) and sends:

```http
POST https://<host>.<tailnet>.ts.net/api/webhooks/health-sync
Authorization: Bearer <personal-webhook-token>
Content-Type: application/json

{
  "measuredAt": "2026-12-25T13:15:00Z",
  "unit": "lb",
  "weight": 192.4,
  "bodyFatPct": 21.3,
  "leanMass": 151.4,
  "bmi": 26.8,
  "sourceApp": "Fit Profile"
}
```

- **Idempotency & Merging:** If a measurement already exists within ±15 minutes (or same `local_date` morning weigh-in), the server updates/merges fields rather than duplicating rows—so uploading a Fit Profile screenshot later enriches the exact same weigh-in with Visceral Fat, Water %, Bone Mass, and BMR.

---

## 8. Responsive UX: iOS Mobile PWA & Desktop Web

Swole Goal uses a unified responsive design system where the layout adapts cleanly to how you actually use each device:

### iOS Mobile PWA (`< 768px`) — Fast Capture & Gym Mode
- **PWA Setup:** Proper `manifest.json` (`display: standalone`), `apple-mobile-web-app-capable`, `apple-touch-icon`, `viewport-fit=cover`, and CSS `env(safe-area-inset-bottom)` padding so the bottom nav never collides with the iOS home indicator.
- **Navigation:** 4 bottom tabs (**Today**, **Lift**, **Progress**, **Coach**) + prominent center **`+` Quick Capture** button.
- **Camera Capture:** Native iOS camera sheet via `<input type="file" accept="image/*" capture="environment">` with client-side canvas downscaling before upload so photo analysis feels snappy even over cellular + Tailscale.
- **Gym Ergonomics:** Large tap targets for weight/rep steppers (`-5 / +5`), floating rest timer pill, wake-lock option during active workouts, and IndexedDB offline queue indicator.

### Desktop Web (`>= 1024px`) — Command Center & Planning
- **Navigation:** Persistent left sidebar (**Today**, **Lift**, **Plans**, **Progress**, **Sobriety**, **Coach**, **Settings**) + top quick-log bar (`Cmd+K` quick action modal for typing a meal or dropping a photo).
- **Multi-Column Dashboard:** Today's macro rings + remaining protein helper, sobriety savings milestone card, **"Up Next" workout card** from your active AI lifting plan, and meal/workout log side-by-side without endless scrolling.
- **Rich Analytics & Planning:** Full-width dual-axis charts (Raw vs. EWMA Trend Weight alongside Body Fat % & Lean Mass; exercise e1RM progression curves; weekly sets per muscle group vs. plan targets), interactive **AI Lifting Plan Studio** (generate, tweak via chat, inspect weekly volume, activate), and split-pane AI Coach + Weekly Check-In review.

---

## 9. Local Hosting, Security & Operating Cost

### Local Deployment Topology (Docker Compose + Tailscale)
```yaml
# Example docker-compose.yml (bound strictly to localhost; exposed only via Tailscale Serve)
services:
  swole-goal:
    build: .
    container_name: swole-goal
    restart: unless-stopped
    ports:
      - "127.0.0.1:3000:3000"
    volumes:
      - ./data:/app/data
    env_file:
      - .env
```

Expose securely over your tailnet with one command:
```bash
tailscale serve --bg http://127.0.0.1:3000
```
- **iOS Convenience:** Enable Tailscale **On-Demand VPN** on iPhone so your PWA and iOS Shortcuts can reach `https://<host>.<tailnet>.ts.net` seamlessly from home, the gym, or restaurants.
- **Backups:** A lightweight cron/systemd timer runs `sqlite3 ./data/swole-goal.db ".backup './data/backups/swole-$(date +%F).db'"` nightly, retaining 30 days of point-in-time snapshots.

### Security & Privacy Model
- **Zero Public Exposure:** App binds exclusively to `127.0.0.1:3000`; only authenticated members of your Tailscale tailnet can reach it.
- **Identity Verification:** Middleware verifies `Tailscale-User-Login` against `ALLOWED_TAILSCALE_LOGIN` (with a local-dev bypass flag when running on `localhost`).
- **Webhook Protection:** `/api/webhooks/health-sync` validates a SHA-256 hashed `Bearer` token stored in `user_settings`.
- **Private Media:** Photos are stored locally on disk and never exposed as unauthenticated static assets. Optional retention policy to prune raw meal images older than 90 days while keeping all macro logs forever.

### Estimated Monthly Operating Cost

| Component | Solution | Est. Monthly Cost |
| :--- | :--- | :--- |
| **Compute, DB & Storage** | Local machine (Docker + SQLite + `./data/uploads`) | **$0** |
| **Private Networking & HTTPS** | Tailscale Personal Plan (`tailscale serve`) | **$0** |
| **Vision & Quick AI (Gemini 2.5 Flash)** | ~120 meal/scale photos + refinements/mo | **~$0.30 – $1.00** |
| **Program Design & Coach (Gemini 2.5 Pro)** | ~100 coach turns + lifting plan builds/tweaks/mo | **~$1.00 – $2.50** |
| **Total Estimated Cost** | | **~$1.30 – $3.50 / month** |

---

## 10. Phased Implementation Roadmap

### Phase 1 — Core Loop MVP (Weeks 1–2)
- Project scaffold (Next.js App Router, Tailwind + shadcn/ui, Drizzle + SQLite WAL, local media route, Tailscale auth middleware, iOS PWA manifest + Docker Compose).
- Responsive shell (iOS bottom tabs + safe areas, Desktop sidebar + `Cmd+K` quick-log).
- Onboarding & Settings (macro/calorie targets, alcohol baseline settings, webhook token generator).
- **AI Photo Calorie & Macro Logger** (photo capture/drop -> compress -> Vision AI -> confirm / natural-language refine).
- **Today Dashboard** (macro rings + alcohol-free $ saved / empty calories avoided banner + daily check-in).

### Phase 2 — AI Lifting Plans, Gym Mode & GE Scale Sync (Weeks 3–4)
- Exercise library seed (~80 staple movements) + **Gemini AI Lifting Plan Generator & Conversational Editor** (intake -> structured mesocycle -> 1-tap activate -> week-by-week "Up Next" tracking).
- **Active Workout Logger** (previous-session reference, automatic double-progression targets, 1-tap equipment substitute swaps, rest timer, e1RM/PR detection, IndexedDB offline sync queue).
- **GE Scale Body Composition Module:**
  - `/api/webhooks/health-sync` endpoint + step-by-step **iOS Shortcut setup guide** inside Settings for Fit Profile -> Apple Health.
  - **Fit Profile Screenshot AI Parser** (Gemini 2.5 Flash) for full BIA metrics (Visceral Fat, Water %, Bone Mass, BMR, Metabolic Age).
- **Progress Views:** Dual-axis EWMA Trend Weight + Body Fat % / Lean Mass charts, weekly volume vs. program targets, e1RM PR charts, sobriety milestones & calendar heatmap.

### Phase 3 — AI Coach & Adaptive Intelligence (Weeks 5–6)
- **Saved Meals ("My Meals")** 1-tap re-logging & natural-language voice/text food logging.
- **AI Fitness Coach** streaming chat grounded in 14-day summaries + meal gap recommendations.
- **Adaptive TDEE Weekly Check-In** workflow with 1-tap goal adjustments.
- Polish: JSON/CSV full export, automated SQLite backup script, AI workout set dictation.

---

## 11. Ready to Build

All architectural and feature decisions are locked in:
- **Stack:** Next.js App Router + TypeScript + Tailwind/shadcn/ui + Drizzle ORM + SQLite (WAL) + local disk uploads
- **AI:** Google Gemini (`gemini-2.5-flash` + `gemini-2.5-pro`) via `@ai-sdk/google`
- **Training:** Gemini AI Lifting Plan Generator & conversational editor with active mesocycle tracking and progressive overload cues
- **Deployment:** Local Docker Compose / Node behind `tailscale serve` (automatic HTTPS for iOS PWA + Desktop)
- **Scale Sync:** GE Fit Profile -> Apple Health -> iOS Shortcut webhook + Gemini screenshot fallback

Next action: Scaffold Phase 1 in this repository (project setup, SQLite schema, Gemini client, responsive iOS/Desktop shell, AI photo macro logger, and sobriety savings tracker).
