export const SUPPLEMENT_TIMINGS = ["morning", "workout", "evening", "anytime"] as const;
export type SupplementTiming = (typeof SUPPLEMENT_TIMINGS)[number];

export const TIMING_ORDER: Record<SupplementTiming, number> = {
  morning: 0,
  workout: 1,
  evening: 2,
  anytime: 3,
};

export const TIMING_LABELS: Record<SupplementTiming, string> = {
  morning: "Morning",
  workout: "Workout",
  evening: "Evening",
  anytime: "Anytime",
};

export const SUPPLEMENT_PRESETS: {
  name: string;
  dosage: string;
  timing: SupplementTiming;
}[] = [
  { name: "Creatine Monohydrate", dosage: "5g", timing: "anytime" },
  { name: "Multivitamin", dosage: "1 cap", timing: "morning" },
  { name: "Vitamin D3", dosage: "5000 IU", timing: "morning" },
  { name: "Omega-3 Fish Oil", dosage: "2g", timing: "morning" },
  { name: "Magnesium Glycinate", dosage: "400mg", timing: "evening" },
  { name: "Electrolytes", dosage: "1 packet", timing: "workout" },
];
