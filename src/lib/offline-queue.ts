import Dexie, { type Table } from "dexie";
import type { WorkoutSet } from "@/db/schema";
import type { ExerciseWithPerformance, WorkoutDetail } from "@/lib/workouts";

/**
 * Client-side outbox for gym logging. Every mutation is written to IndexedDB before it is
 * sent, so closing Safari or losing signal mid-request never loses a set. Replays are safe
 * because sets carry client-generated IDs.
 */

export interface ActiveWorkoutDraft {
  workoutId: string;
  /** Last server snapshot, so the workout can reopen with no connection. */
  detail: WorkoutDetail;
  sets: WorkoutSet[];
  /** Template exercise ID -> the exercise it was swapped for. */
  swaps: Record<string, ExerciseWithPerformance>;
  /** Exercises added on the fly. */
  extras: ExerciseWithPerformance[];
  rest: { endsAt: number; totalSec: number } | null;
  updatedAt: string;
}

export interface MutationRequest {
  method: "POST" | "PATCH" | "DELETE";
  url: string;
  body?: Record<string, unknown>;
  workoutId: string;
}

export interface PendingMutation extends MutationRequest {
  id?: number;
  /** `failed` means the server rejected it; it waits for a manual retry or discard. */
  status: "pending" | "failed";
  attempts: number;
  lastError: string | null;
  createdAt: string;
}

export interface MutationResult<T> {
  status: "sent" | "queued" | "rejected";
  data?: T;
  error?: string;
  mutationId?: number;
}

export interface QueueStatus {
  pending: number;
  failed: number;
}

const REQUEST_TIMEOUT_MS = 12_000;
const MAX_SERVER_ERROR_ATTEMPTS = 5;
const SYNC_INTERVAL_MS = 20_000;

class SwoleGoalOfflineDB extends Dexie {
  activeWorkoutDraft!: Table<ActiveWorkoutDraft, string>;
  pendingMutations!: Table<PendingMutation, number>;

  constructor() {
    super("SwoleGoalOfflineDB");
    this.version(1).stores({
      activeWorkoutDraft: "workoutId, updatedAt",
      pendingMutations: "++id, workoutId, status",
    });
  }
}

let offlineDb: SwoleGoalOfflineDB | null = null;

function getOfflineDb(): SwoleGoalOfflineDB {
  offlineDb ??= new SwoleGoalOfflineDB();
  return offlineDb;
}

export function isOffline(): boolean {
  return typeof navigator !== "undefined" && !navigator.onLine;
}

/* ---------------------------------- Drafts --------------------------------- */

// Drafts are a convenience on top of the outbox, so storage failures (private browsing,
// quota) must never break logging.

export async function saveWorkoutDraft(draft: Omit<ActiveWorkoutDraft, "updatedAt">) {
  try {
    await getOfflineDb().activeWorkoutDraft.put({ ...draft, updatedAt: new Date().toISOString() });
  } catch (error) {
    console.warn("Could not save workout draft", error);
  }
}

/** Loads a draft by workout ID, or the most recent one when no ID is given. */
export async function loadWorkoutDraft(workoutId?: string): Promise<ActiveWorkoutDraft | null> {
  try {
    const table = getOfflineDb().activeWorkoutDraft;
    const draft = workoutId
      ? await table.get(workoutId)
      : await table.orderBy("updatedAt").last();
    return draft ?? null;
  } catch {
    return null;
  }
}

export async function clearWorkoutDraft(workoutId: string) {
  try {
    await getOfflineDb().activeWorkoutDraft.delete(workoutId);
  } catch {
    // Nothing stored, nothing to clear.
  }
}

/* ---------------------------------- Outbox --------------------------------- */

const listeners = new Set<(status: QueueStatus) => void>();
const waiters = new Map<number, (result: MutationResult<unknown>) => void>();
let activeFlush: Promise<void> | null = null;
let flushAgain = false;

export async function getQueueStatus(): Promise<QueueStatus> {
  try {
    const table = getOfflineDb().pendingMutations;
    const [pending, failed] = await Promise.all([
      table.where("status").equals("pending").count(),
      table.where("status").equals("failed").count(),
    ]);
    return { pending, failed };
  } catch {
    return { pending: 0, failed: 0 };
  }
}

export function subscribeToQueue(listener: (status: QueueStatus) => void): () => void {
  listeners.add(listener);
  void getQueueStatus().then(listener);
  return () => listeners.delete(listener);
}

