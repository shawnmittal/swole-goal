"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Download, Flame, Loader2, Pill, Plus, Trash2 } from "lucide-react";
import { useQuickCapture } from "@/components/layout/QuickCaptureContext";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  CardTitle,
  ProgressBar,
} from "@/components/ui/primitives";
import type { BodyMeasurement } from "@/db/schema";
import type {
  AdaptiveTdeeResult,
  MeasurementsResponse,
  ProgressResponse,
  UnitSystem,
} from "@/lib/body-comp";
import { cn, displayWeightNumber, formatShortDate, formatWeight } from "@/lib/utils";
import { ScaleCaptureModal } from "./ScaleCaptureModal";

const RANGES = [
  { days: 30, label: "30D" },
  { days: 90, label: "90D" },
  { days: 180, label: "6M" },
] as const;

const COLORS = { emerald: "var(--chart-accent)", violet: "#8b5cf6", amber: "#d97706", sky: "#0284c7" };
const LIFT_COLORS = [COLORS.emerald, COLORS.violet, COLORS.amber, COLORS.sky];
const RAW_COLOR = "var(--chart-raw)";
const TICK = { fill: "var(--chart-tick)", fontSize: 11 };
const GRID = "var(--chart-grid)";
/** Evidence-based hypertrophy range is roughly 10-20 weekly sets per muscle. */
const WEEKLY_SET_TARGET = 10;

const SOURCES: Record<string, { label: string; variant: "sky" | "violet" | "default" }> = {
  apple_health_shortcut: { label: "Apple Health", variant: "sky" },
  ai_screenshot: { label: "Fit Profile AI", variant: "violet" },
  manual: { label: "Manual", variant: "default" },
};

const toTime = (date: string) => Date.parse(`${date}T00:00:00Z`);
const formatTime = (t: number) => formatShortDate(new Date(t).toISOString().slice(0, 10));
const signed = (n: number, decimals = 1) => `${n > 0 ? "+" : ""}${n.toFixed(decimals)}`;

// ---------------------------------------------------------------------------
// Chart building blocks
// ---------------------------------------------------------------------------

interface TooltipEntry {
  dataKey?: unknown;
  name?: unknown;
  value?: unknown;
  color?: string;
}

function ChartTooltip({
  active,
  label,
  payload,
  units,
}: {
  active?: boolean;
  label?: string | number;
  payload?: TooltipEntry[];
  /** Unit suffix per dataKey, or one suffix for all. */
  units: string | Record<string, string>;
}) {
  if (!active || !payload?.length || label == null) return null;
  return (
    <div className="rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs shadow-xl">
      <div className="mb-1 text-zinc-400">
        {typeof label === "number" ? formatTime(label) : formatShortDate(label)}
      </div>
      {payload
        .filter((p) => p.value != null)
        .map((p) => (
          <div key={String(p.dataKey)} className="flex items-center gap-2 text-zinc-300">
            <span className="h-2 w-2 rounded-full" style={{ background: p.color }} />
            {String(p.name)}
            <span className="ml-auto pl-3 font-semibold tabular-nums text-zinc-100">
              {Number(p.value).toLocaleString()}{" "}
              {typeof units === "string" ? units : units[String(p.dataKey)]}
            </span>
          </div>
        ))}
    </div>
  );
}

function ChartLegend({ items }: { items: { label: string; color: string; dashed?: boolean }[] }) {
  return (
    <div className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-zinc-400">
      {items.map((item) => (
        <span key={item.label} className="inline-flex items-center gap-1.5">
          <span
            className={cn("w-4 border-t-2", item.dashed && "border-dashed")}
            style={{ borderColor: item.color }}
          />
          {item.label}
        </span>
      ))}
    </div>
  );
}

function EmptyChart({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex h-40 items-center justify-center rounded-xl border border-dashed border-zinc-800 px-6 text-center text-sm text-zinc-500">
      {children}
    </div>
  );
}

const timeAxisProps = {
  dataKey: "t",
  type: "number" as const,
  scale: "time" as const,
  domain: ["dataMin", "dataMax"] as [string, string],
  tickFormatter: formatTime,
  tick: TICK,
  tickLine: false,
  axisLine: { stroke: GRID },
  minTickGap: 32,
};
const yAxisProps = { tick: TICK, tickLine: false, axisLine: false, width: 44 };
const chartMargin = { top: 8, right: 8, bottom: 0, left: 0 };

