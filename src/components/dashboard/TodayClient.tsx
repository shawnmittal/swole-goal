"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  Camera,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Dumbbell,
  Flame,
  PiggyBank,
  Play,
  Scale,
  Sparkles,
  Trash2,
  Trophy,
  Utensils,
  Wine,
  X,
} from "lucide-react";
import type { DashboardPayload } from "@/app/api/dashboard/route";
import { useQuickCapture } from "@/components/layout/QuickCaptureContext";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  CardTitle,
  ProgressBar,
} from "@/components/ui/primitives";
import {
  cn,
  displayWeightNumber,
  formatCurrency,
  formatShortDate,
  formatWeight,
  shiftLocalDate,
} from "@/lib/utils";

const SETUP_DISMISSED_KEY = "swole:setup-callout-dismissed";

const LINK_BUTTON =
  "inline-flex h-10 items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold transition active:scale-[0.98]";
const LINK_PRIMARY = cn(
  LINK_BUTTON,
  "bg-emerald-500 text-zinc-950 shadow-sm shadow-emerald-500/20 hover:bg-emerald-400"
);

async function errorMessage(res: Response, fallback: string): Promise<string> {
  const body = await res.json().catch(() => null);
  return typeof body?.error === "string" ? body.error : fallback;
}

export function TodayClient() {
  const { dataVersion, notifyDataChanged, openCapture } = useQuickCapture();
  // null follows "today", so an app left open overnight rolls over by itself.
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [resumeCount, setResumeCount] = useState(0);
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") setResumeCount((n) => n + 1);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    (async () => {
      try {
        const res = await fetch(`/api/dashboard${selectedDate ? `?date=${selectedDate}` : ""}`, {
          signal: controller.signal,
          cache: "no-store",
        });
        if (!res.ok) throw new Error(await errorMessage(res, "Couldn't load your dashboard."));
        const payload: DashboardPayload = await res.json();
        if (controller.signal.aborted) return;
        setData(payload);
        setError(null);
      } catch (err) {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : "Couldn't load your dashboard.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, [selectedDate, dataVersion, resumeCount]);

  const goToDate = useCallback(
    (date: string) => setSelectedDate(data && date >= data.today ? null : date),
    [data]
  );

  if (!data) {
    return error ? (
      <Card className="mx-auto mt-10 max-w-md text-center">
        <p className="text-sm text-zinc-300">{error}</p>
        <Button className="mt-4" onClick={() => setResumeCount((n) => n + 1)}>
          Try again
        </Button>
      </Card>
    ) : (
      <DashboardSkeleton />
    );
  }

  const shownDate = selectedDate ?? data.localDate;
  const isToday = data.localDate === data.today;

  return (
    <div className="space-y-4 sm:space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight sm:text-2xl">
            {isToday ? `Let's go, ${data.settings.displayName}` : "Looking back"}
          </h1>
          <p className="mt-0.5 text-sm text-zinc-400">{longDate(data.localDate)}</p>
        </div>
        <div className="flex items-center gap-1 rounded-xl border border-zinc-800 bg-zinc-900/70 p-1">
          <Button
            variant="ghost"
            size="icon"
            aria-label="Previous day"
            onClick={() => goToDate(shiftLocalDate(shownDate, -1))}
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Button
            variant="ghost"
            className="min-w-24"
            aria-label="Go to today"
            onClick={() => setSelectedDate(null)}
          >
            {shownDate === data.today ? "Today" : formatShortDate(shownDate)}
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Next day"
            disabled={shownDate >= data.today}
            onClick={() => goToDate(shiftLocalDate(shownDate, 1))}
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {error && (
        <p role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-sm text-rose-300">
          {error} Showing the last loaded data.
        </p>
      )}

      <SetupCallout
        onboarded={data.settings.onboardingCompleted}
        geminiConfigured={data.geminiConfigured}
      />

      <div
        aria-busy={loading}
        className={cn(
          "grid gap-4 transition-opacity sm:gap-5 lg:grid-cols-12",
          loading && shownDate !== data.localDate && "opacity-60"
        )}
      >
        <div className="space-y-4 sm:space-y-5 lg:col-span-7">
          <MacroCard
            data={data}
            isToday={isToday}
            onSnap={() => openCapture("meal", data.localDate)}
          />
          <Feed
            data={data}
            isToday={isToday}
            onChanged={notifyDataChanged}
            onSnap={() => openCapture("meal", data.localDate)}
          />
        </div>
        <div className="space-y-4 sm:space-y-5 lg:col-span-5">
          <SobrietyCard
            key={data.localDate}
            data={data}
            isToday={isToday}
            onChanged={notifyDataChanged}
            onLogDrink={() => openCapture("drink", data.localDate)}
          />
          <LiftingCard data={data} />
          <ScaleCard data={data} onSync={() => openCapture("scale")} />
        </div>
      </div>
    </div>
  );
}

function longDate(localDate: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    weekday: "long",
    month: "long",
    day: "numeric",
  }).format(new Date(`${localDate}T00:00:00Z`));
}

