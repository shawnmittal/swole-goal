"use client";

import { generateId } from "@/lib/utils";

const DEFAULT_PENDING_MAX_AGE_MS = 5 * 60 * 1000;

export interface StoredPendingJob<M = Record<string, unknown>> {
  requestId: string;
  startedAt: number;
  meta: M;
}

export function savePendingAiJob<M>(key: string, requestId: string, meta: M) {
  try {
    const payload: StoredPendingJob<M> = { requestId, startedAt: Date.now(), meta };
    sessionStorage.setItem(key, JSON.stringify(payload));
  } catch {
    // Ignore private browsing storage errors.
  }
}

export function loadPendingAiJob<M>(
  key: string,
  maxAgeMs = DEFAULT_PENDING_MAX_AGE_MS
): StoredPendingJob<M> | null {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredPendingJob<M>;
    if (!parsed?.requestId || Date.now() - parsed.startedAt > maxAgeMs) {
      sessionStorage.removeItem(key);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function clearPendingAiJob(key: string) {
  try {
    sessionStorage.removeItem(key);
  } catch {
    // Ignore storage errors.
  }
}

export function waitForVisible(signal?: AbortSignal): Promise<void> {
  if (typeof document === "undefined" || document.visibilityState === "visible") {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const done = () => {
      document.removeEventListener("visibilitychange", onChange);
      window.removeEventListener("focus", done);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const onChange = () => {
      if (document.visibilityState === "visible") done();
    };
    document.addEventListener("visibilitychange", onChange);
    window.addEventListener("focus", done);
    signal?.addEventListener("abort", done, { once: true });
  });
}

export function waitMs(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export async function pollAiJob<T>(
  requestId: string,
  options: {
    signal?: AbortSignal;
    timeoutMs?: number;
    notFoundMessage?: string;
  } = {}
): Promise<T> {
  const {
    signal,
    timeoutMs = 150_000,
    notFoundMessage = "Connection dropped before the request reached the server. Please try again.",
  } = options;
  const deadline = Date.now() + timeoutMs;
  let notFoundRetries = 0;

  while (!signal?.aborted && Date.now() < deadline) {
    await waitForVisible(signal);
    if (signal?.aborted) break;

    try {
      const res = await fetch(`/api/ai/jobs/${encodeURIComponent(requestId)}`, {
        cache: "no-store",
        signal,
      });
      if (res.status === 404) {
        notFoundRetries += 1;
        if (notFoundRetries >= 2) {
          throw new Error(notFoundMessage);
        }
        await waitMs(1500, signal);
        continue;
      }
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(data?.error || `Request failed (${res.status}).`);
      }
      if (data?.status === "done" && data.result !== undefined) {
        return data.result as T;
      }
      if (data?.status === "error") {
        throw new Error(data.error || "The AI request failed. Please try again.");
      }
    } catch (err) {
      if (signal?.aborted) throw err;
      // Rethrow explicit server/application errors; retry transient network errors while visible.
      if (
        err instanceof Error &&
        (err.message === notFoundMessage ||
          err.message.startsWith("Request failed (") ||
          !/failed to fetch|load failed|network|abort/i.test(err.message))
      ) {
        throw err;
      }
    }

    await waitMs(1200, signal);
  }

  if (signal?.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }
  throw new Error("Couldn't reach the server to finish this AI request. Please try again.");
}

async function readNdjsonStream<T>(response: Response): Promise<{ ok: true; data: T } | { ok: false; error: string; disconnected?: boolean }> {
  if (!response.body) return { ok: false, error: "Empty response from server.", disconnected: true };
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let result: T | undefined;
  let hasResult = false;

  const parseLine = (line: string): string | null => {
    const trimmed = line.trim();
    if (!trimmed) return null;
    const frame = JSON.parse(trimmed) as
      | { type: "ping" }
      | { type: "result"; data: T }
      | { type: "error"; error: string };
    if (frame.type === "error") return frame.error || "The AI request failed.";
    if (frame.type === "result") {
      result = frame.data;
      hasResult = true;
    }
    return null;
  };

  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        const err = parseLine(line);
        if (err) return { ok: false, error: err };
      }
    }
    if (buffer.trim()) {
      const err = parseLine(buffer);
      if (err) return { ok: false, error: err };
    }
  } catch {
    return { ok: false, error: "Connection interrupted.", disconnected: true };
  }

  if (hasResult) return { ok: true, data: result as T };
  return { ok: false, error: "Connection interrupted.", disconnected: true };
}