// ---------------------------------------------------------------------------
// Sections
// ---------------------------------------------------------------------------

function Stat({
  label,
  value,
  detail,
  accent,
}: {
  label: string;
  value: string;
  detail?: string;
  accent?: boolean;
}) {
  return (
    <div className="rounded-xl border border-zinc-800/80 bg-zinc-950/50 p-3">
      <div className="text-xs text-zinc-400">{label}</div>
      <div
        className={cn(
          "mt-1 text-xl font-bold tracking-tight",
          accent ? "text-emerald-400" : "text-zinc-100"
        )}
      >
        {value}
      </div>
      {detail && <div className="mt-0.5 text-xs text-zinc-500">{detail}</div>}
    </div>
  );
}

function BodySummary({ data }: { data: MeasurementsResponse }) {
  const { latest, deltas, unitSystem } = data;
  if (!latest) return null;
  const unit = unitSystem === "metric" ? "kg" : "lb";

  // A quick Apple Health sync may lack BIA fields, so fall back to the last weigh-in that had one.
  const history = [latest, ...data.measurements.filter((m) => m.id !== latest.id)];
  const newest = (key: keyof BodyMeasurement) => {
    const row = history.find((m) => m[key] != null);
    if (!row) return null;
    return {
      value: Number(row[key]),
      asOf: row.localDate === latest.localDate ? "" : ` (${formatShortDate(row.localDate)})`,
    };
  };
  const mass = (key: "leanMassKg" | "muscleMassKg") => {
    const m = newest(key);
    return m ? { text: formatWeight(m.value, unitSystem), asOf: m.asOf } : null;
  };
  const deltaText = (kg: number | null | undefined) =>
    kg == null ? undefined : `${signed(displayWeightNumber(kg, unitSystem) ?? 0)} ${unit} in 7 days`;

  const fat = newest("bodyFatPct");
  const lean = mass("leanMassKg");
  const muscle = mass("muscleMassKg");
  const primaryMass = lean ?? muscle;
  const d7Fat = deltas.d7?.bodyFatPct;
  const d7Lean = deltas.d7?.leanMassKg;

  const pills = (
    [
      ["visceralFat", "Visceral fat", ""],
      ["waterPct", "Water", "%"],
      ["skeletalMusclePct", "Skeletal muscle", "%"],
      ["bmrKcal", "BMR", " kcal"],
      ["metabolicAge", "Metabolic age", ""],
      ["bmi", "BMI", ""],
    ] as const
  ).flatMap(([key, label, suffix]) => {
    const m = newest(key);
    return m ? [{ text: `${label} ${m.value.toLocaleString()}${suffix}${m.asOf}` }] : [];
  });
  const bone = newest("boneMassKg");
  if (bone) {
    pills.push({ text: `Bone ${formatWeight(bone.value, unitSystem)}${bone.asOf}` });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Latest GE body composition</CardTitle>
        <span className="text-xs text-zinc-500">{formatShortDate(latest.localDate)}</span>
      </CardHeader>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label="Scale weight"
          value={formatWeight(latest.weightKg, unitSystem)}
          detail={deltaText(deltas.d7?.weightKg)}
        />
        <Stat
          label="Trend weight"
          value={formatWeight(latest.trendWeightKg, unitSystem)}
          detail={deltaText(deltas.d7?.trendWeightKg) ?? "7-day change needs older data"}
          accent
        />
        <Stat
          label={`Body fat${fat?.asOf ?? ""}`}
          value={fat ? `${fat.value.toFixed(1)}%` : "—"}
          detail={d7Fat == null ? undefined : `${signed(d7Fat)} pts in 7 days`}
        />
        <Stat
          label={`${lean || !muscle ? "Lean" : "Muscle"} mass${primaryMass?.asOf ?? ""}`}
          value={primaryMass?.text ?? "—"}
          detail={lean && muscle ? `Muscle ${muscle.text}${muscle.asOf}` : deltaText(d7Lean)}
        />
      </div>
      {pills.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {pills.map((pill) => (
            <Badge key={pill.text}>{pill.text}</Badge>
          ))}
        </div>
      )}
    </Card>
  );
}

