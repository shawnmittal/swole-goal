"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Check, Droplets, Flame, Loader2, Plus, Trash2 } from "lucide-react";
import { useQuickCapture } from "@/components/layout/QuickCaptureContext";
import { Badge, Button, Input, Modal, ProgressBar } from "@/components/ui/primitives";
import type { HydrationDaySummary, WaterDrinkType } from "@/lib/hydration";
import { cn, formatShortDate, formatWater, ozToMl } from "@/lib/utils";

type HydrationApiPayload = HydrationDaySummary & { unitSystem: string };

const DRINK_TYPES: { value: WaterDrinkType; label: string }[] = [
  { value: "water", label: "Water" },
  { value: "electrolytes", label: "Electrolytes" },
  { value: "coffee", label: "Coffee" },
  { value: "tea", label: "Tea" },
  { value: "other", label: "Other" },
];

const IMPERIAL_PRESETS = [
  { label: "+8 oz", sub: "Glass", ml: ozToMl(8) },
  { label: "+16 oz", sub: "Bottle", ml: ozToMl(16) },
  { label: "+24 oz", sub: "Shaker", ml: ozToMl(24) },
  { label: "+32 oz", sub: "Large", ml: ozToMl(32) },
];

const METRIC_PRESETS = [
  { label: "+250 ml", sub: "Glass", ml: 250 },
  { label: "+500 ml", sub: "Bottle", ml: 500 },
  { label: "+750 ml", sub: "Shaker", ml: 750 },
  { label: "+1 L", sub: "Large", ml: 1000 },
];

