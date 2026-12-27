"use client";

import React, { useEffect, useRef, useState } from "react";
import { ImageUp, Loader2, Scale, Sparkles } from "lucide-react";
import { useQuickCapture } from "@/components/layout/QuickCaptureContext";
import { Button, Input, Modal } from "@/components/ui/primitives";
import {
  clearPendingAiJob,
  loadPendingAiJob,
  pollAiJob,
  postAiForm,
} from "@/lib/ai-job-client";
import type { FitProfileScreenshotResult } from "@/lib/ai";
import type { MassUnit, MeasurementsResponse } from "@/lib/body-comp";
import { cn, LB_PER_KG } from "@/lib/utils";

type Tab = "screenshot" | "manual";

const FIELDS = [
  { key: "weight", label: "Weight", unit: "mass", required: true },
  { key: "bodyFatPct", label: "Body Fat", unit: "%" },
  { key: "leanMass", label: "Lean Mass", unit: "mass" },
  { key: "muscleMass", label: "Muscle Mass", unit: "mass" },
  { key: "skeletalMusclePct", label: "Skeletal Muscle", unit: "%" },
  { key: "waterPct", label: "Water", unit: "%" },
  { key: "visceralFat", label: "Visceral Fat", unit: "" },
  { key: "boneMass", label: "Bone Mass", unit: "mass" },
  { key: "bmrKcal", label: "BMR", unit: "kcal" },
  { key: "metabolicAge", label: "Metabolic Age", unit: "yrs" },
  { key: "bmi", label: "BMI", unit: "" },
] as const;

type FieldKey = (typeof FIELDS)[number]["key"];
type FormValues = Record<FieldKey, string>;

const EMPTY_FORM = Object.fromEntries(FIELDS.map((f) => [f.key, ""])) as FormValues;
const PENDING_SCALE_JOB_KEY = "swole:pending-scale-screenshot";

interface ScaleParsePayload {
  extracted: FitProfileScreenshotResult;
  imagePath: string;
}

function toLocalInputValue(date: Date): string {
  const shifted = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return shifted.toISOString().slice(0, 16);
}

export function ScaleCaptureModal({
  open,
  onClose,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  onSaved?: () => void;
}): React.JSX.Element {
  return (
    <Modal open={open} onClose={onClose} title="Log GE Scale Weigh-In">
      {/* Modal unmounts its children when closed, so each opening starts fresh. */}
      <ScaleCaptureForm onClose={onClose} onSaved={onSaved} />
    </Modal>
  );
}