function BodyCharts({ data }: { data: ProgressResponse }) {
  const unit = data.unitSystem === "metric" ? "kg" : "lb";
  const series = useMemo(
    () => data.bodySeries.map((p) => ({ ...p, t: toTime(p.date) })),
    [data.bodySeries]
  );
  const composition = series.filter((p) => p.bodyFatPct != null || p.leanMass != null);

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card className="min-w-0">
        <CardHeader>
          <CardTitle>Weight vs. trend ({unit})</CardTitle>
        </CardHeader>
        {series.length ? (
          <>
            <ChartLegend
              items={[
                { label: "Trend (EWMA)", color: COLORS.emerald },
                { label: "Scale reading", color: RAW_COLOR },
              ]}
            />
            <ResponsiveContainer width="100%" height={260}>
              <LineChart data={series} margin={chartMargin}>
                <CartesianGrid stroke={GRID} vertical={false} />
                <XAxis {...timeAxisProps} />
                <YAxis
                  {...yAxisProps}
                  domain={[
                    (min: number) => Math.floor(min - 1),
                    (max: number) => Math.ceil(max + 1),
                  ]}
                  allowDecimals={false}
                />
                <Tooltip content={<ChartTooltip units={unit} />} />
                <Line
                  dataKey="weight"
                  name="Scale"
                  stroke={RAW_COLOR}
                  strokeOpacity={0.35}
                  strokeWidth={1}
                  dot={{ r: 2.5, fill: RAW_COLOR, strokeWidth: 0, fillOpacity: 0.8 }}
                  isAnimationActive={false}
                />
                <Line
                  dataKey="trendWeight"
                  name="Trend"
                  type="monotone"
                  stroke={COLORS.emerald}
                  strokeWidth={2.5}
                  dot={series.length === 1}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </>
        ) : (
          <EmptyChart>No weigh-ins in this range yet.</EmptyChart>
        )}
      </Card>

      <Card className="min-w-0">
        <CardHeader>
          <CardTitle>Body fat &amp; lean mass</CardTitle>
        </CardHeader>
        {composition.length ? (
          <>
            <ChartLegend
              items={[
                { label: "Body fat % (left axis)", color: COLORS.amber },
                { label: `Lean mass ${unit} (right axis)`, color: COLORS.sky },
              ]}
            />
            <ResponsiveContainer width="100%" height={260}>
              <LineChart data={composition} margin={{ ...chartMargin, right: 0 }}>
                <CartesianGrid stroke={GRID} vertical={false} />
                <XAxis {...timeAxisProps} />
                <YAxis
                  {...yAxisProps}
                  yAxisId="fat"
                  tickFormatter={(v: number) => `${v}%`}
                  domain={[
                    (min: number) => Math.floor(min - 1),
                    (max: number) => Math.ceil(max + 1),
                  ]}
                  allowDecimals={false}
                />
                <YAxis
                  {...yAxisProps}
                  yAxisId="lean"
                  orientation="right"
                  domain={[
                    (min: number) => Math.floor(min - 2),
                    (max: number) => Math.ceil(max + 2),
                  ]}
                  allowDecimals={false}
                />
                <Tooltip content={<ChartTooltip units={{ bodyFatPct: "%", leanMass: unit }} />} />
                <Line
                  yAxisId="fat"
                  dataKey="bodyFatPct"
                  name="Body fat"
                  type="monotone"
                  stroke={COLORS.amber}
                  strokeWidth={2}
                  dot={composition.length <= 10 ? { r: 3, fill: COLORS.amber, strokeWidth: 0 } : false}
                  connectNulls
                  isAnimationActive={false}
                />
                <Line
                  yAxisId="lean"
                  dataKey="leanMass"
                  name="Lean mass"
                  type="monotone"
                  stroke={COLORS.sky}
                  strokeWidth={2}
                  dot={composition.length <= 10 ? { r: 3, fill: COLORS.sky, strokeWidth: 0 } : false}
                  connectNulls
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </>
        ) : (
          <EmptyChart>
            Sync your GE scale or add a Fit Profile screenshot to see body composition.
          </EmptyChart>
        )}
      </Card>
    </div>
  );
}