async function notifyListeners() {
  const status = await getQueueStatus();
  listeners.forEach((listener) => listener(status));
}

/** Unsynced mutations for a workout in send order, including rejected ones. */
export async function getWorkoutMutations(workoutId: string): Promise<PendingMutation[]> {
  try {
    return await getOfflineDb()
      .pendingMutations.where("workoutId")
      .equals(workoutId)
      .sortBy("id");
  } catch {
    return [];
  }
}

export async function discardMutation(id: number) {
  await getOfflineDb().pendingMutations.delete(id);
  await notifyListeners();
}

export async function discardWorkoutMutations(workoutId: string) {
  try {
    await getOfflineDb().pendingMutations.where("workoutId").equals(workoutId).delete();
  } catch {
    // Storage unavailable, so nothing was queued.
  }
  await notifyListeners();
}

export async function discardFailedMutations() {
  await getOfflineDb().pendingMutations.where("status").equals("failed").delete();
  await notifyListeners();
}

/** Removes stale IndexedDB drafts that are neither active on the server nor awaiting sync. */
export async function pruneStaleWorkoutDrafts(activeServerWorkoutId: string | null) {
  try {
    const db = getOfflineDb();
    const [drafts, mutations] = await Promise.all([
      db.activeWorkoutDraft.toArray(),
      db.pendingMutations.toArray(),
    ]);
    const queuedWorkoutIds = new Set(mutations.map((m) => m.workoutId));
    for (const draft of drafts) {
      if (draft.workoutId !== activeServerWorkoutId && !queuedWorkoutIds.has(draft.workoutId)) {
        await db.activeWorkoutDraft.delete(draft.workoutId);
      }
    }
  } catch {
    // Ignore IndexedDB unavailability.
  }
}

/** Returns the newest draft that does not already have a queued finish or delete mutation. */
export async function loadResumableWorkoutDraft(): Promise<ActiveWorkoutDraft | null> {
  try {
    const db = getOfflineDb();
    const [drafts, mutations] = await Promise.all([
      db.activeWorkoutDraft.orderBy("updatedAt").reverse().toArray(),
      db.pendingMutations.toArray(),
    ]);
    for (const draft of drafts) {
      const closed = mutations.some(
        (m) =>
          m.workoutId === draft.workoutId &&
          !m.url.includes("/sets") &&
          (m.method === "DELETE" || Boolean(m.body?.finish))
      );
      if (!closed) return draft;
    }
    return null;
  } catch {
    return null;
  }
}

export async function retryFailedMutations() {
  await getOfflineDb()
    .pendingMutations.where("status")
    .equals("failed")
    .modify({ status: "pending", attempts: 0 });
  await flushOfflineQueue();
}

type SendOutcome =
  | { kind: "ok"; data: unknown }
  | { kind: "rejected"; error: string }
  | { kind: "server_error"; error: string }
  | { kind: "unreachable"; error: string };

