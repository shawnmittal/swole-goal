"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Archive,
  ArrowLeftRight,
  Clock,
  Dumbbell,
  Loader2,
  Play,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  CardTitle,
  Input,
  ProgressBar,
  Select,
  Textarea,
} from "@/components/ui/primitives";
import { useQuickCapture } from "@/components/layout/QuickCaptureContext";
import {
  clearPendingAiJob,
  loadPendingAiJob,
  pollAiJob,
  postAiJson,
} from "@/lib/ai-job-client";
import type { ProgramDetail, TemplateDetail, TemplateExerciseDetail } from "@/lib/workouts";
import { cn } from "@/lib/utils";

interface ProgramsResponse {
  programs: ProgramDetail[];
  activeProgress: {
    programId: string;
    completedThisWeek: number;
    sessionsPerWeek: number;
    totalProgramWorkouts: number;
    upNextTemplateId: string | null;
    upNextTemplateName: string | null;
  } | null;
  aiConfigured: boolean;
}

const GOALS = [
  { value: "recomp", label: "Recomp", hint: "Build muscle, lose fat" },
  { value: "hypertrophy", label: "Hypertrophy", hint: "Maximum muscle growth" },
  { value: "strength", label: "Strength", hint: "Heavier compound lifts" },
  { value: "fat_loss_retention", label: "Fat loss", hint: "Keep muscle in a deficit" },
];

const EQUIPMENT = [
  "Full commercial gym",
  "Barbell & rack",
  "Dumbbells",
  "Cables",
  "Machines",
  "Pull-up bar",
  "Bodyweight only",
];

const FOCUS_AREAS = [
  "Chest",
  "Back",
  "Shoulders",
  "Arms",
  "Quads",
  "Hamstrings & glutes",
  "Calves",
  "Core",
];

const SPLITS = [
  "Upper / Lower",
  "Push / Pull / Legs",
  "Full body",
  "Upper / Lower + Push / Pull / Legs",
  "Body part split",
];

const PROGRESSION_LABELS: Record<string, string> = {
  double_progression: "Double progression",
  linear: "Linear",
  rir_based: "RIR based",
};

const TWEAK_EXAMPLES = [
  "Swap barbell rows for chest-supported rows",
  "Shorten Day 4 to 40 minutes",
  "Add more side-delt work",
];

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      headers: init?.body ? { "Content-Type": "application/json" } : undefined,
    });
  } catch {
    throw new Error("Could not reach the server. Check your connection.");
  }
  const data = (await response.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!response.ok || !data) {
    throw new Error(data?.error ?? `Request failed (${response.status})`);
  }
  return data;
}

const PENDING_PLAN_GENERATE_KEY = "swole:pending-plan-generate";
const PENDING_PLAN_REFINE_KEY = "swole:pending-plan-refine";

/**
 * Calls a long-running AI endpoint that streams NDJSON keepalive pings and persists completion
 * to `ai_jobs`, so iOS Safari app-switching or screen lock recovers cleanly when you return.
 */
async function apiKeepalive<T>(
  url: string,
  body: Record<string, unknown>,
  storageKey?: string
): Promise<T> {
  return postAiJson<T>(url, body, {
    keepalive: true,
    storageKey,
    timeoutMs: 240_000,
  });
}

const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : "Something went wrong.";

function ErrorNote({ children }: { children: React.ReactNode }) {
  return (
    <p
      role="alert"
      className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200"
    >
      {children}
    </p>
  );
}

