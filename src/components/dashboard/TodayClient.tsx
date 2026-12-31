"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  Camera,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Droplets,
  Dumbbell,
  Flame,
  Pencil,
  Pill,
  Play,
  Plus,
  RotateCcw,
  Scale,
  Settings2,
  Sparkles,
  Thermometer,
  Trash2,
  Trophy,
  Utensils,
  X,
} from "lucide-react";
import type { DashboardPayload } from "@/app/api/dashboard/route";
import { useQuickCapture } from "@/components/layout/QuickCaptureContext";
import { MealEditModal } from "@/components/meals/MealEditModal";
import { SupplementStackModal } from "@/components/supplements/SupplementStackModal";
import { SUPPLEMENT_PRESETS, TIMING_LABELS } from "@/lib/supplements-shared";
import {
  Badge,
  Button,
  Card,
  Input,
  ProgressBar,
} from "@/components/ui/primitives";
import {
  cn,
  displayWeightNumber,
  formatShortDate,
  formatWater,
  formatWeight,
  ozToMl,
  shiftLocalDate,
} from "@/lib/utils";

const SETUP_DISMISSED_KEY = "swole:setup-callout-dismissed";
const COLLAPSED_SECTIONS_KEY = "swole:today-collapsed";

type TodaySectionId = "macros" | "meals" | "workouts" | "hydration" | "supplements" | "lifting" | "scale";
type CollapsedState = Partial<Record<TodaySectionId, boolean>>;

function useCollapsedSections() {
  const [collapsed, setCollapsed] = useState<CollapsedState>({});

  useEffect(() => {
    try {
      const raw = localStorage.getItem(COLLAPSED_SECTIONS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") setCollapsed(parsed as CollapsedState);
      }
    } catch {
      // Ignore storage errors in private browsing.
    }
  }, []);

  const toggle = useCallback((id: TodaySectionId) => {
    setCollapsed((prev) => {
      const next = { ...prev, [id]: !prev[id] };
      try {
        localStorage.setItem(COLLAPSED_SECTIONS_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage errors.
      }
      return next;
    });
  }, []);

  return { collapsed, toggle };
}

function CollapsibleHeader({
  title,
  collapsed,
  onToggle,
  summary,
  badge,
  action,
}: {
  title: React.ReactNode;
  collapsed: boolean;
  onToggle: () => void;
  summary?: React.ReactNode;
  badge?: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <div className={cn("flex items-center justify-between gap-2", !collapsed && "mb-3")}>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={!collapsed}
        className="flex min-w-0 flex-1 cursor-pointer items-center justify-between gap-2 rounded-lg py-0.5 text-left transition hover:opacity-85"
      >
        <span className="flex min-w-0 items-center gap-2 text-sm font-semibold tracking-tight text-zinc-100">
          <ChevronDown
            className={cn(
              "h-4 w-4 shrink-0 text-zinc-400 transition-transform duration-200",
              collapsed && "-rotate-90"
            )}
          />
          <span className="flex min-w-0 items-center gap-2 truncate">{title}</span>
        </span>
        <span className="flex shrink-0 items-center gap-2">
          {collapsed && summary && (
            <span className="text-xs font-medium tabular-nums text-zinc-400">{summary}</span>
          )}
          {badge}
        </span>
      </button>
      {action}
    </div>
  );
}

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
  const { collapsed, toggle } = useCollapsedSections();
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
        <div className="flex flex-wrap items-center gap-2">
          <SickDayToggle
            localDate={data.localDate}
            isSick={data.dayStatus.isSick}
            note={data.dayStatus.note}
            onChanged={notifyDataChanged}
          />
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
      </div>

      {data.dayStatus.isSick && (
        <SickDayBanner
          key={data.localDate}
          localDate={data.localDate}
          isToday={isToday}
          initialNote={data.dayStatus.note ?? ""}
          onChanged={notifyDataChanged}
        />
      )}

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
            collapsed={Boolean(collapsed.macros)}
            onToggle={() => toggle("macros")}
            onSnap={() => openCapture("meal", data.localDate)}
          />
          <MealsSection
            data={data}
            isToday={isToday}
            collapsed={Boolean(collapsed.meals)}
            onToggle={() => toggle("meals")}
            onChanged={notifyDataChanged}
            onSnap={() => openCapture("meal", data.localDate)}
          />
          <WorkoutsSection
            data={data}
            isToday={isToday}
            collapsed={Boolean(collapsed.workouts)}
            onToggle={() => toggle("workouts")}
          />
        </div>
        <div className="space-y-4 sm:space-y-5 lg:col-span-5">
          <HydrationCard
            data={data}
            collapsed={Boolean(collapsed.hydration)}
            onToggle={() => toggle("hydration")}
            onChanged={notifyDataChanged}
            onOpenModal={() => openCapture("water", data.localDate)}
          />
          <SupplementsCard
            data={data}
            collapsed={Boolean(collapsed.supplements)}
            onToggle={() => toggle("supplements")}
            onChanged={notifyDataChanged}
          />
          <LiftingCard
            data={data}
            collapsed={Boolean(collapsed.lifting)}
            onToggle={() => toggle("lifting")}
          />
          <ScaleCard
            data={data}
            collapsed={Boolean(collapsed.scale)}
            onToggle={() => toggle("scale")}
            onSync={() => openCapture("scale")}
          />
        </div>
      </div>
    </div>
  );
}

