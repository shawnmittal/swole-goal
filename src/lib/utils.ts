import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function generateId(prefix = "id"): string {
  const rand =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID().slice(0, 12)
      : Math.random().toString(36).slice(2, 14);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

export const LB_PER_KG = 2.2046226218;
export const ML_PER_OZ = 29.5735;

export function ozToMl(oz: number): number {
  return Math.round(oz * ML_PER_OZ);
}

export function mlToOz(ml: number): number {
  return Math.round(ml / ML_PER_OZ);
}

export function formatWater(
  ml: number | null | undefined,
  unitSystem: string = "imperial"
): string {
  if (ml == null || Number.isNaN(ml)) return "—";
  if (unitSystem === "metric") {
    if (ml >= 1000) {
      const liters = (ml / 1000).toFixed(2).replace(/\.?0+$/, "");
      return `${liters} L`;
    }
    return `${Math.round(ml)} ml`;
  }
  return `${mlToOz(ml)} oz`;
}

export function displayWaterNumber(
  ml: number | null | undefined,
  unitSystem: string = "imperial"
): number | null {
  if (ml == null || Number.isNaN(ml)) return null;
  return unitSystem === "metric" ? Math.round(ml) : mlToOz(ml);
}

export function lbToKg(lb: number): number {
  return Math.round((lb / LB_PER_KG) * 1000) / 1000;
}

export function kgToLb(kg: number): number {
  return Math.round(kg * LB_PER_KG * 10) / 10;
}

export function formatWeight(
  kg: number | null | undefined,
  unitSystem: string = "imperial",
  decimals = 1
): string {
  if (kg == null || Number.isNaN(kg)) return "—";
  if (unitSystem === "metric") {
    return `${kg.toFixed(decimals)} kg`;
  }
  return `${(kg * LB_PER_KG).toFixed(decimals)} lb`;
}

export function displayWeightNumber(
  kg: number | null | undefined,
  unitSystem: string = "imperial",
  decimals = 1
): number | null {
  if (kg == null || Number.isNaN(kg)) return null;
  const val = unitSystem === "metric" ? kg : kg * LB_PER_KG;
  const factor = Math.pow(10, decimals);
  return Math.round(val * factor) / factor;
}

export function formatCurrency(cents: number, currency = "USD"): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency,
    maximumFractionDigits: cents % 100 === 0 ? 0 : 2,
  }).format(cents / 100);
}

/**
 * Epley estimated 1RM formula: w * (1 + r / 30)
 */
export function calculateE1RM(weightKg: number, reps: number): number {
  if (weightKg <= 0 || reps <= 0) return 0;
  if (reps === 1) return Math.round(weightKg * 100) / 100;
  return Math.round(weightKg * (1 + reps / 30) * 100) / 100;
}

export function getLocalDateString(date: Date = new Date(), timeZone?: string): string {
  const tz = timeZone || process.env.DEFAULT_TIMEZONE || "America/New_York";
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

export function shiftLocalDate(localDate: string, deltaDays: number): string {
  const [y, m, d] = localDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

export function isValidLocalDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  try {
    return shiftLocalDate(value, 0) === value;
  } catch {
    return false;
  }
}

export function daysBetweenLocalDates(startDate: string, endDate: string): number {
  const [y1, m1, d1] = startDate.split("-").map(Number);
  const [y2, m2, d2] = endDate.split("-").map(Number);
  const t1 = Date.UTC(y1, m1 - 1, d1);
  const t2 = Date.UTC(y2, m2 - 1, d2);
  return Math.round((t2 - t1) / 86_400_000);
}

export function formatShortDate(localDate: string): string {
  const [y, m, d] = localDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
  }).format(dt);
}