function AdaptiveTdeeCard({ tdee, unitSystem }: { tdee: AdaptiveTdeeResult; unitSystem: UnitSystem }) {
  const unit = unitSystem === "metric" ? "kg" : "lb";
  const trend =
    tdee.trendDeltaKg14d == null
      ? "—"
      : `${signed(displayWeightNumber(tdee.trendDeltaKg14d, unitSystem) ?? 0)} ${unit}`;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Flame className="h-4 w-4 text-amber-400" />
          Adaptive TDEE
        </CardTitle>
        <Badge variant={tdee.hasEnoughData ? "emerald" : "default"}>
          {tdee.hasEnoughData ? "Active" : "Calibrating"}
        </Badge>
      </CardHeader>
      {tdee.hasEnoughData ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat
            label="Estimated TDEE"
            value={`${tdee.estimatedTdeeKcal?.toLocaleString()} kcal`}
            accent
          />
          <Stat
            label="Average intake"
            value={`${tdee.avgIntakeKcal?.toLocaleString()} kcal`}
            detail={`${tdee.loggedDaysCount} of the last 14 days`}
          />
          <Stat
            label="14-day trend change"
            value={trend}
            detail={`${tdee.weighInCount} weigh-ins`}
          />
          <Stat
            label="Recommended target"
            value={`${tdee.recommendedCalories?.toLocaleString()} kcal`}
            detail={`Currently ${tdee.currentTargetCalories.toLocaleString()} kcal`}
          />
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          {[
            { label: "Full food-log days", have: tdee.loggedDaysCount, need: tdee.requiredLoggedDays },
            { label: "Weigh-ins", have: tdee.weighInCount, need: tdee.requiredWeighIns },
          ].map((row) => (
            <div key={row.label}>
              <div className="mb-1.5 flex justify-between text-xs text-zinc-400">
                <span>{row.label}</span>
                <span className="tabular-nums text-zinc-200">
                  {Math.min(row.have, row.need)} / {row.need}
                </span>
              </div>
              <ProgressBar value={row.have} max={row.need} />
            </div>
          ))}
        </div>
      )}
      <p className="mt-3 text-sm text-zinc-400">{tdee.explanation}</p>
    </Card>
  );
}