export function PlansClient() {
  const { dataVersion, notifyDataChanged } = useQuickCapture();
  const [data, setData] = useState<ProgramsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);

  const load = useCallback(async () => {
    try {
      setData(await api<ProgramsResponse>("/api/programs"));
      setError(null);
    } catch (e) {
      setError(messageOf(e));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, dataVersion]);

  const programs = data?.programs ?? [];
  const selected =
    programs.find((p) => p.id === selectedId) ??
    programs.find((p) => p.status === "active") ??
    programs[0];
  const formOpen = showForm || (data !== null && programs.length === 0);

  return (
    <div className="space-y-5">
      <div className="flex items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">AI lifting plans</h1>
          <p className="text-sm text-zinc-400">
            Gemini designs the block. You adjust it in plain language.
          </p>
        </div>
        {programs.length > 0 && (
          <Button
            variant={formOpen ? "secondary" : "primary"}
            className="shrink-0"
            onClick={() => setShowForm(!showForm)}
          >
            {formOpen ? <X className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
            {formOpen ? "Close" : "New plan"}
          </Button>
        )}
      </div>

      {error && (
        <div className="space-y-2">
          <ErrorNote>{error}</ErrorNote>
          <Button size="sm" variant="secondary" onClick={() => void load()}>
            Retry
          </Button>
        </div>
      )}
      {!data && !error && (
        <div className="flex justify-center py-20 text-zinc-500">
          <Loader2 className="h-6 w-6 animate-spin" aria-label="Loading plans" />
        </div>
      )}

      {formOpen && data && (
        <GeneratorForm
          aiConfigured={data.aiConfigured}
          hasActiveProgram={data.activeProgress !== null}
          onRefresh={notifyDataChanged}
          onCreated={(program) => {
            setSelectedId(program.id);
            setShowForm(false);
            notifyDataChanged();
            window.scrollTo({ top: 0, behavior: "smooth" });
          }}
        />
      )}

      {selected && data && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-[15rem_minmax(0,1fr)]">
          <ProgramSwitcher programs={programs} selectedId={selected.id} onSelect={setSelectedId} />
          <ProgramView
            key={selected.id}
            program={selected}
            progress={
              data.activeProgress?.programId === selected.id ? data.activeProgress : null
            }
            aiConfigured={data.aiConfigured}
            onChanged={notifyDataChanged}
          />
        </div>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Generator                                                                  */
/* -------------------------------------------------------------------------- */

function Chip({
  selected,
  onClick,
  children,
  className,
}: {
  selected: boolean;
  onClick: () => void;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={cn(
        "min-h-10 cursor-pointer rounded-xl border px-3.5 text-sm transition",
        selected
          ? "border-emerald-500/60 bg-emerald-500/15 text-emerald-200"
          : "border-zinc-800 bg-zinc-950/60 text-zinc-300 hover:border-zinc-700",
        className
      )}
    >
      {children}
    </button>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <fieldset>
      <legend className="mb-2 text-sm font-medium text-zinc-200">{label}</legend>
      {children}
    </fieldset>
  );
}

const toggle = (list: string[], value: string) =>
  list.includes(value) ? list.filter((v) => v !== value) : [...list, value];

function GeneratorForm({
  aiConfigured,
  hasActiveProgram,
  onRefresh,
  onCreated,
}: {
  aiConfigured: boolean;
  hasActiveProgram: boolean;
  onRefresh: () => void;
  onCreated: (program: ProgramDetail) => void;
}) {
  const [goalFocus, setGoalFocus] = useState("recomp");
  const [daysPerWeek, setDaysPerWeek] = useState(4);
  const [sessionMinutes, setSessionMinutes] = useState(60);
  const [equipment, setEquipment] = useState<string[]>(["Full commercial gym"]);
  const [experienceLevel, setExperienceLevel] = useState("intermediate");
  const [focusAreas, setFocusAreas] = useState<string[]>([]);
  const [preferredSplit, setPreferredSplit] = useState("");
  const [injuries, setInjuries] = useState("");
  const [notes, setNotes] = useState("");
  const [autoActivate, setAutoActivate] = useState(!hasActiveProgram);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const pending = loadPendingAiJob(PENDING_PLAN_GENERATE_KEY);
    if (!pending) return;
    const controller = new AbortController();
    setBusy(true);
    setError(null);
    pollAiJob<{ program: ProgramDetail }>(pending.requestId, {
      signal: controller.signal,
      timeoutMs: 240_000,
    })
      .then(({ program }) => {
        if (controller.signal.aborted) return;
        clearPendingAiJob(PENDING_PLAN_GENERATE_KEY);
        onCreated(program);
      })
      .catch((e) => {
        if (controller.signal.aborted) return;
        clearPendingAiJob(PENDING_PLAN_GENERATE_KEY);
        setError(messageOf(e));
        setBusy(false);
        onRefresh();
      });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const { program } = await apiKeepalive<{ program: ProgramDetail }>(
        "/api/programs/generate",
        {
          goalFocus,
          daysPerWeek,
          sessionMinutes,
          equipment,
          experienceLevel,
          focusAreas,
          injuriesOrConstraints: injuries,
          preferredSplit: preferredSplit || null,
          notes,
          autoActivate,
        },
        PENDING_PLAN_GENERATE_KEY
      );
      onCreated(program);
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
      // Refresh in case the server finished creating the plan before a mobile disconnect.
      onRefresh();
    }
  };

  if (busy) return <DesigningState days={daysPerWeek} />;

  return (
    <Card className="border-emerald-500/30">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Sparkles className="h-4 w-4 text-emerald-400" /> Generate a lifting plan
        </CardTitle>
      </CardHeader>
      <form
        className="space-y-6"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <Field label="Goal">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {GOALS.map((goal) => (
              <Chip
                key={goal.value}
                selected={goalFocus === goal.value}
                onClick={() => setGoalFocus(goal.value)}
                className="py-3 text-left"
              >
                <span className="block font-semibold">{goal.label}</span>
                <span className="text-xs text-zinc-400">{goal.hint}</span>
              </Chip>
            ))}
          </div>
        </Field>

        <div className="grid gap-6 md:grid-cols-2">
          <Field label="Days per week">
            <div className="grid grid-cols-4 gap-2">
              {[3, 4, 5, 6].map((days) => (
                <Chip
                  key={days}
                  selected={daysPerWeek === days}
                  onClick={() => setDaysPerWeek(days)}
                >
                  {days}
                </Chip>
              ))}
            </div>
          </Field>
          <Field label="Minutes per session">
            <div className="grid grid-cols-5 gap-2">
              {[30, 45, 60, 75, 90].map((minutes) => (
                <Chip
                  key={minutes}
                  selected={sessionMinutes === minutes}
                  onClick={() => setSessionMinutes(minutes)}
                  className="px-1"
                >
                  {minutes}
                </Chip>
              ))}
            </div>
          </Field>
        </div>

        <Field label="Equipment">
          <div className="flex flex-wrap gap-2">
            {EQUIPMENT.map((item) => (
              <Chip
                key={item}
                selected={equipment.includes(item)}
                onClick={() => setEquipment(toggle(equipment, item))}
              >
                {item}
              </Chip>
            ))}
          </div>
        </Field>

        <Field label="Focus areas (optional)">
          <div className="flex flex-wrap gap-2">
            {FOCUS_AREAS.map((area) => (
              <Chip
                key={area}
                selected={focusAreas.includes(area)}
                onClick={() => setFocusAreas(toggle(focusAreas, area))}
              >
                {area}
              </Chip>
            ))}
          </div>
        </Field>

        <div className="grid gap-6 md:grid-cols-2">
          <Field label="Experience">
            <Select
              aria-label="Experience"
              value={experienceLevel}
              onChange={(e) => setExperienceLevel(e.target.value)}
            >
              <option value="beginner">Beginner (under 1 year)</option>
              <option value="intermediate">Intermediate (1–4 years)</option>
              <option value="advanced">Advanced (4+ years)</option>
            </Select>
          </Field>
          <Field label="Split">
            <Select
              aria-label="Split"
              value={preferredSplit}
              onChange={(e) => setPreferredSplit(e.target.value)}
            >
              <option value="">Let Gemini choose</option>
              {SPLITS.map((split) => (
                <option key={split}>{split}</option>
              ))}
            </Select>
          </Field>
          <Field label="Injuries or constraints (optional)">
            <Textarea
              rows={3}
              aria-label="Injuries or constraints"
              value={injuries}
              onChange={(e) => setInjuries(e.target.value)}
              placeholder="Left shoulder hurts on overhead pressing"
            />
          </Field>
          <Field label="Anything else (optional)">
            <Textarea
              rows={3}
              aria-label="Extra notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="I want to keep deadlifts and train arms twice"
            />
          </Field>
        </div>

        {hasActiveProgram && (
          <label className="flex cursor-pointer items-center gap-3 text-sm text-zinc-300">
            <input
              type="checkbox"
              checked={autoActivate}
              onChange={(e) => setAutoActivate(e.target.checked)}
              className="h-5 w-5 accent-emerald-500"
            />
            Activate right away and archive my current plan
          </label>
        )}

        {error && <ErrorNote>{error}</ErrorNote>}
        {!aiConfigured && (
          <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
            Add <code>OPENROUTER_API_KEY</code> (or <code>GOOGLE_GENERATIVE_AI_API_KEY</code>) to
            enable plan generation.
          </p>
        )}
        <Button type="submit" size="lg" className="w-full" disabled={!aiConfigured}>
          <Sparkles className="h-5 w-5" /> Generate plan
        </Button>
      </form>
    </Card>
  );
}

function DesigningState({ days }: { days: number }) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <Card className="border-emerald-500/30 py-14 text-center" role="status">
      <Loader2 className="mx-auto h-9 w-9 animate-spin text-emerald-400" />
      <h2 className="mt-4 text-lg font-semibold">Designing your {days}-day plan</h2>
      <p className="mx-auto mt-1 max-w-sm text-sm text-zinc-400">
        Gemini is choosing exercises and setting volume, rep ranges and progression. This can take
        a minute or two.
      </p>
      <p className="mt-4 text-sm tabular-nums text-zinc-500" aria-hidden>
        {seconds}s
      </p>
    </Card>
  );
}

