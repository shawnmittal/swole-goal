"use client";

import React, { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Loader2, Plus, Sparkles, Trash2 } from "lucide-react";
import type { DashboardPayload } from "@/app/api/dashboard/route";
import { Button, Input, Modal, Select } from "@/components/ui/primitives";

type LoggedMeal = DashboardPayload["nutrition"]["meals"][number];
type MealType = "breakfast" | "lunch" | "dinner" | "snack" | "drink";

interface EditableItem {
  key: string;
  name: string;
  portionDescription: string;
  estimatedGrams: number;
  calories: string;
  proteinG: string;
  carbsG: string;
  fatG: string;
  fiberG: string;
  confidence: "high" | "medium" | "low";
}

const MEAL_TYPES: { value: MealType; label: string }[] = [
  { value: "breakfast", label: "Breakfast" },
  { value: "lunch", label: "Lunch" },
  { value: "dinner", label: "Dinner" },
  { value: "snack", label: "Snack" },
  { value: "drink", label: "Drink" },
];

const SCALE_PRESETS = [0.5, 0.75, 1.25, 1.5, 2] as const;

const num = (v: string) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : 0;
};

const round1 = (n: number) => Math.round(n * 10) / 10;

function toEditableItems(meal: LoggedMeal): EditableItem[] {
  if (meal.items.length === 0) {
    return [
      {
        key: "item-0",
        name: meal.title,
        portionDescription: "1 serving",
        estimatedGrams: 0,
        calories: String(Math.round(meal.totalCalories)),
        proteinG: String(round1(meal.totalProteinG)),
        carbsG: String(round1(meal.totalCarbsG)),
        fatG: String(round1(meal.totalFatG)),
        fiberG: String(round1(meal.totalFiberG)),
        confidence: "medium",
      },
    ];
  }
  return meal.items.map((item, i) => ({
    key: item.id || `item-${i}`,
    name: item.name,
    portionDescription: item.portionDescription || "1 serving",
    estimatedGrams: item.estimatedGrams || 0,
    calories: String(Math.round(item.calories)),
    proteinG: String(round1(item.proteinG)),
    carbsG: String(round1(item.carbsG)),
    fatG: String(round1(item.fatG)),
    fiberG: String(round1(item.fiberG)),
    confidence:
      item.confidence === "high" || item.confidence === "low" ? item.confidence : "medium",
  }));
}

