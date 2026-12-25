export interface SeedExercise {
  id: string;
  name: string;
  primaryMuscle: string;
  secondaryMuscles: string[];
  equipment: "barbell" | "dumbbell" | "cable" | "machine" | "bodyweight" | "other";
  trackingType: "weight_reps" | "bodyweight_reps" | "duration" | "distance";
}

export const BUILTIN_EXERCISES: SeedExercise[] = [
  // Chest
  { id: "ex-barbell-bench", name: "Barbell Bench Press", primaryMuscle: "Chest", secondaryMuscles: ["Triceps", "Shoulders"], equipment: "barbell", trackingType: "weight_reps" },
  { id: "ex-incline-barbell-bench", name: "Incline Barbell Bench Press", primaryMuscle: "Chest", secondaryMuscles: ["Shoulders", "Triceps"], equipment: "barbell", trackingType: "weight_reps" },
  { id: "ex-db-bench", name: "Dumbbell Bench Press", primaryMuscle: "Chest", secondaryMuscles: ["Triceps", "Shoulders"], equipment: "dumbbell", trackingType: "weight_reps" },
  { id: "ex-incline-db-press", name: "Incline Dumbbell Press", primaryMuscle: "Chest", secondaryMuscles: ["Shoulders", "Triceps"], equipment: "dumbbell", trackingType: "weight_reps" },
  { id: "ex-machine-chest-press", name: "Machine Chest Press", primaryMuscle: "Chest", secondaryMuscles: ["Triceps", "Shoulders"], equipment: "machine", trackingType: "weight_reps" },
  { id: "ex-incline-machine-press", name: "Incline Machine Chest Press", primaryMuscle: "Chest", secondaryMuscles: ["Shoulders", "Triceps"], equipment: "machine", trackingType: "weight_reps" },
  { id: "ex-cable-fly", name: "Cable Chest Fly", primaryMuscle: "Chest", secondaryMuscles: ["Shoulders"], equipment: "cable", trackingType: "weight_reps" },
  { id: "ex-pec-deck", name: "Pec Deck Machine Fly", primaryMuscle: "Chest", secondaryMuscles: [], equipment: "machine", trackingType: "weight_reps" },
  { id: "ex-dips", name: "Weighted / Bodyweight Dips", primaryMuscle: "Chest", secondaryMuscles: ["Triceps", "Shoulders"], equipment: "bodyweight", trackingType: "weight_reps" },
  { id: "ex-pushups", name: "Push-Ups", primaryMuscle: "Chest", secondaryMuscles: ["Triceps", "Core"], equipment: "bodyweight", trackingType: "bodyweight_reps" },

  // Back
  { id: "ex-pullups", name: "Pull-Ups", primaryMuscle: "Back", secondaryMuscles: ["Biceps", "Forearms"], equipment: "bodyweight", trackingType: "weight_reps" },
  { id: "ex-chinups", name: "Chin-Ups", primaryMuscle: "Back", secondaryMuscles: ["Biceps"], equipment: "bodyweight", trackingType: "weight_reps" },
  { id: "ex-lat-pulldown", name: "Lat Pulldown", primaryMuscle: "Back", secondaryMuscles: ["Biceps"], equipment: "cable", trackingType: "weight_reps" },
  { id: "ex-neutral-lat-pulldown", name: "Neutral-Grip Lat Pulldown", primaryMuscle: "Back", secondaryMuscles: ["Biceps"], equipment: "cable", trackingType: "weight_reps" },
  { id: "ex-barbell-row", name: "Barbell Bent-Over Row", primaryMuscle: "Back", secondaryMuscles: ["Biceps", "Lower Back"], equipment: "barbell", trackingType: "weight_reps" },
  { id: "ex-chest-supported-row", name: "Chest-Supported Machine Row", primaryMuscle: "Back", secondaryMuscles: ["Biceps", "Rear Delts"], equipment: "machine", trackingType: "weight_reps" },
  { id: "ex-seated-cable-row", name: "Seated Cable Row", primaryMuscle: "Back", secondaryMuscles: ["Biceps", "Rear Delts"], equipment: "cable", trackingType: "weight_reps" },
  { id: "ex-one-arm-db-row", name: "Single-Arm Dumbbell Row", primaryMuscle: "Back", secondaryMuscles: ["Biceps"], equipment: "dumbbell", trackingType: "weight_reps" },
  { id: "ex-t-bar-row", name: "T-Bar Row", primaryMuscle: "Back", secondaryMuscles: ["Biceps", "Rear Delts"], equipment: "machine", trackingType: "weight_reps" },
  { id: "ex-straight-arm-pulldown", name: "Straight-Arm Cable Pulldown", primaryMuscle: "Back", secondaryMuscles: ["Triceps"], equipment: "cable", trackingType: "weight_reps" },
  { id: "ex-back-extension", name: "45° Back Extension", primaryMuscle: "Back", secondaryMuscles: ["Glutes", "Hamstrings"], equipment: "bodyweight", trackingType: "weight_reps" },

  // Shoulders
  { id: "ex-overhead-press", name: "Barbell Overhead Press", primaryMuscle: "Shoulders", secondaryMuscles: ["Triceps", "Core"], equipment: "barbell", trackingType: "weight_reps" },
  { id: "ex-seated-db-ohp", name: "Seated Dumbbell Shoulder Press", primaryMuscle: "Shoulders", secondaryMuscles: ["Triceps"], equipment: "dumbbell", trackingType: "weight_reps" },
  { id: "ex-machine-shoulder-press", name: "Machine Shoulder Press", primaryMuscle: "Shoulders", secondaryMuscles: ["Triceps"], equipment: "machine", trackingType: "weight_reps" },
  { id: "ex-db-lateral-raise", name: "Dumbbell Lateral Raise", primaryMuscle: "Shoulders", secondaryMuscles: [], equipment: "dumbbell", trackingType: "weight_reps" },
  { id: "ex-cable-lateral-raise", name: "Cable Lateral Raise", primaryMuscle: "Shoulders", secondaryMuscles: [], equipment: "cable", trackingType: "weight_reps" },
  { id: "ex-machine-lateral-raise", name: "Machine Lateral Raise", primaryMuscle: "Shoulders", secondaryMuscles: [], equipment: "machine", trackingType: "weight_reps" },
  { id: "ex-face-pull", name: "Cable Face Pull", primaryMuscle: "Shoulders", secondaryMuscles: ["Back"], equipment: "cable", trackingType: "weight_reps" },
  { id: "ex-reverse-pec-deck", name: "Reverse Pec Deck Rear Delt Fly", primaryMuscle: "Shoulders", secondaryMuscles: ["Back"], equipment: "machine", trackingType: "weight_reps" },
  { id: "ex-db-rear-delt-fly", name: "Dumbbell Rear Delt Fly", primaryMuscle: "Shoulders", secondaryMuscles: ["Back"], equipment: "dumbbell", trackingType: "weight_reps" },
  { id: "ex-barbell-shrug", name: "Barbell / Dumbbell Shrug", primaryMuscle: "Shoulders", secondaryMuscles: ["Back"], equipment: "dumbbell", trackingType: "weight_reps" },

  // Quads
  { id: "ex-barbell-squat", name: "Barbell Back Squat", primaryMuscle: "Quads", secondaryMuscles: ["Glutes", "Core"], equipment: "barbell", trackingType: "weight_reps" },
  { id: "ex-front-squat", name: "Barbell Front Squat", primaryMuscle: "Quads", secondaryMuscles: ["Glutes", "Core"], equipment: "barbell", trackingType: "weight_reps" },
  { id: "ex-hack-squat", name: "Hack Squat Machine", primaryMuscle: "Quads", secondaryMuscles: ["Glutes"], equipment: "machine", trackingType: "weight_reps" },
  { id: "ex-leg-press", name: "45° Leg Press", primaryMuscle: "Quads", secondaryMuscles: ["Glutes"], equipment: "machine", trackingType: "weight_reps" },
  { id: "ex-bulgarian-split-squat", name: "Bulgarian Split Squat", primaryMuscle: "Quads", secondaryMuscles: ["Glutes"], equipment: "dumbbell", trackingType: "weight_reps" },
  { id: "ex-goblet-squat", name: "Dumbbell Goblet Squat", primaryMuscle: "Quads", secondaryMuscles: ["Glutes"], equipment: "dumbbell", trackingType: "weight_reps" },
  { id: "ex-walking-lunges", name: "Dumbbell Walking Lunges", primaryMuscle: "Quads", secondaryMuscles: ["Glutes", "Hamstrings"], equipment: "dumbbell", trackingType: "weight_reps" },
  { id: "ex-leg-extension", name: "Leg Extension Machine", primaryMuscle: "Quads", secondaryMuscles: [], equipment: "machine", trackingType: "weight_reps" },
  { id: "ex-smith-squat", name: "Smith Machine Squat", primaryMuscle: "Quads", secondaryMuscles: ["Glutes"], equipment: "machine", trackingType: "weight_reps" },

  // Hamstrings & Glutes
  { id: "ex-deadlift", name: "Conventional Deadlift", primaryMuscle: "Hamstrings", secondaryMuscles: ["Glutes", "Back"], equipment: "barbell", trackingType: "weight_reps" },
  { id: "ex-rdl", name: "Barbell Romanian Deadlift (RDL)", primaryMuscle: "Hamstrings", secondaryMuscles: ["Glutes", "Back"], equipment: "barbell", trackingType: "weight_reps" },
  { id: "ex-db-rdl", name: "Dumbbell Romanian Deadlift", primaryMuscle: "Hamstrings", secondaryMuscles: ["Glutes"], equipment: "dumbbell", trackingType: "weight_reps" },
  { id: "ex-seated-leg-curl", name: "Seated Leg Curl", primaryMuscle: "Hamstrings", secondaryMuscles: [], equipment: "machine", trackingType: "weight_reps" },
  { id: "ex-lying-leg-curl", name: "Lying Leg Curl", primaryMuscle: "Hamstrings", secondaryMuscles: [], equipment: "machine", trackingType: "weight_reps" },
  { id: "ex-hip-thrust", name: "Barbell Hip Thrust", primaryMuscle: "Glutes", secondaryMuscles: ["Hamstrings"], equipment: "barbell", trackingType: "weight_reps" },
  { id: "ex-glute-bridge-machine", name: "Hip Thrust Machine", primaryMuscle: "Glutes", secondaryMuscles: ["Hamstrings"], equipment: "machine", trackingType: "weight_reps" },
  { id: "ex-hip-abduction", name: "Seated Hip Abduction", primaryMuscle: "Glutes", secondaryMuscles: [], equipment: "machine", trackingType: "weight_reps" },
  { id: "ex-hip-adduction", name: "Seated Hip Adduction", primaryMuscle: "Quads", secondaryMuscles: ["Glutes"], equipment: "machine", trackingType: "weight_reps" },

  // Calves
  { id: "ex-standing-calf-raise", name: "Standing Calf Raise", primaryMuscle: "Calves", secondaryMuscles: [], equipment: "machine", trackingType: "weight_reps" },
  { id: "ex-seated-calf-raise", name: "Seated Calf Raise", primaryMuscle: "Calves", secondaryMuscles: [], equipment: "machine", trackingType: "weight_reps" },
  { id: "ex-leg-press-calf-raise", name: "Leg Press Calf Raise", primaryMuscle: "Calves", secondaryMuscles: [], equipment: "machine", trackingType: "weight_reps" },

  // Biceps
  { id: "ex-barbell-curl", name: "Barbell Bicep Curl", primaryMuscle: "Biceps", secondaryMuscles: ["Forearms"], equipment: "barbell", trackingType: "weight_reps" },
  { id: "ex-ez-bar-curl", name: "EZ-Bar Curl", primaryMuscle: "Biceps", secondaryMuscles: ["Forearms"], equipment: "barbell", trackingType: "weight_reps" },
  { id: "ex-db-curl", name: "Dumbbell Alternating Curl", primaryMuscle: "Biceps", secondaryMuscles: ["Forearms"], equipment: "dumbbell", trackingType: "weight_reps" },
  { id: "ex-incline-db-curl", name: "Incline Dumbbell Curl", primaryMuscle: "Biceps", secondaryMuscles: [], equipment: "dumbbell", trackingType: "weight_reps" },
  { id: "ex-hammer-curl", name: "Dumbbell Hammer Curl", primaryMuscle: "Biceps", secondaryMuscles: ["Forearms"], equipment: "dumbbell", trackingType: "weight_reps" },
  { id: "ex-preacher-curl", name: "Preacher Curl (EZ / Machine)", primaryMuscle: "Biceps", secondaryMuscles: [], equipment: "machine", trackingType: "weight_reps" },
  { id: "ex-cable-curl", name: "Cable Bicep Curl", primaryMuscle: "Biceps", secondaryMuscles: [], equipment: "cable", trackingType: "weight_reps" },

  // Triceps
  { id: "ex-tricep-pushdown", name: "Cable Tricep Pushdown", primaryMuscle: "Triceps", secondaryMuscles: [], equipment: "cable", trackingType: "weight_reps" },
  { id: "ex-rope-pushdown", name: "Rope Tricep Pushdown", primaryMuscle: "Triceps", secondaryMuscles: [], equipment: "cable", trackingType: "weight_reps" },
  { id: "ex-overhead-cable-ext", name: "Overhead Cable Tricep Extension", primaryMuscle: "Triceps", secondaryMuscles: [], equipment: "cable", trackingType: "weight_reps" },
  { id: "ex-skullcrushers", name: "EZ-Bar Skullcrushers", primaryMuscle: "Triceps", secondaryMuscles: [], equipment: "barbell", trackingType: "weight_reps" },
  { id: "ex-db-overhead-ext", name: "Dumbbell Overhead Tricep Extension", primaryMuscle: "Triceps", secondaryMuscles: [], equipment: "dumbbell", trackingType: "weight_reps" },
  { id: "ex-close-grip-bench", name: "Close-Grip Barbell Bench Press", primaryMuscle: "Triceps", secondaryMuscles: ["Chest"], equipment: "barbell", trackingType: "weight_reps" },

  // Core
  { id: "ex-cable-crunch", name: "Kneeling Cable Crunch", primaryMuscle: "Core", secondaryMuscles: [], equipment: "cable", trackingType: "weight_reps" },
  { id: "ex-hanging-leg-raise", name: "Hanging Leg / Knee Raise", primaryMuscle: "Core", secondaryMuscles: ["Hip Flexors"], equipment: "bodyweight", trackingType: "bodyweight_reps" },
  { id: "ex-ab-wheel", name: "Ab Wheel Rollout", primaryMuscle: "Core", secondaryMuscles: [], equipment: "bodyweight", trackingType: "bodyweight_reps" },
  { id: "ex-plank", name: "Plank Hold", primaryMuscle: "Core", secondaryMuscles: [], equipment: "bodyweight", trackingType: "duration" },
  { id: "ex-pallof-press", name: "Cable Pallof Press", primaryMuscle: "Core", secondaryMuscles: [], equipment: "cable", trackingType: "weight_reps" },
  { id: "ex-machine-crunch", name: "Ab Crunch Machine", primaryMuscle: "Core", secondaryMuscles: [], equipment: "machine", trackingType: "weight_reps" },
];
