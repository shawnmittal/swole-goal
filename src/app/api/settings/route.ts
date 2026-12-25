import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { alcoholSettings, goalPeriods, userSettings } from "@/db/schema";
import { isGeminiConfigured } from "@/lib/ai";
import { verifyRequestAuth } from "@/lib/auth";
import { getGoalForDate, getUserSettings } from "@/lib/coach";
import { recomputeDailySummary } from "@/lib/daily-summary";
import { generateId, getLocalDateString } from "@/lib/utils";

export const dynamic = "force-dynamic";

const localDate = z.string().refine((v) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}, "must be a valid YYYY-MM-DD date");

const timezone = z.string().refine((tz) => {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return tz.length > 0;
  } catch {
    return false;
  }
}, "must be an IANA timezone such as America/New_York");

const UpdateSchema = z.object({
  userSettings: z
    .object({
      displayName: z.string().trim().min(1).max(80),
      heightCm: z.number().min(90).max(260).nullable(),
      birthDate: localDate.nullable(),
      biologicalSex: z.enum(["male", "female"]).nullable(),
      unitSystem: z.enum(["imperial", "metric"]),
      timezone,
    })
    .partial()
    .optional(),
  activeGoal: z
    .object({
      goalType: z.enum(["cut", "recomp", "lean_bulk", "maintain"]),
      targetCalories: z.number().int().min(1000).max(8000),
      targetProteinG: z.number().int().min(0).max(600),
      targetCarbsG: z.number().int().min(0).max(1200),
      targetFatG: z.number().int().min(0).max(400),
      targetFiberG: z.number().int().min(0).max(150),
      targetWeeklyWeightDeltaKg: z.number().min(-1.5).max(1.5).nullable(),
      estimatedTdeeKcal: z.number().int().min(800).max(10000).nullable(),
    })
    .partial()
    .optional(),
  alcoholSettings: z
    .object({
      sobrietyStartDate: localDate,
      baselineWeeklySpendCents: z.number().int().min(0).max(10_000_000),
      baselineDrinksPerWeek: z.number().min(0).max(500),
      avgCostPerDrinkCents: z.number().int().min(0).max(1_000_000),
      avgKcalPerDrink: z.number().int().min(0).max(2000),
    })
    .partial()
    .optional(),
  onboardingCompleted: z.boolean().optional(),
});

export type SettingsUpdate = z.input<typeof UpdateSchema>;

async function buildSettings(req: NextRequest) {
  const settings = await getUserSettings();
  const today = getLocalDateString(new Date(), settings?.timezone);
  const [activeGoal, [alcohol]] = await Promise.all([
    getGoalForDate(today),
    db.select().from(alcoholSettings).where(eq(alcoholSettings.id, 1)),
  ]);
  // The token hash never leaves the server; the preview is enough to recognise a token.
  const { webhookTokenHash: _hash, ...safeSettings } = settings;
  return {
    userSettings: safeSettings,
    activeGoal,
    alcoholSettings: alcohol ?? null,
    geminiConfigured: isGeminiConfigured(),
    tailscaleLoginHeader: req.headers.get("tailscale-user-login"),
  };
}

export type SettingsPayload = Awaited<ReturnType<typeof buildSettings>>;

export async function GET(req: NextRequest) {
  const denied = verifyRequestAuth(req);
  if (denied) return denied;
  return NextResponse.json(await buildSettings(req));
}

export async function PUT(req: NextRequest) {
  const denied = verifyRequestAuth(req);
  if (denied) return denied;

  const parsed = UpdateSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field = issue?.path[issue.path.length - 1];
    return NextResponse.json(
      { error: `${field ? `${String(field)}: ` : ""}${issue?.message ?? "Invalid settings."}` },
      { status: 400 }
    );
  }
  const { userSettings: profile, activeGoal, alcoholSettings: alcohol, onboardingCompleted } =
    parsed.data;
  const now = new Date().toISOString();

  if (profile || onboardingCompleted !== undefined) {
    await db
      .update(userSettings)
      .set({
        ...profile,
        ...(onboardingCompleted !== undefined ? { onboardingCompleted } : {}),
        updatedAt: now,
      })
      .where(eq(userSettings.id, 1));
  }

  // Resolved after the profile update so a timezone change applies to "today".
  const settings = await getUserSettings();
  const today = getLocalDateString(new Date(), settings?.timezone);

  if (activeGoal && Object.keys(activeGoal).length > 0) {
    const current = await getGoalForDate(today);
    if (current && current.effectiveFrom >= today) {
      await db.update(goalPeriods).set(activeGoal).where(eq(goalPeriods.id, current.id));
    } else {
      // Earlier days keep the targets they were judged against.
      await db.insert(goalPeriods).values({
        ...current,
        ...activeGoal,
        id: generateId("goal"),
        effectiveFrom: today,
        notes: "Updated in Settings",
        createdAt: now,
      });
    }
  }

  if (alcohol && Object.keys(alcohol).length > 0) {
    await db
      .insert(alcoholSettings)
      .values({ id: 1, sobrietyStartDate: today, ...alcohol, updatedAt: now })
      .onConflictDoUpdate({ target: alcoholSettings.id, set: { ...alcohol, updatedAt: now } });
  }

  await recomputeDailySummary(today);
  return NextResponse.json(await buildSettings(req));
}