export function MealEditModal({
  meal,
  open,
  onClose,
  onSaved,
}: {
  meal: LoggedMeal;
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [title, setTitle] = useState(meal.title);
  const [mealType, setMealType] = useState<MealType>(
    (MEAL_TYPES.some((m) => m.value === meal.mealType) ? meal.mealType : "lunch") as MealType
  );
  const [localDate, setLocalDate] = useState(meal.localDate);
  const [items, setItems] = useState<EditableItem[]>(() => toEditableItems(meal));
  const [aiNote, setAiNote] = useState("");
  const [refining, setRefining] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setTitle(meal.title);
    setMealType(
      (MEAL_TYPES.some((m) => m.value === meal.mealType) ? meal.mealType : "lunch") as MealType
    );
    setLocalDate(meal.localDate);
    setItems(toEditableItems(meal));
    setAiNote("");
    setError(null);
  }, [open, meal]);

  const totals = useMemo(() => {
    const calories = Math.round(items.reduce((s, i) => s + num(i.calories), 0));
    const proteinG = round1(items.reduce((s, i) => s + num(i.proteinG), 0));
    const carbsG = round1(items.reduce((s, i) => s + num(i.carbsG), 0));
    const fatG = round1(items.reduce((s, i) => s + num(i.fatG), 0));
    const fiberG = round1(items.reduce((s, i) => s + num(i.fiberG), 0));
    const fromMacros = Math.round(proteinG * 4 + carbsG * 4 + fatG * 9);
    const diff = Math.abs(calories - fromMacros);
    const sanityWarning =
      calories > 0 && diff > Math.max(40, calories * 0.15)
        ? `Calories (${calories}) differ from macros (~${fromMacros} kcal from P/C/F). Double-check the numbers if unintentional.`
        : null;
    return { calories, proteinG, carbsG, fatG, fiberG, sanityWarning };
  }, [items]);

  const updateItem = (key: string, patch: Partial<EditableItem>) => {
    setItems((prev) => prev.map((it) => (it.key === key ? { ...it, ...patch } : it)));
  };

  const addItem = () => {
    setItems((prev) => [
      ...prev,
      {
        key: `new-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: "",
        portionDescription: "1 serving",
        estimatedGrams: 0,
        calories: "0",
        proteinG: "0",
        carbsG: "0",
        fatG: "0",
        fiberG: "0",
        confidence: "high",
      },
    ]);
  };

  const removeItem = (key: string) => {
    setItems((prev) => (prev.length <= 1 ? prev : prev.filter((it) => it.key !== key)));
  };

  const scaleAll = (factor: number) => {
    setItems((prev) =>
      prev.map((it) => ({
        ...it,
        estimatedGrams: Math.round(it.estimatedGrams * factor),
        calories: String(Math.round(num(it.calories) * factor)),
        proteinG: String(round1(num(it.proteinG) * factor)),
        carbsG: String(round1(num(it.carbsG) * factor)),
        fatG: String(round1(num(it.fatG) * factor)),
        fiberG: String(round1(num(it.fiberG) * factor)),
      }))
    );
  };

  const handleAiRefine = async () => {
    const correctionText = aiNote.trim();
    if (!correctionText || refining) return;
    setRefining(true);
    setError(null);
    try {
      const draftItems = items.map((it) => ({
        name: it.name.trim() || "Food item",
        portionDescription: it.portionDescription.trim() || "1 serving",
        estimatedGrams: it.estimatedGrams || 0,
        calories: Math.round(num(it.calories)),
        proteinG: round1(num(it.proteinG)),
        carbsG: round1(num(it.carbsG)),
        fatG: round1(num(it.fatG)),
        fiberG: round1(num(it.fiberG)),
        confidence: it.confidence,
      }));
      const res = await fetch("/api/meals/refine", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          draft: {
            mealTitle: title.trim() || meal.title,
            overallConfidence: "medium",
            items: draftItems,
            assumptions: [],
            clarifyingQuestion: null,
          },
          correctionText,
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) throw new Error(body?.error || "AI tweak failed.");
      const nextDraft = body?.draft;
      if (nextDraft?.mealTitle) setTitle(nextDraft.mealTitle);
      if (Array.isArray(nextDraft?.items) && nextDraft.items.length > 0) {
        setItems(
          nextDraft.items.map(
            (
              it: {
                name: string;
                portionDescription: string;
                estimatedGrams: number;
                calories: number;
                proteinG: number;
                carbsG: number;
                fatG: number;
                fiberG: number;
                confidence: "high" | "medium" | "low";
              },
              idx: number
            ) => ({
              key: `refined-${Date.now()}-${idx}`,
              name: it.name,
              portionDescription: it.portionDescription || "1 serving",
              estimatedGrams: it.estimatedGrams ?? 0,
              calories: String(Math.round(it.calories)),
              proteinG: String(round1(it.proteinG)),
              carbsG: String(round1(it.carbsG)),
              fatG: String(round1(it.fatG)),
              fiberG: String(round1(it.fiberG)),
              confidence: it.confidence ?? "medium",
            })
          )
        );
      }
      setAiNote("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "AI tweak failed.");
    } finally {
      setRefining(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setError("Give this meal a name.");
      return;
    }
    const cleanItems = items
      .map((it) => ({
        name: it.name.trim(),
        portionDescription: it.portionDescription.trim() || "1 serving",
        estimatedGrams: Math.max(0, Math.round(it.estimatedGrams || 0)),
        calories: Math.round(num(it.calories)),
        proteinG: round1(num(it.proteinG)),
        carbsG: round1(num(it.carbsG)),
        fatG: round1(num(it.fatG)),
        fiberG: round1(num(it.fiberG)),
        confidence: it.confidence,
      }))
      .filter((it) => it.name.length > 0);

    if (cleanItems.length === 0) {
      setError("Keep at least one named food item.");
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/meals/${encodeURIComponent(meal.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: cleanTitle,
          mealType,
          localDate,
          items: cleanItems,
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) throw new Error(body?.error || "Couldn't save meal changes.");
      onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save meal changes.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Edit Meal" maxWidth="max-w-xl">
      <form onSubmit={handleSave} className="space-y-4">
        {/* Live total summary */}
        <div className="grid grid-cols-5 gap-2 rounded-2xl border border-zinc-800 bg-zinc-900/70 p-3 text-center tabular-nums">
          <div>
            <div className="text-base font-bold text-zinc-100">{totals.calories}</div>
            <div className="text-[11px] text-zinc-400">kcal</div>
          </div>
          <div>
            <div className="text-base font-bold text-emerald-400">{Math.round(totals.proteinG)}g</div>
            <div className="text-[11px] text-zinc-400">Protein</div>
          </div>
          <div>
            <div className="text-base font-bold text-sky-400">{Math.round(totals.carbsG)}g</div>
            <div className="text-[11px] text-zinc-400">Carbs</div>
          </div>
          <div>
            <div className="text-base font-bold text-amber-400">{Math.round(totals.fatG)}g</div>
            <div className="text-[11px] text-zinc-400">Fat</div>
          </div>
          <div>
            <div className="text-base font-bold text-violet-400">{Math.round(totals.fiberG)}g</div>
            <div className="text-[11px] text-zinc-400">Fiber</div>
          </div>
        </div>

        {/* Title, meal type, date */}
        <div className="grid gap-3 sm:grid-cols-12">
          <div className="sm:col-span-6">
            <label className="mb-1 block text-xs font-medium text-zinc-400">Meal name</label>
            <Input
              value={title}
              maxLength={200}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Meal title"
            />
          </div>
          <div className="grid grid-cols-2 gap-2 sm:col-span-6">
            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-400">Type</label>
              <Select
                value={mealType}
                onChange={(e) => setMealType(e.target.value as MealType)}
              >
                {MEAL_TYPES.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-400">Date</label>
              <Input
                type="date"
                value={localDate}
                onChange={(e) => setLocalDate(e.target.value)}
              />
            </div>
          </div>
        </div>

        {/* AI Tweak */}
        <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/5 p-3">
          <label className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-emerald-400">
            <Sparkles className="h-3.5 w-3.5" />
            AI tweak (optional)
          </label>
          <div className="flex gap-2">
            <Input
              value={aiNote}
              onChange={(e) => setAiNote(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void handleAiRefine();
                }
              }}
              placeholder="e.g. half the rice, swapped to chicken thigh, added 1 tbsp olive oil"
              disabled={refining || saving}
            />
            <Button
              type="button"
              variant="secondary"
              disabled={!aiNote.trim() || refining || saving}
              onClick={() => void handleAiRefine()}
            >
              {refining ? <Loader2 className="h-4 w-4 animate-spin" /> : "Apply"}
            </Button>
          </div>
        </div>

        {/* Quick portion scale */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-medium text-zinc-400">Scale all portions</span>
          <div className="flex flex-wrap gap-1.5">
            {SCALE_PRESETS.map((factor) => (
              <button
                key={factor}
                type="button"
                onClick={() => scaleAll(factor)}
                className="rounded-lg border border-zinc-800 bg-zinc-900/70 px-2.5 py-1 text-xs font-semibold tabular-nums text-zinc-300 transition hover:border-emerald-500/50 hover:text-emerald-300 cursor-pointer"
              >
                {factor}×
              </button>
            ))}
          </div>
        </div>

        {/* Editable items */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-zinc-400">
              Items ({items.length})
            </span>
            <Button type="button" variant="ghost" size="sm" onClick={addItem}>
              <Plus className="h-3.5 w-3.5" />
              Add item
            </Button>
          </div>

          {items.map((item) => (
            <div
              key={item.key}
              className="space-y-2.5 rounded-xl border border-zinc-800 bg-zinc-900/50 p-3"
            >
              <div className="flex items-start gap-2">
                <div className="grid flex-1 gap-2 sm:grid-cols-12">
                  <Input
                    value={item.name}
                    placeholder="Food name"
                    onChange={(e) => updateItem(item.key, { name: e.target.value })}
                    className="sm:col-span-7"
                  />
                  <Input
                    value={item.portionDescription}
                    placeholder="Portion (e.g. 6 oz)"
                    onChange={(e) => updateItem(item.key, { portionDescription: e.target.value })}
                    className="sm:col-span-5"
                  />
                </div>
                {items.length > 1 && (
                  <button
                    type="button"
                    onClick={() => removeItem(item.key)}
                    aria-label={`Remove ${item.name || "item"}`}
                    className="mt-1 rounded-lg p-2 text-zinc-500 hover:bg-zinc-800 hover:text-rose-400 cursor-pointer"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </div>

              <div className="grid grid-cols-5 gap-2">
                {(
                  [
                    ["calories", "kcal"],
                    ["proteinG", "P (g)"],
                    ["carbsG", "C (g)"],
                    ["fatG", "F (g)"],
                    ["fiberG", "Fib (g)"],
                  ] as const
                ).map(([field, label]) => (
                  <div key={field}>
                    <label className="mb-1 block text-[10px] font-medium text-zinc-500">
                      {label}
                    </label>
                    <Input
                      type="number"
                      inputMode="decimal"
                      min="0"
                      step={field === "calories" ? "1" : "0.1"}
                      value={item[field]}
                      onChange={(e) => updateItem(item.key, { [field]: e.target.value })}
                      className="h-9 px-2 text-center text-xs tabular-nums"
                    />
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>

        {totals.sanityWarning && (
          <div className="flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            <span>{totals.sanityWarning}</span>
          </div>
        )}

        {error && (
          <p role="alert" className="text-xs text-rose-400">
            {error}
          </p>
        )}

        <div className="flex items-center justify-end gap-2 border-t border-zinc-800 pt-3">
          <Button type="button" variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" disabled={saving || refining}>
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            {saving ? "Saving…" : "Save changes"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
