"use client";

import React, { useCallback, useEffect, useId, useState } from "react";
import Link from "next/link";
import {
  Check,
  Copy,
  Download,
  KeyRound,
  Loader2,
  PiggyBank,
  Scale,
  Server,
  Target,
  User,
  Sun,
  Moon,
  Monitor,
} from "lucide-react";
import { useTheme, type ThemePreference } from "@/components/layout/ThemeContext";
import type { SettingsPayload, SettingsUpdate } from "@/app/api/settings/route";
import { useQuickCapture } from "@/components/layout/QuickCaptureContext";
import { Badge, Button, Card, Input, Select } from "@/components/ui/primitives";
import { cn, LB_PER_KG } from "@/lib/utils";

const TAILSCALE_COMMAND = "tailscale serve --bg http://127.0.0.1:3000";
const CM_PER_INCH = 2.54;

const GOAL_MODES = [
  { value: "cut", label: "Cut", hint: "Lose fat" },
  { value: "recomp", label: "Recomp", hint: "Lose fat, build muscle" },
  { value: "lean_bulk", label: "Lean bulk", hint: "Build muscle slowly" },
  { value: "maintain", label: "Maintain", hint: "Hold steady" },
] as const;

type GoalMode = (typeof GOAL_MODES)[number]["value"];
type UnitSystem = "imperial" | "metric";

async function errorMessage(res: Response, fallback: string): Promise<string> {
  const body = await res.json().catch(() => null);
  return typeof body?.error === "string" ? body.error : fallback;
}

const trimNumber = (n: number, decimals: number) => String(Number(n.toFixed(decimals)));

/** Reads a form field, naming it in the error so the user knows what to fix. */
function parseField(label: string, value: string, integer = false): number {
  const n = Number(value);
  if (value.trim() === "" || !Number.isFinite(n)) throw new Error(`Enter a number for ${label}.`);
  return integer ? Math.round(n) : n;
}

function optionalField(label: string, value: string): number | null {
  return value.trim() === "" ? null : parseField(label, value);
}

type SaveSettings = (update: SettingsUpdate) => Promise<SettingsPayload>;