async function send(request: MutationRequest): Promise<SendOutcome> {
  if (isOffline()) return { kind: "unreachable", error: "You are offline." };
  try {
    const response = await fetch(request.url, {
      method: request.method,
      headers: request.body ? { "Content-Type": "application/json" } : undefined,
      body: request.body ? JSON.stringify(request.body) : undefined,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const data = (await response.json().catch(() => null)) as { error?: string } | null;
    // Deleting something already gone is the outcome we wanted.
    const alreadyGone = request.method === "DELETE" && response.status === 404;
    if (response.ok || alreadyGone) return { kind: "ok", data };

    const error = data?.error ?? `Request failed (${response.status})`;
    // Proxy, auth and throttling errors are about the connection, not this mutation.
    if ([401, 408, 429, 502, 503, 504].includes(response.status)) {
      return { kind: "unreachable", error };
    }
    return { kind: response.status >= 500 ? "server_error" : "rejected", error };
  } catch {
    return { kind: "unreachable", error: "Could not reach the server." };
  }
}

function settle(id: number, result: MutationResult<unknown>) {
  waiters.get(id)?.(result);
  waiters.delete(id);
}

async function drainQueue() {
  const table = getOfflineDb().pendingMutations;
  for (;;) {
    const all = await table.orderBy("id").toArray();
    // Never let dependent mutations for a workout overtake an earlier failed mutation.
    const blockedWorkouts = new Set(
      all.filter((m) => m.status === "failed").map((m) => m.workoutId)
    );
    const next = all.find(
      (m) => m.status === "pending" && !blockedWorkouts.has(m.workoutId)
    );
    if (!next) return;
    const id = next.id!;
    const outcome = await send(next);

    if (outcome.kind === "ok") {
      await table.delete(id);
      const isCloseMutation =
        !next.url.includes("/sets") && (next.method === "DELETE" || Boolean(next.body?.finish));
      if (isCloseMutation) {
        await getOfflineDb().activeWorkoutDraft.delete(next.workoutId).catch(() => {});
      }
      settle(id, { status: "sent", data: outcome.data, mutationId: id });
    } else {
      const attempts = next.attempts + 1;
      const rejected =
        outcome.kind === "rejected" ||
        (outcome.kind === "server_error" && attempts >= MAX_SERVER_ERROR_ATTEMPTS);
      await table.update(id, {
        attempts,
        lastError: outcome.error,
        status: rejected ? "failed" : "pending",
      });
      if (!rejected) return; // Keep the order: retry this one before anything behind it.
      settle(id, { status: "rejected", error: outcome.error, mutationId: id });
    }
    await notifyListeners();
  }
}

/** Sends queued mutations one at a time, in order. Concurrent calls share one run. */
export function flushOfflineQueue(): Promise<void> {
  if (activeFlush) {
    flushAgain = true;
    return activeFlush;
  }
  activeFlush = (async () => {
    try {
      do {
        flushAgain = false;
        await drainQueue();
      } while (flushAgain && !isOffline());
    } catch (error) {
      console.warn("Offline queue sync failed", error);
    } finally {
      activeFlush = null;
      // Whoever is still waiting has work left in the queue.
      for (const id of [...waiters.keys()]) settle(id, { status: "queued", mutationId: id });
      void notifyListeners();
    }
  })();
  return activeFlush;
}

/**
 * Stores a mutation, then tries to send it. Resolves `sent` with the response, `queued`
 * when it will sync later, or `rejected` when the server refused it.
 */
export async function sendOrQueue<T>(request: MutationRequest): Promise<MutationResult<T>> {
  let id: number;
  try {
    id = await getOfflineDb().pendingMutations.add({
      ...request,
      status: "pending",
      attempts: 0,
      lastError: null,
      createdAt: new Date().toISOString(),
    });
  } catch {
    // No IndexedDB: fall back to a direct request with no offline safety net.
    const outcome = await send(request);
    return outcome.kind === "ok"
      ? { status: "sent", data: outcome.data as T }
      : { status: "rejected", error: outcome.error };
  }

  const result = new Promise<MutationResult<T>>((resolve) => {
    waiters.set(id, resolve as (result: MutationResult<unknown>) => void);
  });
  void notifyListeners();
  void flushOfflineQueue();
  return result;
}

/** Retries the queue when the connection or tab returns, and periodically. */
export function startOfflineSync(): () => void {
  const sync = () => {
    if (!isOffline()) void flushOfflineQueue();
  };
  const onVisible = () => {
    if (document.visibilityState === "visible") sync();
  };
  sync();
  window.addEventListener("online", sync);
  document.addEventListener("visibilitychange", onVisible);
  const timer = window.setInterval(sync, SYNC_INTERVAL_MS);
  return () => {
    window.removeEventListener("online", sync);
    document.removeEventListener("visibilitychange", onVisible);
    window.clearInterval(timer);
  };
}

/** Replays unsynced set mutations over the server's sets to get what the user should see. */
export function applyPendingSetMutations(
  serverSets: WorkoutSet[],
  mutations: PendingMutation[]
): WorkoutSet[] {
  const sets = new Map(serverSets.map((s) => [s.id, s]));
  for (const { method, url, body } of mutations) {
    if (!url.includes("/sets")) continue;
    if (method === "POST") {
      for (const set of (body?.sets ?? []) as WorkoutSet[]) sets.set(set.id, set);
    } else if (method === "PATCH" && body) {
      const { setId, ...fields } = body as { setId: string } & Partial<WorkoutSet>;
      const current = sets.get(setId);
      if (current) sets.set(setId, { ...current, ...fields });
    } else if (method === "DELETE") {
      const setId = new URL(url, "http://local").searchParams.get("setId");
      if (setId) sets.delete(setId);
    }
  }
  return [...sets.values()].sort((a, b) => a.setOrder - b.setOrder);
}
