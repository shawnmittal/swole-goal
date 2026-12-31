"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowUp,
  CalendarCheck,
  Check,
  Dumbbell,
  Loader2,
  MessageCircle,
  Sparkles,
  Target,
  Trash2,
  Trophy,
} from "lucide-react";
import type { WeeklyCheckInResponse } from "@/app/api/coach/weekly-checkin/route";
import type { DashboardPayload } from "@/app/api/dashboard/route";
import { useQuickCapture } from "@/components/layout/QuickCaptureContext";
import { Button, Card, CardHeader, CardTitle } from "@/components/ui/primitives";
import {
  clearPendingAiJob,
  loadPendingAiJob,
  pollAiJob,
  postAiJson,
  waitForVisible,
  waitMs,
} from "@/lib/ai-job-client";
import { cn, formatWater, formatWeight } from "@/lib/utils";

const PENDING_CHECKIN_KEY = "swole:pending-weekly-checkin";

interface ChatMessage {
  id: string;
  role: string;
  content: string;
}

const PROMPT_CHIPS = [
  "What should I eat tonight to hit my protein?",
  "Review my last 2 weeks of progress",
  "How can I break a lifting plateau?",
  "Is my trend weight matching my goal?",
];

async function errorMessage(res: Response, fallback: string): Promise<string> {
  const body = await res.json().catch(() => null);
  return typeof body?.error === "string" ? body.error : fallback;
}

export function CoachClient() {
  const [tab, setTab] = useState<"chat" | "checkin">("chat");
  const { dataVersion } = useQuickCapture();
  const [dashboard, setDashboard] = useState<DashboardPayload | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/dashboard", { signal: controller.signal, cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((payload) => payload && setDashboard(payload))
      .catch(() => {});
    return () => controller.abort();
  }, [dataVersion]);

  const tabs = [
    { id: "chat" as const, label: "Chat", icon: MessageCircle },
    { id: "checkin" as const, label: "Weekly Check-In", icon: CalendarCheck },
  ];

  return (
    <div>
      <h1 className="mb-4 hidden text-2xl font-bold tracking-tight lg:block">AI Coach</h1>
      <div className="mb-3 grid grid-cols-2 gap-1 rounded-xl border border-zinc-800 bg-zinc-900/70 p-1 lg:hidden">
        {tabs.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            aria-pressed={tab === id}
            className={cn(
              "flex h-10 cursor-pointer items-center justify-center gap-2 rounded-lg text-sm font-medium transition",
              tab === id ? "bg-zinc-800 text-emerald-400" : "text-zinc-400"
            )}
          >
            <Icon className="h-4 w-4" />
            {label}
          </button>
        ))}
      </div>

      {dashboard && !dashboard.geminiConfigured && (
        <p className="mb-4 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
          The coach needs a Gemini API key.{" "}
          <Link href="/settings#system" className="font-semibold underline">
            See how to add one
          </Link>
          .
        </p>
      )}

      {/* Both panes stay mounted so switching tabs never interrupts a reply or loses a review. */}
      <div className="gap-5 lg:grid lg:grid-cols-12">
        <div className={cn("lg:col-span-8 lg:block", tab !== "chat" && "hidden")}>
          <ChatPane />
        </div>
        <div
          className={cn("space-y-4 lg:col-span-4 lg:block", tab !== "checkin" && "hidden")}
        >
          <CheckInPanel />
          {dashboard && <ContextSummary data={dashboard} />}
        </div>
      </div>
    </div>
  );
}