export function SettingsClient() {
  const { notifyDataChanged } = useQuickCapture();
  const [data, setData] = useState<SettingsPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [finishing, setFinishing] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch("/api/settings", { cache: "no-store" });
      if (!res.ok) throw new Error(await errorMessage(res, "Couldn't load settings."));
      setData(await res.json());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't load settings.");
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // Links like /settings#ge-scale arrive before the sections exist.
  const ready = data !== null;
  useEffect(() => {
    if (ready && window.location.hash) {
      document.getElementById(window.location.hash.slice(1))?.scrollIntoView();
    }
  }, [ready]);

  const save: SaveSettings = useCallback(
    async (update) => {
      const res = await fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(update),
      });
      if (!res.ok) throw new Error(await errorMessage(res, "Couldn't save settings."));
      const payload: SettingsPayload = await res.json();
      setData(payload);
      notifyDataChanged();
      return payload;
    },
    [notifyDataChanged]
  );

  if (!data) {
    return error ? (
      <Card className="mx-auto mt-10 max-w-md text-center">
        <p className="text-sm text-zinc-300">{error}</p>
        <Button className="mt-4" onClick={load}>
          Try again
        </Button>
      </Card>
    ) : (
      <div role="status" aria-label="Loading settings" className="mx-auto max-w-3xl animate-pulse space-y-5">
        <div className="h-8 w-40 rounded-xl bg-zinc-900" />
        <div className="h-64 rounded-2xl bg-zinc-900" />
        <div className="h-80 rounded-2xl bg-zinc-900" />
      </div>
    );
  }

  const finishSetup = async () => {
    setFinishing(true);
    setError(null);
    try {
      await save({ onboardingCompleted: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't finish setup.");
    } finally {
      setFinishing(false);
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <h1 className="text-xl font-bold tracking-tight sm:text-2xl">Settings</h1>

      {!data.userSettings.onboardingCompleted && (
        <div className="flex flex-col gap-3 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-4 sm:flex-row sm:items-center">
          <div className="flex-1">
            <p className="text-sm font-semibold">Set up Swole Goal</p>
            <p className="mt-0.5 text-sm text-zinc-400">
              Check your profile, targets and alcohol-free baseline, saving each section. Scale sync
              can wait.
            </p>
          </div>
          <Button onClick={finishSetup} disabled={finishing}>
            {finishing ? "Finishing…" : "Finish setup"}
          </Button>
        </div>
      )}
      {error && <p role="alert" className="text-sm text-rose-400">{error}</p>}

      <AppearanceSection />
      <ProfileSection data={data} save={save} />
      <GoalSection data={data} save={save} />
      <SobrietySection data={data} save={save} />
      <ScaleSection
        tokenPreview={data.userSettings.webhookTokenPreview}
        unitSystem={data.userSettings.unitSystem}
      />
      <SystemSection data={data} />
    </div>
  );
}

function Section({
  id,
  icon,
  title,
  description,
  children,
}: {
  id: string;
  icon: React.ReactNode;
  title: string;
  description: string;
  children: React.ReactNode;
}) {
  return (
    <section id={id} className="scroll-mt-20">
      <Card>
        <div className="mb-5 flex gap-3">
          <div className="mt-0.5 text-emerald-400">{icon}</div>
          <div>
            <h2 className="text-base font-semibold">{title}</h2>
            <p className="mt-0.5 text-sm text-zinc-400">{description}</p>
          </div>
        </div>
        {children}
      </Card>
    </section>
  );
}

function Field({
  label,
  suffix,
  hint,
  className,
  ...input
}: {
  label: string;
  suffix?: string;
  hint?: string;
} & React.InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1.5 block text-xs font-medium text-zinc-400">
        {label}
      </label>
      <div className="relative">
        <Input
          id={id}
          aria-describedby={hint ? `${id}-hint` : undefined}
          {...input}
          className={suffix ? "pr-16" : undefined}
        />
        {suffix && (
          <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs text-zinc-500">
            {suffix}
          </span>
        )}
      </div>
      {hint && (
        <p id={`${id}-hint`} className="mt-1.5 text-xs text-zinc-500">
          {hint}
        </p>
      )}
    </div>
  );
}

/** A section form that saves only its own fields, so other sections' edits are left alone. */
function SectionForm({
  onSave,
  saveLabel,
  children,
}: {
  onSave: () => Promise<unknown>;
  saveLabel: string;
  children: React.ReactNode;
}) {
  const [state, setState] = useState<"idle" | "saving" | "saved">("idle");
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setState("saving");
    setError(null);
    try {
      await onSave();
      setState("saved");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save settings.");
      setState("idle");
    }
  };

  return (
    <form
      onSubmit={submit}
      onChange={() => setState((s) => (s === "saved" ? "idle" : s))}
      className="space-y-4"
      noValidate
    >
      {children}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={state === "saving"}>
          {state === "saving" ? "Saving…" : saveLabel}
        </Button>
        <span aria-live="polite" className="text-sm">
          {error && <span className="text-rose-400">{error}</span>}
          {state === "saved" && (
            <span className="inline-flex items-center gap-1.5 text-emerald-400">
              <Check className="h-4 w-4" /> Saved
            </span>
          )}
        </span>
      </div>
    </form>
  );
}

