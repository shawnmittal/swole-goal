"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowLeftRight,
  Check,
  ChevronDown,
  ChevronLeft,
  CloudOff,
  Dumbbell,
  Flag,
  Loader2,
  Minus,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Target,
  Timer,
  Trash2,
  Trophy,
  X,
} from "lucide-react";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  CardTitle,
  Input,
  Modal,
  ProgressBar,
  Select,
  Textarea,
} from "@/components/ui/primitives";
import { useQuickCapture } from "@/components/layout/QuickCaptureContext";
import { postAiJson } from "@/lib/ai-job-client";
import type { Exercise, Workout, WorkoutSet } from "@/db/schema";
import type {
  ActiveProgramSummary,
  ExerciseWithPerformance,
  MuscleSets,
  SetType,
  TemplateDetail,
  WorkoutDetail,
  WorkoutExerciseDetail,
  WorkoutWithSets,
} from "@/lib/workouts";
import {
  applyPendingSetMutations,
  clearWorkoutDraft,
  discardFailedMutations,
  discardMutation,
  discardWorkoutMutations,
  flushOfflineQueue,
  getWorkoutMutations,
  isOffline,
  loadResumableWorkoutDraft,
  loadWorkoutDraft,
  pruneStaleWorkoutDrafts,
  retryFailedMutations,
  saveWorkoutDraft,
  sendOrQueue,
  startOfflineSync,
  subscribeToQueue,
  type ActiveWorkoutDraft,
  type QueueStatus,
} from "@/lib/offline-queue";
import {
  calculateE1RM,
  cn,
  displayWeightNumber,
  formatShortDate,
  generateId,
  lbToKg,
} from "@/lib/utils";

/* -------------------------------------------------------------------------- */
/* Shared helpers                                                             */
/* -------------------------------------------------------------------------- */

interface LiftHub {
  activeWorkout: WorkoutWithSets | null;
  upNext: TemplateDetail | null;
  activeProgram: ActiveProgramSummary | null;
  standaloneTemplates: TemplateDetail[];
  recentWorkouts: WorkoutWithSets[];
  weeklyMuscleVolume: MuscleSets[];
  unitSystem: string;
}

interface SetsResponse {
  workout: Workout;
  sets: WorkoutSet[];
}

interface FinishResponse extends SetsResponse {
  weekAdvanced: boolean;
  programCompleted: boolean;
}

interface FinishSummary {
  name: string;
  durationMin: number;
  sets: WorkoutSet[];
  exerciseNames: Record<string, string>;
  weekAdvanced: boolean;
  programCompleted: boolean;
  queued: boolean;
}

interface SetValues {
  weightKg: number;
  reps: number;
  durationSec: number | null;
  setType: SetType;
  rpe: number | null;
}

class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
  }
}

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: init?.body ? { "Content-Type": "application/json" } : undefined,
  });
  const data = (await response.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!response.ok || !data) {
    throw new ApiError(data?.error ?? `Request failed (${response.status})`, response.status);
  }
  return data;
}

function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  return "Could not reach the server. Check your connection.";
}

const unitLabel = (unitSystem: string) => (unitSystem === "metric" ? "kg" : "lb");
const toDisplay = (kg: number, unitSystem: string) =>
  displayWeightNumber(kg, unitSystem, unitSystem === "metric" ? 2 : 1) ?? 0;
const fromDisplay = (value: number, unitSystem: string) =>
  unitSystem === "metric" ? value : lbToKg(value);

function describeSet(
  set: Pick<WorkoutSet, "weightKg" | "reps" | "durationSec">,
  unitSystem: string
): string {
  if (set.durationSec) return `${set.durationSec}s`;
  if (set.weightKg === 0) return `BW × ${set.reps}`;
  return `${toDisplay(set.weightKg, unitSystem)} ${unitLabel(unitSystem)} × ${set.reps}`;
}

function volumeKg(sets: WorkoutSet[]): number {
  return sets
    .filter((s) => s.setType !== "warmup")
    .reduce((sum, s) => sum + s.weightKg * s.reps, 0);
}

function formatVolume(kg: number, unitSystem: string): string {
  return `${Math.round(toDisplay(kg, unitSystem)).toLocaleString()} ${unitLabel(unitSystem)}`;
}