function DashboardSkeleton() {
  return (
    <div role="status" aria-label="Loading dashboard" className="animate-pulse space-y-5">
      <div className="h-12 w-56 rounded-xl bg-zinc-900" />
      <div className="grid gap-5 lg:grid-cols-12">
        <div className="space-y-5 lg:col-span-7">
          <div className="h-80 rounded-2xl bg-zinc-900" />
          <div className="h-48 rounded-2xl bg-zinc-900" />
        </div>
        <div className="space-y-5 lg:col-span-5">
          <div className="h-52 rounded-2xl bg-zinc-900" />
          <div className="h-44 rounded-2xl bg-zinc-900" />
        </div>
      </div>
    </div>
  );
}

function SetupCallout({
  onboarded,
  geminiConfigured,
}: {
  onboarded: boolean;
  geminiConfigured: boolean;
}) {
  // Keyed by what's missing, so a newly missing piece shows again after an earlier dismissal.
  const state = `${onboarded ? "" : "profile"}|${geminiConfigured ? "" : "gemini"}`;
  const [dismissed, setDismissed] = useState<string | null>("pending");

  useEffect(() => {
    try {
      setDismissed(localStorage.getItem(SETUP_DISMISSED_KEY));
    } catch {
      setDismissed(null);
    }
  }, []);

  if ((onboarded && geminiConfigured) || dismissed === "pending" || dismissed === state) return null;

  const dismiss = () => {
    setDismissed(state);
    try {
      localStorage.setItem(SETUP_DISMISSED_KEY, state);
    } catch {
      // Private browsing: the dismissal just lasts for this visit.
    }
  };

  return (
    <div className="relative flex flex-col gap-3 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-4 pr-12 sm:flex-row sm:items-center">
      <Sparkles className="hidden h-5 w-5 shrink-0 text-emerald-400 sm:block" />
      <div className="flex-1">
        <p className="text-sm font-semibold text-zinc-100">
          {onboarded ? "Connect Gemini to turn on AI features" : "Make Swole Goal yours"}
        </p>
        <p className="mt-0.5 text-sm text-zinc-400">
          {onboarded
            ? "Meal photos, lifting plans and the coach need a Gemini API key."
            : `Set your macro targets, alcohol-free baseline and GE scale sync${geminiConfigured ? "." : ", then add a Gemini API key."}`}
        </p>
      </div>
      <Link href="/settings" className={LINK_PRIMARY}>
        Open settings
      </Link>
      <button
        onClick={dismiss}
        aria-label="Dismiss setup reminder"
        className="absolute right-2 top-2 cursor-pointer rounded-lg p-2 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}

function CalorieRing({ eaten, target }: { eaten: number; target: number }) {
  const radius = 70;
  const circumference = 2 * Math.PI * radius;
  const progress = target > 0 ? Math.min(1, eaten / target) : 0;
  const remaining = target - eaten;
  const over = remaining < 0;
  return (
    <div className="relative h-44 w-44 shrink-0">
      <svg
        viewBox="0 0 160 160"
        className="h-full w-full -rotate-90"
        role="img"
        aria-label={`${eaten} of ${target} calories eaten`}
      >
        <circle cx="80" cy="80" r={radius} fill="none" strokeWidth="12" className="stroke-zinc-800" />
        <circle
          cx="80"
          cy="80"
          r={radius}
          fill="none"
          strokeWidth="12"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - progress)}
          className={cn(
            "transition-all duration-700",
            over ? "stroke-amber-400" : "stroke-emerald-500",
            progress === 0 && "opacity-0"
          )}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className={cn("text-4xl font-bold tabular-nums tracking-tight", over && "text-amber-300")}>
          {Math.abs(remaining).toLocaleString()}
        </span>
        <span className="mt-0.5 text-xs text-zinc-400">{over ? "kcal over" : "kcal left"}</span>
      </div>
    </div>
  );
}