/**
 * Sends a POST JSON request (supporting both normal JSON and NDJSON keepalive streams)
 * with automatic `ai_jobs` polling recovery if iOS Safari aborts the connection mid-flight.
 */
export async function postAiJson<T, M = Record<string, unknown>>(
  url: string,
  body: Record<string, unknown>,
  options: {
    keepalive?: boolean;
    storageKey?: string;
    meta?: M;
    signal?: AbortSignal;
    onReconnecting?: () => void;
    timeoutMs?: number;
  } = {}
): Promise<T> {
  const { keepalive = false, storageKey, meta, signal, onReconnecting, timeoutMs } = options;
  const requestId = generateId("ai");
  if (storageKey) {
    savePendingAiJob(storageKey, requestId, (meta ?? {}) as M);
  }

  let response: Response | null = null;
  let shouldRecover = false;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(keepalive ? { Accept: "application/x-ndjson" } : {}),
      },
      body: JSON.stringify({ ...body, requestId }),
      signal,
    });
  } catch (err) {
    if (signal?.aborted) throw err;
    shouldRecover = true;
  }

  if (response) {
    const ct = response.headers.get("content-type") ?? "";
    if (keepalive && ct.includes("application/x-ndjson")) {
      const outcome = await readNdjsonStream<T>(response);
      if (outcome.ok) {
        if (storageKey) clearPendingAiJob(storageKey);
        return outcome.data;
      }
      if (!outcome.disconnected) {
        if (storageKey) clearPendingAiJob(storageKey);
        throw new Error(outcome.error);
      }
      shouldRecover = true;
    } else {
      const data = await response.json().catch(() => null);
      if (response.ok && data !== null) {
        if (storageKey) clearPendingAiJob(storageKey);
        return data as T;
      }
      if (data?.error || (response.status < 500 && response.status !== 408)) {
        if (storageKey) clearPendingAiJob(storageKey);
        throw new Error(data?.error || `Request failed (${response.status}).`);
      }
      shouldRecover = true;
    }
  }

  if (shouldRecover) {
    onReconnecting?.();
    try {
      const recovered = await pollAiJob<T>(requestId, { signal, timeoutMs });
      if (storageKey) clearPendingAiJob(storageKey);
      return recovered;
    } catch (err) {
      if (!signal?.aborted && storageKey) clearPendingAiJob(storageKey);
      throw err;
    }
  }

  if (storageKey) clearPendingAiJob(storageKey);
  throw new Error("Request failed. Please try again.");
}

/**
 * Sends a multipart FormData POST request with automatic `ai_jobs` polling recovery.
 */
export async function postAiForm<T, M = Record<string, unknown>>(
  url: string,
  form: FormData,
  options: {
    storageKey?: string;
    meta?: M;
    signal?: AbortSignal;
    onReconnecting?: () => void;
    timeoutMs?: number;
    notFoundMessage?: string;
  } = {}
): Promise<T> {
  const { storageKey, meta, signal, onReconnecting, timeoutMs, notFoundMessage } = options;
  const requestId = generateId("ai");
  form.set("requestId", requestId);
  if (storageKey) {
    savePendingAiJob(storageKey, requestId, (meta ?? {}) as M);
  }

  let response: Response | null = null;
  let shouldRecover = false;
  try {
    response = await fetch(url, { method: "POST", body: form, signal });
  } catch (err) {
    if (signal?.aborted) throw err;
    shouldRecover = true;
  }

  if (response) {
    const data = await response.json().catch(() => null);
    if (response.ok && data !== null) {
      if (storageKey) clearPendingAiJob(storageKey);
      return data as T;
    }
    if (data?.error || (response.status < 500 && response.status !== 408)) {
      if (storageKey) clearPendingAiJob(storageKey);
      throw new Error(data?.error || `Request failed (${response.status}).`);
    }
    shouldRecover = true;
  }

  if (shouldRecover) {
    onReconnecting?.();
    try {
      const recovered = await pollAiJob<T>(requestId, {
        signal,
        timeoutMs,
        notFoundMessage,
      });
      if (storageKey) clearPendingAiJob(storageKey);
      return recovered;
    } catch (err) {
      if (!signal?.aborted && storageKey) clearPendingAiJob(storageKey);
      throw err;
    }
  }

  if (storageKey) clearPendingAiJob(storageKey);
  throw new Error("Request failed. Please try again.");
}