function AppearanceSection() {
  const { theme, setTheme } = useTheme();
  const options: { value: ThemePreference; label: string; icon: React.ReactNode }[] = [
    { value: "light", label: "Light", icon: <Sun className="h-4 w-4" /> },
    { value: "dark", label: "Dark", icon: <Moon className="h-4 w-4" /> },
    { value: "system", label: "System", icon: <Monitor className="h-4 w-4" /> },
  ];

  return (
    <Section
      id="appearance"
      icon={<Sun className="h-5 w-5" />}
      title="Appearance"
      description="Switch between Light, Dark, or follow your iPhone & desktop system theme."
    >
      <div className="grid grid-cols-3 gap-2">
        {options.map((opt) => {
          const active = theme === opt.value;
          return (
            <button
              key={opt.value}
              type="button"
              aria-pressed={active}
              onClick={() => setTheme(opt.value)}
              className={cn(
                "flex h-11 cursor-pointer items-center justify-center gap-2 rounded-xl border text-sm font-medium transition",
                active
                  ? "border-emerald-500/60 bg-emerald-500/15 text-emerald-300"
                  : "border-zinc-800 bg-zinc-950/60 text-zinc-300 hover:border-zinc-700"
              )}
            >
              {opt.icon}
              {opt.label}
            </button>
          );
        })}
      </div>
    </Section>
  );
}

function ProfileSection({ data, save }: { data: SettingsPayload; save: SaveSettings }) {
  const profile = data.userSettings;
  const totalInches = profile.heightCm != null ? Math.round(profile.heightCm / CM_PER_INCH) : null;
  const [name, setName] = useState(profile.displayName);
  const [units, setUnits] = useState<UnitSystem>(
    profile.unitSystem === "metric" ? "metric" : "imperial"
  );
  const [cm, setCm] = useState(profile.heightCm != null ? trimNumber(profile.heightCm, 1) : "");
  const [feet, setFeet] = useState(totalInches != null ? String(Math.floor(totalInches / 12)) : "");
  const [inches, setInches] = useState(totalInches != null ? String(totalInches % 12) : "");
  const [timezone, setTimezone] = useState(profile.timezone);
  const [deviceTimezone, setDeviceTimezone] = useState<string | null>(null);
  const timezoneId = useId();

  useEffect(() => {
    setDeviceTimezone(Intl.DateTimeFormat().resolvedOptions().timeZone);
  }, []);

  const switchUnits = (next: UnitSystem) => {
    if (next === units) return;
    if (next === "metric") {
      const total = Number(feet || 0) * 12 + Number(inches || 0);
      if (total > 0) setCm(trimNumber(total * CM_PER_INCH, 1));
    } else if (Number(cm) > 0) {
      const total = Math.round(Number(cm) / CM_PER_INCH);
      setFeet(String(Math.floor(total / 12)));
      setInches(String(total % 12));
    }
    setUnits(next);
  };

  const onSave = () => {
    if (!name.trim()) throw new Error("Enter a display name.");
    let heightCm: number | null;
    if (units === "metric") {
      heightCm = optionalField("height", cm);
    } else {
      const ft = optionalField("feet", feet);
      const inch = optionalField("inches", inches);
      heightCm =
        ft == null && inch == null
          ? null
          : Number((((ft ?? 0) * 12 + (inch ?? 0)) * CM_PER_INCH).toFixed(1));
    }
    return save({
      userSettings: { displayName: name.trim(), unitSystem: units, heightCm, timezone },
    });
  };

  return (
    <Section
      id="profile"
      icon={<User className="h-5 w-5" />}
      title="Profile and units"
      description="How the app addresses you, shows weights and decides when a day starts."
    >
      <SectionForm onSave={async () => onSave()} saveLabel="Save profile">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Display name"
            value={name}
            maxLength={80}
            autoComplete="given-name"
            onChange={(e) => setName(e.target.value)}
          />
          <fieldset>
            <legend className="mb-1.5 text-xs font-medium text-zinc-400">Units</legend>
            <div className="grid grid-cols-2 gap-1 rounded-xl border border-zinc-800 bg-zinc-950/90 p-1">
              {(["imperial", "metric"] as const).map((u) => (
                <label
                  key={u}
                  className={cn(
                    "flex h-8 cursor-pointer items-center justify-center rounded-lg text-sm transition focus-within:ring-2 focus-within:ring-emerald-500/50",
                    units === u ? "bg-zinc-800 font-semibold text-emerald-400" : "text-zinc-400"
                  )}
                >
                  <input
                    type="radio"
                    name="unitSystem"
                    className="sr-only"
                    checked={units === u}
                    onChange={() => switchUnits(u)}
                  />
                  {u === "imperial" ? "Imperial lb" : "Metric kg"}
                </label>
              ))}
            </div>
          </fieldset>
          {units === "metric" ? (
            <Field
              label="Height"
              suffix="cm"
              inputMode="decimal"
              value={cm}
              onChange={(e) => setCm(e.target.value)}
            />
          ) : (
            <div className="grid grid-cols-2 gap-2">
              <Field
                label="Height"
                aria-label="Height, feet"
                suffix="ft"
                inputMode="numeric"
                value={feet}
                onChange={(e) => setFeet(e.target.value)}
              />
              <Field
                label="&nbsp;"
                aria-label="Height, inches"
                suffix="in"
                inputMode="decimal"
                value={inches}
                onChange={(e) => setInches(e.target.value)}
              />
            </div>
          )}
          <div>
            <label htmlFor={timezoneId} className="mb-1.5 block text-xs font-medium text-zinc-400">
              Timezone
            </label>
            <Select id={timezoneId} value={timezone} onChange={(e) => setTimezone(e.target.value)}>
              {timezoneOptions(timezone, deviceTimezone).map((tz) => (
                <option key={tz} value={tz}>
                  {tz.replace(/_/g, " ")}
                </option>
              ))}
            </Select>
            {deviceTimezone && deviceTimezone !== timezone && (
              <button
                type="button"
                onClick={() => setTimezone(deviceTimezone)}
                className="mt-1.5 cursor-pointer text-xs text-emerald-400 hover:underline"
              >
                Use this device's timezone ({deviceTimezone.replace(/_/g, " ")})
              </button>
            )}
          </div>
        </div>
      </SectionForm>
    </Section>
  );
}

