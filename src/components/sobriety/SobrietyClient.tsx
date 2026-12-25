"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  CheckCircle2,
  Flame,
  Gift,
  Loader2,
  Lock,
  Pencil,
  Plus,
  Settings,
  Trophy,
  Zap,
} from "lucide-react";
import { useQuickCapture } from "@/components/layout/QuickCaptureContext";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  CardTitle,
  Input,
  Modal,
  ProgressBar,
} from "@/components/ui/primitives";
import type {
  SobrietyCalendarDay,
  SobrietyMilestone,
  SobrietySummary,
} from "@/lib/sobriety";
import { cn, formatCurrency, formatShortDate } from "@/lib/utils";
import { DrinkLogModal } from "./DrinkLogModal";

async function sendJson(url: string, method: string, body?: unknown) {
  const res = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error || "Something went wrong. Try again.");
  return data;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Animates from the previously shown value to the new one. */
function useCountUp(target: number, durationMs = 900): number {
  const [value, setValue] = useState(0);
  const currentRef = useRef(0);
  useEffect(() => {
    const from = currentRef.current;
    const show = (v: number) => {
      currentRef.current = v;
      setValue(v);
    };
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      show(target);
      return;
    }
    const start = performance.now();
    let frame = requestAnimationFrame(function tick(now) {
      const t = Math.min(1, Math.max(0, (now - start) / durationMs));
      show(Math.round(from + (target - from) * (1 - Math.pow(1 - t, 3))));
      if (t < 1) frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [target, durationMs]);
  return value;
}

export function SobrietyClient() {
  const { dataVersion, notifyDataChanged } = useQuickCapture();
  const [summary, setSummary] = useState<SobrietySummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [checkInDate, setCheckInDate] = useState<string | null>(null);
  const [editing, setEditing] = useState<SobrietyMilestone | "new" | null>(null);
  const [claimingId, setClaimingId] = useState<string | null>(null);
  const requestRef = useRef(0);

  const load = useCallback(async () => {
    const request = ++requestRef.current;
    try {
      const data = await sendJson("/api/sobriety/summary", "GET");
      if (request !== requestRef.current) return;
      setSummary(data);
      setError(null);
    } catch {
      if (request === requestRef.current) setError("Couldn't load your sobriety savings.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, dataVersion]);

  // An installed PWA can stay open across midnight; refresh when it's brought back.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") void load();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [load]);

  const savedCents = useCountUp(summary?.netMoneySavedCents ?? 0);

  if (!summary) {
    return (
      <div className="flex min-h-[50dvh] flex-col items-center justify-center gap-3 text-zinc-400">
        {error ? (
          <>
            <p role="alert" className="text-sm">
              {error}
            </p>
            <Button variant="secondary" onClick={() => void load()}>
              Try again
            </Button>
          </>
        ) : (
          <Loader2 className="w-6 h-6 animate-spin" aria-label="Loading" />
        )}
      </div>
    );
  }

  const toggleClaimed = async (m: SobrietyMilestone) => {
    setClaimingId(m.id);
    setError(null);
    try {
      await sendJson(`/api/sobriety/milestones/${m.id}`, "PATCH", { claimed: !m.claimed });
      notifyDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't update that milestone.");
    } finally {
      setClaimingId(null);
    }
  };

  const money = (cents: number) => formatCurrency(cents, summary.currency);
  const notStarted = summary.totalDays === 0;

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight">Sobriety Savings</h1>
          <p className="text-sm text-zinc-400">
            {notStarted ? "Starts" : "Since"} {formatShortDate(summary.sobrietyStartDate)}
            {!notStarted && ` · ${plural(summary.totalDays, "day")}`}
          </p>
        </div>
        <Button onClick={() => setCheckInDate(summary.today)}>
          <CheckCircle2 className="w-4 h-4" />
          {summary.todayLog ? "Edit today" : "Check in today"}
        </Button>
      </header>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-sm text-rose-200"
        >
          {error}
        </div>
      )}

      <Card className="border-emerald-500/30 bg-emerald-500/10 sm:p-7">
        <div className="text-sm font-medium text-emerald-300">Money saved</div>
        <div className="mt-1 text-5xl font-extrabold tracking-tight tabular-nums sm:text-6xl">
          {formatCurrency(
            savedCents === summary.netMoneySavedCents ? savedCents : Math.round(savedCents / 100) * 100,
            summary.currency
          )}
        </div>
        <p className="mt-3 text-sm text-zinc-300">
          About {money(summary.dailyBaselineSpendCents)} a day you used to spend
          {summary.actualSpendCents > 0 && `, minus ${money(summary.actualSpendCents)} on drinks`}.
        </p>
        <Link
          href="/settings"
          className="mt-3 inline-flex items-center gap-1.5 text-xs font-medium text-emerald-300 hover:underline"
        >
          <Settings className="w-3.5 h-3.5" /> Adjust baseline in Settings
        </Link>
      </Card>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <StatCard
          icon={<Flame className="w-4 h-4 text-amber-400" />}
          label="Current dry streak"
          value={plural(summary.currentStreakDays, "day")}
          detail={
            summary.drinkingDays > 0
              ? `${summary.totalDays - summary.drinkingDays} of ${plural(summary.totalDays, "day")} dry`
              : "No drinks logged"
          }
        />
        <StatCard
          icon={<Trophy className="w-4 h-4 text-violet-400" />}
          label="Longest dry streak"
          value={plural(summary.longestStreakDays, "day")}
          detail={
            summary.currentStreakDays > 0 &&
            summary.currentStreakDays === summary.longestStreakDays
              ? "You're on it right now"
              : "Your record so far"
          }
        />
        <StatCard
          icon={<Zap className="w-4 h-4 text-sky-400" />}
          label="Empty calories avoided"
          value={summary.emptyKcalAvoided.toLocaleString("en-US")}
          detail={`Equal to ${summary.fatLbsAvoided.toFixed(2)} lb of body fat`}
        />
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Last 35 days</CardTitle>
            <span className="text-xs text-zinc-500">Tap a day to change it</span>
          </CardHeader>
          <CalendarGrid
            days={summary.calendar}
            today={summary.today}
            onSelect={setCheckInDate}
          />
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Logged drinks</CardTitle>
          </CardHeader>
          {summary.recentEvents.length === 0 ? (
            <p className="py-6 text-center text-sm text-zinc-400">No drinks logged.</p>
          ) : (
            <ul className="max-h-80 divide-y divide-zinc-800 overflow-y-auto">
              {summary.recentEvents.map((e) => (
                <li key={e.id}>
                  <button
                    onClick={() => setCheckInDate(e.localDate)}
                    className="flex w-full items-start justify-between gap-3 rounded-lg px-1 py-3 text-left hover:bg-zinc-800/50 cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-sm font-medium">
                        {formatShortDate(e.localDate)}
                        {e.triggerTag && <Badge variant="amber">{e.triggerTag}</Badge>}
                      </div>
                      {e.notes && (
                        <p className="mt-0.5 truncate text-xs text-zinc-400">{e.notes}</p>
                      )}
                    </div>
                    <div className="shrink-0 text-right text-xs text-zinc-400 tabular-nums">
                      <div className="text-sm text-zinc-200">{plural(e.drinkCount, "drink")}</div>
                      {money(e.spendCents)} · {e.calories} kcal
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold">Reward milestones</h2>
          <Button variant="secondary" size="sm" onClick={() => setEditing("new")}>
            <Plus className="w-3.5 h-3.5" /> Add milestone
          </Button>
        </div>
        {summary.milestones.length === 0 && (
          <Card className="text-center text-sm text-zinc-400">
            Pick something to put your savings toward.
          </Card>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          {summary.milestones.map((m) => {
            const unlocked = Boolean(m.unlockedAt);
            return (
              <Card
                key={m.id}
                className={cn(
                  "space-y-3",
                  unlocked && !m.claimed && "border-emerald-500/40 bg-emerald-500/10"
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-start gap-2.5">
                    {unlocked ? (
                      <Gift className="mt-0.5 w-4 h-4 shrink-0 text-emerald-400" />
                    ) : (
                      <Lock className="mt-0.5 w-4 h-4 shrink-0 text-zinc-500" />
                    )}
                    <div className="min-w-0">
                      <div className="text-sm font-semibold break-words">{m.title}</div>
                      <div className="text-xs text-zinc-400">{money(m.targetCents)}</div>
                    </div>
                  </div>
                  <button
                    onClick={() => setEditing(m)}
                    aria-label={`Edit ${m.title}`}
                    className="rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200 cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                </div>
                <ProgressBar
                  value={unlocked ? 1 : summary.netMoneySavedCents}
                  max={unlocked ? 1 : m.targetCents}
                />
                <div className="flex min-h-8 items-center justify-between gap-2 text-xs text-zinc-400">
                  <span>
                    {m.claimed
                      ? "Claimed"
                      : unlocked
                        ? "Unlocked"
                        : `${m.progressPct}% · ${money(m.remainingCents)} to go`}
                  </span>
                  {unlocked && (
                    <Button
                      size="sm"
                      variant={m.claimed ? "ghost" : "primary"}
                      disabled={claimingId !== null}
                      onClick={() => toggleClaimed(m)}
                    >
                      {claimingId === m.id && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      {m.claimed ? "Undo" : "Claim"}
                    </Button>
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      </section>

      <DrinkLogModal
        open={checkInDate !== null}
        onClose={() => setCheckInDate(null)}
        defaultDate={checkInDate ?? undefined}
      />
      <Modal
        open={editing !== null}
        onClose={() => setEditing(null)}
        title={editing === "new" ? "Add milestone" : "Edit milestone"}
      >
        <MilestoneForm
          milestone={editing === "new" ? null : editing}
          currency={summary.currency}
          onDone={() => {
            setEditing(null);
            notifyDataChanged();
          }}
        />
      </Modal>
    </div>
  );
}

function StatCard({
  icon,
  label,
  value,
  detail,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  detail: string;
}) {
  return (
    <Card>
      <div className="flex items-center gap-2 text-xs font-medium text-zinc-400">
        {icon}
        {label}
      </div>
      <div className="mt-2 text-2xl font-bold tabular-nums">{value}</div>
      <div className="mt-0.5 text-xs text-zinc-400">{detail}</div>
    </Card>
  );
}

function CalendarGrid({
  days,
  today,
  onSelect,
}: {
  days: SobrietyCalendarDay[];
  today: string;
  onSelect: (date: string) => void;
}) {
  const describe = (d: SobrietyCalendarDay) =>
    d.status === "drank"
      ? plural(d.drinkCount, "drink")
      : d.status === "untracked"
        ? "not tracked"
        : d.confirmed
          ? "alcohol-free, checked in"
          : "alcohol-free, assumed";
  const legend = [
    { className: "bg-emerald-500", label: "Dry" },
    { className: "bg-emerald-500/25", label: "Dry (assumed)" },
    { className: "bg-rose-500", label: "Drank" },
    { className: "border border-zinc-700", label: "Before start" },
  ];
  return (
    <div>
      <div className="grid grid-cols-7 gap-1.5">
        {days.slice(0, 7).map((d) => (
          <div key={d.date} className="pb-1 text-center text-[11px] text-zinc-500">
            {new Date(`${d.date}T00:00:00Z`).toLocaleDateString("en-US", {
              weekday: "short",
              timeZone: "UTC",
            })}
          </div>
        ))}
        {days.map((d) => (
          <button
            key={d.date}
            onClick={() => onSelect(d.date)}
            title={`${formatShortDate(d.date)}: ${describe(d)}`}
            aria-label={`${formatShortDate(d.date)}: ${describe(d)}`}
            className={cn(
              "flex h-10 items-center justify-center rounded-lg text-xs font-semibold tabular-nums transition hover:brightness-125 cursor-pointer",
              d.status === "drank" && "bg-rose-500 text-rose-950",
              d.status === "alcohol_free" &&
                (d.confirmed
                  ? "bg-emerald-500 text-emerald-950"
                  : "bg-emerald-500/25 text-emerald-200"),
              d.status === "untracked" && "border border-zinc-800 text-zinc-500",
              d.date === today && "ring-2 ring-zinc-100 ring-offset-2 ring-offset-zinc-950"
            )}
          >
            {Number(d.date.slice(8))}
          </button>
        ))}
      </div>
      <div className="mt-4 flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-zinc-400">
        {legend.map((l) => (
          <span key={l.label} className="flex items-center gap-1.5">
            <span className={cn("h-3 w-3 rounded", l.className)} />
            {l.label}
          </span>
        ))}
      </div>
    </div>
  );
}

function MilestoneForm({
  milestone,
  currency,
  onDone,
}: {
  milestone: SobrietyMilestone | null;
  currency: string;
  onDone: () => void;
}) {
  const [title, setTitle] = useState(milestone?.title ?? "");
  const [target, setTarget] = useState(milestone ? String(milestone.targetCents / 100) : "");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const targetCents = Math.round((Number(target) || 0) * 100);

  const act = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Try again.");
      setBusy(false);
    }
  };

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        void act(() =>
          milestone
            ? sendJson(`/api/sobriety/milestones/${milestone.id}`, "PATCH", { title, targetCents })
            : sendJson("/api/sobriety/milestones", "POST", { title, targetCents })
        );
      }}
    >
      <label className="block text-xs text-zinc-400">
        Reward
        <Input
          className="mt-1"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="e.g. New running shoes"
          maxLength={200}
        />
      </label>
      <label className="block text-xs text-zinc-400">
        Savings needed ({currency})
        <Input
          className="mt-1"
          inputMode="decimal"
          value={target}
          onChange={(e) => {
            const v = e.target.value.replace(",", ".");
            if (/^\d{0,7}(\.\d{0,2})?$/.test(v)) setTarget(v);
          }}
          placeholder="150"
        />
      </label>
      {error && (
        <p role="alert" className="text-sm text-rose-300">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        {milestone && (
          <Button
            type="button"
            variant="danger"
            disabled={busy}
            onClick={() =>
              confirmDelete
                ? void act(() => sendJson(`/api/sobriety/milestones/${milestone.id}`, "DELETE"))
                : setConfirmDelete(true)
            }
          >
            {confirmDelete ? "Confirm delete" : "Delete"}
          </Button>
        )}
        <Button
          type="submit"
          className="flex-1"
          disabled={busy || !title.trim() || targetCents <= 0}
        >
          {busy && <Loader2 className="w-4 h-4 animate-spin" />}
          {milestone ? "Save" : "Add milestone"}
        </Button>
      </div>
    </form>
  );
}