function ChatPane() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [confirmingClear, setConfirmingClear] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const replyController = useRef<AbortController | null>(null);

  const fetchHistory = useCallback(async (signal?: AbortSignal): Promise<ChatMessage[]> => {
    const res = await fetch("/api/coach/chat?threadId=default", { signal, cache: "no-store" });
    if (!res.ok) throw new Error(await errorMessage(res, "Couldn't load your conversation."));
    return (await res.json()).messages;
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    fetchHistory(controller.signal)
      .then((history) => {
        setMessages(history);
        setLoaded(true);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : "Couldn't load your conversation.");
        setLoaded(true);
      });
    return () => controller.abort();
  }, [fetchHistory]);

  useEffect(() => () => replyController.current?.abort(), []);

  useEffect(() => {
    const el = scrollRef.current;
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight;
  }, [messages]);

  const send = async (text: string) => {
    const message = text.trim();
    if (!message || streaming || !loaded) return;
    const controller = new AbortController();
    replyController.current = controller;
    const stamp = Date.now();
    const userId = `local-user-${stamp}`;
    const replyId = `local-reply-${stamp}`;

    const prevCount = messages.length;
    setError(null);
    setConfirmingClear(false);
    setInput("");
    setStreaming(true);
    stickToBottom.current = true;
    setMessages((prev) => [
      ...prev,
      { id: userId, role: "user", content: message },
      { id: replyId, role: "assistant", content: "" },
    ]);

    const recoverFromHistory = async (): Promise<boolean> => {
      const deadline = Date.now() + 45_000;
      while (!controller.signal.aborted && Date.now() < deadline) {
        await waitForVisible(controller.signal);
        if (controller.signal.aborted) return false;
        const history = await fetchHistory(controller.signal).catch(() => null);
        if (
          history &&
          history.length > prevCount &&
          history[history.length - 1]?.role === "assistant"
        ) {
          setMessages(history);
          return true;
        }
        await waitMs(1500, controller.signal);
      }
      return false;
    };

    let reply = "";
    try {
      const res = await fetch("/api/coach/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message, threadId: "default" }),
        signal: controller.signal,
      });
      if (!res.ok || !res.body) {
        throw new Error(await errorMessage(res, "The coach couldn't answer. Please try again."));
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      for (;;) {
        const { done, value } = await reader.read();
        reply += done ? decoder.decode() : decoder.decode(value, { stream: true });
        setMessages((prev) => prev.map((m) => (m.id === replyId ? { ...m, content: reply } : m)));
        if (done) break;
      }
      if (!reply.trim()) {
        if (await recoverFromHistory()) return;
        throw new Error("Gemini didn't return an answer. Check your API key and quota, then retry.");
      }
      // A text stream can't signal a mid-answer failure, but only complete replies get saved.
      const history = await fetchHistory(controller.signal).catch(() => null);
      if (history && history[history.length - 1]?.role === "assistant") {
        setMessages(history);
      } else if (!(await recoverFromHistory())) {
        setError("That answer was cut off, so it wasn't saved. Try asking again.");
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      // iOS Safari drops active streams on app-switch while the server finishes & saves the reply.
      const recovered = await recoverFromHistory();
      if (recovered) return;
      setError(err instanceof Error ? err.message : "The coach couldn't answer.");
      if (!reply.trim()) {
        setMessages((prev) => prev.filter((m) => m.id !== userId && m.id !== replyId));
        setInput((current) => current || message);
      }
    } finally {
      if (!controller.signal.aborted) setStreaming(false);
    }
  };

  const clearHistory = async () => {
    if (!confirmingClear) {
      setConfirmingClear(true);
      return;
    }
    setConfirmingClear(false);
    setError(null);
    try {
      const res = await fetch("/api/coach/chat?threadId=default", { method: "DELETE" });
      if (!res.ok) throw new Error(await errorMessage(res, "Couldn't clear the conversation."));
      setMessages([]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't clear the conversation.");
    }
  };

  return (
    <Card className="flex h-[calc(100dvh-16.5rem-env(safe-area-inset-top)-env(safe-area-inset-bottom))] min-h-96 flex-col p-0 sm:p-0 lg:h-[calc(100dvh-8.5rem)]">
      <div className="flex items-center justify-between gap-2 border-b border-zinc-800 px-4 py-2.5">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <Sparkles className="h-4 w-4 text-emerald-400" />
          Knows your real numbers
        </div>
        {messages.length > 0 && (
          <Button
            variant={confirmingClear ? "danger" : "ghost"}
            size="sm"
            onClick={clearHistory}
            onBlur={() => setConfirmingClear(false)}
            disabled={streaming}
          >
            <Trash2 className="h-3.5 w-3.5" />
            {confirmingClear ? "Clear for good?" : "Clear history"}
          </Button>
        )}
      </div>

      <div
        ref={scrollRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
        className="flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 py-4"
      >
        {!loaded && <p className="text-sm text-zinc-500">Loading conversation…</p>}
        {loaded && messages.length === 0 && (
          <div className="flex h-full flex-col items-center justify-center text-center">
            <h2 className="text-lg font-semibold">What are we working on?</h2>
            <p className="mt-1 max-w-sm text-sm text-zinc-400">
              Answers use your logged meals, weigh-ins and workouts.
            </p>
            <div className="mt-5 grid w-full max-w-lg gap-2 sm:grid-cols-2">
              {PROMPT_CHIPS.map((prompt) => (
                <button
                  key={prompt}
                  onClick={() => send(prompt)}
                  className="cursor-pointer rounded-xl border border-zinc-800 bg-zinc-950/60 px-3.5 py-3 text-left text-sm text-zinc-300 transition hover:border-emerald-500/40 hover:text-zinc-100"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        )}
        {messages.map((m) =>
          m.role === "user" ? (
            <div key={m.id} className="flex justify-end">
              <div className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md border border-emerald-500/30 bg-emerald-500/15 px-4 py-2.5 text-sm text-zinc-100">
                {m.content}
              </div>
            </div>
          ) : (
            <div key={m.id} className="max-w-[95%] text-sm leading-relaxed text-zinc-200">
              {m.content ? (
                <CoachMarkdown text={m.content} />
              ) : (
                <span role="status" className="inline-flex items-center gap-2 text-zinc-400">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Reviewing your data…
                </span>
              )}
            </div>
          )
        )}
      </div>

      <div className="border-t border-zinc-800 p-3">
        {error && <p role="alert" className="mb-2 px-1 text-sm text-rose-400">{error}</p>}
        {messages.length > 0 && !streaming && (
          <div className="mb-2 flex gap-2 overflow-x-auto pb-1">
            {PROMPT_CHIPS.map((prompt) => (
              <button
                key={prompt}
                onClick={() => send(prompt)}
                className="shrink-0 cursor-pointer rounded-full border border-zinc-800 px-3 py-1.5 text-xs text-zinc-300 hover:border-emerald-500/40 hover:text-zinc-100"
              >
                {prompt}
              </button>
            ))}
          </div>
        )}
        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            send(input);
          }}
        >
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                send(input);
              }
            }}
            rows={1}
            maxLength={4000}
            placeholder="Ask your coach"
            aria-label="Message your coach"
            className="field-sizing-content max-h-32 min-h-11 flex-1 resize-none rounded-xl border border-zinc-800 bg-zinc-950/90 px-3.5 py-2.5 text-base text-zinc-100 placeholder:text-zinc-500 focus:border-emerald-500/60 focus:outline-none focus:ring-2 focus:ring-emerald-500/50 sm:text-sm"
          />
          <Button
            type="submit"
            size="icon"
            className="h-11 w-11 shrink-0"
            disabled={!input.trim() || streaming || !loaded}
            aria-label="Send message"
          >
            {streaming ? <Loader2 className="h-5 w-5 animate-spin" /> : <ArrowUp className="h-5 w-5" />}
          </Button>
        </form>
      </div>
    </Card>
  );
}