function ScaleCaptureForm({ onClose, onSaved }: { onClose: () => void; onSaved?: () => void }) {
  const { notifyDataChanged } = useQuickCapture();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const parseAbort = useRef<AbortController | null>(null);
  const [tab, setTab] = useState<Tab>("screenshot");
  const [preferredUnit, setPreferredUnit] = useState<MassUnit | null>(null);
  const [unit, setUnit] = useState<MassUnit>("lb");
  const [values, setValues] = useState<FormValues>(EMPTY_FORM);
  const [measuredAt, setMeasuredAt] = useState(() => toLocalInputValue(new Date()));
  const [timestampFound, setTimestampFound] = useState(true);
  const [imagePath, setImagePath] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [parsing, setParsing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/body/measurements?days=1", { signal: controller.signal })
      .then((res) => (res.ok ? (res.json() as Promise<MeasurementsResponse>) : null))
      .then((data) => {
        if (data) setPreferredUnit(data.unitSystem === "metric" ? "kg" : "lb");
      })
      .catch(() => {});
    return () => {
      controller.abort();
      parseAbort.current?.abort();
    };
  }, []);

  useEffect(() => {
    // Only adopt the preference while the form is untouched, so typed numbers never change meaning.
    if (preferredUnit) {
      setValues((current) => {
        if (Object.values(current).every((v) => v === "")) setUnit(preferredUnit);
        return current;
      });
    }
  }, [preferredUnit]);

  useEffect(() => {
    if (!previewUrl || !previewUrl.startsWith("blob:")) return;
    return () => URL.revokeObjectURL(previewUrl);
  }, [previewUrl]);

  const applyParsed = (data: ScaleParsePayload) => {
    const extracted = data.extracted;
    setValues(
      Object.fromEntries(
        FIELDS.map((f) => [f.key, extracted[f.key] == null ? "" : String(extracted[f.key])])
      ) as FormValues
    );
    setUnit(extracted.unit);
    setImagePath(data.imagePath ?? null);
    if (data.imagePath) {
      setPreviewUrl((curr) => curr || `/api/media/${data.imagePath}`);
    }
    const taken = extracted.measuredAtLocal ? new Date(extracted.measuredAtLocal) : null;
    const valid = taken != null && !Number.isNaN(taken.getTime());
    setTimestampFound(valid);
    if (valid) setMeasuredAt(toLocalInputValue(taken));
  };

  useEffect(() => {
    const pending = loadPendingAiJob(PENDING_SCALE_JOB_KEY);
    if (!pending) return;
    const controller = new AbortController();
    parseAbort.current = controller;
    setParsing(true);
    setError(null);
    pollAiJob<ScaleParsePayload>(pending.requestId, { signal: controller.signal })
      .then((data) => {
        if (controller.signal.aborted) return;
        clearPendingAiJob(PENDING_SCALE_JOB_KEY);
        applyParsed(data);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        clearPendingAiJob(PENDING_SCALE_JOB_KEY);
        setError(err instanceof Error ? err.message : "Could not read this screenshot.");
      })
      .finally(() => {
        if (parseAbort.current === controller) setParsing(false);
      });
  }, []);

  const resetForm = () => {
    parseAbort.current?.abort();
    clearPendingAiJob(PENDING_SCALE_JOB_KEY);
    setParsing(false);
    setValues(EMPTY_FORM);
    setUnit(preferredUnit ?? "lb");
    setMeasuredAt(toLocalInputValue(new Date()));
    setTimestampFound(true);
    setImagePath(null);
    setPreviewUrl(null);
    setError(null);
  };

  const switchUnit = (next: MassUnit) => {
    if (next === unit) return;
    const factor = next === "kg" ? 1 / LB_PER_KG : LB_PER_KG;
    setValues((current) => {
      const converted = { ...current };
      for (const field of FIELDS) {
        const n = Number(current[field.key]);
        if (field.unit === "mass" && current[field.key] !== "" && Number.isFinite(n)) {
          converted[field.key] = String(Math.round(n * factor * 10) / 10);
        }
      }
      return converted;
    });
    setUnit(next);
  };

  const handleFile = async (file: File) => {
    resetForm();
    const controller = new AbortController();
    parseAbort.current = controller;
    setPreviewUrl(URL.createObjectURL(file));
    setParsing(true);
    try {
      const form = new FormData();
      form.append("image", file);
      const data = await postAiForm<ScaleParsePayload>("/api/body/parse-screenshot", form, {
        storageKey: PENDING_SCALE_JOB_KEY,
        signal: controller.signal,
        notFoundMessage:
          "Connection dropped before your screenshot finished uploading. Please select it again.",
      });
      if (!data?.extracted) {
        throw new Error("Could not read this screenshot.");
      }
      applyParsed(data);
    } catch (err) {
      if (controller.signal.aborted) return;
      setError(err instanceof Error ? err.message : "Could not read this screenshot.");
    } finally {
      if (parseAbort.current === controller) setParsing(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const when = new Date(measuredAt);
    if (Number.isNaN(when.getTime())) {
      setError("Enter a valid date and time.");
      return;
    }
    setSaving(true);
    try {
      const metrics = Object.fromEntries(
        FIELDS.filter((f) => values[f.key] !== "").map((f) => [f.key, Number(values[f.key])])
      );
      const res = await fetch("/api/body/measurements", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...metrics,
          unit,
          measuredAt: when.toISOString(),
          source: imagePath ? "ai_screenshot" : "manual",
          imagePath,
        }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(data?.error || "Could not save this weigh-in.");
      }
      notifyDataChanged();
      onSaved?.();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save this weigh-in.");
      setSaving(false);
    }
  };

  const showForm = tab === "manual" || imagePath != null;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-1 rounded-xl bg-zinc-900 p-1" role="tablist">
        {(
          [
            { id: "screenshot", label: "Fit Profile Screenshot", icon: Sparkles },
            { id: "manual", label: "Manual Weigh-In", icon: Scale },
          ] as const
        ).map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            disabled={saving}
            onClick={() => {
              if (tab === id) return;
              resetForm();
              setTab(id);
            }}
            className={cn(
              "flex items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs font-medium transition cursor-pointer",
              tab === id ? "bg-zinc-800 text-zinc-100" : "text-zinc-400 hover:text-zinc-200"
            )}
          >
            <Icon className="h-3.5 w-3.5 shrink-0" />
            {label}
            {id === "screenshot" && <span className="text-emerald-400">(AI)</span>}
          </button>
        ))}
      </div>

      {tab === "screenshot" && (
        <>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void handleFile(file);
            }}
          />
          {previewUrl ? (
            <div className="flex items-center gap-3 rounded-xl border border-zinc-800 bg-zinc-900/60 p-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={previewUrl}
                alt="Fit Profile screenshot"
                className="h-20 w-12 rounded-lg object-cover object-top"
              />
              <div className="min-w-0 flex-1 text-sm">
                {parsing ? (
                  <span className="flex items-center gap-2 text-zinc-300">
                    <Loader2 className="h-4 w-4 animate-spin text-emerald-400" />
                    Reading your scale metrics…
                  </span>
                ) : imagePath ? (
                  <span className="text-zinc-300">Check the values below, then save.</span>
                ) : (
                  <span className="text-zinc-400">No reading found.</span>
                )}
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={parsing || saving}
                onClick={() => fileInputRef.current?.click()}
              >
                Replace
              </Button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const file = e.dataTransfer.files[0];
                if (file) void handleFile(file);
              }}
              className="flex w-full flex-col items-center gap-2 rounded-2xl border border-dashed border-zinc-700 bg-zinc-900/40 px-4 py-10 text-center transition hover:border-emerald-500/60 hover:bg-emerald-500/5 cursor-pointer"
            >
              <ImageUp className="h-7 w-7 text-emerald-400" />
              <span className="text-sm font-medium text-zinc-100">Choose a screenshot</span>
              <span className="max-w-xs text-xs text-zinc-400">
                Use the measurement summary screen in GE Fit Profile. It merges with a weigh-in
                already synced from Apple Health.
              </span>
            </button>
          )}
        </>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-300"
        >
          {error}
        </div>
      )}

      {showForm && (
        <form onSubmit={handleSave} className="space-y-4">
          <div className="flex items-end gap-3">
            <label className="min-w-0 flex-1 text-xs text-zinc-400">
              Measured at
              <Input
                type="datetime-local"
                required
                value={measuredAt}
                onChange={(e) => setMeasuredAt(e.target.value)}
                className="mt-1"
              />
            </label>
            <div className="flex h-10 shrink-0 rounded-xl border border-zinc-800 p-1" role="group" aria-label="Weight unit">
              {(["lb", "kg"] as const).map((u) => (
                <button
                  key={u}
                  type="button"
                  aria-pressed={unit === u}
                  onClick={() => switchUnit(u)}
                  className={cn(
                    "rounded-lg px-3 text-xs font-medium transition cursor-pointer",
                    unit === u ? "bg-zinc-800 text-zinc-100" : "text-zinc-500 hover:text-zinc-300"
                  )}
                >
                  {u}
                </button>
              ))}
            </div>
          </div>
          {!timestampFound && (
            <p className="text-xs text-amber-300">
              The screenshot had no date and time, so this is set to now. Adjust it if needed.
            </p>
          )}

          <div className="grid grid-cols-2 gap-3">
            {FIELDS.map((field) => {
              const suffix = field.unit === "mass" ? unit : field.unit;
              const required = "required" in field;
              return (
                <label
                  key={field.key}
                  className={cn("text-xs text-zinc-400", required && "col-span-2")}
                >
                  {field.label}
                  <span className="relative mt-1 block">
                    <Input
                      type="number"
                      inputMode="decimal"
                      step="any"
                      min="0"
                      required={required}
                      placeholder={required ? undefined : "Optional"}
                      value={values[field.key]}
                      onChange={(e) =>
                        setValues((current) => ({ ...current, [field.key]: e.target.value }))
                      }
                      className={cn("pr-12", required && "h-12 text-lg font-semibold")}
                    />
                    {suffix && (
                      <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs text-zinc-500">
                        {suffix}
                      </span>
                    )}
                  </span>
                </label>
              );
            })}
          </div>

          <Button type="submit" size="lg" className="w-full" disabled={saving || !values.weight}>
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            Save Weigh-In
          </Button>
        </form>
      )}
    </div>
  );
}
