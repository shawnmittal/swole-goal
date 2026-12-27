import { eq, lt } from "drizzle-orm";
import { db } from "@/db";
import { mealAnalysisJobs } from "@/db/schema";

const JOB_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
const STALE_PENDING_MS = 3 * 60 * 1000; // 3 minutes

export const REQUEST_ID_RE = /^[A-Za-z0-9_-]{8,80}$/;

export async function pruneOldMealAnalysisJobs() {
  const cutoff = new Date(Date.now() - JOB_TTL_MS).toISOString();
  await db.delete(mealAnalysisJobs).where(lt(mealAnalysisJobs.createdAt, cutoff));
}

export async function createMealAnalysisJob(id: string) {
  const now = new Date().toISOString();
  await db
    .insert(mealAnalysisJobs)
    .values({
      id,
      status: "pending",
      resultJson: null,
      errorMessage: null,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: mealAnalysisJobs.id,
      set: {
        status: "pending",
        resultJson: null,
        errorMessage: null,
        updatedAt: now,
      },
    });
}

export async function completeMealAnalysisJob(id: string, result: unknown) {
  const now = new Date().toISOString();
  await db
    .update(mealAnalysisJobs)
    .set({
      status: "done",
      resultJson: JSON.stringify(result),
      errorMessage: null,
      updatedAt: now,
    })
    .where(eq(mealAnalysisJobs.id, id));
}

export async function failMealAnalysisJob(id: string, errorMessage: string) {
  const now = new Date().toISOString();
  await db
    .update(mealAnalysisJobs)
    .set({
      status: "error",
      resultJson: null,
      errorMessage,
      updatedAt: now,
    })
    .where(eq(mealAnalysisJobs.id, id));
}

export async function getMealAnalysisJob(id: string): Promise<
  | { status: "not_found" }
  | { status: "pending" }
  | { status: "done"; result: unknown }
  | { status: "error"; error: string }
> {
  const [row] = await db
    .select()
    .from(mealAnalysisJobs)
    .where(eq(mealAnalysisJobs.id, id));
  if (!row) return { status: "not_found" };

  if (row.status === "done" && row.resultJson) {
    try {
      return { status: "done", result: JSON.parse(row.resultJson) };
    } catch {
      return { status: "error", error: "Saved analysis result was unreadable. Please try again." };
    }
  }
  if (row.status === "error") {
    return {
      status: "error",
      error: row.errorMessage || "Gemini couldn't analyze this meal. Try again, or log it manually.",
    };
  }

  // If a pending job outlived any reasonable timeout (e.g. pod restarted mid-request), mark it failed.
  const ageMs = Date.now() - Date.parse(row.updatedAt);
  if (Number.isFinite(ageMs) && ageMs > STALE_PENDING_MS) {
    return {
      status: "error",
      error: "The AI analysis timed out before finishing. Please try again.",
    };
  }
  return { status: "pending" };
}