function renderInline(text: string): React.ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
    part.length > 4 && part.startsWith("**") && part.endsWith("**") ? (
      <strong key={i} className="font-semibold text-zinc-50">
        {part.slice(2, -2)}
      </strong>
    ) : (
      part
    )
  );
}

/** Renders the light Markdown the coach is asked to use: headings, bold, and flat lists. */
function CoachMarkdown({ text }: { text: string }) {
  return (
    <div className="space-y-2 break-words">
      {text.split("\n").map((raw, i) => {
        const line = raw.trim();
        if (!line) return null;
        const heading = /^#{1,6}\s+(.*)$/.exec(line);
        if (heading) {
          return (
            <p key={i} className="pt-1 font-semibold text-zinc-50">
              {renderInline(heading[1])}
            </p>
          );
        }
        const item = /^([-*•]|\d+[.)])\s+(.*)$/.exec(line);
        if (item) {
          const nested = /^\s{2,}/.test(raw);
          return (
            <div key={i} className={cn("flex gap-2", nested && "pl-5")}>
              <span className="shrink-0 text-emerald-400">
                {/\d/.test(item[1]) ? item[1] : "•"}
              </span>
              <span>{renderInline(item[2])}</span>
            </div>
          );
        }
        return <p key={i}>{renderInline(line)}</p>;
      })}
    </div>
  );
}