export function WaterCaptureModal({
  open,
  onClose,
  defaultDate,
}: {
  open: boolean;
  onClose: () => void;
  defaultDate?: string;
}) {
  const { notifyDataChanged } = useQuickCapture();
  const [data, setData] = useState<HydrationApiPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [drinkType, setDrinkType] = useState<WaterDrinkType>("water");
  const [customAmount, setCustomAmount] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = defaultDate ? `?date=${encodeURIComponent(defaultDate)}` : "";
      const res = await fetch(`/api/hydration${qs}`, { cache: "no-store" });
      if (!res.ok) throw new Error("Couldn't load hydration log.");
      setData(await res.json());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't load hydration log.");
    } finally {
      setLoading(false);
    }
  }, [defaultDate]);

  useEffect(() => {
    if (!open) return;
    setDrinkType("water");
    setCustomAmount("");
    setNote("");
    load();
  }, [open, load]);

  const units = data?.unitSystem ?? "imperial";
  const presets = units === "metric" ? METRIC_PRESETS : IMPERIAL_PRESETS;

  const logWater = async (amountMl: number) => {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/hydration", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          localDate: defaultDate ?? data?.localDate,
          amountMl,
          drinkType,
          note: note.trim() || null,
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) throw new Error(body?.error || "Couldn't save water entry.");
      setData({ ...body.summary, unitSystem: body.unitSystem ?? units });
      setCustomAmount("");
      setNote("");
      notifyDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save water entry.");
    } finally {
      setSaving(false);
    }
  };

  const handleCustomSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const num = Number(customAmount);
    if (!customAmount.trim() || !Number.isFinite(num) || num <= 0) {
      setError(`Enter a valid amount in ${units === "metric" ? "ml" : "oz"}.`);
      return;
    }
    const ml = units === "metric" ? Math.round(num) : ozToMl(num);
    await logWater(ml);
  };

  const deleteEntry = async (id: string) => {
    setDeletingId(id);
    setError(null);
    try {
      const res = await fetch(`/api/hydration/${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) throw new Error(body?.error || "Couldn't delete entry.");
      setData({ ...body.summary, unitSystem: units });
      notifyDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't delete entry.");
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={
        defaultDate ? `Log Water · ${formatShortDate(defaultDate)}` : "Log Water"
      }
      maxWidth="max-w-md"
    >
      <div className="space-y-5">
        {loading && !data ? (
          <div className="flex h-32 items-center justify-center text-zinc-500">
            <Loader2 className="h-5 w-5 animate-spin" />
          </div>
        ) : (
          <>
            {data && (
              <div className="rounded-2xl border border-sky-500/25 bg-sky-500/10 p-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Droplets className="h-5 w-5 text-sky-400" />
                    <span className="text-2xl font-bold tabular-nums text-zinc-100">
                      {formatWater(data.totalMl, units)}
                    </span>
                    <span className="text-sm text-zinc-400">
                      / {formatWater(data.targetMl, units)}
                    </span>
                  </div>
                  {data.hitGoal ? (
                    <Badge variant="sky">
                      <Check className="h-3 w-3" /> Goal hit
                    </Badge>
                  ) : data.streakDays > 0 ? (
                    <Badge variant="sky">
                      <Flame className="h-3 w-3" /> {data.streakDays}d streak
                    </Badge>
                  ) : (
                    <span className="text-xs tabular-nums text-zinc-400">
                      {formatWater(data.remainingMl, units)} left
                    </span>
                  )}
                </div>
                <ProgressBar
                  value={data.totalMl}
                  max={data.targetMl}
                  colorClass="bg-sky-400"
                  className="mt-3 h-2.5"
                />
              </div>
            )}

            <div>
              <div className="mb-2 text-xs font-medium text-zinc-400">Beverage type</div>
              <div className="flex flex-wrap gap-1.5">
                {DRINK_TYPES.map((t) => (
                  <button
                    key={t.value}
                    type="button"
                    onClick={() => setDrinkType(t.value)}
                    className={cn(
                      "rounded-full border px-3 py-1.5 text-xs font-medium transition cursor-pointer",
                      drinkType === t.value
                        ? "border-sky-500/60 bg-sky-500/15 text-sky-300"
                        : "border-zinc-800 bg-zinc-900/70 text-zinc-400 hover:text-zinc-200"
                    )}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="mb-2 text-xs font-medium text-zinc-400">Quick add</div>
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                {presets.map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    disabled={saving}
                    onClick={() => logWater(p.ml)}
                    className="flex flex-col items-center justify-center rounded-xl border border-zinc-800 bg-zinc-900/70 px-3 py-2.5 text-center transition hover:border-sky-500/50 hover:bg-sky-500/10 active:scale-[0.98] disabled:opacity-50 cursor-pointer"
                  >
                    <span className="text-sm font-semibold text-zinc-100">{p.label}</span>
                    <span className="text-[11px] text-zinc-400">{p.sub}</span>
                  </button>
                ))}
              </div>
            </div>

            <form onSubmit={handleCustomSubmit} className="space-y-3 border-t border-zinc-800 pt-4">
              <div className="text-xs font-medium text-zinc-400">Custom amount</div>
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <Input
                    type="number"
                    inputMode="decimal"
                    min="1"
                    step="any"
                    placeholder={units === "metric" ? "e.g. 350" : "e.g. 12"}
                    value={customAmount}
                    onChange={(e) => setCustomAmount(e.target.value)}
                    className="pr-10"
                  />
                  <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs text-zinc-500">
                    {units === "metric" ? "ml" : "oz"}
                  </span>
                </div>
                <Button type="submit" disabled={saving || !customAmount.trim()}>
                  {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
                  Add
                </Button>
              </div>
              <Input
                placeholder="Optional note (e.g. LMNT packet, post-workout)"
                maxLength={120}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </form>

            {error && (
              <p role="alert" className="text-xs text-rose-400">
                {error}
              </p>
            )}

            {data && data.entries.length > 0 && (
              <div className="border-t border-zinc-800 pt-4">
                <div className="mb-2 flex items-center justify-between text-xs text-zinc-400">
                  <span className="font-medium">Logged entries ({data.entries.length})</span>
                </div>
                <ul className="max-h-48 space-y-1.5 overflow-y-auto pr-1">
                  {[...data.entries].reverse().map((entry) => (
                    <li
                      key={entry.id}
                      className="flex items-center justify-between gap-2 rounded-xl border border-zinc-800/80 bg-zinc-900/50 px-3 py-2 text-sm"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold tabular-nums text-zinc-100">
                            {formatWater(entry.amountMl, units)}
                          </span>
                          <span className="text-xs capitalize text-zinc-400">
                            {entry.drinkType}
                          </span>
                          <span className="text-xs text-zinc-500">
                            {new Date(entry.loggedAt).toLocaleTimeString([], {
                              hour: "numeric",
                              minute: "2-digit",
                            })}
                          </span>
                        </div>
                        {entry.note && (
                          <p className="truncate text-xs text-zinc-400">{entry.note}</p>
                        )}
                      </div>
                      <button
                        type="button"
                        disabled={deletingId === entry.id}
                        onClick={() => deleteEntry(entry.id)}
                        aria-label={`Delete ${formatWater(entry.amountMl, units)} entry`}
                        className="rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-800 hover:text-rose-400 disabled:opacity-50 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