/* -------------------------------------------------------------------------- */
/* Program list & detail                                                      */
/* -------------------------------------------------------------------------- */

const STATUS_GROUPS = [
  { title: "Active", statuses: ["active"] },
  { title: "Drafts", statuses: ["draft"] },
  { title: "Archived", statuses: ["archived", "completed"] },
];

function ProgramSwitcher({
  programs,
  selectedId,
  onSelect,
}: {
  programs: ProgramDetail[];
  selectedId: string;
  onSelect: (id: string) => void;
}) {
  return (
    <nav aria-label="Plans" className="min-w-0 space-y-4">
      {STATUS_GROUPS.map((group) => {
        const items = programs.filter((p) => group.statuses.includes(p.status));
        if (items.length === 0) return null;
        return (
          <div key={group.title}>
            <h2 className="mb-1.5 text-xs font-medium text-zinc-500">{group.title}</h2>
            <div className="flex gap-2 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible">
              {items.map((program) => (
                <button
                  key={program.id}
                  aria-current={program.id === selectedId}
                  onClick={() => onSelect(program.id)}
                  className={cn(
                    "w-56 shrink-0 cursor-pointer rounded-xl border px-3.5 py-3 text-left transition lg:w-full",
                    program.id === selectedId
                      ? "border-emerald-500/50 bg-emerald-500/10"
                      : "border-zinc-800 bg-zinc-900/60 hover:border-zinc-700"
                  )}
                >
                  <span className="block truncate text-sm font-medium">{program.name}</span>
                  <span className="text-xs text-zinc-500">
                    {program.daysPerWeek} days · {program.durationWeeks} weeks
                    {program.status === "completed" && " · completed"}
                  </span>
                </button>
              ))}
            </div>
          </div>
        );
      })}
    </nav>
  );
}