function AdherenceChart<T extends { date: string }>({
  series,
  dataKey,
  targetKey,
  name,
  unit,
  color,
}: {
  series: T[];
  dataKey: Extract<keyof T, string>;
  targetKey: Extract<keyof T, string>;
  name: string;
  unit: string;
  color: string;
}) {
  return (
    <div className="min-w-0">
      <ChartLegend
        items={[
          { label: `${name} (${unit})`, color },
          { label: "Target", color: "var(--chart-target)", dashed: true },
        ]}
      />
      <ResponsiveContainer width="100%" height={200}>
        <ComposedChart data={series} margin={chartMargin}>
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis
            dataKey="date"
            tickFormatter={formatShortDate}
            tick={TICK}
            tickLine={false}
            axisLine={{ stroke: GRID }}
            minTickGap={32}
          />
          <YAxis {...yAxisProps} />
          <Tooltip cursor={{ fill: "var(--chart-cursor)" }} content={<ChartTooltip units={unit} />} />
          <Bar
            dataKey={dataKey}
            name={name}
            fill={color}
            radius={[4, 4, 0, 0]}
            maxBarSize={24}
            isAnimationActive={false}
          />
          <Line
            dataKey={targetKey}
            name="Target"
            type="stepAfter"
            stroke="var(--chart-target)"
            strokeWidth={1.5}
            strokeDasharray="5 4"
            dot={false}
            activeDot={false}
            isAnimationActive={false}
          />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

function StrengthCard({ data }: { data: ProgressResponse }) {
  const unit = data.unitSystem === "metric" ? "kg" : "lb";
  const lifts = data.topLiftsSeries;
  const rows = useMemo(() => {
    const byTime = new Map<number, Record<string, number>>();
    for (const lift of lifts) {
      for (const point of lift.points) {
        const t = toTime(point.date);
        byTime.set(t, { ...byTime.get(t), t, [lift.exerciseId]: point.e1rm });
      }
    }
    return [...byTime.values()].sort((a, b) => a.t - b.t);
  }, [lifts]);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Strength &amp; muscle</CardTitle>
      </CardHeader>
      <div className="grid gap-6 lg:grid-cols-5">
        <div className="min-w-0 lg:col-span-3">
          <h4 className="mb-2 text-xs font-medium text-zinc-300">Top lifts: estimated 1RM ({unit})</h4>
          {lifts.length ? (
            <>
              <ChartLegend
                items={lifts.map((l, i) => ({ label: l.name, color: LIFT_COLORS[i] }))}
              />
              <ResponsiveContainer width="100%" height={240}>
                <LineChart data={rows} margin={chartMargin}>
                  <CartesianGrid stroke={GRID} vertical={false} />
                  <XAxis {...timeAxisProps} />
                  <YAxis {...yAxisProps} domain={["auto", "auto"]} />
                  <Tooltip content={<ChartTooltip units={unit} />} />
                  {lifts.map((lift, i) => (
                    <Line
                      key={lift.exerciseId}
                      dataKey={lift.exerciseId}
                      name={lift.name}
                      stroke={LIFT_COLORS[i]}
                      strokeWidth={2}
                      dot={{ r: 3, fill: LIFT_COLORS[i], strokeWidth: 0 }}
                      connectNulls
                      isAnimationActive={false}
                    />
                  ))}
                </LineChart>
              </ResponsiveContainer>
            </>
          ) : (
            <EmptyChart>Log compound lifts to chart your estimated 1RM.</EmptyChart>
          )}
        </div>
        <div className="lg:col-span-2">
          <h4 className="mb-2 text-xs font-medium text-zinc-300">
            Working sets, last 7 days (goal {WEEKLY_SET_TARGET}+ per muscle)
          </h4>
          {data.weeklyMuscleVolume.length ? (
            <div className="space-y-3">
              {data.weeklyMuscleVolume.map((row) => (
                <div key={row.muscle}>
                  <div className="mb-1 flex justify-between text-xs text-zinc-400">
                    <span>{row.muscle}</span>
                    <span className="tabular-nums text-zinc-200">
                      {row.sets} set{row.sets === 1 ? "" : "s"}
                    </span>
                  </div>
                  <ProgressBar
                    value={row.sets}
                    max={WEEKLY_SET_TARGET}
                    colorClass={row.sets >= WEEKLY_SET_TARGET ? "bg-emerald-500" : "bg-sky-600"}
                  />
                </div>
              ))}
            </div>
          ) : (
            <EmptyChart>No working sets in the last 7 days.</EmptyChart>
          )}
        </div>
      </div>
    </Card>
  );
}

function SupplementAdherenceCard({
  items,
  range,
}: {
  items: ProgressResponse["supplementAdherence"];
  range: number;
}) {
  if (!items.length) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Pill className="h-4 w-4 text-emerald-400" />
          Supplement consistency ({range}d)
        </CardTitle>
      </CardHeader>
      <div className="grid gap-3 sm:grid-cols-2">
        {items.map((item) => (
          <div
            key={item.id}
            className="rounded-xl border border-zinc-800/80 bg-zinc-950/50 p-3"
          >
            <div className="mb-1.5 flex items-baseline justify-between gap-2 text-xs">
              <span className="truncate font-medium text-zinc-200">
                {item.name}
                {item.dosage ? <span className="ml-1.5 text-zinc-500">{item.dosage}</span> : null}
              </span>
              <span className="shrink-0 tabular-nums text-zinc-300">
                {item.takenDays}/{item.totalDays}d ({item.pct}%)
              </span>
            </div>
            <ProgressBar
              value={item.takenDays}
              max={item.totalDays}
              colorClass={item.pct >= 80 ? "bg-emerald-500" : "bg-sky-500"}
            />
          </div>
        ))}
      </div>
    </Card>
  );
}

