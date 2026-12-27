import { eq, lt } from "drizzle-orm";
import { db } from "@/db";
import { aiJobs } from "@/db/schema";

const JOB_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
const STALE_PENDING_MS = 5 * 60 * 1000; // 5 minutes (allows long Pro/plan calls)

export const REQUEST_ID_RE = /^[A-Za-z0-9_-]{8,80}$/;

export function parseRequestId(raw: unknown): string | null {
  return typeof raw === "string" && REQUEST_ID_RE.test(raw) ? raw : null;
}

export async function pruneOldAiJobs() {
  const cutoff = new Date(Date.now() - JOB_TTL_MS).toISOString();
  await db.delete(aiJobs).where(lt(aiJobs.createdAt, cutoff));
}

export async function createAiJob(id: string) {
  const now = new Date().toISOString();
  void pruneOldAiJobs().catch(() => {});
  await db
    .insert(aiJobs)
    .values({
      id,
      status: "pending",
      resultJson: null,
      errorMessage: null,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: aiJobs.id,
      set: {
        status: "pending",
        resultJson: null,
        errorMessage: null,
        updatedAt: now,
      },
    });
}

export async function completeAiJob(id: string, result: unknown) {
  const now = new Date().toISOString();
  await db
    .update(aiJobs)
    .set({
      status: "done",
      resultJson: JSON.stringify(result),
      errorMessage: null,
      updatedAt: now,
    })
    .where(eq(aiJobs.id, id));
}

export async function failAiJob(id: string, errorMessage: string) {
  const now = new Date().toISOString();
  await db
    .update(aiJobs)
    .set({
      status: "error",
      resultJson: null,
      errorMessage,
      updatedAt: now,
    })
    .where(eq(aiJobs.id, id));
}

export async function getAiJob(id: string): Promise<
  | { status: "not_found" }
  | { status: "pending" }
  | { status: "done"; result: unknown }
  | { status: "error"; error: string }
> {
  const [row] = await db.select().from(aiJobs).where(eq(aiJobs.id, id));
  if (!row) return { status: "not_found" };

  if (row.status === "done" && row.resultJson) {
    try {
      return { status: "done", result: JSON.parse(row.resultJson) };
    } catch {
      return { status: "error", error: "Saved AI result was unreadable. Please try again." };
    }
  }
  if (row.status === "error") {
    return {
      status: "error",
      error: row.errorMessage || "The AI request failed. Please try again.",
    };
  }

  const ageMs = Date.now() - Date.parse(row.updatedAt);
  if (Number.isFinite(ageMs) && ageMs > STALE_PENDING_MS) {
    return {
      status: "error",
      error: "The AI request timed out before finishing. Please try again.",
    };
  }
  return { status: "pending" };
}
