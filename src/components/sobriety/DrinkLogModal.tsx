"use client";

import React, { useEffect, useState } from "react";
import { Loader2, Minus, Plus, WineOff } from "lucide-react";
import { useQuickCapture } from "@/components/layout/QuickCaptureContext";
import { Button, Input, Modal, Textarea } from "@/components/ui/primitives";
import type { AlcoholLog } from "@/db/schema";
import { cn, formatCurrency, getLocalDateString } from "@/lib/utils";

export interface DrinkLogModalProps {
  open: boolean;
  onClose: () => void;
  onSaved?: () => void;
  defaultDate?: string;
}

interface DayInfo {
  date: string;
  log: AlcoholLog | null;
  avgCostPerDrinkCents: number;
  avgKcalPerDrink: number;
  currency: string;
}

const TRIGGERS = ["Social", "Stress", "Celebration", "Dinner out", "Boredom", "Craving", "Travel"];

const DECIMAL = /^\d{0,6}(\.\d{0,2})?$/;

export function DrinkLogModal({
  open,
  onClose,
  onSaved,
  defaultDate,
}: DrinkLogModalProps): React.JSX.Element {
  return (
    <Modal open={open} onClose={onClose} title="Sobriety check-in">
      <DayLoader onClose={onClose} onSaved={onSaved} defaultDate={defaultDate} />
    </Modal>
  );
}

function DayLoader({ onClose, onSaved, defaultDate }: Omit<DrinkLogModalProps, "open">) {
  const [today] = useState(() =>
    getLocalDateString(new Date(), Intl.DateTimeFormat().resolvedOptions().timeZone)
  );
  const [date, setDate] = useState(defaultDate || today);
  const [info, setInfo] = useState<DayInfo | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setInfo(null);
    setError(null);
    fetch(`/api/sobriety/day/${date}`)
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.error);
        if (active) setInfo(data);
      })
      .catch(() => active && setError("Couldn't load this day. Close and try again."));
    return () => {
      active = false;
    };
  }, [date]);

  return (
    <div className="space-y-4">
      <Input
        type="date"
        value={date}
        max={defaultDate && defaultDate > today ? defaultDate : today}
        onChange={(e) => e.target.value && setDate(e.target.value)}
        aria-label="Date"
      />
      {error && (
        <p role="alert" className="text-sm text-rose-300">
          {error}
        </p>
      )}
      {!info && !error && (
        <div className="flex justify-center py-10 text-zinc-500">
          <Loader2 className="w-5 h-5 animate-spin" />
        </div>
      )}
      {info && <CheckInForm key={info.date} info={info} onClose={onClose} onSaved={onSaved} />}
    </div>
  );
}