function WeighInTable({
  measurements,
  unitSystem,
  onDeleted,
}: {
  measurements: BodyMeasurement[];
  unitSystem: UnitSystem;
  onDeleted: () => void;
}) {
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const rows = showAll ? measurements : measurements.slice(0, 10);

  const remove = async (id: string) => {
    setDeletingId(id);
    setError(null);
    try {
      const res = await fetch(`/api/body/measurements/${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      if (!res.ok && res.status !== 404) throw new Error();
      onDeleted();
    } catch {
      setError("Could not delete that weigh-in. Try again.");
    } finally {
      setDeletingId(null);
      setConfirmId(null);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Recent weigh-ins</CardTitle>
      </CardHeader>
      {error && (
        <p role="alert" className="mb-2 text-sm text-rose-300">
          {error}
        </p>
      )}
      {measurements.length === 0 ? (
        <EmptyChart>No weigh-ins in this range yet.</EmptyChart>
      ) : (
        <div className="relative overflow-x-auto">
          <table className="w-full whitespace-nowrap text-sm tabular-nums">
            <thead className="text-xs text-zinc-500">
              <tr>
                {["Date", "Weight", "Trend", "Body fat", "Lean", "Source", ""].map((h, i) => (
                  <th
                    key={h || "actions"}
                    className={cn(
                      "pb-2 pr-4 font-medium",
                      i >= 1 && i <= 4 ? "text-right" : "text-left"
                    )}
                  >
                    {h || <span className="sr-only">Actions</span>}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((m) => {
                const source = SOURCES[m.source] ?? SOURCES.manual;
                return (
                  <tr key={m.id} className="border-t border-zinc-800/70">
                    <td className="py-2 pr-4 text-zinc-300">
                      {formatShortDate(m.localDate)}
                      <span className="ml-2 text-xs text-zinc-500">
                        {new Date(m.measuredAt).toLocaleTimeString([], {
                          hour: "numeric",
                          minute: "2-digit",
                        })}
                      </span>
                    </td>
                    <td className="py-2 pr-4 text-right font-medium text-zinc-100">
                      {formatWeight(m.weightKg, unitSystem)}
                    </td>
                    <td className="py-2 pr-4 text-right text-emerald-400">
                      {formatWeight(m.trendWeightKg, unitSystem)}
                    </td>
                    <td className="py-2 pr-4 text-right text-zinc-300">
                      {m.bodyFatPct == null ? "—" : `${m.bodyFatPct.toFixed(1)}%`}
                    </td>
                    <td className="py-2 pr-4 text-right text-zinc-300">
                      {formatWeight(m.leanMassKg, unitSystem)}
                    </td>
                    <td className="py-2 pr-4">
                      <Badge variant={source.variant}>{source.label}</Badge>
                    </td>
                    <td className="py-1 text-right">
                      {confirmId === m.id ? (
                        <span className="inline-flex gap-1">
                          <Button
                            variant="danger"
                            size="sm"
                            disabled={deletingId === m.id}
                            onClick={() => void remove(m.id)}
                          >
                            Delete
                          </Button>
                          <Button variant="ghost" size="sm" onClick={() => setConfirmId(null)}>
                            Cancel
                          </Button>
                        </span>
                      ) : (
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`Delete weigh-in from ${formatShortDate(m.localDate)}`}
                          onClick={() => setConfirmId(m.id)}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {measurements.length > 10 && (
        <Button variant="ghost" size="sm" className="mt-2" onClick={() => setShowAll((v) => !v)}>
          {showAll ? "Show fewer" : `Show all ${measurements.length}`}
        </Button>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

async function getJson<T>(url: string, signal: AbortSignal): Promise<T> {
  const res = await fetch(url, { signal, cache: "no-store" });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error || "Could not load your progress.");
  }
  return res.json() as Promise<T>;
}

export function ProgressClient() {
  const { dataVersion, notifyDataChanged } = useQuickCapture();
  const [range, setRange] = useState<number>(90);
  const [data, setData] = useState<{ progress: ProgressResponse; body: MeasurementsResponse } | null>(
    null
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [captureOpen, setCaptureOpen] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    Promise.all([
      getJson<ProgressResponse>(`/api/progress?range=${range}`, controller.signal),
      getJson<MeasurementsResponse>(`/api/body/measurements?days=${range}`, controller.signal),
    ])
      .then(([progress, body]) => {
        setData({ progress, body });
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : "Could not load your progress.");
        setLoading(false);
      });
    return () => controller.abort();
  }, [range, dataVersion, retry]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-zinc-100">Progress &amp; Scale</h1>
          <p className="text-sm text-zinc-400">Trend over noise: weight, body comp, fuel and strength.</p>
        </div>
        <Button onClick={() => setCaptureOpen(true)}>
          <Plus className="h-4 w-4" />
          Log GE Scale / Screenshot
        </Button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex rounded-xl border border-zinc-800 bg-zinc-900/70 p-1" role="group" aria-label="Date range">
            {RANGES.map((r) => (
              <button
                key={r.days}
                type="button"
                aria-pressed={range === r.days}
                onClick={() => setRange(r.days)}
                className={cn(
                  "rounded-lg px-3.5 py-1.5 text-xs font-semibold transition cursor-pointer",
                  range === r.days ? "bg-zinc-800 text-emerald-400" : "text-zinc-400 hover:text-zinc-100"
                )}
              >
                {r.label}
              </button>
            ))}
          </div>
          {loading && data && (
            <Loader2 className="h-4 w-4 animate-spin text-zinc-500" aria-label="Updating" />
          )}
        </div>
        <div className="flex gap-2">
          {(["json", "csv"] as const).map((format) => (
            <a
              key={format}
              href={`/api/export?format=${format}`}
              download
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-zinc-700 px-3 text-xs text-zinc-200 transition hover:bg-zinc-800/80"
            >
              <Download className="h-3.5 w-3.5" />
              Export {format.toUpperCase()}
            </a>
          ))}
        </div>
      </div>

      {error && (
        <Card role="alert" className="flex items-center justify-between gap-3 border-rose-500/30">
          <span className="text-sm text-rose-300">{error}</span>
          <Button variant="outline" size="sm" onClick={() => setRetry((n) => n + 1)}>
            Retry
          </Button>
        </Card>
      )}

      {!data && loading && (
        <div className="flex h-64 items-center justify-center text-zinc-500">
          <Loader2 className="h-6 w-6 animate-spin" aria-label="Loading progress" />
        </div>
      )}

      {data && (
        <>
          <BodySummary data={data.body} />
          <BodyCharts data={data.progress} />
          <AdaptiveTdeeCard
            tdee={data.progress.adaptiveTdee}
            unitSystem={data.progress.unitSystem}
          />
          <Card>
            <CardHeader>
              <CardTitle>Calorie &amp; protein adherence</CardTitle>
            </CardHeader>
            {data.progress.nutritionSeries.length ? (
              <div className="grid gap-6 lg:grid-cols-2">
                <AdherenceChart
                  series={data.progress.nutritionSeries}
                  dataKey="calories"
                  targetKey="targetCalories"
                  name="Calories"
                  unit="kcal"
                  color={COLORS.amber}
                />
                <AdherenceChart
                  series={data.progress.nutritionSeries}
                  dataKey="proteinG"
                  targetKey="targetProteinG"
                  name="Protein"
                  unit="g"
                  color={COLORS.sky}
                />
              </div>
            ) : (
              <EmptyChart>Log meals to compare your intake with your targets.</EmptyChart>
            )}
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Hydration consistency</CardTitle>
            </CardHeader>
            {data.progress.hydrationSeries.length ? (
              <AdherenceChart
                series={data.progress.hydrationSeries}
                dataKey="water"
                targetKey="targetWater"
                name="Water"
                unit={data.progress.unitSystem === "metric" ? "ml" : "oz"}
                color={COLORS.sky}
              />
            ) : (
              <EmptyChart>Log water on Today to chart your daily hydration consistency.</EmptyChart>
            )}
          </Card>
          <StrengthCard data={data.progress} />
          <SupplementAdherenceCard
            items={data.progress.supplementAdherence}
            range={data.progress.range}
          />
          <WeighInTable
            measurements={data.body.measurements}
            unitSystem={data.body.unitSystem}
            onDeleted={notifyDataChanged}
          />
        </>
      )}

      <ScaleCaptureModal open={captureOpen} onClose={() => setCaptureOpen(false)} />
    </div>
  );
}