function MacroCard({
  data,
  isToday,
  onSnap,
}: {
  data: DashboardPayload;
  isToday: boolean;
  onSnap: () => void;
}) {
  const { nutrition: n, goal } = data;
  const calorieTarget = goal?.targetCalories ?? 2200;
  const proteinTarget = goal?.targetProteinG ?? 180;
  const proteinLeft = Math.ceil(n.remainingProteinG);
  const secondary = [
    { label: "Carbs", value: n.carbsG, target: goal?.targetCarbsG ?? 210, color: "bg-sky-400" },
    { label: "Fat", value: n.fatG, target: goal?.targetFatG ?? 70, color: "bg-amber-400" },
    { label: "Fiber", value: n.fiberG, target: goal?.targetFiberG ?? 30, color: "bg-violet-400" },
  ];

  return (
    <Card>
      <div className="flex flex-col items-center gap-6 sm:flex-row sm:gap-7">
        <div className="flex flex-col items-center">
          <CalorieRing eaten={n.calories} target={calorieTarget} />
          <p className="mt-2 text-xs tabular-nums text-zinc-400">
            {n.calories.toLocaleString()} of {calorieTarget.toLocaleString()} kcal
          </p>
        </div>
        <div className="w-full flex-1 space-y-5">
          <div>
            <div className="mb-2 flex items-end justify-between gap-3">
              <div>
                <div className="text-sm font-semibold text-zinc-100">Protein</div>
                <div className="text-xs text-zinc-400">
                  {proteinLeft > 0 ? `${proteinLeft} g to go` : "Target hit. Nice work."}
                </div>
              </div>
              <div className="tabular-nums">
                <span className="text-2xl font-bold text-emerald-400">{Math.round(n.proteinG)}</span>
                <span className="text-sm text-zinc-400"> / {proteinTarget} g</span>
              </div>
            </div>
            <ProgressBar value={n.proteinG} max={proteinTarget} className="h-3.5" />
          </div>
          <div className="grid grid-cols-3 gap-4">
            {secondary.map((m) => (
              <div key={m.label}>
                <div className="text-xs text-zinc-400">{m.label}</div>
                <div className="mb-1.5 mt-0.5 text-sm font-semibold tabular-nums">
                  {Math.round(m.value)}
                  <span className="font-normal text-zinc-500"> / {m.target} g</span>
                </div>
                <ProgressBar value={m.value} max={m.target} colorClass={m.color} className="h-1.5" />
              </div>
            ))}
          </div>
          <Button size="lg" className="w-full" onClick={onSnap}>
            <Camera className="h-5 w-5" />
            {isToday ? "Snap Meal" : "Snap a meal for today"}
          </Button>
        </div>
      </div>
    </Card>
  );
}

