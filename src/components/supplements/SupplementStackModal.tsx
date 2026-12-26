"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Archive, Check, Loader2, Pill, Plus, RotateCcw, Trash2 } from "lucide-react";
import { useQuickCapture } from "@/components/layout/QuickCaptureContext";
import { Button, Input, Modal, Select } from "@/components/ui/primitives";
import type { Supplement } from "@/db/schema";
import {
  SUPPLEMENT_PRESETS,
  SUPPLEMENT_TIMINGS,
  TIMING_LABELS,
  type SupplementTiming,
} from "@/lib/supplements-shared";
import { cn } from "@/lib/utils";

export function SupplementStackModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { notifyDataChanged } = useQuickCapture();
  const [stack, setStack] = useState<Supplement[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState("");
  const [dosage, setDosage] = useState("");
  const [timing, setTiming] = useState<SupplementTiming>("morning");
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/supplements", { cache: "no-store" });
      if (!res.ok) throw new Error("Couldn't load your supplement stack.");
      const body = await res.json();
      setStack(body.stack ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't load your supplement stack.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setName("");
    setDosage("");
    setTiming("morning");
    load();
  }, [open, load]);

  const activeItems = stack.filter((s) => s.active);
  const archivedItems = stack.filter((s) => !s.active);
  const activeNames = new Set(activeItems.map((s) => s.name.trim().toLowerCase()));
  const availablePresets = SUPPLEMENT_PRESETS.filter(
    (p) => !activeNames.has(p.name.toLowerCase())
  );

  const addSupplement = async (item: {
    name: string;
    dosage?: string | null;
    timing: SupplementTiming;
  }) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/supplements", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(item),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) throw new Error(body?.error || "Couldn't add supplement.");
      setStack(body.stack ?? []);
      notifyDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't add supplement.");
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError("Enter a supplement name.");
      return;
    }
    await addSupplement({
      name: name.trim(),
      dosage: dosage.trim() || null,
      timing,
    });
    setName("");
    setDosage("");
  };

  const toggleArchive = async (item: Supplement, active: boolean) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/supplements/${encodeURIComponent(item.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ active }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) throw new Error(body?.error || "Couldn't update supplement.");
      setStack(body.stack ?? []);
      notifyDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't update supplement.");
    } finally {
      setBusy(false);
    }
  };

  const removeSupplement = async (item: Supplement) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/supplements/${encodeURIComponent(item.id)}`, {
        method: "DELETE",
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) throw new Error(body?.error || "Couldn't delete supplement.");
      setStack(body.stack ?? []);
      notifyDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't delete supplement.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Manage Supplement Stack" maxWidth="max-w-lg">
      <div className="space-y-5">
        {loading && stack.length === 0 ? (
          <div className="flex h-32 items-center justify-center text-zinc-500">
            <Loader2 className="h-5 w-5 animate-spin" />
          </div>
        ) : (
          <>
            {availablePresets.length > 0 && (
              <div>
                <div className="mb-2 text-xs font-medium text-zinc-400">Quick add presets</div>
                <div className="flex flex-wrap gap-1.5">
                  {availablePresets.map((p) => (
                    <button
                      key={p.name}
                      type="button"
                      disabled={busy}
                      onClick={() => addSupplement(p)}
                      className="inline-flex items-center gap-1.5 rounded-full border border-zinc-800 bg-zinc-900/70 px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-emerald-500/50 hover:bg-emerald-500/10 hover:text-emerald-300 disabled:opacity-50 cursor-pointer"
                    >
                      <Plus className="h-3 w-3" />
                      {p.name}
                      <span className="text-zinc-500">{p.dosage}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-3 border-t border-zinc-800 pt-4">
              <div className="text-xs font-medium text-zinc-400">Add custom supplement</div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                <Input
                  placeholder="Name (e.g. Creatine, Zinc)"
                  maxLength={80}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="sm:col-span-6"
                />
                <Input
                  placeholder="Dose (e.g. 5g)"
                  maxLength={40}
                  value={dosage}
                  onChange={(e) => setDosage(e.target.value)}
                  className="sm:col-span-3"
                />
                <Select
                  value={timing}
                  onChange={(e) => setTiming(e.target.value as SupplementTiming)}
                  className="sm:col-span-3"
                  aria-label="Timing"
                >
                  {SUPPLEMENT_TIMINGS.map((t) => (
                    <option key={t} value={t}>
                      {TIMING_LABELS[t]}
                    </option>
                  ))}
                </Select>
              </div>
              <Button type="submit" size="sm" disabled={busy || !name.trim()}>
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                Add to stack
              </Button>
            </form>

            {error && (
              <p role="alert" className="text-xs text-rose-400">
                {error}
              </p>
            )}

            <div className="border-t border-zinc-800 pt-4">
              <div className="mb-2 flex items-center justify-between text-xs text-zinc-400">
                <span className="font-medium">Active daily stack ({activeItems.length})</span>
              </div>
              {activeItems.length === 0 ? (
                <p className="rounded-xl border border-dashed border-zinc-800 px-4 py-5 text-center text-xs text-zinc-500">
                  No supplements yet. Tap a preset above or add your own.
                </p>
              ) : (
                <ul className="space-y-1.5">
                  {activeItems.map((item) => (
                    <li
                      key={item.id}
                      className="flex items-center justify-between gap-2 rounded-xl border border-zinc-800/80 bg-zinc-900/50 px-3 py-2 text-sm"
                    >
                      <div className="min-w-0 flex items-center gap-2">
                        <Pill className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                        <span className="truncate font-medium text-zinc-100">{item.name}</span>
                        {item.dosage && (
                          <span className="shrink-0 text-xs text-zinc-400">{item.dosage}</span>
                        )}
                        <span className="shrink-0 rounded-full bg-zinc-800 px-2 py-0.5 text-[10px] text-zinc-400">
                          {TIMING_LABELS[(item.timing as SupplementTiming) ?? "anytime"] ?? "Anytime"}
                        </span>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => toggleArchive(item, false)}
                          title="Pause / archive (keeps history)"
                          aria-label={`Archive ${item.name}`}
                          className="rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200 disabled:opacity-50 cursor-pointer"
                        >
                          <Archive className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => removeSupplement(item)}
                          title="Delete permanently"
                          aria-label={`Delete ${item.name}`}
                          className="rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-800 hover:text-rose-400 disabled:opacity-50 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {archivedItems.length > 0 && (
              <div className="border-t border-zinc-800 pt-4">
                <div className="mb-2 text-xs font-medium text-zinc-500">
                  Paused / archived ({archivedItems.length})
                </div>
                <ul className="space-y-1.5">
                  {archivedItems.map((item) => (
                    <li
                      key={item.id}
                      className={cn(
                        "flex items-center justify-between gap-2 rounded-xl border border-zinc-800/60 bg-zinc-950/40 px-3 py-2 text-sm text-zinc-400"
                      )}
                    >
                      <div className="min-w-0 truncate">
                        <span>{item.name}</span>
                        {item.dosage && <span className="ml-2 text-xs text-zinc-500">{item.dosage}</span>}
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => toggleArchive(item, true)}
                          className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-emerald-400 hover:bg-zinc-800 disabled:opacity-50 cursor-pointer"
                        >
                          <RotateCcw className="h-3 w-3" />
                          Restore
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => removeSupplement(item)}
                          aria-label={`Delete ${item.name}`}
                          className="rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-800 hover:text-rose-400 disabled:opacity-50 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="flex justify-end pt-1">
              <Button variant="secondary" size="sm" onClick={onClose}>
                <Check className="h-3.5 w-3.5" />
                Done
              </Button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