function CheckInPanel() {
  const { notifyDataChanged } = useQuickCapture();
  const [result, setResult] = useState<WeeklyCheckInResponse | null>(null);
  const [running, setRunning] = useState(false);
  const [applyState, setApplyState] = useState<"idle" | "saving" | "applied">("idle");
  const [error, setError] = useState<string | null>(null);

  const runAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const pending = loadPendingAiJob(PENDING_CHECKIN_KEY);
    if (!pending) return;
    const controller = new AbortController();
    runAbortRef.current = controller;
    setRunning(true);
    setError(null);
    pollAiJob<WeeklyCheckInResponse>(pending.requestId, {
      signal: controller.signal,
      timeoutMs: 240_000,
    })
      .then((payload) => {
        if (controller.signal.aborted) return;
        clearPendingAiJob(PENDING_CHECKIN_KEY);
        setResult(payload);
        setApplyState("idle");
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        clearPendingAiJob(PENDING_CHECKIN_KEY);
        setError(err instanceof Error ? err.message : "The check-in didn't finish.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setRunning(false);
      });
    return () => controller.abort();
  }, []);

  const run = async () => {
    const controller = new AbortController();
    runAbortRef.current?.abort();
    runAbortRef.current = controller;
    setRunning(true);
    setError(null);
    try {
      const payload = await postAiJson<WeeklyCheckInResponse>(
        "/api/coach/weekly-checkin",
        {},
        {
          keepalive: true,
          storageKey: PENDING_CHECKIN_KEY,
          signal: controller.signal,
          timeoutMs: 240_000,
        }
      );
      if (!controller.signal.aborted) {
        setResult(payload);
        setApplyState("idle");
      }
    } catch (err) {
      if (!controller.signal.aborted) {
        setError(err instanceof Error ? err.message : "The check-in didn't finish.");
      }
    } finally {
      if (!controller.signal.aborted) setRunning(false);
    }
  };

  const apply = async () => {
    if (!result) return;
    setApplyState("saving");
    setError(null);
    const { review } = result;
    try {
      const res = await fetch("/api/coach/weekly-checkin", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          baseGoalId: result.current?.goalId ?? null,
          targetCalories: review.recommendedCalories,
          targetProteinG: review.recommendedProteinG,
          targetCarbsG: review.recommendedCarbsG,
          targetFatG: review.recommendedFatG,
          measuredTdeeKcal: result.data.measuredTdeeKcal ?? null,
          notes: `Weekly check-in: ${review.rationale}`.slice(0, 4000),
        }),
      });
      if (!res.ok) throw new Error(await errorMessage(res, "Couldn't apply the new targets."));
      setApplyState("applied");
      notifyDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't apply the new targets.");
      setApplyState("idle");
    }
  };

  const review = result?.review;
  const targets = review && [
    { label: "Calories", from: result.current?.targetCalories, to: review.recommendedCalories, unit: "kcal" },
    { label: "Protein", from: result.current?.targetProteinG, to: review.recommendedProteinG, unit: "g" },
    { label: "Carbs", from: result.current?.targetCarbsG, to: review.recommendedCarbsG, unit: "g" },
    { label: "Fat", from: result.current?.targetFatG, to: review.recommendedFatG, unit: "g" },
  ];

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <CalendarCheck className="h-4 w-4 text-emerald-400" />
          Weekly Adaptive Check-In
        </CardTitle>
      </CardHeader>

      {!review && (
        <p className="text-sm text-zinc-400">
          Gemini reviews your last 14 days, estimates your energy use and suggests a small target
          change. Nothing changes until you apply it.
        </p>
      )}

      {review && targets && (
        <div className="space-y-5">
          <p className="text-base font-semibold leading-snug">{review.headline}</p>
          <ReviewList title="Wins" icon={<Trophy className="h-4 w-4 text-amber-400" />} items={review.wins} />
          <ReviewList
            title="Focus areas"
            icon={<Target className="h-4 w-4 text-sky-400" />}
            items={review.focusAreas}
          />
          <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-3.5">
            <div className="flex items-baseline justify-between gap-3">
              <span className="text-sm text-zinc-400">Estimated TDEE</span>
              <span className="text-lg font-bold tabular-nums">
                {review.estimatedTdeeKcal.toLocaleString()} kcal
              </span>
            </div>
            {!result.data.sufficient && (
              <p className="mt-1.5 text-xs text-amber-300">
                Carried over from your last estimate. A new one needs 10 logged days and 4 weigh-ins
                across at least a week; you have {result.data.loggedDays} and {result.data.weighIns}.
              </p>
            )}
            <dl className="mt-3 space-y-2 border-t border-zinc-800 pt-3">
              {targets.map((t) => (
                <div key={t.label} className="flex justify-between gap-3 text-sm">
                  <dt className="text-zinc-400">{t.label}</dt>
                  <dd className="tabular-nums">
                    {t.from != null && t.from !== t.to && (
                      <span className="mr-2 text-zinc-500 line-through">{t.from}</span>
                    )}
                    <span className={cn("font-semibold", t.from !== t.to && "text-emerald-400")}>
                      {t.to} {t.unit}
                    </span>
                  </dd>
                </div>
              ))}
            </dl>
          </div>
          <p className="text-sm text-zinc-300">{review.rationale}</p>
          <p className="flex gap-2 text-sm text-zinc-300">
            <Dumbbell className="mt-0.5 h-4 w-4 shrink-0 text-violet-400" />
            {review.trainingNote}
          </p>
          <Button
            className="w-full"
            onClick={apply}
            disabled={applyState !== "idle" || running || !result?.data.sufficient}
          >
            {applyState === "applied" && <Check className="h-4 w-4" />}
            {!result?.data.sufficient
              ? "Needs 10+ food & 4+ weigh-in days to apply"
              : applyState === "applied"
                ? "Targets applied"
                : applyState === "saving"
                  ? "Applying…"
                  : "Apply Targets"}
          </Button>
        </div>
      )}

      {error && <p role="alert" className="mt-3 text-sm text-rose-400">{error}</p>}
      <Button
        variant={review ? "ghost" : "primary"}
        className={cn("w-full", review ? "mt-2" : "mt-4")}
        onClick={run}
        disabled={running || applyState === "saving"}
      >
        {running && <Loader2 className="h-4 w-4 animate-spin" />}
        {running ? "Reviewing 14 days…" : review ? "Run again" : "Run Weekly Check-In"}
      </Button>
    </Card>
  );
}