function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(s / 3600);
  const minutes = Math.floor((s % 3600) / 60);
  const seconds = String(s % 60).padStart(2, "0");
  return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}` : `${minutes}:${seconds}`;
}

const SET_TYPES: { value: SetType; label: string; badge: string; className: string }[] = [
  { value: "working", label: "Working", badge: "W", className: "bg-emerald-500/15 text-emerald-300" },
  { value: "warmup", label: "Warmup", badge: "Warm", className: "bg-amber-500/15 text-amber-300" },
  { value: "dropset", label: "Drop", badge: "Drop", className: "bg-violet-500/15 text-violet-300" },
  { value: "failure", label: "Failure", badge: "Fail", className: "bg-rose-500/15 text-rose-300" },
];

function setTypeMeta(type: string) {
  return SET_TYPES.find((t) => t.value === type) ?? SET_TYPES[0];
}

/* ------------------------------- Rest beep -------------------------------- */

let audioContext: AudioContext | null = null;

/** iOS only allows audio that was unlocked by a tap, so call this from click handlers. */
function unlockAudio() {
  try {
    audioContext ??= new AudioContext();
    if (audioContext.state !== "running") void audioContext.resume();
  } catch {
    // No Web Audio support: the timer still shows visually.
  }
}

function playRestDoneBeep() {
  navigator.vibrate?.([120, 80, 120]);
  if (!audioContext || audioContext.state !== "running") return;
  for (const [index, frequency] of [660, 660, 880].entries()) {
    const start = audioContext.currentTime + index * 0.18;
    const oscillator = audioContext.createOscillator();
    const gain = audioContext.createGain();
    oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(0.12, start + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.15);
    oscillator.connect(gain).connect(audioContext.destination);
    oscillator.start(start);
    oscillator.stop(start + 0.16);
  }
}

/* -------------------------------------------------------------------------- */
/* Lift hub                                                                   */
/* -------------------------------------------------------------------------- */

export function LiftClient() {
  const { dataVersion, notifyDataChanged } = useQuickCapture();
  const [hub, setHub] = useState<LiftHub | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openWorkoutId, setOpenWorkoutId] = useState<string | null>(null);
  const [starting, setStarting] = useState<string | null>(null);
  const [summary, setSummary] = useState<FinishSummary | null>(null);
  const [offlineDraft, setOfflineDraft] = useState<ActiveWorkoutDraft | null>(null);
  const autoOpened = useRef(false);

  const load = useCallback(async () => {
    // Trigger background sync without blocking the Lift hub on weak gym signal.
    void flushOfflineQueue();
    const localDraftPromise = loadResumableWorkoutDraft();
    try {
      const data = await api<LiftHub>("/api/workouts", {
        signal: AbortSignal.timeout(8000),
      });
      if (data.activeWorkout) {
        const mutations = await getWorkoutMutations(data.activeWorkout.id);
        const hasFailed = mutations.some((m) => m.status === "failed");
        const pendingClose =
          !hasFailed &&
          mutations.some(
            (m) =>
              m.status === "pending" &&
              !m.url.includes("/sets") &&
              (m.method === "DELETE" || Boolean(m.body?.finish))
          );
        if (pendingClose) data.activeWorkout = null;
      }
      await pruneStaleWorkoutDrafts(data.activeWorkout?.id ?? null);
      setHub(data);
      setOfflineDraft(null);
      setError(null);
      if (!autoOpened.current && data.activeWorkout) setOpenWorkoutId(data.activeWorkout.id);
      autoOpened.current = true;
    } catch (e) {
      const draft = e instanceof ApiError ? null : await localDraftPromise;
      setOfflineDraft(draft);
      if (draft && !autoOpened.current) {
        autoOpened.current = true;
        setOpenWorkoutId(draft.workoutId);
      }
      setError(errorMessage(e));
    }
  }, []);

  useEffect(() => startOfflineSync(), []);
  useEffect(() => {
    void load();
  }, [load, dataVersion]);

  const startWorkout = async (options: { templateId?: string; name?: string }) => {
    unlockAudio();
    setStarting(options.templateId ?? "custom");
    setError(null);
    try {
      const { workout } = await api<{ workout: Workout }>("/api/workouts", {
        method: "POST",
        body: JSON.stringify({ ...options, clientMutationId: generateId("start") }),
      });
      setOpenWorkoutId(workout.id);
      window.scrollTo({ top: 0 });
    } catch (e) {
      setError(errorMessage(e));
      if (e instanceof ApiError && e.status === 409) await load();
    } finally {
      setStarting(null);
    }
  };

  const closeWorkout = useCallback(
    (result?: FinishSummary) => {
      setOpenWorkoutId(null);
      if (result) setSummary(result);
      notifyDataChanged();
      window.scrollTo({ top: 0 });
    },
    [notifyDataChanged]
  );

  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [confirmOfflineCancel, setConfirmOfflineCancel] = useState(false);
  const cancelWorkout = useCallback(
    async (workoutId: string) => {
      setCancellingId(workoutId);
      setError(null);
      try {
        await discardWorkoutMutations(workoutId);
        await sendOrQueue({ method: "DELETE", url: `/api/workouts/${workoutId}`, workoutId });
        await clearWorkoutDraft(workoutId);
        setOfflineDraft((curr) => (curr?.workoutId === workoutId ? null : curr));
        notifyDataChanged();
      } catch (e) {
        setError(errorMessage(e));
      } finally {
        setCancellingId(null);
      }
    },
    [notifyDataChanged]
  );

  const unitSystem = hub?.unitSystem ?? "imperial";

  return (
    <>
      {openWorkoutId ? (
        <ActiveWorkout key={openWorkoutId} workoutId={openWorkoutId} onClose={closeWorkout} />
      ) : (
        <div className="space-y-5">
          <div className="flex items-end justify-between gap-3">
            <div>
              <h1 className="text-2xl font-bold tracking-tight">Lift</h1>
              <p className="text-sm text-zinc-400">Start a session and log every set.</p>
            </div>
            <Link
              href="/plans"
              className="inline-flex h-10 items-center gap-2 rounded-xl border border-zinc-700 px-4 text-sm text-zinc-200 hover:bg-zinc-800/80"
            >
              <Sparkles className="h-4 w-4 text-emerald-400" /> AI plans
            </Link>
          </div>

          {error && <Notice onRetry={() => void load()}>{error}</Notice>}
          <SyncProblems onDiscarded={() => void load()} />

          {offlineDraft && !hub?.activeWorkout && (
            <Card className="flex flex-wrap items-center justify-between gap-4 border-emerald-500/40 bg-emerald-500/10">
              <div>
                <h2 className="font-semibold">{offlineDraft.detail.workout.name}</h2>
                <p className="text-sm text-zinc-400">
                  {offlineDraft.sets.length} sets saved on this device
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {confirmOfflineCancel ? (
                  <>
                    <Button
                      size="md"
                      variant="danger"
                      disabled={cancellingId === offlineDraft.workoutId}
                      onClick={() => {
                        setConfirmOfflineCancel(false);
                        void cancelWorkout(offlineDraft.workoutId);
                      }}
                    >
                      Confirm cancel
                    </Button>
                    <Button
                      size="md"
                      variant="ghost"
                      onClick={() => setConfirmOfflineCancel(false)}
                    >
                      Keep
                    </Button>
                  </>
                ) : (
                  <>
                    <Button
                      size="lg"
                      variant="danger"
                      onClick={() => setConfirmOfflineCancel(true)}
                    >
                      <X className="h-4 w-4" /> Cancel
                    </Button>
                    <Button size="lg" onClick={() => setOpenWorkoutId(offlineDraft.workoutId)}>
                      <Play className="h-5 w-5" /> Resume workout
                    </Button>
                  </>
                )}
              </div>
            </Card>
          )}

          {!hub && !error && (
            <div className="flex justify-center py-20 text-zinc-500">
              <Loader2 className="h-6 w-6 animate-spin" aria-label="Loading" />
            </div>
          )}

          {hub && (
            <HubContent
              hub={hub}
              unitSystem={unitSystem}
              starting={starting}
              cancellingId={cancellingId}
              onStart={startWorkout}
              onResume={(id) => {
                unlockAudio();
                setOpenWorkoutId(id);
              }}
              onCancel={(id) => void cancelWorkout(id)}
              onChanged={notifyDataChanged}
            />
          )}
        </div>
      )}

      {summary && (
        <SummaryModal
          summary={summary}
          unitSystem={unitSystem}
          onClose={() => setSummary(null)}
        />
      )}
    </>
  );
}

function Notice({ children, onRetry }: { children: React.ReactNode; onRetry?: () => void }) {
  return (
    <div
      role="alert"
      className="flex items-center justify-between gap-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200"
    >
      <span>{children}</span>
      {onRetry && (
        <Button size="sm" variant="secondary" onClick={onRetry}>
          <RefreshCw className="h-3.5 w-3.5" /> Retry
        </Button>
      )}
    </div>
  );
}

function HubContent({
  hub,
  unitSystem,
  starting,
  cancellingId,
  onStart,
  onResume,
  onCancel,
  onChanged,
}: {
  hub: LiftHub;
  unitSystem: string;
  starting: string | null;
  cancellingId: string | null;
  onStart: (options: { templateId?: string; name?: string }) => void;
  onResume: (workoutId: string) => void;
  onCancel: (workoutId: string) => void;
  onChanged: () => void;
}) {
  const [customName, setCustomName] = useState("");
  const [confirmCancel, setConfirmCancel] = useState(false);
  const { activeProgram, upNext, activeWorkout } = hub;
  const otherTemplates = [
    ...(activeProgram?.templates.filter((t) => t.id !== upNext?.id) ?? []),
    ...hub.standaloneTemplates,
  ];
  const canStart = !activeWorkout && !starting;

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
      <div className="space-y-5 lg:col-span-2">
        {activeWorkout && (
          <Card className="border-emerald-500/40 bg-emerald-500/10">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <Badge variant="emerald">In progress</Badge>
                <h2 className="mt-2 text-lg font-semibold">{activeWorkout.name}</h2>
                <p className="text-sm text-zinc-400">{activeWorkout.sets.length} sets logged</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {confirmCancel ? (
                  <>
                    <Button
                      size="md"
                      variant="danger"
                      disabled={cancellingId === activeWorkout.id}
                      onClick={() => {
                        setConfirmCancel(false);
                        onCancel(activeWorkout.id);
                      }}
                    >
                      {cancellingId === activeWorkout.id ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Trash2 className="h-4 w-4" />
                      )}
                      Confirm cancel
                    </Button>
                    <Button size="md" variant="ghost" onClick={() => setConfirmCancel(false)}>
                      Keep
                    </Button>
                  </>
                ) : (
                  <>
                    <Button
                      size="lg"
                      variant="danger"
                      onClick={() => setConfirmCancel(true)}
                    >
                      <X className="h-4 w-4" /> Cancel
                    </Button>
                    <Button size="lg" onClick={() => onResume(activeWorkout.id)}>
                      <Play className="h-5 w-5" /> Resume
                    </Button>
                  </>
                )}
              </div>
            </div>
          </Card>
        )}

        {activeProgram && upNext ? (
          <Card className="border-emerald-500/30 bg-gradient-to-br from-emerald-500/15 via-zinc-900/70 to-zinc-900/70">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="emerald">Up next</Badge>
              <Badge>
                Week {activeProgram.program.currentWeek} of {activeProgram.program.durationWeeks}
              </Badge>
              {activeProgram.program.deloadWeek === activeProgram.program.currentWeek && (
                <Badge variant="amber">Deload week</Badge>
              )}
              <span className="ml-auto text-xs text-zinc-400">~{upNext.estimatedMinutes} min</span>
            </div>
            <h2 className="mt-3 text-xl font-bold tracking-tight">{upNext.name}</h2>
            <p className="text-sm text-zinc-400">{activeProgram.program.name}</p>
            <ul className="mt-4 space-y-1.5 text-sm">
              {upNext.exercises.map((item) => (
                <li key={item.id} className="flex justify-between gap-3">
                  <span className="truncate text-zinc-200">{item.exercise.name}</span>
                  <span className="shrink-0 tabular-nums text-zinc-400">
                    {item.targetSets} × {item.targetRepMin}–{item.targetRepMax}
                  </span>
                </li>
              ))}
            </ul>
            <div className="mt-4 space-y-1.5">
              <ProgressBar
                value={activeProgram.completedThisWeek}
                max={activeProgram.sessionsPerWeek}
              />
              <p className="text-xs text-zinc-400">
                {activeProgram.completedThisWeek} of {activeProgram.sessionsPerWeek} sessions this
                week
              </p>
            </div>
            <Button
              size="lg"
              className="mt-4 w-full"
              disabled={!canStart}
              onClick={() => onStart({ templateId: upNext.id })}
            >
              {starting === upNext.id ? (
                <Loader2 className="h-5 w-5 animate-spin" />
              ) : (
                <Play className="h-5 w-5" />
              )}
              Start session
            </Button>
          </Card>
        ) : (
          <Card className="py-8 text-center">
            <Sparkles className="mx-auto h-8 w-8 text-emerald-400" />
            <h2 className="mt-3 text-lg font-semibold">No active plan</h2>
            <p className="mx-auto mt-1 max-w-sm text-sm text-zinc-400">
              Tell Gemini your goal, schedule and equipment, and it builds a plan with weekly
              progression.
            </p>
            <Link
              href="/plans"
              className="mt-4 inline-flex h-12 items-center gap-2 rounded-xl bg-emerald-500 px-5 font-semibold text-zinc-950 hover:bg-emerald-400"
            >
              Build a lifting plan
            </Link>
          </Card>
        )}

        <Card>
          <CardHeader>
            <CardTitle>Start something else</CardTitle>
          </CardHeader>
          {otherTemplates.length > 0 && (
            <div className="mb-4 grid gap-2 sm:grid-cols-2">
              {otherTemplates.map((template) => (
                <button
                  key={template.id}
                  disabled={!canStart}
                  onClick={() => onStart({ templateId: template.id })}
                  className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-950/60 px-4 py-3 text-left transition hover:border-zinc-700 disabled:cursor-default disabled:opacity-50"
                >
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium">{template.name}</span>
                    <span className="text-xs text-zinc-500">
                      {template.exercises.length} exercises · ~{template.estimatedMinutes} min
                    </span>
                  </span>
                  {starting === template.id ? (
                    <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
                  ) : (
                    <Play className="h-4 w-4 shrink-0 text-emerald-400" />
                  )}
                </button>
              ))}
            </div>
          )}
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              onStart({ name: customName.trim() || undefined });
            }}
          >
            <Input
              value={customName}
              onChange={(e) => setCustomName(e.target.value)}
              placeholder="Custom workout"
              aria-label="Custom workout name"
              maxLength={120}
            />
            <Button type="submit" variant="secondary" disabled={!canStart} className="shrink-0">
              <Plus className="h-4 w-4" /> Start empty
            </Button>
          </form>
        </Card>

        <WorkoutHistory
          workouts={hub.recentWorkouts}
          unitSystem={unitSystem}
          onChanged={onChanged}
        />
      </div>

      <Card className="h-fit">
        <CardHeader>
          <CardTitle>Sets per muscle</CardTitle>
          <span className="text-xs text-zinc-500">Last 7 days</span>
        </CardHeader>
        {hub.weeklyMuscleVolume.length === 0 ? (
          <p className="text-sm text-zinc-500">Your weekly volume appears after your first sets.</p>
        ) : (
          <div className="space-y-3">
            {hub.weeklyMuscleVolume.map(({ muscle, sets }) => (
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
            <p className="text-xs text-zinc-500">
              10–20 sets a week suits most muscles. Green means you reached 10.
            </p>
          </div>
        )}
      </Card>
    </div>
  );
}

function WorkoutHistory({
  workouts,
  unitSystem,
  onChanged,
}: {
  workouts: WorkoutWithSets[];
  unitSystem: string;
  onChanged: () => void;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const remove = async (id: string) => {
    try {
      await api(`/api/workouts/${id}`, { method: "DELETE" });
      setConfirmId(null);
      setError(null);
      onChanged();
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Recent workouts</CardTitle>
      </CardHeader>
      {error && <Notice>{error}</Notice>}
      {workouts.length === 0 && (
        <p className="text-sm text-zinc-500">Finished workouts show up here.</p>
      )}
      <ul className="divide-y divide-zinc-800/80">
        {workouts.map((workout) => {
          const isOpen = openId === workout.id;
          const prs = workout.sets.filter((s) => s.isPr).length;
          const byExercise = new Map<string, WorkoutWithSets["sets"]>();
          for (const set of workout.sets) {
            byExercise.set(set.exerciseName, [...(byExercise.get(set.exerciseName) ?? []), set]);
          }
          return (
            <li key={workout.id}>
              <button
                aria-expanded={isOpen}
                onClick={() => {
                  setOpenId(isOpen ? null : workout.id);
                  setConfirmId(null);
                }}
                className="flex w-full cursor-pointer items-center gap-3 py-3 text-left"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{workout.name}</span>
                  <span className="text-xs text-zinc-500">
                    {formatShortDate(workout.localDate)} · {workout.sets.length} sets ·{" "}
                    {formatVolume(workout.totalVolumeKg, unitSystem)}
                  </span>
                </span>
                {prs > 0 && (
                  <Badge variant="amber">
                    <Trophy className="h-3 w-3" /> {prs}
                  </Badge>
                )}
                <ChevronDown
                  className={cn("h-4 w-4 text-zinc-500 transition", isOpen && "rotate-180")}
                />
              </button>
              {isOpen && (
                <div className="space-y-3 pb-4">
                  {[...byExercise].map(([name, sets]) => (
                    <div key={name}>
                      <p className="text-xs font-medium text-zinc-300">{name}</p>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {sets.map((set) => (
                          <span
                            key={set.id}
                            className={cn(
                              "rounded-lg px-2 py-1 text-xs tabular-nums",
                              set.isPr
                                ? "bg-amber-500/15 text-amber-200"
                                : "bg-zinc-800/80 text-zinc-300",
                              set.setType === "warmup" && "opacity-60"
                            )}
                          >
                            {set.isPr && <Trophy className="mr-1 inline h-3 w-3" />}
                            {describeSet(set, unitSystem)}
                            {set.setType !== "working" && ` · ${setTypeMeta(set.setType).badge}`}
                          </span>
                        ))}
                      </div>
                    </div>
                  ))}
                  {workout.notes && (
                    <p className="whitespace-pre-wrap text-xs text-zinc-400">{workout.notes}</p>
                  )}
                  {confirmId === workout.id ? (
                    <div className="flex items-center gap-2">
                      <Button size="sm" variant="danger" onClick={() => void remove(workout.id)}>
                        Delete permanently
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setConfirmId(null)}>
                        Keep
                      </Button>
                    </div>
                  ) : (
                    <Button size="sm" variant="ghost" onClick={() => setConfirmId(workout.id)}>
                      <Trash2 className="h-3.5 w-3.5" /> Delete workout
                    </Button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

function SummaryModal({
  summary,
  unitSystem,
  onClose,
}: {
  summary: FinishSummary;
  unitSystem: string;
  onClose: () => void;
}) {
  const prs = summary.sets.filter((s) => s.isPr);
  const stats = [
    { label: "Volume", value: formatVolume(volumeKg(summary.sets), unitSystem) },
    { label: "Sets", value: summary.sets.length },
    { label: "Minutes", value: summary.durationMin },
  ];
  return (
    <Modal open onClose={onClose} title="Workout complete">
      <div className="space-y-5">
        <h3 className="text-lg font-semibold">{summary.name}</h3>
        <div className="grid grid-cols-3 gap-2">
          {stats.map((stat) => (
            <div key={stat.label} className="rounded-xl bg-zinc-900 p-3 text-center">
              <div className="font-bold tabular-nums">{stat.value}</div>
              <div className="text-xs text-zinc-500">{stat.label}</div>
            </div>
          ))}
        </div>

        {prs.length > 0 && (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4">
            <p className="flex items-center gap-2 text-sm font-semibold text-amber-200">
              <Trophy className="h-4 w-4" /> {prs.length} new {prs.length === 1 ? "PR" : "PRs"}
            </p>
            <ul className="mt-2 space-y-1 text-sm text-zinc-200">
              {prs.map((set) => (
                <li key={set.id} className="flex justify-between gap-3">
                  <span className="truncate">{summary.exerciseNames[set.exerciseId]}</span>
                  <span className="shrink-0 tabular-nums">{describeSet(set, unitSystem)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {summary.programCompleted && (
          <p className="text-sm text-emerald-300">
            That was the last session of your plan. Build the next block in AI plans.
          </p>
        )}
        {summary.weekAdvanced && (
          <p className="text-sm text-emerald-300">Week done. Your plan moved to the next week.</p>
        )}
        {summary.queued && (
          <p className="text-sm text-amber-300">
            Saved on this device. It syncs, and PRs are checked, when you reconnect.
          </p>
        )}
        <Button className="w-full" size="lg" onClick={onClose}>
          Done
        </Button>
      </div>
    </Modal>
  );
}

/* -------------------------------------------------------------------------- */
/* Active workout                                                             */
/* -------------------------------------------------------------------------- */

interface ExerciseCardData extends ExerciseWithPerformance {
  key: string;
  /** The template slot this card fills; null for exercises added on the fly. */
  slot: WorkoutExerciseDetail | null;
  sets: WorkoutSet[];
}

type PickerState = { mode: "add" } | { mode: "swap"; card: ExerciseCardData } | null;

function buildCards(
  detail: WorkoutDetail,
  sets: WorkoutSet[],
  swaps: Record<string, ExerciseWithPerformance>,
  extras: ExerciseWithPerformance[]
): ExerciseCardData[] {
  const slots = detail.exercises.filter((e) => e.templateExerciseId !== null);
  const slotIds = new Set(slots.map((s) => s.exercise.id));
  const hasSets = (exerciseId: string) => sets.some((s) => s.exerciseId === exerciseId);

  const cards: ExerciseCardData[] = slots.map((slot) => {
    // Without a local draft (e.g. on another device), infer the swap from what was logged.
    const inferred = hasSets(slot.exercise.id)
      ? undefined
      : slot.substitutes.find((s) => hasSets(s.exercise.id) && !slotIds.has(s.exercise.id));
    const { exercise, previousPerformance } =
      swaps[slot.templateExerciseId!] ?? inferred ?? slot;
    return {
      key: slot.templateExerciseId!,
      slot,
      exercise,
      previousPerformance,
      sets: sets.filter((s) => s.exerciseId === exercise.id),
    };
  });

  const known = [
    ...extras,
    ...detail.exercises,
    ...detail.exercises.flatMap((e) => e.substitutes),
    ...Object.values(swaps),
  ];
  const extraIds = new Set([
    ...detail.exercises.filter((e) => !e.templateExerciseId).map((e) => e.exercise.id),
    ...extras.map((e) => e.exercise.id),
    ...sets.map((s) => s.exerciseId),
  ]);
  for (const id of extraIds) {
    if (cards.some((c) => c.exercise.id === id)) continue;
    const match = known.find((k) => k.exercise.id === id);
    const cardSets = sets.filter((s) => s.exerciseId === id);
    // A loaded extra whose sets were all deleted has nothing left to show.
    if (!match || (cardSets.length === 0 && !extras.some((e) => e.exercise.id === id))) continue;
    cards.push({
      key: id,
      slot: null,
      exercise: match.exercise,
      previousPerformance: match.previousPerformance,
      sets: cardSets,
    });
  }
  return cards;
}

function ActiveWorkout({
  workoutId,
  onClose,
}: {
  workoutId: string;
  onClose: (summary?: FinishSummary) => void;
}) {
  const [detail, setDetail] = useState<WorkoutDetail | null>(null);
  const [sets, setSets] = useState<WorkoutSet[]>([]);
  const [swaps, setSwaps] = useState<Record<string, ExerciseWithPerformance>>({});
  const [extras, setExtras] = useState<ExerciseWithPerformance[]>([]);
  const [rest, setRest] = useState<ActiveWorkoutDraft["rest"]>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [picker, setPicker] = useState<PickerState>(null);
  const [finishing, setFinishing] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const closed = useRef(false);

  const load = useCallback(async () => {
    setLoadError(null);
    const draft = await loadWorkoutDraft(workoutId);
    if (draft) {
      setSwaps(draft.swaps);
      setExtras(draft.extras);
      if (draft.rest && draft.rest.endsAt > Date.now()) setRest(draft.rest);
    }

    let next: WorkoutDetail | null = null;
    let failure: unknown = null;
    if (!isOffline()) {
      try {
        next = await api<WorkoutDetail>(`/api/workouts/${workoutId}`, {
          signal: AbortSignal.timeout(8000),
        });
      } catch (e) {
        failure = e;
      }
    }
    if (next?.workout.endedAt || (failure instanceof ApiError && failure.status === 404)) {
      // Finished or deleted on another device.
      closed.current = true;
      await clearWorkoutDraft(workoutId);
      onClose();
      return;
    }

    if (next) {
      setSets(applyPendingSetMutations(next.sets, await getWorkoutMutations(workoutId)));
    } else if (draft) {
      next = draft.detail;
      setSets(draft.sets);
    } else {
      setLoadError(errorMessage(failure));
      return;
    }
    setDetail(next);
  }, [workoutId, onClose]);

  useEffect(() => {
    void load();
  }, [load]);

  // Mirror everything to IndexedDB so a closed tab reopens exactly where it was.
  useEffect(() => {
    if (!detail || closed.current) return;
    void saveWorkoutDraft({ workoutId, detail, sets, swaps, extras, rest });
  }, [workoutId, detail, sets, swaps, extras, rest]);

  useWakeLock();

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(timer);
  }, [toast]);

  const cards = useMemo(
    () => (detail ? buildCards(detail, sets, swaps, extras) : []),
    [detail, sets, swaps, extras]
  );

  // Open the first exercise with sets left, once.
  const initialised = useRef(false);
  useEffect(() => {
    if (initialised.current || !detail) return;
    initialised.current = true;
    const next = cards.find((c) => c.sets.length < (c.slot?.targets?.targetSets ?? 1));
    setExpanded(next?.key ?? null);
  }, [cards, detail]);

  /** Takes PR flags and e1RMs from the server without overwriting unsynced local edits. */
  const mergeServerStats = (serverSets: WorkoutSet[]) => {
    const byId = new Map(serverSets.map((s) => [s.id, s]));
    setSets((current) =>
      current.map((set) => {
        const fresh = byId.get(set.id);
        return fresh
          ? { ...set, isPr: fresh.isPr, estimated1rmKg: fresh.estimated1rmKg }
          : set;
      })
    );
  };

  const syncSets = async (
    method: "POST" | "PATCH" | "DELETE",
    body?: Record<string, unknown>,
    query = ""
  ): Promise<WorkoutSet[] | null> => {
    const result = await sendOrQueue<SetsResponse>({
      method,
      url: `/api/workouts/${workoutId}/sets${query}`,
      body,
      workoutId,
    });
    if (result.status === "rejected") setError(result.error ?? "The server rejected that change.");
    if (result.status !== "sent" || !result.data?.sets) return null;
    mergeServerStats(result.data.sets);
    return result.data.sets;
  };

  const addSets = async (items: (SetValues & { exerciseId: string })[], restSeconds?: number) => {
    unlockAudio();
    setError(null);
    const now = new Date().toISOString();
    const firstOrder = Math.max(0, ...sets.map((s) => s.setOrder)) + 1;
    const created: WorkoutSet[] = items.map((item, index) => ({
      ...item,
      id: generateId("set"),
      workoutId,
      setOrder: firstOrder + index,
      estimated1rmKg: calculateE1RM(item.weightKg, item.reps),
      isPr: false,
      completedAt: now,
    }));
    setSets((current) => [...current, ...created]);
    if (restSeconds) {
      setRest({ endsAt: Date.now() + restSeconds * 1000, totalSec: restSeconds });
    }

    const saved = await syncSets("POST", { sets: created });
    const newIds = new Set(created.map((s) => s.id));
    const prs = saved?.filter((s) => newIds.has(s.id) && s.isPr).length ?? 0;
    if (prs) setToast(prs === 1 ? "New PR!" : `${prs} new PRs!`);
  };

  const updateSet = async (setId: string, values: SetValues) => {
    setError(null);
    setSets((current) =>
      current.map((s) =>
        s.id === setId
          ? { ...s, ...values, estimated1rmKg: calculateE1RM(values.weightKg, values.reps) }
          : s
      )
    );
    await syncSets("PATCH", { setId, ...values });
  };

  const removeSet = async (setId: string) => {
    setSets((current) => current.filter((s) => s.id !== setId));
    // A rejected add for this set would otherwise bring it back on the next load.
    for (const mutation of await getWorkoutMutations(workoutId)) {
      const queued = mutation.body?.sets as WorkoutSet[] | undefined;
      if (mutation.status === "failed" && queued?.length === 1 && queued[0].id === setId) {
        await discardMutation(mutation.id!);
      }
    }
    await syncSets("DELETE", undefined, `?setId=${encodeURIComponent(setId)}`);
  };

  const loadPerformance = async (exercise: Exercise): Promise<ExerciseWithPerformance> => {
    try {
      const { performance } = await api<{ performance: ExerciseWithPerformance[] }>(
        `/api/exercises?ids=${encodeURIComponent(exercise.id)}&performance=1&excludeWorkoutId=${workoutId}`
      );
      return performance[0] ?? { exercise, previousPerformance: null };
    } catch {
      return { exercise, previousPerformance: null }; // History is optional.
    }
  };

  const pickExercise = async (choice: Exercise | ExerciseWithPerformance) => {
    const target = picker;
    setPicker(null);
    const picked = "exercise" in choice ? choice : await loadPerformance(choice);
    if (target?.mode === "swap" && target.card.slot) {
      setSwaps((current) => ({ ...current, [target.card.key]: picked }));
      setExpanded(target.card.key);
      return;
    }
    const existing = cards.find((c) => c.exercise.id === picked.exercise.id);
    if (!existing) setExtras((current) => [...current, picked]);
    setExpanded(existing?.key ?? picked.exercise.id);
  };

  const logParsed = async (
    entries: { exercise: Exercise; sets: (SetValues & { durationSec?: number | null })[] }[]
  ) => {
    const unknown = entries.filter((e) => !cards.some((c) => c.exercise.id === e.exercise.id));
    const added = await Promise.all(unknown.map((e) => loadPerformance(e.exercise)));
    setExtras((current) => [
      ...current,
      ...added.filter((a) => !current.some((c) => c.exercise.id === a.exercise.id)),
    ]);
    const lastCard = cards.find((c) => c.exercise.id === entries.at(-1)?.exercise.id);
    await addSets(
      entries.flatMap((e) =>
        e.sets.map((s) => ({
          ...s,
          durationSec: s.durationSec ?? null,
          exerciseId: e.exercise.id,
        }))
      ),
      lastCard?.slot?.targets?.restSeconds ?? 90
    );
  };

  const finish = async (values: {
    sessionRpe: number | null;
    notes: string | null;
  }): Promise<string | null> => {
    if (!detail) return null;
    const queued = await getWorkoutMutations(workoutId);
    if (queued.some((m) => m.status === "failed")) {
      return "Resolve or discard the failed sync changes in the banner above before finishing.";
    }
    const endedAt = new Date().toISOString();
    const result = await sendOrQueue<FinishResponse>({
      method: "PATCH",
      url: `/api/workouts/${workoutId}`,
      body: { ...values, finish: true, endedAt },
      workoutId,
    });
    if (result.status === "rejected") {
      if (result.mutationId) await discardMutation(result.mutationId);
      return result.error ?? "Could not finish the workout.";
    }
    closed.current = true;
    // Only clear the offline draft once the server acknowledges completion; keep it while queued.
    if (result.status === "sent") {
      await clearWorkoutDraft(workoutId);
    }
    const finalSets = result.data?.sets ?? sets;
    onClose({
      name: detail.workout.name,
      durationMin: Math.max(
        1,
        Math.round(
          (Date.parse(result.data?.workout.endedAt ?? endedAt) -
            Date.parse(detail.workout.startedAt)) /
            60_000
        )
      ),
      sets: finalSets,
      exerciseNames: Object.fromEntries(cards.map((c) => [c.exercise.id, c.exercise.name])),
      weekAdvanced: result.data?.weekAdvanced ?? false,
      programCompleted: result.data?.programCompleted ?? false,
      queued: result.status === "queued",
    });
    return null;
  };

  const discard = async () => {
    closed.current = true;
    await discardWorkoutMutations(workoutId);
    await sendOrQueue({ method: "DELETE", url: `/api/workouts/${workoutId}`, workoutId });
    await clearWorkoutDraft(workoutId);
    onClose();
  };

  if (loadError) {
    return (
      <div className="space-y-4">
        <Button variant="ghost" size="sm" onClick={() => onClose()}>
          <ChevronLeft className="h-4 w-4" /> Lift
        </Button>
        <Notice onRetry={() => void load()}>{loadError}</Notice>
      </div>
    );
  }
  if (!detail) {
    return (
      <div className="flex justify-center py-20 text-zinc-500">
        <Loader2 className="h-6 w-6 animate-spin" aria-label="Loading workout" />
      </div>
    );
  }

  const { unitSystem, workout, program } = detail;
  const plannedSets = cards.reduce((sum, c) => sum + (c.slot?.targets?.targetSets ?? 0), 0);
  const isDeload = Boolean(program?.deloadWeek && program.deloadWeek === workout.programWeek);

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div className="sticky top-[calc(3.5rem+env(safe-area-inset-top))] z-20 -mx-4 border-b border-zinc-800/80 bg-zinc-950/95 px-4 py-3 backdrop-blur-md lg:top-0 lg:mx-0 lg:rounded-b-2xl lg:border-x">
        <div className="flex items-center gap-2">
          <button
            onClick={() => onClose()}
            aria-label="Back to Lift, keep workout running"
            className="-ml-2 flex h-11 w-9 shrink-0 cursor-pointer items-center justify-center rounded-lg text-zinc-400 hover:text-zinc-100"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-sm font-semibold">{workout.name}</h1>
            <div className="flex items-center gap-2 text-xs text-zinc-400">
              <ElapsedTime since={workout.startedAt} />
              <SyncBadge />
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Button
              variant="ghost"
              size="sm"
              className="h-10 text-rose-400 hover:bg-rose-500/15 hover:text-rose-300"
              onClick={() => setConfirmCancel(true)}
            >
              Cancel
            </Button>
            <Button onClick={() => setFinishing(true)}>
              <Flag className="h-4 w-4" /> Finish
            </Button>
          </div>
        </div>
        {rest && <RestTimer rest={rest} onChange={setRest} />}
      </div>

      {error && <Notice>{error}</Notice>}
      <SyncProblems onDiscarded={() => void load()} />

      <div className="flex flex-wrap items-center gap-2">
        {workout.programWeek && program && (
          <Badge>
            Week {workout.programWeek} of {program.durationWeeks}
          </Badge>
        )}
        {isDeload && <Badge variant="amber">Deload: about half the sets, stay easy</Badge>}
        <span className="ml-auto text-xs tabular-nums text-zinc-400">
          {sets.length}
          {plannedSets > 0 && ` of ${plannedSets}`} sets · {formatVolume(volumeKg(sets), unitSystem)}
        </span>
      </div>

      <DictationBox workoutId={workoutId} unitSystem={unitSystem} onParsed={logParsed} />

      {cards.length === 0 && (
        <Card className="py-10 text-center text-sm text-zinc-400">
          <Dumbbell className="mx-auto mb-3 h-7 w-7 text-zinc-600" />
          Add an exercise or type your sets above to begin.
        </Card>
      )}

      {cards.map((card) => (
        <ExerciseCard
          key={card.key}
          card={card}
          unitSystem={unitSystem}
          expanded={expanded === card.key}
          onToggle={() => setExpanded(expanded === card.key ? null : card.key)}
          onLog={(values) =>
            void addSets(
              [{ ...values, exerciseId: card.exercise.id }],
              // Warmups need no full rest.
              values.setType === "warmup" ? undefined : (card.slot?.targets?.restSeconds ?? 90)
            )
          }
          onUpdate={(id, values) => void updateSet(id, values)}
          onRemoveSet={(id) => void removeSet(id)}
          onSwap={() => setPicker({ mode: "swap", card })}
          onRemoveCard={
            !card.slot && card.sets.length === 0
              ? () =>
                  setExtras((current) => current.filter((e) => e.exercise.id !== card.exercise.id))
              : undefined
          }
        />
      ))}

      <Button
        variant="outline"
        size="lg"
        className="w-full"
        onClick={() => setPicker({ mode: "add" })}
      >
        <Plus className="h-5 w-5" /> Add exercise
      </Button>

      <Button
        variant="ghost"
        size="md"
        className="w-full text-rose-400 hover:bg-rose-500/10 hover:text-rose-300"
        onClick={() => setConfirmCancel(true)}
      >
        <Trash2 className="h-4 w-4" /> Cancel & discard workout
      </Button>

      {toast && (
        <div
          role="status"
          className="pointer-events-none fixed inset-x-0 top-[calc(4rem+env(safe-area-inset-top))] z-40 mx-auto flex w-fit items-center gap-2 rounded-full bg-amber-400 px-5 py-3 text-sm font-bold text-[#09090b] shadow-xl lg:top-4"
        >
          <Trophy className="h-4 w-4" /> {toast}
        </div>
      )}

      {picker && (
        <ExercisePicker
          title={picker.mode === "swap" ? `Swap ${picker.card.exercise.name}` : "Add exercise"}
          suggestions={
            picker.mode === "swap" && picker.card.slot
              ? [picker.card.slot, ...picker.card.slot.substitutes].map(
                  ({ exercise, previousPerformance }) => ({ exercise, previousPerformance })
                )
              : []
          }
          muscle={picker.mode === "swap" ? picker.card.exercise.primaryMuscle : undefined}
          excludeIds={picker.mode === "swap" ? cards.map((c) => c.exercise.id) : []}
          onPick={(choice) => void pickExercise(choice)}
          onClose={() => setPicker(null)}
        />
      )}

      {confirmCancel && (
        <Modal open onClose={() => setConfirmCancel(false)} title="Cancel workout?">
          <div className="space-y-4">
            <p className="text-sm text-zinc-300">
              {sets.length === 0
                ? "No sets have been logged yet. Cancel and discard this session?"
                : `You have ${sets.length} logged ${sets.length === 1 ? "set" : "sets"} in "${workout.name}". Cancelling will permanently delete this session and its sets.`}
            </p>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button
                variant="outline"
                disabled={cancelling}
                onClick={() => setConfirmCancel(false)}
              >
                Keep working out
              </Button>
              <Button
                variant="danger"
                disabled={cancelling}
                onClick={() => {
                  setCancelling(true);
                  void discard().finally(() => setCancelling(false));
                }}
              >
                {cancelling ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Trash2 className="h-4 w-4" />
                )}
                Cancel workout
              </Button>
            </div>
          </div>
        </Modal>
      )}

      {finishing && (
        <FinishModal
          setCount={sets.length}
          plannedSets={plannedSets}
          volume={formatVolume(volumeKg(sets), unitSystem)}
          onFinish={finish}
          onDiscard={discard}
          onClose={() => setFinishing(false)}
        />
      )}
    </div>
  );
}

/** Keeps the phone screen on during a workout where the browser supports it. */
function useWakeLock() {
  useEffect(() => {
    if (!("wakeLock" in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let cancelled = false;
    const acquire = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const next = await navigator.wakeLock.request("screen");
        if (cancelled) void next.release();
        else lock = next;
      } catch {
        // Denied, e.g. in low power mode.
      }
    };
    void acquire();
    document.addEventListener("visibilitychange", acquire);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", acquire);
      void lock?.release();
    };
  }, []);
}

function useNow(intervalMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}

function ElapsedTime({ since }: { since: string }) {
  const now = useNow(1000);
  return <span className="tabular-nums">{formatClock((now - Date.parse(since)) / 1000)}</span>;
}

function RestTimer({
  rest,
  onChange,
}: {
  rest: NonNullable<ActiveWorkoutDraft["rest"]>;
  onChange: (rest: ActiveWorkoutDraft["rest"]) => void;
}) {
  const now = useNow(250);
  const remaining = Math.ceil((rest.endsAt - now) / 1000);
  const isDone = remaining <= 0;

  useEffect(() => {
    if (!isDone) return;
    // Skip the beep if the phone was asleep well past the end.
    if (Date.now() - rest.endsAt < 3000) playRestDoneBeep();
    onChange(null);
  }, [isDone, rest.endsAt, onChange]);

  const adjust = (seconds: number) => {
    unlockAudio();
    onChange({
      endsAt: rest.endsAt + seconds * 1000,
      totalSec: Math.max(1, rest.totalSec + seconds),
    });
  };

  return (
    <div className="mt-3 rounded-xl bg-zinc-900 p-3">
      <div className="flex items-center gap-2">
        <Timer className="h-4 w-4 text-emerald-400" />
        <span className="sr-only">Rest remaining</span>
        <span className="text-xl font-bold tabular-nums">{formatClock(remaining)}</span>
        <div className="ml-auto flex gap-1.5">
          <Button size="sm" variant="secondary" className="h-10" onClick={() => adjust(-30)}>
            −30s
          </Button>
          <Button size="sm" variant="secondary" className="h-10" onClick={() => adjust(30)}>
            +30s
          </Button>
          <Button size="sm" variant="ghost" className="h-10" onClick={() => onChange(null)}>
            Skip
          </Button>
        </div>
      </div>
      <ProgressBar value={remaining} max={rest.totalSec} className="mt-2 h-1" />
    </div>
  );
}

function useQueueStatus(): QueueStatus {
  const [status, setStatus] = useState<QueueStatus>({ pending: 0, failed: 0 });
  useEffect(() => subscribeToQueue(setStatus), []);
  return status;
}

function SyncBadge() {
  const { pending } = useQueueStatus();
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    const update = () => setOffline(isOffline());
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  if (offline) {
    return (
      <span className="flex items-center gap-1 text-amber-300">
        <CloudOff className="h-3.5 w-3.5" /> Offline{pending > 0 && `, ${pending} to sync`}
      </span>
    );
  }
  if (pending > 0) {
    return (
      <button
        onClick={() => void flushOfflineQueue()}
        className="flex cursor-pointer items-center gap-1 text-amber-300"
      >
        <RefreshCw className="h-3.5 w-3.5" /> {pending} to sync
      </button>
    );
  }
  return (
    <span className="flex items-center gap-1 text-emerald-400">
      <Check className="h-3.5 w-3.5" /> Saved
    </span>
  );
}

function SyncProblems({ onDiscarded }: { onDiscarded?: () => void }) {
  const { failed } = useQueueStatus();
  if (failed === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
      <span className="flex-1">
        {failed} {failed === 1 ? "change was" : "changes were"} not accepted by the server.
      </span>
      <Button size="sm" variant="secondary" onClick={() => void retryFailedMutations()}>
        Retry
      </Button>
      <Button
        size="sm"
        variant="ghost"
        onClick={() => {
          void discardFailedMutations().then(() => onDiscarded?.());
        }}
      >
        Discard
      </Button>
    </div>
  );
}

function DictationBox({
  workoutId,
  unitSystem,
  onParsed,
}: {
  workoutId: string;
  unitSystem: string;
  onParsed: (
    entries: { exercise: Exercise; sets: (SetValues & { durationSec?: number | null })[] }[]
  ) => Promise<void>;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; isError: boolean } | null>(null);

  const submit = async () => {
    if (!text.trim() || busy) return;
    unlockAudio();
    setBusy(true);
    setMessage(null);
    try {
      const { entries } = await postAiJson<{
        entries: { exercise: Exercise; sets: (SetValues & { durationSec?: number | null })[] }[];
      }>("/api/workouts/parse", { text, workoutId });
      if (entries.length === 0) {
        setMessage({ text: "No sets found. Include a weight and reps.", isError: true });
        return;
      }
      setText("");
      setMessage({
        text: `Logged ${entries
          .map(
            (e) =>
              `${e.exercise.name}: ${e.sets
                .map((s) => describeSet({ ...s, durationSec: s.durationSec ?? null }, unitSystem))
                .join(", ")}`
          )
          .join(" · ")}`,
        isError: false,
      });
      void onParsed(entries);
    } catch (e) {
      setMessage({
        text:
          e instanceof ApiError
            ? e.message
            : "Quick log needs a connection. Your text is kept; log sets by hand meanwhile.",
        isError: true,
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="p-3 sm:p-3">
      <form
        className="flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <Textarea
          rows={1}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void submit();
            }
          }}
          placeholder="bench 185x8, 185x7"
          aria-label="Quick log sets"
          className="min-h-11 text-base sm:text-sm"
        />
        <Button type="submit" disabled={!text.trim() || busy} className="h-11 shrink-0">
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
          Log
        </Button>
      </form>
      {message && (
        <p
          role="status"
          className={cn("mt-2 text-xs", message.isError ? "text-rose-300" : "text-emerald-300")}
        >
          {message.text}
        </p>
      )}
    </Card>
  );
}

function ExerciseCard({
  card,
  unitSystem,
  expanded,
  onToggle,
  onLog,
  onUpdate,
  onRemoveSet,
  onSwap,
  onRemoveCard,
}: {
  card: ExerciseCardData;
  unitSystem: string;
  expanded: boolean;
  onToggle: () => void;
  onLog: (values: SetValues) => void;
  onUpdate: (setId: string, values: SetValues) => void;
  onRemoveSet: (setId: string) => void;
  onSwap: () => void;
  onRemoveCard?: () => void;
}) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const { exercise, previousPerformance, sets, slot } = card;
  const targets = slot?.targets;
  const suggestion = previousPerformance?.progressionSuggestion;
  const hardSets = sets.filter((s) => s.setType !== "warmup");
  const isComplete = Boolean(targets && hardSets.length >= targets.targetSets);
  const editing = sets.find((s) => s.id === editingId);

  // Repeat the last set, else aim for the overload target.
  const lastSet = hardSets.at(-1);
  const defaults: SetValues = {
    weightKg: lastSet?.weightKg ?? suggestion?.weightKg ?? 0,
    reps: lastSet?.reps ?? suggestion?.reps ?? targets?.targetRepMin ?? 8,
    durationSec:
      exercise.trackingType === "duration"
        ? (lastSet?.durationSec ?? suggestion?.durationSec ?? 30)
        : null,
    setType: "working",
    rpe: null,
  };

  return (
    <Card className={cn("p-0 sm:p-0", expanded && "border-zinc-700")}>
      <button
        onClick={onToggle}
        aria-expanded={expanded}
        className="flex w-full cursor-pointer items-center gap-3 p-4 text-left"
      >
        <span
          className={cn(
            "flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-xs font-bold tabular-nums",
            isComplete ? "bg-emerald-500 text-zinc-950" : "bg-zinc-800 text-zinc-300"
          )}
        >
          {isComplete ? (
            <Check className="h-5 w-5" />
          ) : targets ? (
            `${hardSets.length}/${targets.targetSets}`
          ) : (
            hardSets.length
          )}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-semibold leading-tight">{exercise.name}</span>
          <span className="text-xs text-zinc-400">
            {targets
              ? `${targets.targetSets} × ${targets.targetRepMin}–${targets.targetRepMax}${
                  targets.targetRir != null ? ` · ${targets.targetRir} RIR` : ""
                } · ${formatClock(targets.restSeconds)} rest`
              : exercise.primaryMuscle}
          </span>
        </span>
        {sets.some((s) => s.isPr) && <Trophy className="h-4 w-4 text-amber-300" aria-label="PR" />}
        <ChevronDown
          className={cn("h-4 w-4 shrink-0 text-zinc-500 transition", expanded && "rotate-180")}
        />
      </button>

      {expanded && (
        <div className="space-y-4 px-4 pb-4">
          {targets?.coachingCue && <p className="text-sm text-zinc-300">{targets.coachingCue}</p>}

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-zinc-400">
              {previousPerformance
                ? `Last: ${previousPerformance.sets
                    .map((s) => describeSet(s, unitSystem))
                    .join(", ")}`
                : "First time logging this. Pick a weight you can control."}
            </span>
            {suggestion && (
              <Badge variant="emerald">
                <Target className="h-3 w-3" /> {suggestion.label}
              </Badge>
            )}
          </div>

          {sets.length > 0 && (
            <ul className="space-y-1.5">
              {sets.map((set, index) => {
                const type = setTypeMeta(set.setType);
                return (
                  <li
                    key={set.id}
                    className={cn(
                      "flex items-center gap-2 rounded-xl bg-zinc-950/70 py-1 pl-3 pr-1",
                      set.id === editingId && "ring-1 ring-emerald-500/60"
                    )}
                  >
                    <span className="w-4 text-xs tabular-nums text-zinc-500">{index + 1}</span>
                    <span
                      className={cn("rounded-md px-1.5 py-0.5 text-[11px] font-bold", type.className)}
                      title={type.label}
                    >
                      {type.badge}
                    </span>
                    <span className="flex-1 text-sm font-semibold tabular-nums">
                      {describeSet(set, unitSystem)}
                      {set.rpe != null && (
                        <span className="ml-2 text-xs font-normal text-zinc-500">
                          RPE {set.rpe}
                        </span>
                      )}
                    </span>
                    {set.isPr && (
                      <Badge variant="amber" className="px-2">
                        <Trophy className="h-3 w-3" /> PR
                      </Badge>
                    )}
                    <button
                      onClick={() => setEditingId(set.id === editingId ? null : set.id)}
                      aria-label={`Edit set ${index + 1}`}
                      className="flex h-10 w-9 cursor-pointer items-center justify-center text-zinc-500 hover:text-zinc-100"
                    >
                      <Pencil className="h-4 w-4" />
                    </button>
                    <button
                      onClick={() => onRemoveSet(set.id)}
                      aria-label={`Delete set ${index + 1}`}
                      className="flex h-10 w-9 cursor-pointer items-center justify-center text-zinc-500 hover:text-rose-400"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}

          <SetEntry
            // Remount to pick up fresh defaults after each set, edit or swap.
            key={`${exercise.id}-${editing?.id ?? `new-${sets.length}`}`}
            initial={
              editing ? { ...editing, setType: editing.setType as SetType } : defaults
            }
            isEditing={Boolean(editing)}
            isDuration={exercise.trackingType === "duration"}
            unitSystem={unitSystem}
            onSubmit={(values) => {
              if (editing) {
                onUpdate(editing.id, values);
                setEditingId(null);
              } else {
                onLog(values);
              }
            }}
            onCancel={() => setEditingId(null)}
          />

          <div className="flex gap-2">
            {slot && (
              <Button variant="ghost" size="sm" className="h-10" onClick={onSwap}>
                <ArrowLeftRight className="h-4 w-4" /> Swap exercise
              </Button>
            )}
            {onRemoveCard && (
              <Button variant="ghost" size="sm" className="h-10" onClick={onRemoveCard}>
                <X className="h-4 w-4" /> Remove
              </Button>
            )}
          </div>
        </div>
      )}
    </Card>
  );
}

function SetEntry({
  initial,
  isEditing,
  isDuration,
  unitSystem,
  onSubmit,
  onCancel,
}: {
  initial: SetValues;
  isEditing: boolean;
  isDuration: boolean;
  unitSystem: string;
  onSubmit: (values: SetValues) => void;
  onCancel: () => void;
}) {
  // Kept as text so the fields can be cleared while typing.
  const [weight, setWeight] = useState(String(toDisplay(initial.weightKg, unitSystem)));
  const [count, setCount] = useState(String(isDuration ? (initial.durationSec ?? 30) : initial.reps));
  const [setType, setSetType] = useState<SetType>(initial.setType);
  const [rpe, setRpe] = useState(initial.rpe == null ? "" : String(initial.rpe));

  const parse = (text: string) => Number.parseFloat(text.replace(",", ".")) || 0;
  const countValue = Math.round(parse(count));

  const submit = () => {
    // Untouched weights keep their exact stored value instead of a rounded round trip.
    const weightKg =
      parse(weight) === toDisplay(initial.weightKg, unitSystem)
        ? initial.weightKg
        : fromDisplay(Math.max(0, parse(weight)), unitSystem);
    onSubmit({
      weightKg,
      reps: isDuration ? 0 : countValue,
      durationSec: isDuration ? countValue : null,
      setType,
      rpe: rpe ? Number(rpe) : null,
    });
  };

  return (
    <form
      className="space-y-3 rounded-2xl bg-zinc-950/70 p-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (countValue > 0) submit();
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Stepper
          label={`Weight (${unitLabel(unitSystem)})`}
          value={weight}
          step={unitSystem === "metric" ? 2.5 : 5}
          inputMode="decimal"
          onChange={setWeight}
        />
        <Stepper
          label={isDuration ? "Seconds" : "Reps"}
          value={count}
          step={isDuration ? 5 : 1}
          inputMode="numeric"
          onChange={setCount}
        />
      </div>

      <div className="flex gap-2">
        <div role="group" aria-label="Set type" className="grid flex-1 grid-cols-4 gap-1">
          {SET_TYPES.map((type) => (
            <button
              key={type.value}
              type="button"
              aria-pressed={setType === type.value}
              onClick={() => setSetType(type.value)}
              className={cn(
                "h-10 cursor-pointer rounded-lg text-xs font-medium transition",
                setType === type.value ? type.className : "bg-zinc-900 text-zinc-500"
              )}
            >
              {type.label}
            </button>
          ))}
        </div>
        <Select
          aria-label="RPE"
          value={rpe}
          onChange={(e) => setRpe(e.target.value)}
          className="w-20 px-2 text-xs"
        >
          <option value="">RPE</option>
          {[6, 6.5, 7, 7.5, 8, 8.5, 9, 9.5, 10].map((value) => (
            <option key={value} value={value}>
              {value}
            </option>
          ))}
        </Select>
      </div>

      <div className="flex gap-2">
        <Button type="submit" size="lg" className="h-14 flex-1" disabled={countValue <= 0}>
          {isEditing ? <Check className="h-5 w-5" /> : <Plus className="h-5 w-5" />}
          {isEditing ? "Save set" : "Add set"}
        </Button>
        {isEditing && (
          <Button type="button" size="lg" variant="ghost" className="h-14" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}

function Stepper({
  label,
  value,
  step,
  inputMode,
  onChange,
}: {
  label: string;
  value: string;
  step: number;
  inputMode: "decimal" | "numeric";
  onChange: (value: string) => void;
}) {
  const id = React.useId();
  const bump = (delta: number) => {
    const next = Math.max(0, (Number.parseFloat(value.replace(",", ".")) || 0) + delta);
    onChange(String(Math.round(next * 100) / 100));
  };
  const buttonClass =
    "flex h-14 w-16 shrink-0 cursor-pointer items-center justify-center gap-0.5 rounded-xl bg-zinc-800 text-sm font-bold text-zinc-100 active:bg-zinc-700";
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-xs text-zinc-400">
        {label}
      </label>
      <div className="flex gap-1.5">
        <button
          type="button"
          onClick={() => bump(-step)}
          aria-label={`Decrease ${label} by ${step}`}
          className={buttonClass}
        >
          <Minus className="h-3.5 w-3.5" />
          {step}
        </button>
        <input
          id={id}
          value={value}
          inputMode={inputMode}
          autoComplete="off"
          onFocus={(e) => e.target.select()}
          onChange={(e) => onChange(e.target.value.replace(/[^\d.,]/g, ""))}
          className="h-14 w-full min-w-0 rounded-xl border border-zinc-800 bg-zinc-950 text-center text-2xl font-bold tabular-nums focus:border-emerald-500/60 focus:outline-none focus:ring-2 focus:ring-emerald-500/50"
        />
        <button
          type="button"
          onClick={() => bump(step)}
          aria-label={`Increase ${label} by ${step}`}
          className={buttonClass}
        >
          <Plus className="h-3.5 w-3.5" />
          {step}
        </button>
      </div>
    </div>
  );
}

const MUSCLES = [
  "Chest",
  "Back",
  "Shoulders",
  "Quads",
  "Hamstrings",
  "Glutes",
  "Calves",
  "Biceps",
  "Triceps",
  "Core",
];

function ExercisePicker({
  title,
  suggestions,
  muscle: initialMuscle,
  excludeIds,
  onPick,
  onClose,
}: {
  title: string;
  suggestions: ExerciseWithPerformance[];
  muscle?: string;
  excludeIds: string[];
  onPick: (choice: Exercise | ExerciseWithPerformance) => void;
  onClose: () => void;
}) {
  const [library, setLibrary] = useState<Exercise[] | null>(null);
  const [query, setQuery] = useState("");
  const [muscle, setMuscle] = useState(
    initialMuscle && MUSCLES.includes(initialMuscle) ? initialMuscle : ""
  );
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    api<{ exercises: Exercise[] }>("/api/exercises")
      .then((data) => setLibrary(data.exercises))
      .catch((e) => setError(errorMessage(e)));
  }, []);

  const search = query.trim().toLowerCase();
  const results = (library ?? []).filter(
    (e) =>
      !excludeIds.includes(e.id) &&
      (!muscle || e.primaryMuscle === muscle) &&
      e.name.toLowerCase().includes(search)
  );
  const available = suggestions.filter((s) => !excludeIds.includes(s.exercise.id));

  const create = async () => {
    setCreating(true);
    setError(null);
    try {
      const { exercise } = await api<{ exercise: Exercise }>("/api/exercises", {
        method: "POST",
        body: JSON.stringify({ name: query.trim(), primaryMuscle: muscle }),
      });
      onPick(exercise);
    } catch (e) {
      setError(errorMessage(e));
      setCreating(false);
    }
  };

  const row = (exercise: Exercise, onClick: () => void) => (
    <button
      key={exercise.id}
      onClick={onClick}
      className="flex w-full cursor-pointer items-center justify-between gap-3 rounded-xl px-3 py-3 text-left hover:bg-zinc-900"
    >
      <span className="text-sm font-medium">{exercise.name}</span>
      <span className="shrink-0 text-xs capitalize text-zinc-500">{exercise.equipment}</span>
    </button>
  );

  return (
    <Modal open onClose={onClose} title={title}>
      <div className="space-y-4">
        {available.length > 0 && (
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-1">
            <p className="px-3 pt-2 text-xs font-medium text-emerald-300">From your plan</p>
            {available.map((s) => row(s.exercise, () => onPick(s)))}
          </div>
        )}
        <div className="flex gap-2">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-3 h-4 w-4 text-zinc-500" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search exercises"
              aria-label="Search exercises"
              className="pl-9"
            />
          </div>
          <Select
            aria-label="Muscle"
            value={muscle}
            onChange={(e) => setMuscle(e.target.value)}
            className="w-32"
          >
            <option value="">All muscles</option>
            {MUSCLES.map((m) => (
              <option key={m}>{m}</option>
            ))}
          </Select>
        </div>
        {error && <Notice>{error}</Notice>}
        {!library && !error && <Loader2 className="mx-auto h-5 w-5 animate-spin text-zinc-500" />}
        <div className="-mx-1 max-h-[45dvh] overflow-y-auto">
          {results.map((e) => row(e, () => onPick(e)))}
          {library && results.length === 0 && (
            <div className="space-y-3 py-4 text-center text-sm text-zinc-400">
              <p>No matching exercise.</p>
              {search && (
                <Button
                  variant="secondary"
                  disabled={!muscle || creating}
                  onClick={() => void create()}
                >
                  <Plus className="h-4 w-4" />
                  {muscle ? `Create “${query.trim()}”` : "Choose a muscle to create it"}
                </Button>
              )}
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}

function FinishModal({
  setCount,
  plannedSets,
  volume,
  onFinish,
  onDiscard,
  onClose,
}: {
  setCount: number;
  plannedSets: number;
  volume: string;
  onFinish: (values: { sessionRpe: number | null; notes: string | null }) => Promise<string | null>;
  onDiscard: () => Promise<void>;
  onClose: () => void;
}) {
  const [sessionRpe, setSessionRpe] = useState<number | null>(null);
  const [notes, setNotes] = useState("");
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const finish = async () => {
    setBusy(true);
    const failure = await onFinish({ sessionRpe, notes: notes.trim() || null });
    if (failure) {
      setError(failure);
      setBusy(false);
    }
  };

  return (
    <Modal open onClose={onClose} title="Finish workout">
      <div className="space-y-5">
        <p className="text-sm text-zinc-300">
          {setCount === 0
            ? "No sets logged yet. Log a set, or discard this workout."
            : `${setCount}${plannedSets > 0 ? ` of ${plannedSets} planned` : ""} sets, ${volume} total.`}
        </p>
        {setCount > 0 && (
          <>
            <div>
              <p className="mb-2 text-xs text-zinc-400">How hard was the session? (optional)</p>
              <div className="grid grid-cols-6 gap-1.5">
                {[5, 6, 7, 8, 9, 10].map((value) => (
                  <button
                    key={value}
                    aria-pressed={sessionRpe === value}
                    onClick={() => setSessionRpe(sessionRpe === value ? null : value)}
                    className={cn(
                      "h-11 cursor-pointer rounded-xl text-sm font-semibold transition",
                      sessionRpe === value
                        ? "bg-emerald-500 text-zinc-950"
                        : "bg-zinc-900 text-zinc-300"
                    )}
                  >
                    {value}
                  </button>
                ))}
              </div>
            </div>
            <Textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Notes (optional)"
              aria-label="Workout notes"
              maxLength={4000}
            />
          </>
        )}
        {error && <Notice>{error}</Notice>}
        <div className="space-y-2">
          {setCount > 0 && (
            <Button size="lg" className="w-full" disabled={busy} onClick={() => void finish()}>
              {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <Flag className="h-5 w-5" />}
              Finish workout
            </Button>
          )}
          {confirmDiscard ? (
            <Button
              variant="danger"
              className="w-full"
              disabled={busy}
              onClick={() => {
                setBusy(true);
                void onDiscard();
              }}
            >
              Delete this workout and its {setCount} sets
            </Button>
          ) : (
            <Button
              variant="ghost"
              className="w-full"
              disabled={busy}
              onClick={() => setConfirmDiscard(true)}
            >
              Discard workout
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
}