function CheckInForm({
  info,
  onClose,
  onSaved,
}: {
  info: DayInfo;
  onClose: () => void;
  onSaved?: () => void;
}) {
  const { notifyDataChanged } = useQuickCapture();
  const existing = info.log?.status === "drank" ? info.log : null;
  const [showForm, setShowForm] = useState(Boolean(existing));
  const [drinkCount, setDrinkCount] = useState(existing?.drinkCount || 1);
  // null means "follow the per-drink estimate"; a string is the user's own amount.
  const [spend, setSpend] = useState<string | null>(
    existing ? String(existing.spendCents / 100) : null
  );
  const [calories, setCalories] = useState<string | null>(
    existing ? String(existing.calories) : null
  );
  const [alsoLogCalories, setAlsoLogCalories] = useState(
    existing ? Boolean(existing.foodLogId) : true
  );
  const [triggerTag, setTriggerTag] = useState(existing?.triggerTag ?? null);
  const [notes, setNotes] = useState(info.log?.notes ?? "");
  const [saving, setSaving] = useState<"alcohol_free" | "drank" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const spendValue = spend ?? ((drinkCount * info.avgCostPerDrinkCents) / 100).toFixed(2);
  const caloriesValue = calories ?? String(Math.round(drinkCount * info.avgKcalPerDrink));

  const save = async (status: "alcohol_free" | "drank") => {
    setSaving(status);
    setError(null);
    const body =
      status === "alcohol_free"
        ? { status, notes: existing ? null : info.log?.notes }
        : {
            status,
            drinkCount,
            spendCents: Math.round((Number(spendValue) || 0) * 100),
            calories: Math.round(Number(caloriesValue) || 0),
            notes: notes.trim() || null,
            triggerTag,
            alsoLogCalories,
          };
    try {
      const res = await fetch(`/api/sobriety/day/${info.date}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || "Couldn't save this check-in.");
      notifyDataChanged();
      onSaved?.();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save this check-in.");
      setSaving(null);
    }
  };

  const triggers =
    triggerTag && !TRIGGERS.includes(triggerTag) ? [...TRIGGERS, triggerTag] : TRIGGERS;

  return (
    <fieldset disabled={saving !== null} className="min-w-0 space-y-4">
      <Button size="lg" className="h-14 w-full" onClick={() => save("alcohol_free")}>
        {saving === "alcohol_free" ? (
          <Loader2 className="w-5 h-5 animate-spin" />
        ) : (
          <WineOff className="w-5 h-5" />
        )}
        Stayed Alcohol-Free
      </Button>
      {existing && (
        <p className="text-center text-xs text-zinc-400">
          Marking this day alcohol-free removes the logged drinks and their calories.
        </p>
      )}
      {!existing && info.log && (
        <p className="text-center text-xs text-emerald-400">Already checked in as alcohol-free.</p>
      )}

      {!showForm ? (
        <Button variant="outline" size="lg" className="w-full" onClick={() => setShowForm(true)}>
          Log Drinks
        </Button>
      ) : (
        <div className="space-y-4 border-t border-zinc-800 pt-4">
          <div className="flex items-center justify-between">
            <span className="text-sm text-zinc-300">Drinks</span>
            <div className="flex items-center gap-3">
              <Button
                variant="secondary"
                size="icon"
                aria-label="Fewer drinks"
                disabled={drinkCount <= 0.5}
                onClick={() => setDrinkCount((c) => Math.max(0.5, c <= 1 ? c - 0.5 : c - 1))}
              >
                <Minus className="w-4 h-4" />
              </Button>
              <span
                className="w-10 text-center text-xl font-bold tabular-nums"
                aria-live="polite"
              >
                {drinkCount}
              </span>
              <Button
                variant="secondary"
                size="icon"
                aria-label="More drinks"
                disabled={drinkCount >= 99}
                onClick={() => setDrinkCount((c) => (c < 1 ? c + 0.5 : c + 1))}
              >
                <Plus className="w-4 h-4" />
              </Button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="text-xs text-zinc-400">
              Spent ({info.currency})
              <Input
                className="mt-1"
                inputMode="decimal"
                value={spendValue}
                onFocus={(e) => e.target.select()}
                onChange={(e) => {
                  const v = e.target.value.replace(",", ".");
                  if (DECIMAL.test(v)) setSpend(v);
                }}
              />
            </label>
            <label className="text-xs text-zinc-400">
              Calories
              <Input
                className="mt-1"
                inputMode="numeric"
                value={caloriesValue}
                onFocus={(e) => e.target.select()}
                onChange={(e) => /^\d{0,5}$/.test(e.target.value) && setCalories(e.target.value)}
              />
            </label>
          </div>
          <div className="flex items-center justify-between gap-2 text-xs text-zinc-500">
            <span>
              Estimate per drink: {formatCurrency(info.avgCostPerDrinkCents, info.currency)},{" "}
              {info.avgKcalPerDrink} kcal
            </span>
            {(spend !== null || calories !== null) && (
              <button
                type="button"
                className="shrink-0 text-emerald-400 hover:underline cursor-pointer"
                onClick={() => {
                  setSpend(null);
                  setCalories(null);
                }}
              >
                Use estimate
              </button>
            )}
          </div>

          <label className="flex cursor-pointer items-center gap-2.5 text-sm text-zinc-300">
            <input
              type="checkbox"
              checked={alsoLogCalories}
              onChange={(e) => setAlsoLogCalories(e.target.checked)}
              className="h-4 w-4 accent-emerald-500"
            />
            Also add calories to food log
          </label>

          <div>
            <div className="mb-2 text-xs text-zinc-400">What prompted it? (optional)</div>
            <div className="flex flex-wrap gap-2">
              {triggers.map((t) => (
                <button
                  key={t}
                  type="button"
                  aria-pressed={triggerTag === t}
                  onClick={() => setTriggerTag(triggerTag === t ? null : t)}
                  className={cn(
                    "h-8 rounded-full border px-3 text-xs font-medium transition cursor-pointer",
                    triggerTag === t
                      ? "border-amber-500/50 bg-amber-500/15 text-amber-200"
                      : "border-zinc-800 text-zinc-400 hover:text-zinc-200"
                  )}
                >
                  {t}
                </button>
              ))}
            </div>
          </div>

          <Textarea
            rows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            maxLength={2000}
            placeholder="Notes (optional)"
            aria-label="Notes"
          />
          <Button variant="secondary" size="lg" className="w-full" onClick={() => save("drank")}>
            {saving === "drank" && <Loader2 className="w-4 h-4 animate-spin" />}
            {existing ? "Update Drinks" : "Save Drinks"}
          </Button>
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-rose-300">
          {error}
        </p>
      )}
    </fieldset>
  );
}