function timezoneOptions(current: string, device: string | null): string[] {
  // The device timezone is only known after mount, which also keeps server and client HTML equal.
  if (!device) return [current];
  const all =
    typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : [];
  return [...new Set([current, device, ...all])].sort();
}

function GoalSection({ data, save }: { data: SettingsPayload; save: SaveSettings }) {
  const goal = data.activeGoal;
  const metric = data.userSettings.unitSystem === "metric";
  const perKg = metric ? 1 : LB_PER_KG;
  const [mode, setMode] = useState<GoalMode>((goal?.goalType as GoalMode) ?? "recomp");
  const [calories, setCalories] = useState(String(goal?.targetCalories ?? 2200));
  const [protein, setProtein] = useState(String(goal?.targetProteinG ?? 180));
  const [carbs, setCarbs] = useState(String(goal?.targetCarbsG ?? 210));
  const [fat, setFat] = useState(String(goal?.targetFatG ?? 70));
  const [fiber, setFiber] = useState(String(goal?.targetFiberG ?? 30));
  const [rate, setRate] = useState(
    goal?.targetWeeklyWeightDeltaKg != null
      ? trimNumber(goal.targetWeeklyWeightDeltaKg * perKg, 2)
      : ""
  );

  // Keep the typed rate meaning the same thing when the profile's units change.
  const [rateUnitFactor, setRateUnitFactor] = useState(perKg);
  if (rateUnitFactor !== perKg) {
    setRateUnitFactor(perKg);
    if (rate.trim() !== "" && Number.isFinite(Number(rate))) {
      setRate(trimNumber((Number(rate) / rateUnitFactor) * perKg, 2));
    }
  }

  const macroCalories = Math.round(Number(protein) * 4 + Number(carbs) * 4 + Number(fat) * 9);
  const gap = macroCalories - Number(calories);
  const mismatch = Number.isFinite(gap) && Math.abs(gap) > 100;

  const onSave = async () => {
    const weekly = optionalField("weekly rate", rate);
    return save({
      activeGoal: {
        goalType: mode,
        targetCalories: parseField("calories", calories, true),
        targetProteinG: parseField("protein", protein, true),
        targetCarbsG: parseField("carbs", carbs, true),
        targetFatG: parseField("fat", fat, true),
        targetFiberG: parseField("fiber", fiber, true),
        targetWeeklyWeightDeltaKg: weekly == null ? null : Number((weekly / perKg).toFixed(4)),
      },
    });
  };

  return (
    <Section
      id="goals"
      icon={<Target className="h-5 w-5" />}
      title="Daily macro and calorie goals"
      description="Changes start today. Earlier days keep the targets they had."
    >
      <SectionForm onSave={onSave} saveLabel="Save goals">
        <fieldset>
          <legend className="mb-1.5 text-xs font-medium text-zinc-400">Goal</legend>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {GOAL_MODES.map((g) => (
              <label
                key={g.value}
                className={cn(
                  "cursor-pointer rounded-xl border px-3 py-2.5 transition focus-within:ring-2 focus-within:ring-emerald-500/50",
                  mode === g.value
                    ? "border-emerald-500/60 bg-emerald-500/10"
                    : "border-zinc-800 bg-zinc-950/60 hover:border-zinc-700"
                )}
              >
                <input
                  type="radio"
                  name="goalType"
                  className="sr-only"
                  checked={mode === g.value}
                  onChange={() => setMode(g.value)}
                />
                <span className="block text-sm font-semibold">{g.label}</span>
                <span className="mt-0.5 block text-xs text-zinc-400">{g.hint}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
          <Field label="Calories" suffix="kcal" inputMode="numeric" value={calories} onChange={(e) => setCalories(e.target.value)} />
          <Field label="Protein" suffix="g" inputMode="numeric" value={protein} onChange={(e) => setProtein(e.target.value)} />
          <Field label="Carbs" suffix="g" inputMode="numeric" value={carbs} onChange={(e) => setCarbs(e.target.value)} />
          <Field label="Fat" suffix="g" inputMode="numeric" value={fat} onChange={(e) => setFat(e.target.value)} />
          <Field label="Fiber" suffix="g" inputMode="numeric" value={fiber} onChange={(e) => setFiber(e.target.value)} />
          {/* iOS decimal keypads have no minus key, so this one keeps the full keyboard. */}
          <Field
            label="Weekly weight change"
            suffix={metric ? "kg/wk" : "lb/wk"}
            value={rate}
            onChange={(e) => setRate(e.target.value)}
            hint="Negative to lose, positive to gain"
          />
        </div>
        {mismatch && (
          <p className="text-sm text-amber-300">
            These macros add up to {macroCalories.toLocaleString()} kcal, {Math.abs(gap)}{" "}
            {gap > 0 ? "above" : "below"} your calorie goal.
          </p>
        )}
      </SectionForm>
    </Section>
  );
}

function SobrietySection({ data, save }: { data: SettingsPayload; save: SaveSettings }) {
  const alcohol = data.alcoholSettings;
  const [startDate, setStartDate] = useState(alcohol?.sobrietyStartDate ?? "");
  const [weeklySpend, setWeeklySpend] = useState(
    trimNumber((alcohol?.baselineWeeklySpendCents ?? 7500) / 100, 2)
  );
  const [drinks, setDrinks] = useState(String(alcohol?.baselineDrinksPerWeek ?? 10));
  const [cost, setCost] = useState(trimNumber((alcohol?.avgCostPerDrinkCents ?? 750) / 100, 2));
  const [kcal, setKcal] = useState(String(alcohol?.avgKcalPerDrink ?? 150));

  const onSave = async () => {
    if (!startDate) throw new Error("Choose your alcohol-free start date.");
    return save({
      alcoholSettings: {
        sobrietyStartDate: startDate,
        baselineWeeklySpendCents: Math.round(parseField("weekly spend", weeklySpend) * 100),
        baselineDrinksPerWeek: parseField("drinks per week", drinks),
        avgCostPerDrinkCents: Math.round(parseField("cost per drink", cost) * 100),
        avgKcalPerDrink: parseField("calories per drink", kcal, true),
      },
    });
  };

  return (
    <Section
      id="sobriety"
      icon={<PiggyBank className="h-5 w-5" />}
      title="Alcohol-free savings baseline"
      description="Your habits before you stopped. Savings and avoided calories are measured against this."
    >
      <SectionForm onSave={onSave} saveLabel="Save baseline">
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
          <Field
            className="col-span-2 sm:col-span-1"
            label="Alcohol-free since"
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
          />
          <Field label="Usual weekly spend" suffix="$/wk" inputMode="decimal" value={weeklySpend} onChange={(e) => setWeeklySpend(e.target.value)} />
          <Field label="Usual drinks" suffix="per wk" inputMode="decimal" value={drinks} onChange={(e) => setDrinks(e.target.value)} />
          <Field label="Average cost per drink" suffix="$" inputMode="decimal" value={cost} onChange={(e) => setCost(e.target.value)} />
          <Field label="Average calories per drink" suffix="kcal" inputMode="numeric" value={kcal} onChange={(e) => setKcal(e.target.value)} />
        </div>
      </SectionForm>
    </Section>
  );
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // The clipboard API needs HTTPS; plain-HTTP tailnet access falls back to a hidden field.
    const area = document.createElement("textarea");
    area.value = text;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  }
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [status, setStatus] = useState<"idle" | "copied" | "failed">("idle");
  useEffect(() => {
    if (status === "idle") return;
    const timer = setTimeout(() => setStatus("idle"), 2000);
    return () => clearTimeout(timer);
  }, [status]);
  return (
    <Button
      type="button"
      size="sm"
      variant="secondary"
      className="shrink-0"
      aria-label={label}
      onClick={async () => setStatus((await copyText(text)) ? "copied" : "failed")}
    >
      {status === "copied" ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
      <span aria-live="polite">
        {status === "copied" ? "Copied" : status === "failed" ? "Select and copy" : "Copy"}
      </span>
    </Button>
  );
}

function CopyRow({ value, label }: { value: string; label: string }) {
  return (
    <div className="flex items-center gap-2 rounded-xl border border-zinc-800 bg-zinc-950/90 py-1.5 pl-3 pr-1.5">
      <code className="min-w-0 flex-1 select-all break-all text-xs text-zinc-200">{value}</code>
      <CopyButton text={value} label={label} />
    </div>
  );
}

function ScaleSection({
  tokenPreview,
  unitSystem,
}: {
  tokenPreview: string | null;
  unitSystem: string;
}) {
  const [origin, setOrigin] = useState("");
  const [preview, setPreview] = useState(tokenPreview);
  const [rawToken, setRawToken] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => setOrigin(window.location.origin), []);

  const generate = async () => {
    if (preview && !confirming) {
      setConfirming(true);
      return;
    }
    setConfirming(false);
    setGenerating(true);
    setError(null);
    try {
      const res = await fetch("/api/settings/webhook-token", { method: "POST" });
      if (!res.ok) throw new Error(await errorMessage(res, "Couldn't generate a token."));
      const body: { rawToken: string; preview: string } = await res.json();
      setRawToken(body.rawToken);
      setPreview(body.preview);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't generate a token.");
    } finally {
      setGenerating(false);
    }
  };

  const webhookUrl = `${origin}/api/webhooks/health-sync`;
  const isLocal = /^https?:\/\/(localhost|127\.)/.test(origin);
  const unit = unitSystem === "metric" ? "kg" : "lb";
  const bodyTemplate = JSON.stringify(
    {
      measuredAt: "<Weight: Start Date, ISO 8601>",
      unit,
      weight: "<Weight: Value>",
      bodyFatPct: "<Body Fat Percentage: Value>",
      leanMass: "<Lean Body Mass: Value>",
      sourceApp: "Fit Profile",
    },
    null,
    2
  );

  return (
    <Section
      id="ge-scale"
      icon={<Scale className="h-5 w-5" />}
      title="GE scale and iOS Shortcuts"
      description="Step on the scale, close Fit Profile, and the weigh-in lands here by itself."
    >
      <div className="space-y-6">
        <div>
          <h3 className="mb-1.5 text-xs font-medium text-zinc-400">Webhook URL</h3>
          {origin && <CopyRow value={webhookUrl} label="Copy webhook URL" />}
          {isLocal && (
            <p className="mt-2 text-sm text-amber-300">
              This address only works on this computer. Open Settings through your{" "}
              <code className="text-xs">https://….ts.net</code> address to copy a URL your iPhone can
              reach.
            </p>
          )}
        </div>

        <div>
          <h3 className="mb-1.5 text-xs font-medium text-zinc-400">Bearer token</h3>
          {rawToken ? (
            <div className="space-y-2">
              <CopyRow value={rawToken} label="Copy bearer token" />
              <p className="text-sm text-amber-300">
                Copy this now. It won't be shown again after you leave this page.
              </p>
            </div>
          ) : (
            <p className="text-sm text-zinc-400">
              {preview ? (
                <>
                  Active token: <code className="text-xs text-zinc-200">{preview}</code>
                </>
              ) : (
                "No token yet. Generate one so only your Shortcut can send weigh-ins."
              )}
            </p>
          )}
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <Button
              type="button"
              variant={confirming ? "danger" : preview ? "outline" : "primary"}
              onClick={generate}
              onBlur={() => setConfirming(false)}
              disabled={generating}
            >
              {generating ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />}
              {confirming ? "Replace current token" : preview ? "Rotate token" : "Generate token"}
            </Button>
            {confirming && (
              <span className="text-sm text-zinc-400">
                Your Shortcut stops syncing until you give it the new token.
              </span>
            )}
          </div>
          {error && <p role="alert" className="mt-2 text-sm text-rose-400">{error}</p>}
        </div>

        <ol className="space-y-6 border-t border-zinc-800 pt-6">
          <Step number={1} title="Let Fit Profile write to Apple Health">
            <p>
              In the GE <Strong>Fit Profile</Strong> app, open Profile, then Settings, then Apple
              Health, and allow every category.
            </p>
          </Step>
          <Step number={2} title="Create the automation">
            <p>
              In <Strong>Shortcuts</Strong>, open Automation and tap +. Choose <Strong>App</Strong>,
              pick Fit Profile, select only <Strong>Is Closed</Strong>, then{" "}
              <Strong>Run Immediately</Strong>.
            </p>
          </Step>
          <Step number={3} title="Read the health samples">
            <p>
              Add <Strong>Find Health Samples</Strong> three times: Weight, Body Fat Percentage and
              Lean Body Mass. Sort each by Start Date, latest first, and limit it to 1 item. Set the
              weight and lean mass unit to <Strong>{unit}</Strong>.
            </p>
          </Step>
          <Step number={4} title="Send them here">
            <p>
              Add <Strong>Get Contents of URL</Strong> with the webhook URL above. Set the method to{" "}
              <Strong>POST</Strong>, the request body to <Strong>JSON</Strong>, and add this header:
            </p>
            <CopyRow
              value={`Authorization: Bearer ${rawToken ?? "<your token>"}`}
              label="Copy authorization header"
            />
            <p>
              In Shortcuts, <Strong>Authorization</Strong> is the header's key and everything after
              the colon is its value. Then add these fields, replacing each &lt;placeholder&gt; with
              that sample's variable:
            </p>
            <div className="overflow-hidden rounded-xl border border-zinc-800 bg-zinc-950/90">
              <div className="flex items-center justify-between border-b border-zinc-800 py-1.5 pl-3 pr-1.5">
                <span className="text-xs text-zinc-500">JSON body</span>
                <CopyButton text={bodyTemplate} label="Copy JSON body template" />
              </div>
              <pre className="overflow-x-auto p-3 text-xs leading-relaxed text-zinc-200">
                {bodyTemplate}
              </pre>
            </div>
          </Step>
          <Step number={5} title="Test it">
            <p>
              Weigh in, close Fit Profile, then check{" "}
              <Link href="/progress" className="text-emerald-400 hover:underline">
                Progress
              </Link>
              . Your iPhone must be connected to Tailscale. Turning on VPN On Demand in the Tailscale
              app keeps it connected.
            </p>
            <p>
              Visceral fat, water, bone mass and BMR may not reach Apple Health. Upload a Fit Profile
              screenshot to add them to the same weigh-in.
            </p>
          </Step>
        </ol>
      </div>
    </Section>
  );
}

function Strong({ children }: { children: React.ReactNode }) {
  return <strong className="font-semibold text-zinc-200">{children}</strong>;
}

function Step({
  number,
  title,
  children,
}: {
  number: number;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <li className="flex gap-3">
      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-emerald-500/15 text-xs font-bold text-emerald-300">
        {number}
      </span>
      <div className="min-w-0 flex-1 space-y-2.5 text-sm text-zinc-400">
        <h3 className="text-sm font-semibold leading-6 text-zinc-100">{title}</h3>
        {children}
      </div>
    </li>
  );
}

function SystemSection({ data }: { data: SettingsPayload }) {
  return (
    <Section
      id="system"
      icon={<Server className="h-5 w-5" />}
      title="System, Tailscale and backup"
      description="Everything runs on your own machine. Only AI requests leave it."
    >
      <div className="space-y-6">
        <div>
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-sm font-semibold">Gemini API</h3>
            <Badge variant={data.geminiConfigured ? "emerald" : "amber"}>
              {data.geminiConfigured ? "Connected" : "Add key in .env"}
            </Badge>
          </div>
          {!data.geminiConfigured && (
            <div className="mt-2 space-y-2 text-sm text-zinc-400">
              <p>
                Get a key from{" "}
                <a
                  href="https://aistudio.google.com/apikey"
                  target="_blank"
                  rel="noreferrer"
                  className="text-emerald-400 hover:underline"
                >
                  Google AI Studio
                </a>
                , add this line to <code className="text-xs text-zinc-200">.env</code>, and restart
                the server.
              </p>
              <CopyRow
                value="GOOGLE_GENERATIVE_AI_API_KEY=your-gemini-api-key-here"
                label="Copy environment variable"
              />
            </div>
          )}
        </div>

        <div>
          <h3 className="text-sm font-semibold">Tailscale access</h3>
          <p className="mb-2 mt-1 text-sm text-zinc-400">
            Run this once on the host to get a private HTTPS address for your iPhone and desktop.
          </p>
          <CopyRow value={TAILSCALE_COMMAND} label="Copy Tailscale command" />
          <p className="mt-2 text-sm text-zinc-400">
            {data.tailscaleLoginHeader ? (
              <>
                You're connected through Tailscale as{" "}
                <span className="text-zinc-200">{data.tailscaleLoginHeader}</span>.
              </>
            ) : (
              "This visit isn't coming through Tailscale Serve."
            )}
          </p>
        </div>

        <div>
          <h3 className="text-sm font-semibold">Export your data</h3>
          <p className="mb-3 mt-1 text-sm text-zinc-400">
            Download your logs. Meal photos stay in the <code className="text-xs">data/uploads</code>{" "}
            folder on the host.
          </p>
          <div className="grid grid-cols-2 gap-2.5 sm:flex">
            {(["json", "csv"] as const).map((format) => (
              <a
                key={format}
                href={`/api/export?format=${format}`}
                download
                className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-zinc-800 px-4 text-sm text-zinc-100 transition hover:bg-zinc-700 active:scale-[0.98]"
              >
                <Download className="h-4 w-4" />
                Export {format.toUpperCase()}
              </a>
            ))}
          </div>
        </div>
      </div>
    </Section>
  );
}