function ProgramView({
  program,
  progress,
  aiConfigured,
  onChanged,
}: {
  program: ProgramDetail;
  progress: ProgramsResponse["activeProgress"];
  aiConfigured: boolean;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const run = async (url: string, method: string, body?: object) => {
    setBusy(true);
    setError(null);
    try {
      await api(url, { method, body: body ? JSON.stringify(body) : undefined });
      onChanged();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  };

  const url = `/api/programs/${program.id}`;
  const isActive = program.status === "active";
  // An archived plan with progress can continue where it stopped.
  const canResume = program.status === "archived" && Boolean(program.startedAt);
  const goal = GOALS.find((g) => g.value === program.goalFocus);

  return (
    <div className="min-w-0 space-y-5">
      <Card>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={isActive ? "emerald" : "default"} className="capitalize">
            {program.status}
          </Badge>
          {goal && <Badge variant="sky">{goal.label}</Badge>}
          <Badge>{program.splitType}</Badge>
        </div>
        <h2 className="mt-3 text-xl font-bold tracking-tight">{program.name}</h2>
        {program.aiRationale && (
          <p className="mt-2 max-w-prose text-sm leading-relaxed text-zinc-300">
            {program.aiRationale}
          </p>
        )}

        <WeekTracker
          program={program}
          disabled={busy}
          onSelectWeek={
            isActive ? (week) => void run(url, "PATCH", { currentWeek: week }) : undefined
          }
        />
        {progress && (
          <p className="mt-3 text-sm text-zinc-400">
            {progress.completedThisWeek} of {progress.sessionsPerWeek} sessions this week ·{" "}
            {progress.totalProgramWorkouts} in total
            {progress.upNextTemplateName && ` · Up next: ${progress.upNextTemplateName}`}
          </p>
        )}

        <div className="mt-5 flex flex-wrap gap-2">
          {isActive ? (
            <>
              <Link
                href="/lift"
                className="inline-flex h-10 items-center gap-2 rounded-xl bg-emerald-500 px-4 text-sm font-semibold text-zinc-950 hover:bg-emerald-400"
              >
                <Dumbbell className="h-4 w-4" /> Go to workouts
              </Link>
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => void run(url, "PATCH", { status: "archived" })}
              >
                <Archive className="h-4 w-4" /> Archive
              </Button>
            </>
          ) : (
            <>
              {canResume && (
                <Button
                  disabled={busy}
                  onClick={() => void run(url, "PATCH", { status: "active" })}
                >
                  <Play className="h-4 w-4" /> Resume at week {program.currentWeek}
                </Button>
              )}
              <Button
                variant={canResume ? "outline" : "primary"}
                disabled={busy}
                onClick={() => void run(`${url}/activate`, "POST")}
              >
                {program.startedAt ? (
                  <RotateCcw className="h-4 w-4" />
                ) : (
                  <Play className="h-4 w-4" />
                )}
                {program.startedAt ? "Restart from week 1" : "Activate plan"}
              </Button>
            </>
          )}
          {confirmDelete ? (
            <>
              <Button variant="danger" disabled={busy} onClick={() => void run(url, "DELETE")}>
                Delete plan
              </Button>
              <Button variant="ghost" onClick={() => setConfirmDelete(false)}>
                Keep
              </Button>
              <p className="basis-full text-xs text-zinc-500">Logged workouts are kept.</p>
            </>
          ) : (
            <Button variant="ghost" onClick={() => setConfirmDelete(true)}>
              <Trash2 className="h-4 w-4" /> Delete
            </Button>
          )}
        </div>
        {error && (
          <div className="mt-4">
            <ErrorNote>{error}</ErrorNote>
          </div>
        )}
      </Card>

      <TweakBar programId={program.id} aiConfigured={aiConfigured} onRefined={onChanged} />

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {program.templates.map((template) => (
          <DayCard
            key={template.id}
            template={template}
            isUpNext={progress?.upNextTemplateId === template.id}
          />
        ))}
      </div>

      <PlannedVolume program={program} />
    </div>
  );
}

function WeekTracker({
  program,
  disabled,
  onSelectWeek,
}: {
  program: ProgramDetail;
  disabled: boolean;
  /** Lets the user correct the current week; omitted for inactive plans. */
  onSelectWeek?: (week: number) => void;
}) {
  const { currentWeek, durationWeeks, deloadWeek, status } = program;
  const started = status === "active" || Boolean(program.startedAt);
  const isDone = status === "completed";
  return (
    <div className="mt-5">
      <div className="mb-2 flex items-center gap-2 text-sm">
        <span className="font-medium">
          {isDone
            ? `All ${durationWeeks} weeks done`
            : started
              ? `Week ${currentWeek} of ${durationWeeks}`
              : `${durationWeeks} weeks`}
        </span>
        {deloadWeek && (
          <Badge variant="amber">
            {started && !isDone && deloadWeek === currentWeek
              ? "Deload week"
              : `Deload in week ${deloadWeek}`}
          </Badge>
        )}
      </div>
      <div className="flex gap-1">
        {Array.from({ length: durationWeeks }, (_, index) => {
          const week = index + 1;
          const isPast = isDone || (started && week < currentWeek);
          const isCurrent = started && !isDone && week === currentWeek;
          return (
            <button
              key={week}
              disabled={!onSelectWeek || disabled || isCurrent}
              onClick={() => onSelectWeek?.(week)}
              aria-label={`Week ${week}${week === deloadWeek ? ", deload" : ""}`}
              aria-current={isCurrent ? "step" : undefined}
              title={onSelectWeek && !isCurrent ? `Set current week to ${week}` : undefined}
              className={cn(
                "h-8 min-w-0 flex-1 rounded-md text-xs font-medium tabular-nums transition enabled:cursor-pointer enabled:hover:brightness-125",
                isCurrent
                  ? "bg-emerald-500 text-zinc-950"
                  : isPast
                    ? "bg-emerald-500/30 text-emerald-200"
                    : week === deloadWeek
                      ? "bg-amber-500/20 text-amber-300"
                      : "bg-zinc-800 text-zinc-400"
              )}
            >
              {week}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function TweakBar({
  programId,
  aiConfigured,
  onRefined,
}: {
  programId: string;
  aiConfigured: boolean;
  onRefined: () => void;
}) {
  const [instruction, setInstruction] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [applied, setApplied] = useState<string | null>(null);

  useEffect(() => {
    const pending = loadPendingAiJob<{ programId?: string }>(PENDING_PLAN_REFINE_KEY);
    if (!pending || pending.meta?.programId !== programId) return;
    const controller = new AbortController();
    setBusy(true);
    setError(null);
    pollAiJob(pending.requestId, { signal: controller.signal, timeoutMs: 240_000 })
      .then(() => {
        if (controller.signal.aborted) return;
        clearPendingAiJob(PENDING_PLAN_REFINE_KEY);
        setApplied("Applied your previous change");
        onRefined();
      })
      .catch((e) => {
        if (controller.signal.aborted) return;
        clearPendingAiJob(PENDING_PLAN_REFINE_KEY);
        setError(messageOf(e));
        onRefined();
      })
      .finally(() => {
        if (!controller.signal.aborted) setBusy(false);
      });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [programId]);

  const submit = async () => {
    const text = instruction.trim();
    if (text.length < 3 || busy) return;
    setBusy(true);
    setError(null);
    setApplied(null);
    try {
      await postAiJson(
        `/api/programs/${programId}/refine`,
        { instruction: text },
        {
          keepalive: true,
          storageKey: PENDING_PLAN_REFINE_KEY,
          meta: { programId },
          timeoutMs: 240_000,
        }
      );
      setInstruction("");
      setApplied(text);
      onRefined();
    } catch (e) {
      setError(messageOf(e));
      // Refresh in case the server finished applying the change before a mobile network drop.
      onRefined();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <Input
          value={instruction}
          onChange={(e) => setInstruction(e.target.value)}
          disabled={busy || !aiConfigured}
          placeholder="Ask Gemini to adjust this plan"
          aria-label="Ask Gemini to adjust this plan"
          maxLength={2000}
          className="h-11"
        />
        <Button
          type="submit"
          className="h-11 shrink-0"
          disabled={busy || !aiConfigured || instruction.trim().length < 3}
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
          {busy ? "Adjusting" : "Adjust"}
        </Button>
      </form>
      <div className="mt-3 text-sm">
        {busy ? (
          <p role="status" className="text-zinc-400">
            Gemini is updating the plan. This can take a minute.
          </p>
        ) : error ? (
          <ErrorNote>{error}</ErrorNote>
        ) : applied ? (
          <p role="status" className="text-emerald-300">
            Plan updated: {applied}
          </p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {TWEAK_EXAMPLES.map((example) => (
              <button
                key={example}
                disabled={!aiConfigured}
                onClick={() => setInstruction(example)}
                className="cursor-pointer rounded-full bg-zinc-800/80 px-3 py-1.5 text-xs text-zinc-300 hover:bg-zinc-800 disabled:cursor-default disabled:opacity-50"
              >
                {example}
              </button>
            ))}
          </div>
        )}
      </div>
    </Card>
  );
}

function DayCard({ template, isUpNext }: { template: TemplateDetail; isUpNext: boolean }) {
  const totalSets = template.exercises.reduce((sum, e) => sum + e.targetSets, 0);
  return (
    <Card className={cn("h-fit", isUpNext && "border-emerald-500/40")}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs text-zinc-500">Day {template.dayIndex}</p>
          <h3 className="font-semibold">{template.name}</h3>
        </div>
        {isUpNext && <Badge variant="emerald">Up next</Badge>}
      </div>
      {template.description && (
        <p className="mt-1 text-sm text-zinc-400">{template.description}</p>
      )}
      <p className="mt-2 flex items-center gap-1.5 text-xs text-zinc-500">
        <Clock className="h-3.5 w-3.5" /> ~{template.estimatedMinutes} min ·{" "}
        {template.exercises.length} exercises · {totalSets} sets
      </p>
      <ol className="mt-3 divide-y divide-zinc-800/80 border-t border-zinc-800/80">
        {template.exercises.map((item) => (
          <ExerciseRow key={item.id} item={item} />
        ))}
      </ol>
    </Card>
  );
}

function ExerciseRow({ item }: { item: TemplateExerciseDetail }) {
  const restMinutes = `${Math.floor(item.restSeconds / 60)}:${String(item.restSeconds % 60).padStart(2, "0")}`;
  return (
    <li className="space-y-1.5 py-3">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-sm font-medium">{item.exercise.name}</span>
        <span className="shrink-0 text-sm font-semibold tabular-nums text-emerald-300">
          {item.targetSets} × {item.targetRepMin}–{item.targetRepMax}
        </span>
      </div>
      <p className="text-xs text-zinc-500">
        {item.targetRir != null && `${item.targetRir} RIR · `}
        {restMinutes} rest · {PROGRESSION_LABELS[item.progressionRule] ?? item.progressionRule}, +
        {item.weightIncrementLb} lb
      </p>
      {item.coachingCue && <p className="text-xs text-zinc-400">{item.coachingCue}</p>}
      {item.substitutes.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-zinc-500">
          <ArrowLeftRight className="h-3 w-3" aria-label="Substitutes" />
          {item.substitutes.map((substitute) => (
            <span key={substitute.id} className="rounded-full bg-zinc-800/80 px-2 py-0.5 text-zinc-300">
              {substitute.name}
            </span>
          ))}
        </div>
      )}
    </li>
  );
}

function PlannedVolume({ program }: { program: ProgramDetail }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Planned sets per muscle</CardTitle>
        <span className="text-xs text-zinc-500">Per week, primary muscle only</span>
      </CardHeader>
      <div className="grid gap-x-8 gap-y-3 sm:grid-cols-2">
        {program.plannedSetsByMuscle.map(({ muscle, sets }) => (
          <div key={muscle}>
            <div className="mb-1 flex justify-between text-xs">
              <span className="text-zinc-300">{muscle}</span>
              <span className="tabular-nums text-zinc-400">{sets}</span>
            </div>
            <ProgressBar
              value={sets}
              max={20}
              colorClass={sets >= 10 ? "bg-emerald-500" : "bg-sky-500"}
            />
          </div>
        ))}
      </div>
    </Card>
  );
}