function SobrietyCard({
  data,
  isToday,
  onChanged,
  onLogDrink,
}: {
  data: DashboardPayload;
  isToday: boolean;
  onChanged: () => void;
  onLogDrink: () => void;
}) {
  const s = data.sobriety;
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const next = s.nextMilestone;
  const centsPerDay = s.baselineWeeklySpendCents / 7;
  const daysToNext =
    next && centsPerDay > 0
      ? Math.ceil((next.targetCents - s.netMoneySavedCents) / centsPerDay)
      : null;

  const markDry = async () => {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/sobriety/day/${data.localDate}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "alcohol_free" }),
      });
      if (!res.ok) throw new Error(await errorMessage(res, "Couldn't save your check-in."));
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save your check-in.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card className="border-emerald-500/25 bg-gradient-to-br from-emerald-500/15 via-zinc-900/70 to-zinc-900/70">
      <CardHeader>
        <CardTitle>
          <Link href="/sobriety" className="flex items-center gap-2 hover:text-emerald-300">
            <PiggyBank className="h-4 w-4 text-emerald-400" />
            Alcohol-free savings
          </Link>
        </CardTitle>
        <Badge variant={s.currentStreakDays > 0 ? "emerald" : "default"}>
          <Flame className="h-3 w-3" />
          {s.currentStreakDays} dry {s.currentStreakDays === 1 ? "day" : "days"}
        </Badge>
      </CardHeader>
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
        <div>
          <span className="text-3xl font-bold tabular-nums tracking-tight text-emerald-300">
            {formatCurrency(s.netMoneySavedCents)}
          </span>
          <span className="ml-1.5 text-sm text-zinc-400">saved</span>
        </div>
        <div className="text-sm text-zinc-400">
          <span className="font-semibold tabular-nums text-zinc-200">
            {s.emptyKcalAvoided.toLocaleString()}
          </span>{" "}
          empty kcal avoided
        </div>
      </div>

      {next && (
        <div className="mt-4">
          <div className="mb-1.5 flex justify-between gap-3 text-xs">
            <span className="truncate text-zinc-300">Next: {next.title}</span>
            <span className="shrink-0 tabular-nums text-zinc-400">
              {formatCurrency(next.targetCents)}
              {daysToNext != null && ` in ~${daysToNext}d`}
            </span>
          </div>
          <ProgressBar value={s.netMoneySavedCents} max={next.targetCents} />
        </div>
      )}

      <div className="mt-4 grid grid-cols-2 gap-2.5">
        {s.todayStatus === "drank" ? (
          // Marking dry would erase the logged drinks, so that change goes through the log form.
          <div className="flex h-10 items-center justify-center rounded-xl bg-zinc-800/70 text-sm text-zinc-300">
            Drink logged
          </div>
        ) : s.todayStatus === "alcohol_free" ? (
          <div className="flex h-10 items-center justify-center gap-2 rounded-xl bg-emerald-500/15 text-sm font-semibold text-emerald-300">
            <Check className="h-4 w-4" />
            {isToday ? "Dry today" : "Dry day"}
          </div>
        ) : (
          <Button className="whitespace-nowrap px-2" onClick={markDry} disabled={saving}>
            <Check className="h-4 w-4" />
            {saving ? "Saving…" : isToday ? "Mark Dry Today" : "Mark Dry"}
          </Button>
        )}
        <Button variant="outline" onClick={onLogDrink}>
          <Wine className="h-4 w-4" />
          {s.todayStatus === "drank" ? "Edit log" : "Log Drink"}
        </Button>
      </div>
      {error && <p role="alert" className="mt-2 text-xs text-rose-400">{error}</p>}
    </Card>
  );
}

function LiftingCard({ data }: { data: DashboardPayload }) {
  const { activeProgram, upNextTemplate, completedThisWeek, activeUnfinishedWorkout } = data.lifting;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Dumbbell className="h-4 w-4 text-violet-400" />
          {activeProgram ? "Up next" : "Lifting"}
        </CardTitle>
        {activeProgram && (
          <Badge variant="violet">
            Week {activeProgram.currentWeek} of {activeProgram.durationWeeks}
          </Badge>
        )}
      </CardHeader>

      {activeUnfinishedWorkout && (
        <Link
          href="/lift"
          className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-3 hover:bg-amber-500/15"
        >
          <div className="min-w-0">
            <div className="text-xs text-amber-300">Workout in progress</div>
            <div className="truncate text-sm font-semibold">{activeUnfinishedWorkout.name}</div>
          </div>
          <span className="shrink-0 text-sm font-semibold text-amber-300">Resume</span>
        </Link>
      )}

      {activeProgram ? (
        <>
          {upNextTemplate ? (
            <>
              <div className="text-lg font-semibold leading-snug">{upNextTemplate.name}</div>
              <p className="mt-0.5 text-sm text-zinc-400">
                {upNextTemplate.estimatedMinutes} min, {upNextTemplate.exercises.length} exercises
              </p>
              {upNextTemplate.exercises.length > 0 && (
                <p className="mt-2 line-clamp-2 text-sm text-zinc-300">
                  {upNextTemplate.exercises.map((e) => e.name).join(", ")}
                </p>
              )}
            </>
          ) : (
            <p className="text-sm text-zinc-400">{activeProgram.name} has no sessions yet.</p>
          )}
          <div className="mt-4">
            <div className="mb-1.5 flex justify-between gap-3 text-xs text-zinc-400">
              <span className="truncate">{activeProgram.name}</span>
              <span className="shrink-0 tabular-nums">
                {completedThisWeek}/{activeProgram.daysPerWeek} this week
              </span>
            </div>
            <ProgressBar
              value={completedThisWeek}
              max={activeProgram.daysPerWeek}
              colorClass="bg-violet-500"
            />
          </div>
          {!activeUnfinishedWorkout && (
            <Link href="/lift" className={cn(LINK_PRIMARY, "mt-4 w-full")}>
              <Play className="h-4 w-4" />
              Go to workout
            </Link>
          )}
        </>
      ) : (
        <>
          <p className="text-sm text-zinc-400">
            Tell Gemini your goal, schedule and equipment, and get a full progressive program.
            {completedThisWeek > 0 &&
              ` You've finished ${completedThisWeek} ${completedThisWeek === 1 ? "workout" : "workouts"} this week.`}
          </p>
          <Link href="/plans" className={cn(LINK_PRIMARY, "mt-4 w-full")}>
            <Sparkles className="h-4 w-4" />
            Build My AI Lifting Plan with Gemini
          </Link>
        </>
      )}
    </Card>
  );
}