function SickDayToggle({
  localDate,
  isSick,
  note,
  onChanged,
}: {
  localDate: string;
  isSick: boolean;
  note: string | null;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState(false);

  const toggle = async () => {
    setBusy(true);
    try {
      const res = await fetch(`/api/day-status/${encodeURIComponent(localDate)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isSick: !isSick, note: !isSick ? note : null }),
      });
      if (res.ok) onChanged();
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      type="button"
      disabled={busy}
      onClick={toggle}
      aria-pressed={isSick}
      className={cn(
        "inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition active:scale-[0.98] disabled:opacity-50",
        isSick
          ? "border-amber-500/40 bg-amber-500/15 text-amber-300 hover:bg-amber-500/20"
          : "border-zinc-800 bg-zinc-900/70 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
      )}
    >
      <Thermometer className="h-3.5 w-3.5" />
      {isSick ? "Sick day" : "Mark sick"}
    </button>
  );
}

function SickDayBanner({
  localDate,
  isToday,
  initialNote,
  onChanged,
}: {
  localDate: string;
  isToday: boolean;
  initialNote: string;
  onChanged: () => void;
}) {
  const [note, setNote] = useState(initialNote);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const saveStatus = async (nextIsSick: boolean, nextNote: string) => {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/day-status/${encodeURIComponent(localDate)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isSick: nextIsSick, note: nextNote.trim() || null }),
      });
      if (!res.ok) throw new Error(await errorMessage(res, "Couldn't update sick day status."));
      if (nextIsSick) {
        setSaved(true);
        setTimeout(() => setSaved(false), 2000);
      }
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't update sick day status.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="rounded-2xl border border-amber-500/35 bg-amber-500/10 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <Thermometer className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
          <div>
            <p className="text-sm font-semibold text-zinc-100">
              {isToday ? "Marked as a sick day — rest up" : "Marked as a sick day"}
            </p>
            <p className="mt-0.5 text-xs text-amber-200">
              Hydration &amp; supplement streaks are paused, today is excluded from Adaptive TDEE, and
              AI Coach knows you&apos;re recovering.
            </p>
          </div>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={saving}
          onClick={() => void saveStatus(false, "")}
        >
          Clear sick day
        </Button>
      </div>
      <form
        className="mt-3 flex flex-col gap-2 sm:flex-row"
        onSubmit={(e) => {
          e.preventDefault();
          void saveStatus(true, note);
        }}
      >
        <Input
          value={note}
          maxLength={300}
          onChange={(e) => {
            setNote(e.target.value);
            if (saved) setSaved(false);
          }}
          placeholder="Optional note (e.g. head cold, sore throat, taking a rest day)"
          className="h-9 flex-1 text-xs"
        />
        <Button
          type="submit"
          size="sm"
          variant="secondary"
          disabled={saving || note.trim() === initialNote.trim()}
          className="h-9 shrink-0"
        >
          {saved ? "Saved" : saving ? "Saving…" : "Save note"}
        </Button>
      </form>
      {error && (
        <p role="alert" className="mt-2 text-xs text-rose-400">
          {error}
        </p>
      )}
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
            : `Set your macro targets, profile and GE scale sync${geminiConfigured ? "." : ", then add a Gemini API key."}`}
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
  collapsed,
  onToggle,
  onSnap,
}: {
  data: DashboardPayload;
  isToday: boolean;
  collapsed: boolean;
  onToggle: () => void;
  onSnap: () => void;
}) {
  const { nutrition: n, goal } = data;
  const calorieTarget = goal?.targetCalories ?? 2200;
  const proteinTarget = goal?.targetProteinG ?? 180;
  const proteinLeft = Math.ceil(n.remainingProteinG);
  const remaining = calorieTarget - n.calories;
  const secondary = [
    { label: "Carbs", value: n.carbsG, target: goal?.targetCarbsG ?? 210, color: "bg-sky-400" },
    { label: "Fat", value: n.fatG, target: goal?.targetFatG ?? 70, color: "bg-amber-400" },
    { label: "Fiber", value: n.fiberG, target: goal?.targetFiberG ?? 30, color: "bg-violet-400" },
  ];

  return (
    <Card>
      <CollapsibleHeader
        title={
          <>
            <Utensils className="h-4 w-4 shrink-0 text-emerald-400" />
            <span>Calories &amp; macros</span>
          </>
        }
        collapsed={collapsed}
        onToggle={onToggle}
        summary={
          <>
            {Math.abs(remaining).toLocaleString()} {remaining < 0 ? "kcal over" : "kcal left"} ·{" "}
            <span className="text-emerald-400">{Math.round(n.proteinG)}</span>/{proteinTarget}g P
          </>
        }
      />
      {!collapsed && (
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
      )}
    </Card>
  );
}

function HydrationCard({
  data,
  collapsed,
  onToggle,
  onChanged,
  onOpenModal,
}: {
  data: DashboardPayload;
  collapsed: boolean;
  onToggle: () => void;
  onChanged: () => void;
  onOpenModal: () => void;
}) {
  const h = data.hydration;
  const units = data.settings.unitSystem;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const quickAmounts =
    units === "metric"
      ? [
          { label: "+250 ml", ml: 250 },
          { label: "+500 ml", ml: 500 },
          { label: "+750 ml", ml: 750 },
          { label: "+1 L", ml: 1000 },
        ]
      : [
          { label: "+8 oz", ml: ozToMl(8) },
          { label: "+16 oz", ml: ozToMl(16) },
          { label: "+24 oz", ml: ozToMl(24) },
          { label: "+32 oz", ml: ozToMl(32) },
        ];

  const lastEntry = h.entries.length > 0 ? h.entries[h.entries.length - 1] : null;

  const quickAdd = async (amountMl: number) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/hydration", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          localDate: data.localDate,
          amountMl,
          drinkType: "water",
        }),
      });
      if (!res.ok) throw new Error(await errorMessage(res, "Couldn't log water."));
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't log water.");
    } finally {
      setBusy(false);
    }
  };

  const undoLast = async () => {
    if (!lastEntry) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/hydration/${encodeURIComponent(lastEntry.id)}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error(await errorMessage(res, "Couldn't undo entry."));
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't undo entry.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CollapsibleHeader
        title={
          <>
            <Droplets className="h-4 w-4 shrink-0 text-sky-400" />
            <span>Hydration</span>
          </>
        }
        collapsed={collapsed}
        onToggle={onToggle}
        summary={
          <>
            {formatWater(h.totalMl, units)} / {formatWater(h.targetMl, units)}
          </>
        }
        badge={
          h.hitGoal ? (
            <Badge variant="sky">
              <Check className="h-3 w-3" />
              {h.streakDays > 1 ? `Goal hit · ${h.streakDays}d` : "Goal hit"}
            </Badge>
          ) : h.streakDays > 0 ? (
            <Badge variant="sky">
              <Flame className="h-3 w-3" />
              {h.streakDays}d streak
            </Badge>
          ) : !collapsed ? (
            <span className="text-xs tabular-nums text-zinc-400">{h.progressPct}%</span>
          ) : undefined
        }
      />

      {!collapsed && (
        <>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div className="tabular-nums">
              <span className="text-2xl font-bold tracking-tight text-sky-400">
                {formatWater(h.totalMl, units)}
              </span>
              <span className="ml-1.5 text-sm text-zinc-400">/ {formatWater(h.targetMl, units)}</span>
            </div>
            <span className="text-xs text-zinc-400">
              {h.hitGoal
                ? `${h.entries.length} ${h.entries.length === 1 ? "pour" : "pours"} logged`
                : `${formatWater(h.remainingMl, units)} to go`}
            </span>
          </div>

          <ProgressBar
            value={h.totalMl}
            max={h.targetMl}
            colorClass="bg-sky-400"
            className="mt-2.5 h-2.5"
          />

          <div className="mt-3.5 grid grid-cols-4 gap-2">
            {quickAmounts.map((q) => (
              <button
                key={q.label}
                type="button"
                disabled={busy}
                onClick={() => quickAdd(q.ml)}
                className="h-9 rounded-xl border border-zinc-800 bg-zinc-950/60 text-xs font-semibold tabular-nums text-zinc-200 transition hover:border-sky-500/50 hover:bg-sky-500/10 hover:text-sky-300 active:scale-[0.97] disabled:opacity-50 cursor-pointer"
              >
                {q.label}
              </button>
            ))}
          </div>

          <div className="mt-2.5 flex items-center gap-2">
            <Button variant="outline" size="sm" className="flex-1" onClick={onOpenModal}>
              <Plus className="h-3.5 w-3.5" />
              Custom / Log ({h.entries.length})
            </Button>
            {lastEntry && (
              <Button
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={undoLast}
                title={`Undo ${formatWater(lastEntry.amountMl, units)}`}
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Undo
              </Button>
            )}
          </div>

          {error && (
            <p role="alert" className="mt-2 text-xs text-rose-400">
              {error}
            </p>
          )}
        </>
      )}
    </Card>
  );
}

function SupplementsCard({
  data,
  collapsed,
  onToggle,
  onChanged,
}: {
  data: DashboardPayload;
  collapsed: boolean;
  onToggle: () => void;
  onChanged: () => void;
}) {
  const s = data.supplements;
  const [busyId, setBusyId] = useState<string | null>(null);
  const [manageOpen, setManageOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggleItem = async (supplementId: string, nextTaken: boolean) => {
    setBusyId(supplementId);
    setError(null);
    try {
      const res = await fetch("/api/supplements/log", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          supplementId,
          localDate: data.localDate,
          taken: nextTaken,
        }),
      });
      if (!res.ok) throw new Error(await errorMessage(res, "Couldn't update supplement."));
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't update supplement.");
    } finally {
      setBusyId(null);
    }
  };

  const takeAll = async () => {
    setBusyId("__all__");
    setError(null);
    try {
      const res = await fetch("/api/supplements/log", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          takeAll: true,
          taken: true,
          localDate: data.localDate,
        }),
      });
      if (!res.ok) throw new Error(await errorMessage(res, "Couldn't mark stack taken."));
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't mark stack taken.");
    } finally {
      setBusyId(null);
    }
  };

  const quickAddPreset = async (preset: (typeof SUPPLEMENT_PRESETS)[number]) => {
    setBusyId(preset.name);
    setError(null);
    try {
      const res = await fetch("/api/supplements", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(preset),
      });
      if (!res.ok) throw new Error(await errorMessage(res, "Couldn't add supplement."));
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't add supplement.");
    } finally {
      setBusyId(null);
    }
  };

  const distinctTimings = new Set(s.items.map((i) => i.timing));
  const showTimingTag = distinctTimings.size > 1;

  return (
    <>
      <Card>
        <CollapsibleHeader
          title={
            <>
              <Pill className="h-4 w-4 shrink-0 text-emerald-400" />
              <span>Supplements</span>
            </>
          }
          collapsed={collapsed}
          onToggle={onToggle}
          badge={
            s.totalCount > 0 ? (
              s.allTaken ? (
                <Badge variant="emerald">
                  <Check className="h-3 w-3" />
                  {s.streakDays > 1 ? `All taken · ${s.streakDays}d` : "All taken"}
                </Badge>
              ) : (
                <span className="text-xs tabular-nums text-zinc-400">
                  {s.takenCount}/{s.totalCount}
                  {s.streakDays > 0 ? ` · ${s.streakDays}d` : ""}
                </span>
              )
            ) : collapsed ? (
              <span className="text-xs text-zinc-500">Not set</span>
            ) : undefined
          }
          action={
            <button
              type="button"
              onClick={() => setManageOpen(true)}
              aria-label="Edit supplement stack"
              className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 transition cursor-pointer"
            >
              <Settings2 className="h-4 w-4" />
            </button>
          }
        />

        {!collapsed && (
          <>
            {s.totalCount === 0 ? (
              <div className="space-y-3">
                <p className="text-xs text-zinc-400">
                  Tap to build your daily stack (1-tap check-offs each day):
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {SUPPLEMENT_PRESETS.slice(0, 4).map((p) => (
                    <button
                      key={p.name}
                      type="button"
                      disabled={busyId !== null}
                      onClick={() => quickAddPreset(p)}
                      className="inline-flex items-center gap-1 rounded-full border border-zinc-800 bg-zinc-950/60 px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-emerald-500/50 hover:bg-emerald-500/10 hover:text-emerald-300 disabled:opacity-50 cursor-pointer"
                    >
                      <Plus className="h-3 w-3" />
                      {p.name.replace(" Monohydrate", "").replace(" Fish Oil", "")}
                      <span className="text-zinc-500">{p.dosage}</span>
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setManageOpen(true)}
                    className="inline-flex items-center gap-1 rounded-full border border-dashed border-zinc-700 px-2.5 py-1.5 text-xs font-medium text-zinc-400 hover:border-zinc-500 hover:text-zinc-200 transition cursor-pointer"
                  >
                    + Custom
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="space-y-1.5">
                  {s.items.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      disabled={busyId !== null}
                      onClick={() => toggleItem(item.id, !item.taken)}
                      aria-pressed={item.taken}
                      className={cn(
                        "flex w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-sm transition active:scale-[0.99] disabled:opacity-60 cursor-pointer",
                        item.taken
                          ? "border-emerald-500/40 bg-emerald-500/10 text-zinc-100"
                          : "border-zinc-800 bg-zinc-950/60 text-zinc-300 hover:border-zinc-700"
                      )}
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        <span
                          className={cn(
                            "flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition",
                            item.taken
                              ? "border-emerald-500 bg-emerald-500 text-zinc-950"
                              : "border-zinc-700 bg-zinc-900"
                          )}
                        >
                          {item.taken && <Check className="h-3.5 w-3.5 stroke-[3]" />}
                        </span>
                        <span className={cn("truncate font-medium", item.taken && "text-zinc-100")}>
                          {item.name}
                        </span>
                        {item.dosage && (
                          <span className="shrink-0 text-xs text-zinc-400">{item.dosage}</span>
                        )}
                      </span>
                      {showTimingTag && item.timing !== "anytime" && (
                        <span className="shrink-0 text-[11px] text-zinc-500">
                          {TIMING_LABELS[item.timing]}
                        </span>
                      )}
                    </button>
                  ))}
                </div>

                {!s.allTaken && s.totalCount > 1 && (
                  <Button
                    variant="secondary"
                    size="sm"
                    className="mt-3 w-full"
                    disabled={busyId !== null}
                    onClick={takeAll}
                  >
                    <Check className="h-3.5 w-3.5" />
                    {busyId === "__all__" ? "Saving…" : "Mark all taken"}
                  </Button>
                )}
              </>
            )}

            {error && (
              <p role="alert" className="mt-2 text-xs text-rose-400">
                {error}
              </p>
            )}
          </>
        )}
      </Card>

      <SupplementStackModal open={manageOpen} onClose={() => setManageOpen(false)} />
    </>
  );
}

function LiftingCard({
  data,
  collapsed,
  onToggle,
}: {
  data: DashboardPayload;
  collapsed: boolean;
  onToggle: () => void;
}) {
  const { activeProgram, upNextTemplate, completedThisWeek, activeUnfinishedWorkout } = data.lifting;

  return (
    <Card>
      <CollapsibleHeader
        title={
          <>
            <Dumbbell className="h-4 w-4 shrink-0 text-violet-400" />
            <span>{activeProgram ? "Up next" : "Lifting"}</span>
          </>
        }
        collapsed={collapsed}
        onToggle={onToggle}
        summary={
          activeUnfinishedWorkout
            ? `In progress · ${activeUnfinishedWorkout.name}`
            : activeProgram
              ? `${upNextTemplate?.name ?? activeProgram.name} · ${completedThisWeek}/${activeProgram.daysPerWeek}`
              : `${completedThisWeek} this week`
        }
        badge={
          !collapsed && activeProgram ? (
            <Badge variant="violet">
              Week {activeProgram.currentWeek} of {activeProgram.durationWeeks}
            </Badge>
          ) : undefined
        }
      />

      {!collapsed && (
        <>
          {data.dayStatus.isSick && (
            <div className="mb-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
              Rest day recommended while sick — your plan picks right back up when you&apos;re ready.
            </div>
          )}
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
        </>
      )}
    </Card>
  );
}

function ScaleCard({
  data,
  collapsed,
  onToggle,
  onSync,
}: {
  data: DashboardPayload;
  collapsed: boolean;
  onToggle: () => void;
  onSync: () => void;
}) {
  const { latestMeasurement: m, trendWeightKg, weightDelta7dKg } = data.bodyComp;
  const units = data.settings.unitSystem;
  const delta = displayWeightNumber(weightDelta7dKg, units);
  const leanKg =
    m?.leanMassKg ?? (m?.bodyFatPct != null ? m.weightKg * (1 - m.bodyFatPct / 100) : null);

  return (
    <Card>
      <CollapsibleHeader
        title={
          <>
            <Scale className="h-4 w-4 shrink-0 text-sky-400" />
            <span>GE scale</span>
          </>
        }
        collapsed={collapsed}
        onToggle={onToggle}
        summary={
          m
            ? `${formatWeight(m.weightKg, units)} · Trend ${formatWeight(trendWeightKg, units)}`
            : "No weigh-ins"
        }
        badge={
          !collapsed && m ? (
            <span className="text-xs text-zinc-400">{formatShortDate(m.localDate)}</span>
          ) : undefined
        }
      />
      {!collapsed && (
        <>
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
        </>
      )}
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

function MealsSection({
  data,
  isToday,
  collapsed,
  onToggle,
  onChanged,
  onSnap,
}: {
  data: DashboardPayload;
  isToday: boolean;
  collapsed: boolean;
  onToggle: () => void;
  onChanged: () => void;
  onSnap: () => void;
}) {
  const { meals, calories } = data.nutrition;
  const summaryText =
    meals.length > 0
      ? `${meals.length} ${meals.length === 1 ? "meal" : "meals"} · ${calories.toLocaleString()} kcal`
      : "None yet";

  return (
    <section className="space-y-3">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={!collapsed}
        className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl px-1 py-1 text-left transition hover:opacity-85"
      >
        <span className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
          <ChevronDown
            className={cn(
              "h-4 w-4 text-zinc-400 transition-transform duration-200",
              collapsed && "-rotate-90"
            )}
          />
          <Utensils className="h-4 w-4 text-emerald-400" />
          {isToday ? "Today's meals" : "Meals"}
        </span>
        <span className="text-xs font-medium tabular-nums text-zinc-400">{summaryText}</span>
      </button>
      {!collapsed && (
        <>
          {meals.length === 0 ? (
            <Card className="flex flex-col items-center py-6 text-center">
              <Utensils className="h-5 w-5 text-zinc-500" />
              <p className="mt-2.5 text-sm text-zinc-300">
                {isToday ? "No meals logged yet today." : "No meals were logged this day."}
              </p>
              {isToday && (
                <Button variant="secondary" size="sm" className="mt-3.5" onClick={onSnap}>
                  Log your first meal
                </Button>
              )}
            </Card>
          ) : (
            meals.map((meal) => <MealCard key={meal.id} meal={meal} onChanged={onChanged} />)
          )}
        </>
      )}
    </section>
  );
}

function WorkoutsSection({
  data,
  isToday,
  collapsed,
  onToggle,
}: {
  data: DashboardPayload;
  isToday: boolean;
  collapsed: boolean;
  onToggle: () => void;
}) {
  const { todayWorkouts } = data.lifting;
  const units = data.settings.unitSystem;
  const totalSets = todayWorkouts.reduce(
    (sum, w) => sum + w.exercises.reduce((s, e) => s + e.sets, 0),
    0
  );
  const summaryText =
    todayWorkouts.length > 0
      ? `${todayWorkouts.length} ${todayWorkouts.length === 1 ? "workout" : "workouts"} · ${totalSets} sets`
      : "None yet";

  return (
    <section className="space-y-3">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={!collapsed}
        className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl px-1 py-1 text-left transition hover:opacity-85"
      >
        <span className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
          <ChevronDown
            className={cn(
              "h-4 w-4 text-zinc-400 transition-transform duration-200",
              collapsed && "-rotate-90"
            )}
          />
          <Dumbbell className="h-4 w-4 text-violet-400" />
          {isToday ? "Today's workouts" : "Workouts"}
        </span>
        <span className="text-xs font-medium tabular-nums text-zinc-400">{summaryText}</span>
      </button>
      {!collapsed && (
        <>
          {todayWorkouts.length === 0 ? (
            <Card className="flex flex-col items-center py-6 text-center">
              <Dumbbell className="h-5 w-5 text-zinc-500" />
              <p className="mt-2.5 text-sm text-zinc-300">
                {isToday ? "No workouts completed yet today." : "No workouts were logged this day."}
              </p>
              {isToday && (
                <Link
                  href="/lift"
                  className={cn(
                    LINK_BUTTON,
                    "mt-3.5 h-8 rounded-lg bg-zinc-800 px-3 text-xs text-zinc-100 hover:bg-zinc-700"
                  )}
                >
                  Go to Lift
                </Link>
              )}
            </Card>
          ) : (
            todayWorkouts.map((workout) => (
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
            ))
          )}
        </>
      )}
    </section>
  );
}

type Meal = DashboardPayload["nutrition"]["meals"][number];

function getMealImagePaths(meal: Meal): string[] {
  const paths: string[] = [];
  if (meal.imagePathsJson) {
    try {
      const parsed = JSON.parse(meal.imagePathsJson);
      if (Array.isArray(parsed)) {
        for (const p of parsed) if (typeof p === "string" && p) paths.push(p);
      }
    } catch {
      // Ignore malformed JSON.
    }
  }
  if (meal.imagePath && !paths.includes(meal.imagePath)) paths.unshift(meal.imagePath);
  return paths;
}

function MealCard({ meal, onChanged }: { meal: Meal; onChanged: () => void }) {
  const [expanded, setExpanded] = useState(false);
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const confirmTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(confirmTimer.current), []);
  const imagePaths = getMealImagePaths(meal);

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
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't delete this meal.");
      setDeleting(false);
      setConfirming(false);
    }
  };

  return (
    <>
      <Card className={cn("p-3.5 sm:p-4", deleting && "opacity-50")}>
        <div className="flex items-start gap-3">
          {imagePaths.length > 0 ? (
            <div className="relative h-14 w-14 shrink-0">
              <img
                src={`/api/media/${imagePaths[0]}`}
                alt=""
                loading="lazy"
                className="h-14 w-14 rounded-xl bg-zinc-800 object-cover"
              />
              {imagePaths.length > 1 && (
                <span className="absolute bottom-1 right-1 rounded-md bg-zinc-950/85 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-zinc-100">
                  +{imagePaths.length - 1}
                </span>
              )}
            </div>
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
            {(meal.items.length > 0 || imagePaths.length > 1) && (
              <button
                onClick={() => setExpanded((v) => !v)}
                aria-expanded={expanded}
                className="mt-1.5 inline-flex cursor-pointer items-center gap-1 py-1 text-xs font-medium text-zinc-400 hover:text-zinc-100"
              >
                {meal.items.length} {meal.items.length === 1 ? "item" : "items"}
                {imagePaths.length > 1 ? ` · ${imagePaths.length} photos` : ""}
                <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", expanded && "rotate-180")} />
              </button>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {!confirming && (
              <button
                type="button"
                onClick={() => setEditing(true)}
                disabled={deleting}
                aria-label={`Edit ${meal.title}`}
                className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg text-zinc-500 transition hover:bg-zinc-800 hover:text-zinc-100"
              >
                <Pencil className="h-4 w-4" />
              </button>
            )}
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
        </div>
        {expanded && (
          <div className="mt-3 space-y-3 border-t border-zinc-800 pt-3">
            {imagePaths.length > 1 && (
              <div className="flex gap-2 overflow-x-auto pb-1">
                {imagePaths.map((img, idx) => (
                  <img
                    key={img}
                    src={`/api/media/${img}`}
                    alt={`${meal.title} photo ${idx + 1}`}
                    loading="lazy"
                    className="h-20 w-20 shrink-0 rounded-xl border border-zinc-800 bg-zinc-800 object-cover"
                  />
                ))}
              </div>
            )}
            <ul className="space-y-2.5">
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
          </div>
        )}
        {error && <p role="alert" className="mt-2 text-xs text-rose-400">{error}</p>}
      </Card>
      <MealEditModal
        meal={meal}
        open={editing}
        onClose={() => setEditing(false)}
        onSaved={onChanged}
      />
    </>
  );
}