function ReviewList({ title, icon, items }: { title: string; icon: React.ReactNode; items: string[] }) {
  if (items.length === 0) return null;
  return (
    <div>
      <h4 className="mb-2 flex items-center gap-2 text-sm font-semibold">
        {icon}
        {title}
      </h4>
      <ul className="list-disc space-y-1.5 pl-5 text-sm text-zinc-300 marker:text-zinc-600">
        {items.map((item, i) => (
          <li key={i}>{item}</li>
        ))}
      </ul>
    </div>
  );
}

function ContextSummary({ data }: { data: DashboardPayload }) {
  const { nutrition, hydration, supplements, bodyComp, lifting, settings, dayStatus } = data;
  const rows: [string, string][] = [
    ...(dayStatus.isSick
      ? ([["Status", dayStatus.note ? `Sick (${dayStatus.note})` : "Sick day"]] as [string, string][])
      : []),
    ["Calories left today", `${nutrition.remainingCalories.toLocaleString()} kcal`],
    ["Protein left today", `${Math.max(0, Math.ceil(nutrition.remainingProteinG))} g`],
    [
      "Water today",
      `${formatWater(hydration.totalMl, settings.unitSystem)} / ${formatWater(hydration.targetMl, settings.unitSystem)}`,
    ],
    ...(supplements.totalCount > 0
      ? ([["Supplements today", `${supplements.takenCount}/${supplements.totalCount}`]] as [string, string][])
      : []),
    ["Trend weight", formatWeight(bodyComp.trendWeightKg, settings.unitSystem)],
    [
      "Workouts this week",
      lifting.activeProgram
        ? `${lifting.completedThisWeek}/${lifting.activeProgram.daysPerWeek}`
        : String(lifting.completedThisWeek),
    ],
  ];
  return (
    <Card>
      <CardHeader>
        <CardTitle>What your coach sees</CardTitle>
      </CardHeader>
      <dl className="space-y-2.5">
        {rows.map(([label, value]) => (
          <div key={label} className="flex justify-between gap-3 text-sm">
            <dt className="text-zinc-400">{label}</dt>
            <dd className="font-semibold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}