function ScaleCard({ data, onSync }: { data: DashboardPayload; onSync: () => void }) {
  const { latestMeasurement: m, trendWeightKg, weightDelta7dKg } = data.bodyComp;
  const units = data.settings.unitSystem;
  const delta = displayWeightNumber(weightDelta7dKg, units);
  const leanKg =
    m?.leanMassKg ?? (m?.bodyFatPct != null ? m.weightKg * (1 - m.bodyFatPct / 100) : null);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Scale className="h-4 w-4 text-sky-400" />
          GE scale
        </CardTitle>
        {m && <span className="text-xs text-zinc-400">{formatShortDate(m.localDate)}</span>}
      </CardHeader>
      {m ? (
        <dl className="grid grid-cols-2 gap-x-4 gap-y-4">
          <Stat label="Weight" value={formatWeight(m.weightKg, units)} large />
          <Stat
            label="Trend weight"
            value={formatWeight(trendWeightKg, units)}
            note={
              delta == null
                ? undefined
                : `${delta > 0 ? "+" : ""}${delta} ${units === "metric" ? "kg" : "lb"} in 7 days`
            }
            large
          />
          <Stat label="Body fat" value={m.bodyFatPct != null ? `${m.bodyFatPct.toFixed(1)}%` : "—"} />
          <Stat label="Lean mass" value={formatWeight(leanKg, units)} />
        </dl>
      ) : (
        <p className="text-sm text-zinc-400">
          No weigh-ins yet. Upload a Fit Profile screenshot, or{" "}
          <Link href="/settings#ge-scale" className="text-emerald-400 hover:underline">
            set up automatic sync
          </Link>
          .
        </p>
      )}
      <Button variant="secondary" className="mt-4 w-full" onClick={onSync}>
        <Camera className="h-4 w-4" />
        Sync Screenshot / Log
      </Button>
    </Card>
  );
}

function Stat({
  label,
  value,
  note,
  large,
}: {
  label: string;
  value: string;
  note?: string;
  large?: boolean;
}) {
  return (
    <div>
      <dt className="text-xs text-zinc-400">{label}</dt>
      <dd className={cn("mt-0.5 font-semibold tabular-nums", large ? "text-xl" : "text-base")}>
        {value}
      </dd>
      {note && <dd className="text-xs tabular-nums text-zinc-400">{note}</dd>}
    </div>
  );
}

function Feed({
  data,
  isToday,
  onChanged,
  onSnap,
}: {
  data: DashboardPayload;
  isToday: boolean;
  onChanged: () => void;
  onSnap: () => void;
}) {
  const { meals } = data.nutrition;
  const { todayWorkouts } = data.lifting;
  const units = data.settings.unitSystem;

  return (
    <section className="space-y-3">
      <h2 className="text-sm font-semibold text-zinc-100">
        {isToday ? "Today's meals and workouts" : "Meals and workouts"}
      </h2>
      {meals.length === 0 && todayWorkouts.length === 0 && (
        <Card className="flex flex-col items-center py-8 text-center">
          <Utensils className="h-6 w-6 text-zinc-500" />
          <p className="mt-3 text-sm text-zinc-300">
            {isToday ? "Nothing logged yet today." : "Nothing was logged this day."}
          </p>
          {isToday && (
            <Button variant="secondary" className="mt-4" onClick={onSnap}>
              Log your first meal
            </Button>
          )}
        </Card>
      )}
      {meals.map((meal) => (
        <MealCard key={meal.id} meal={meal} onDeleted={onChanged} />
      ))}
      {todayWorkouts.map((workout) => (
        <Card key={workout.id} className="p-3.5 sm:p-4">
          <div className="flex items-start gap-3">
            <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-violet-500/15">
              <Dumbbell className="h-6 w-6 text-violet-400" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold">{workout.name}</span>
                <Badge variant="violet">Workout</Badge>
                {workout.exercises.some((e) => e.pr) && (
                  <Badge variant="amber">
                    <Trophy className="h-3 w-3" /> PR
                  </Badge>
                )}
              </div>
              <p className="mt-1 text-xs tabular-nums text-zinc-400">
                {workout.exercises.reduce((sum, e) => sum + e.sets, 0)} sets,{" "}
                {(displayWeightNumber(workout.totalVolumeKg, units, 0) ?? 0).toLocaleString()}{" "}
                {units === "metric" ? "kg" : "lb"} volume
              </p>
              <ul className="mt-2 space-y-1">
                {workout.exercises.map((e) => (
                  <li key={e.exercise} className="flex justify-between gap-3 text-sm">
                    <span className="truncate text-zinc-300">{e.exercise}</span>
                    <span className="shrink-0 tabular-nums text-zinc-400">
                      {e.topWeightKg > 0 ? `${formatWeight(e.topWeightKg, units)} × ` : ""}
                      {e.topReps}
                      {e.topWeightKg > 0 ? "" : " reps"}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </Card>
      ))}
    </section>
  );
}

type Meal = DashboardPayload["nutrition"]["meals"][number];

function MealCard({ meal, onDeleted }: { meal: Meal; onDeleted: () => void }) {
  const [expanded, setExpanded] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const confirmTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(confirmTimer.current), []);

  const onDelete = async () => {
    clearTimeout(confirmTimer.current);
    if (!confirming) {
      setConfirming(true);
      confirmTimer.current = setTimeout(() => setConfirming(false), 4000);
      return;
    }
    setDeleting(true);
    setError(null);
    try {
      const res = await fetch(`/api/meals/${meal.id}`, { method: "DELETE" });
      if (!res.ok) throw new Error(await errorMessage(res, "Couldn't delete this meal."));
      onDeleted();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't delete this meal.");
      setDeleting(false);
      setConfirming(false);
    }
  };

  return (
    <Card className={cn("p-3.5 sm:p-4", deleting && "opacity-50")}>
      <div className="flex items-start gap-3">
        {meal.imagePath ? (
          <img
            src={`/api/media/${meal.imagePath}`}
            alt=""
            loading="lazy"
            className="h-14 w-14 shrink-0 rounded-xl bg-zinc-800 object-cover"
          />
        ) : (
          <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-zinc-800">
            <Utensils className="h-5 w-5 text-zinc-400" />
          </div>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-sm font-semibold">{meal.title}</span>
            <Badge className="capitalize">{meal.mealType}</Badge>
          </div>
          <p className="mt-1 text-sm tabular-nums text-zinc-400">
            <span className="font-semibold text-zinc-200">{meal.totalCalories} kcal</span>
            <span className="ml-2.5 font-semibold text-emerald-400">
              {Math.round(meal.totalProteinG)}g P
            </span>
            <span className="ml-2.5">{Math.round(meal.totalCarbsG)}g C</span>
            <span className="ml-2.5">{Math.round(meal.totalFatG)}g F</span>
          </p>
          {meal.items.length > 0 && (
            <button
              onClick={() => setExpanded((v) => !v)}
              aria-expanded={expanded}
              className="mt-1.5 inline-flex cursor-pointer items-center gap-1 py-1 text-xs font-medium text-zinc-400 hover:text-zinc-100"
            >
              {meal.items.length} {meal.items.length === 1 ? "item" : "items"}
              <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", expanded && "rotate-180")} />
            </button>
          )}
        </div>
        <button
          onClick={onDelete}
          disabled={deleting}
          aria-label={confirming ? `Confirm deleting ${meal.title}` : `Delete ${meal.title}`}
          className={cn(
            "flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold transition",
            confirming
              ? "bg-rose-500/20 text-rose-300"
              : "text-zinc-500 hover:bg-zinc-800 hover:text-rose-400"
          )}
        >
          <Trash2 className="h-4 w-4" />
          {confirming && "Delete?"}
        </button>
      </div>
      {expanded && (
        <ul className="mt-3 space-y-2.5 border-t border-zinc-800 pt-3">
          {meal.items.map((item) => (
            <li key={item.id} className="flex justify-between gap-3 text-sm">
              <div className="min-w-0">
                <div className="text-zinc-200">{item.name}</div>
                <div className="text-xs text-zinc-500">{item.portionDescription}</div>
              </div>
              <div className="shrink-0 text-right tabular-nums">
                <div className="text-zinc-300">{item.calories} kcal</div>
                <div className="text-xs text-zinc-500">
                  {Math.round(item.proteinG)}P / {Math.round(item.carbsG)}C / {Math.round(item.fatG)}F
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
      {error && <p role="alert" className="mt-2 text-xs text-rose-400">{error}</p>}
    </Card>
  );
}
