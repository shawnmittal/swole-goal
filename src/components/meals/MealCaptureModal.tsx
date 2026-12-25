"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Camera,
  HelpCircle,
  ImagePlus,
  Loader2,
  Mic,
  MicOff,
  Plus,
  RotateCcw,
  Sparkles,
  Star,
  Trash2,
  X,
} from "lucide-react";
import { useQuickCapture } from "@/components/layout/QuickCaptureContext";
import { Badge, Button, Input, Modal, Select, Textarea } from "@/components/ui/primitives";
import type { SavedMeal } from "@/db/schema";
import type { MealAnalysisResult } from "@/lib/ai";
import type { MealAnalysisResponse, MealInputMode } from "@/lib/nutrition";
import { cn, generateId, getLocalDateString } from "@/lib/utils";

export interface MealCaptureModalProps {
  open: boolean;
  onClose: () => void;
  onSaved?: () => void;
  defaultDate?: string;
}

type Tab = "photo" | "text" | "saved" | "manual";
type Confidence = MealAnalysisResult["overallConfidence"];
type EditableItem = MealAnalysisResult["items"][number] & { key: string };
type NumericField = "calories" | "proteinG" | "carbsG" | "fatG" | "fiberG" | "estimatedGrams";

interface Draft {
  title: string;
  items: EditableItem[];
  assumptions: string[];
  clarifyingQuestion: string | null;
  confidence: Confidence | null;
  sanityWarning: string | null;
  model: string | null;
  imagePath: string | null;
  inputMode: MealInputMode;
  note: string;
}

const TABS: Array<{ id: Tab; label: string }> = [
  { id: "photo", label: "Photo / Label" },
  { id: "text", label: "Text / Voice" },
  { id: "saved", label: "Saved Meals" },
  { id: "manual", label: "Manual" },
];

const MEAL_TYPES = [
  { value: "breakfast", label: "Breakfast" },
  { value: "lunch", label: "Lunch" },
  { value: "dinner", label: "Dinner" },
  { value: "snack", label: "Snack" },
  { value: "drink", label: "Drink" },
];

const NUMERIC_FIELDS: Array<{ key: NumericField; label: string }> = [
  { key: "calories", label: "Calories" },
  { key: "proteinG", label: "Protein g" },
  { key: "carbsG", label: "Carbs g" },
  { key: "fatG", label: "Fat g" },
  { key: "fiberG", label: "Fiber g" },
  { key: "estimatedGrams", label: "Weight g" },
];

const CONFIDENCE_VARIANT = { high: "emerald", medium: "amber", low: "rose" } as const;

const MAX_IMAGE_PX = 1024;

function browserToday(): string {
  return getLocalDateString(new Date(), Intl.DateTimeFormat().resolvedOptions().timeZone);
}

function mealTypeForNow(): string {
  const hour = new Date().getHours();
  if (hour >= 4 && hour < 11) return "breakfast";
  if (hour >= 11 && hour < 15) return "lunch";
  if (hour >= 17 && hour < 22) return "dinner";
  return "snack";
}

function blankItem(): EditableItem {
  return {
    key: generateId("row"),
    name: "",
    portionDescription: "",
    estimatedGrams: 0,
    calories: 0,
    proteinG: 0,
    carbsG: 0,
    fatG: 0,
    fiberG: 0,
    confidence: "high",
  };
}

function blankManualDraft(): Draft {
  return {
    title: "",
    items: [blankItem()],
    assumptions: [],
    clarifyingQuestion: null,
    confidence: null,
    sanityWarning: null,
    model: null,
    imagePath: null,
    inputMode: "text",
    note: "",
  };
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch {
    throw new Error("Couldn't reach the server. Check your connection and try again.");
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error || `Request failed (${res.status}).`);
  return data as T;
}

const jsonInit = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

const errorMessage = (err: unknown) =>
  err instanceof Error ? err.message : "Something went wrong.";

/** Downscales to max 1024px JPEG so cellular uploads stay small. */
async function compressImage(file: File): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const scale = Math.min(1, MAX_IMAGE_PX / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    ctx.fillStyle = "#fff"; // JPEG has no alpha, so transparent areas would turn black
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.85)
    );
    return blob ?? file;
  } catch {
    // The browser can't decode it; let the server try the original.
    return file;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function MealCaptureModal({
  open,
  onClose,
  onSaved,
  defaultDate,
}: MealCaptureModalProps): React.JSX.Element {
  return (
    <Modal open={open} onClose={onClose} title="Log a meal" maxWidth="max-w-2xl">
      {/* Mounted only while open, so every capture starts fresh. */}
      <CaptureContent onClose={onClose} onSaved={onSaved} defaultDate={defaultDate} />
    </Modal>
  );
}

function CaptureContent({
  onClose,
  onSaved,
  defaultDate,
}: Omit<MealCaptureModalProps, "open">) {
  const { notifyDataChanged } = useQuickCapture();
  const [tab, setTab] = useState<Tab>("photo");
  const [localDate, setLocalDate] = useState(() => defaultDate || browserToday());
  const [mealType, setMealType] = useState(mealTypeForNow);
  const [saveAsFavorite, setSaveAsFavorite] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [manualDraft, setManualDraft] = useState<Draft>(blankManualDraft);
  const [busy, setBusy] = useState<"analyze" | "refine" | "save" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [photo, setPhoto] = useState<{ file: File; url: string } | null>(null);
  const [isLabel, setIsLabel] = useState(false);
  const [photoNote, setPhotoNote] = useState("");
  const [text, setText] = useState("");
  const [usedVoice, setUsedVoice] = useState(false);

  useEffect(() => {
    if (!photo) return;
    return () => URL.revokeObjectURL(photo.url);
  }, [photo]);

  const selectPhoto = useCallback((file: File | null | undefined) => {
    setError(null);
    if (!file) return setPhoto(null);
    if (file.type && !file.type.startsWith("image/")) {
      return setError("That file isn't an image.");
    }
    setPhoto({ file, url: URL.createObjectURL(file) });
  }, []);

  const finish = () => {
    notifyDataChanged();
    onSaved?.();
    onClose();
  };

  const run = async (kind: NonNullable<typeof busy>, action: () => Promise<void>) => {
    setBusy(kind);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const analyze = (source: "photo" | "text") =>
    run("analyze", async () => {
      const inputMode: MealInputMode =
        source === "photo" ? (isLabel ? "label_photo" : "photo") : usedVoice ? "voice" : "text";
      const note = (source === "photo" ? photoNote : text).trim();
      const form = new FormData();
      form.set("inputMode", inputMode);
      if (source === "photo") {
        if (!photo) return;
        form.set("image", await compressImage(photo.file), "meal.jpg");
        form.set("contextNote", note);
      } else {
        form.set("text", note);
      }
      const result = await requestJson<MealAnalysisResponse & { imagePath: string | null }>(
        "/api/meals/analyze",
        { method: "POST", body: form }
      );
      setDraft({
        title: result.draft.mealTitle,
        items: result.draft.items.map((i) => ({ ...i, key: generateId("row") })),
        assumptions: result.draft.assumptions,
        clarifyingQuestion: result.draft.clarifyingQuestion,
        confidence: result.draft.overallConfidence,
        sanityWarning: result.sanityWarning,
        model: result.model,
        imagePath: result.imagePath,
        inputMode,
        note,
      });
    });

  const refine = async (correctionText: string): Promise<boolean> => {
    if (!draft) return false;
    let ok = false;
    await run("refine", async () => {
      const currentDraft: MealAnalysisResult = {
        mealTitle: draft.title,
        overallConfidence: draft.confidence ?? "medium",
        items: draft.items.map(({ key: _key, ...item }) => item),
        assumptions: draft.assumptions,
        clarifyingQuestion: draft.clarifyingQuestion,
      };
      const result = await requestJson<MealAnalysisResponse>(
        "/api/meals/refine",
        jsonInit("POST", { draft: currentDraft, correctionText })
      );
      setDraft({
        ...draft,
        title: result.draft.mealTitle,
        items: result.draft.items.map((i) => ({ ...i, key: generateId("row") })),
        assumptions: result.draft.assumptions,
        clarifyingQuestion: result.draft.clarifyingQuestion,
        confidence: result.draft.overallConfidence,
        sanityWarning: result.sanityWarning,
      });
      ok = true;
    });
    return ok;
  };

  const save = (source: Draft) =>
    run("save", async () => {
      const items = source.items.map(({ key: _key, ...item }) => item);
      if (!items.length) throw new Error("Add at least one item.");
      if (items.some((i) => !i.name.trim())) throw new Error("Every item needs a name.");
      await requestJson(
        "/api/meals",
        jsonInit("POST", {
          localDate,
          mealType,
          title: source.title.trim() || items.map((i) => i.name.trim()).join(", ").slice(0, 200),
          inputMode: source.inputMode,
          imagePath: source.imagePath,
          userContextNote: source.note || null,
          items,
          aiConfidence: source.confidence,
          assumptions: source.model ? source.assumptions : null,
          aiModelUsed: source.model,
          saveAsFavorite,
        })
      );
      finish();
    });

  const errorBanner = error && (
    <div
      role="alert"
      className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-sm text-rose-200"
    >
      {error}
    </div>
  );

  const editorProps = {
    mealType,
    onMealTypeChange: setMealType,
    localDate,
    onLocalDateChange: setLocalDate,
    saveAsFavorite,
    onSaveAsFavoriteChange: setSaveAsFavorite,
    busy: busy !== null,
    saving: busy === "save",
  };

  if (draft) {
    return (
      <div className="space-y-4">
        <div className="flex items-start gap-3">
          {photo && draft.imagePath && (
            <img
              src={photo.url}
              alt="Your meal"
              className="h-20 w-20 shrink-0 rounded-xl object-cover border border-zinc-800"
            />
          )}
          <div className="min-w-0 flex-1 space-y-2">
            {draft.confidence && (
              <Badge variant={CONFIDENCE_VARIANT[draft.confidence]}>
                <span className="capitalize">{draft.confidence}</span> confidence
              </Badge>
            )}
            <p className="text-xs text-zinc-400">
              AI estimate. Check the items and adjust anything that looks off.
            </p>
          </div>
          <Button
            variant="ghost"
            size="sm"
            disabled={busy !== null}
            onClick={() => {
              setDraft(null);
              setError(null);
            }}
          >
            <RotateCcw className="w-3.5 h-3.5" /> Redo
          </Button>
        </div>

        <RefineBox
          question={draft.clarifyingQuestion}
          busy={busy !== null}
          refining={busy === "refine"}
          canRefine={draft.items.length > 0}
          onRefine={refine}
        />

        <DraftEditor
          {...editorProps}
          draft={draft}
          onChange={setDraft}
          onSave={() => save(draft)}
          errorBanner={errorBanner}
        />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div
        role="tablist"
        className="grid grid-cols-2 sm:grid-cols-4 gap-1 rounded-xl border border-zinc-800 bg-zinc-900/70 p-1"
      >
        {TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            disabled={busy !== null}
            onClick={() => {
              setTab(t.id);
              setError(null);
            }}
            className={cn(
              "h-9 rounded-lg text-xs font-medium transition cursor-pointer disabled:opacity-60",
              tab === t.id ? "bg-zinc-700 text-zinc-50" : "text-zinc-400 hover:text-zinc-100"
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === "photo" && (
        <PhotoTab
          photoUrl={photo?.url ?? null}
          onSelect={selectPhoto}
          isLabel={isLabel}
          onIsLabelChange={setIsLabel}
          note={photoNote}
          onNoteChange={setPhotoNote}
          analyzing={busy === "analyze"}
          onAnalyze={() => analyze("photo")}
          errorBanner={errorBanner}
        />
      )}
      {tab === "text" && (
        <TextTab
          text={text}
          onTextChange={(value) => {
            setText(value);
            if (!value) setUsedVoice(false);
          }}
          onVoiceUsed={() => setUsedVoice(true)}
          analyzing={busy === "analyze"}
          onAnalyze={() => analyze("text")}
          errorBanner={errorBanner}
        />
      )}
      {tab === "saved" && (
        <SavedMealsTab
          localDate={localDate}
          onLocalDateChange={setLocalDate}
          onLogged={finish}
        />
      )}
      {tab === "manual" && (
        <DraftEditor
          {...editorProps}
          draft={manualDraft}
          onChange={setManualDraft}
          onSave={() => save(manualDraft)}
          errorBanner={errorBanner}
        />
      )}
    </div>
  );
}

function AnalyzeButton({
  analyzing,
  disabled,
  onClick,
}: {
  analyzing: boolean;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <Button size="lg" className="w-full" disabled={disabled || analyzing} onClick={onClick}>
      {analyzing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
      {analyzing ? "Analyzing…" : "Analyze with AI"}
    </Button>
  );
}

function PhotoTab({
  photoUrl,
  onSelect,
  isLabel,
  onIsLabelChange,
  note,
  onNoteChange,
  analyzing,
  onAnalyze,
  errorBanner,
}: {
  photoUrl: string | null;
  onSelect: (file: File | null | undefined) => void;
  isLabel: boolean;
  onIsLabelChange: (value: boolean) => void;
  note: string;
  onNoteChange: (value: string) => void;
  analyzing: boolean;
  onAnalyze: () => void;
  errorBanner: React.ReactNode;
}) {
  const cameraRef = useRef<HTMLInputElement>(null);
  const libraryRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    if (analyzing) return;
    const onPaste = (e: ClipboardEvent) => {
      const file = Array.from(e.clipboardData?.files ?? []).find((f) =>
        f.type.startsWith("image/")
      );
      if (file) onSelect(file);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [analyzing, onSelect]);

  const onFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) onSelect(file);
    e.target.value = ""; // allow re-selecting the same file
  };

  return (
    <div className="space-y-4">
      <input
        ref={cameraRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={onFileChange}
      />
      <input
        ref={libraryRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={onFileChange}
      />

      <div className="flex gap-2">
        {[
          { value: false, label: "Meal photo" },
          { value: true, label: "Nutrition label" },
        ].map((o) => (
          <button
            key={o.label}
            aria-pressed={isLabel === o.value}
            disabled={analyzing}
            onClick={() => onIsLabelChange(o.value)}
            className={cn(
              "h-8 rounded-full border px-3 text-xs font-medium transition cursor-pointer",
              isLabel === o.value
                ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-300"
                : "border-zinc-800 text-zinc-400 hover:text-zinc-200"
            )}
          >
            {o.label}
          </button>
        ))}
      </div>

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          if (!analyzing && e.dataTransfer.files[0]) onSelect(e.dataTransfer.files[0]);
        }}
        className={cn(
          "rounded-2xl border border-dashed transition",
          dragging ? "border-emerald-500 bg-emerald-500/10" : "border-zinc-700 bg-zinc-900/50"
        )}
      >
        {photoUrl ? (
          <div className="relative">
            <img
              src={photoUrl}
              alt="Selected meal"
              className="max-h-72 w-full rounded-2xl object-contain"
            />
            {!analyzing && (
              <button
                onClick={() => onSelect(null)}
                aria-label="Remove photo"
                className="absolute right-2 top-2 rounded-full bg-zinc-950/80 p-2 text-zinc-200 hover:bg-zinc-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        ) : (
          <div className="flex flex-col items-center gap-3 px-4 py-8 text-center">
            <div className="flex w-full max-w-sm flex-col gap-2 sm:flex-row">
              <Button size="lg" className="flex-1" onClick={() => cameraRef.current?.click()}>
                <Camera className="w-5 h-5" /> Take photo
              </Button>
              <Button
                size="lg"
                variant="secondary"
                className="flex-1"
                onClick={() => libraryRef.current?.click()}
              >
                <ImagePlus className="w-5 h-5" /> Choose image
              </Button>
            </div>
            <p className="hidden text-xs text-zinc-500 sm:block">
              You can also drop or paste an image here.
            </p>
          </div>
        )}
      </div>

      <Input
        value={note}
        onChange={(e) => onNoteChange(e.target.value)}
        disabled={analyzing}
        maxLength={2000}
        aria-label="Context note"
        placeholder={
          isLabel ? "Optional: e.g. ate 1.5 servings" : "Optional: e.g. cooked in 1 tbsp olive oil"
        }
      />
      {errorBanner}
      <AnalyzeButton analyzing={analyzing} disabled={!photoUrl} onClick={onAnalyze} />
    </div>
  );
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult:
    | ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void)
    | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  start: () => void;
  abort: () => void;
  stop: () => void;
}

function createSpeechRecognition(): SpeechRecognitionLike | null {
  const w = window as unknown as Record<string, (new () => SpeechRecognitionLike) | undefined>;
  const Recognition = w.SpeechRecognition ?? w.webkitSpeechRecognition;
  return Recognition ? new Recognition() : null;
}

function TextTab({
  text,
  onTextChange,
  onVoiceUsed,
  analyzing,
  onAnalyze,
  errorBanner,
}: {
  text: string;
  onTextChange: (value: string) => void;
  onVoiceUsed: () => void;
  analyzing: boolean;
  onAnalyze: () => void;
  errorBanner: React.ReactNode;
}) {
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const [listening, setListening] = useState(false);
  const [voiceMessage, setVoiceMessage] = useState<string | null>(null);

  useEffect(
    () => () => {
      const recognition = recognitionRef.current;
      if (!recognition) return;
      recognition.onresult = null;
      recognition.onend = null;
      recognition.onerror = null;
      recognition.abort();
    },
    []
  );

  const toggleVoice = () => {
    if (listening) return recognitionRef.current?.stop();
    const recognition = createSpeechRecognition();
    if (!recognition) {
      return setVoiceMessage(
        "Voice input isn't available in this browser. Use the mic on your keyboard instead."
      );
    }
    const prefix = text.trim() ? `${text.trim()} ` : "";
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = navigator.language || "en-US";
    recognition.onresult = (e) => {
      onTextChange(prefix + Array.from(e.results, (r) => r[0].transcript).join(""));
      onVoiceUsed();
    };
    recognition.onerror = (e) => {
      if (e.error === "no-speech" || e.error === "aborted") return;
      setVoiceMessage("Voice input stopped. Try the mic on your keyboard instead.");
    };
    recognition.onend = () => setListening(false);
    recognitionRef.current = recognition;
    setVoiceMessage(null);
    try {
      recognition.start();
      setListening(true);
    } catch {
      setVoiceMessage("Couldn't start voice input. Try the mic on your keyboard instead.");
    }
  };

  return (
    <div className="space-y-4">
      <Textarea
        rows={5}
        value={text}
        onChange={(e) => onTextChange(e.target.value)}
        disabled={analyzing}
        readOnly={listening}
        maxLength={5000}
        aria-label="Meal description"
        placeholder="e.g. Two eggs scrambled in butter, two slices of sourdough, and a latte with whole milk"
      />
      <div className="flex items-center gap-3">
        <Button
          variant={listening ? "danger" : "secondary"}
          size="sm"
          onClick={toggleVoice}
          disabled={analyzing}
        >
          {listening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
          {listening ? "Stop" : "Speak"}
        </Button>
        <span className="text-xs text-zinc-400" aria-live="polite">
          {voiceMessage ?? (listening ? "Listening…" : "")}
        </span>
      </div>
      {errorBanner}
      <AnalyzeButton
        analyzing={analyzing}
        disabled={!text.trim() || listening}
        onClick={onAnalyze}
      />
    </div>
  );
}

function SavedMealsTab({
  localDate,
  onLocalDateChange,
  onLogged,
}: {
  localDate: string;
  onLocalDateChange: (value: string) => void;
  onLogged: () => void;
}) {
  const [meals, setMeals] = useState<SavedMeal[] | null>(null);
  const [mealType, setMealType] = useState("");
  const [query, setQuery] = useState("");
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    requestJson<{ savedMeals: SavedMeal[] }>("/api/saved-meals")
      .then((d) => active && setMeals(d.savedMeals))
      .catch((err) => active && setError(errorMessage(err)));
    return () => {
      active = false;
    };
  }, []);

  const act = async (id: string, action: () => Promise<void>) => {
    setPendingId(id);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPendingId(null);
    }
  };

  const log = (id: string) =>
    act(id, async () => {
      await requestJson(
        `/api/saved-meals/${id}`,
        jsonInit("POST", { localDate, mealType: mealType || undefined })
      );
      onLogged();
    });

  const remove = (id: string) =>
    act(id, async () => {
      await requestJson(`/api/saved-meals/${id}`, { method: "DELETE" });
      setMeals((prev) => prev?.filter((m) => m.id !== id) ?? null);
      setConfirmDeleteId(null);
    });

  const visible = meals?.filter((m) => m.name.toLowerCase().includes(query.trim().toLowerCase()));

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3">
        <Select
          value={mealType}
          onChange={(e) => setMealType(e.target.value)}
          aria-label="Log as meal type"
        >
          <option value="">Usual meal type</option>
          {MEAL_TYPES.map((t) => (
            <option key={t.value} value={t.value}>
              {t.label}
            </option>
          ))}
        </Select>
        <Input
          type="date"
          value={localDate}
          onChange={(e) => e.target.value && onLocalDateChange(e.target.value)}
          aria-label="Date"
        />
      </div>

      {meals && meals.length > 6 && (
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search saved meals"
          aria-label="Search saved meals"
        />
      )}
      {error && (
        <p role="alert" className="text-sm text-rose-300">
          {error}
        </p>
      )}
      {!meals && !error && (
        <div className="flex justify-center py-10 text-zinc-500">
          <Loader2 className="w-5 h-5 animate-spin" />
        </div>
      )}
      {meals?.length === 0 && (
        <p className="py-10 text-center text-sm text-zinc-400">
          No saved meals yet. Check “Save to My Meals” when you log one and it will show up here.
        </p>
      )}
      {meals && meals.length > 0 && visible?.length === 0 && (
        <p className="py-6 text-center text-sm text-zinc-400">No matches.</p>
      )}

      <ul className="space-y-2">
        {visible?.map((m) => (
          <li
            key={m.id}
            className="flex items-center gap-2 rounded-xl border border-zinc-800 bg-zinc-900/60 p-3"
          >
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium text-zinc-100">{m.name}</div>
              <div className="text-xs text-zinc-400 tabular-nums">
                {m.totalCalories} kcal · {Math.round(m.totalProteinG)}P{" "}
                {Math.round(m.totalCarbsG)}C {Math.round(m.totalFatG)}F
                {m.useCount > 0 && ` · used ${m.useCount}×`}
              </div>
            </div>
            {confirmDeleteId === m.id ? (
              <>
                <Button variant="ghost" size="sm" onClick={() => setConfirmDeleteId(null)}>
                  Keep
                </Button>
                <Button
                  variant="danger"
                  size="sm"
                  disabled={pendingId !== null}
                  onClick={() => remove(m.id)}
                >
                  Delete
                </Button>
              </>
            ) : (
              <>
                <button
                  onClick={() => setConfirmDeleteId(m.id)}
                  aria-label={`Delete ${m.name}`}
                  className="rounded-lg p-2 text-zinc-500 hover:bg-zinc-800 hover:text-rose-300 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
                <Button size="sm" disabled={pendingId !== null} onClick={() => log(m.id)}>
                  {pendingId === m.id ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Plus className="w-3.5 h-3.5" />
                  )}
                  Log
                </Button>
              </>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

function RefineBox({
  question,
  busy,
  refining,
  canRefine,
  onRefine,
}: {
  question: string | null;
  busy: boolean;
  refining: boolean;
  canRefine: boolean;
  onRefine: (text: string) => Promise<boolean>;
}) {
  const [text, setText] = useState("");
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !text.trim()) return;
    if (await onRefine(text.trim())) setText("");
  };
  return (
    <div className="space-y-2">
      {question && (
        <div className="flex gap-2.5 rounded-xl border border-sky-500/30 bg-sky-500/10 px-3.5 py-2.5 text-sm text-sky-200">
          <HelpCircle className="mt-0.5 w-4 h-4 shrink-0 text-sky-300" />
          <span>{question}</span>
        </div>
      )}
      <form onSubmit={submit} className="flex gap-2">
        <Input
          value={text}
          onChange={(e) => setText(e.target.value)}
          disabled={busy}
          maxLength={2000}
          aria-label="Describe a correction"
          placeholder={
            question ? "Answer, or describe a fix" : "e.g. half the rice, used chicken thigh"
          }
        />
        <Button type="submit" variant="secondary" disabled={busy || !canRefine || !text.trim()}>
          {refining ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <Sparkles className="w-4 h-4 text-emerald-400" />
          )}
          {refining ? "Updating" : "Refine"}
        </Button>
      </form>
    </div>
  );
}

/** Decimal input that keeps partial text like "1." while exposing a number. */
function NumberField({
  value,
  onChange,
  ...props
}: { value: number; onChange: (value: number) => void } & Omit<
  React.InputHTMLAttributes<HTMLInputElement>,
  "value" | "onChange"
>) {
  const [text, setText] = useState(value ? String(value) : "");
  const shown = (Number(text) || 0) === value ? text : String(value);
  return (
    <Input
      {...props}
      type="text"
      inputMode="decimal"
      placeholder="0"
      value={shown}
      onFocus={(e) => e.target.select()}
      onChange={(e) => {
        const next = e.target.value.replace(",", ".");
        if (!/^\d{0,5}(\.\d*)?$/.test(next)) return;
        setText(next);
        onChange(Number(next) || 0);
      }}
      className={cn("h-9 px-2 text-center tabular-nums", props.className)}
    />
  );
}

function DraftEditor({
  draft,
  onChange,
  onSave,
  mealType,
  onMealTypeChange,
  localDate,
  onLocalDateChange,
  saveAsFavorite,
  onSaveAsFavoriteChange,
  busy,
  saving,
  errorBanner,
}: {
  draft: Draft;
  onChange: (draft: Draft) => void;
  onSave: () => void;
  mealType: string;
  onMealTypeChange: (value: string) => void;
  localDate: string;
  onLocalDateChange: (value: string) => void;
  saveAsFavorite: boolean;
  onSaveAsFavoriteChange: (value: boolean) => void;
  busy: boolean;
  saving: boolean;
  errorBanner: React.ReactNode;
}) {
  // The server's sanity warning describes the untouched numbers, so edits clear it.
  const setItems = (items: EditableItem[]) => onChange({ ...draft, items, sanityWarning: null });
  const updateItem = (key: string, patch: Partial<EditableItem>) =>
    setItems(draft.items.map((i) => (i.key === key ? { ...i, ...patch } : i)));
  const total = (field: NumericField) =>
    Math.round(draft.items.reduce((sum, i) => sum + i[field], 0));

  return (
    <fieldset disabled={busy} className="min-w-0 space-y-4">
      <Input
        value={draft.title}
        onChange={(e) => onChange({ ...draft, title: e.target.value })}
        placeholder="Meal name"
        aria-label="Meal name"
        maxLength={200}
        className="font-medium"
      />

      <div className="grid grid-cols-4 gap-2 rounded-xl border border-zinc-800 bg-zinc-900/60 p-3 text-center">
        {[
          { label: "kcal", value: total("calories"), color: "text-zinc-50" },
          { label: "Protein", value: `${total("proteinG")}g`, color: "text-emerald-400" },
          { label: "Carbs", value: `${total("carbsG")}g`, color: "text-sky-400" },
          { label: "Fat", value: `${total("fatG")}g`, color: "text-amber-400" },
        ].map((s) => (
          <div key={s.label}>
            <div className={cn("text-lg font-bold tabular-nums", s.color)}>{s.value}</div>
            <div className="text-[11px] text-zinc-400">{s.label}</div>
          </div>
        ))}
      </div>

      {draft.sanityWarning && (
        <div className="flex gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
          <AlertTriangle className="mt-0.5 w-4 h-4 shrink-0 text-amber-300" />
          <span>{draft.sanityWarning}</span>
        </div>
      )}

      <div className="space-y-3">
        {draft.items.map((item, index) => (
          <div
            key={item.key}
            className="space-y-2 rounded-xl border border-zinc-800 bg-zinc-900/40 p-3"
          >
            <div className="flex items-center gap-2">
              <Input
                value={item.name}
                onChange={(e) => updateItem(item.key, { name: e.target.value })}
                placeholder="Food name"
                aria-label={`Item ${index + 1} name`}
                maxLength={200}
                className="h-9"
              />
              {draft.model && item.confidence !== "high" && (
                <Badge variant={CONFIDENCE_VARIANT[item.confidence]} className="shrink-0">
                  {item.confidence}
                </Badge>
              )}
              <button
                type="button"
                onClick={() => setItems(draft.items.filter((i) => i.key !== item.key))}
                aria-label={`Remove ${item.name || `item ${index + 1}`}`}
                className="shrink-0 rounded-lg p-2 text-zinc-500 hover:bg-zinc-800 hover:text-rose-300 cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
            <Input
              value={item.portionDescription}
              onChange={(e) => updateItem(item.key, { portionDescription: e.target.value })}
              placeholder="Portion, e.g. 1 cup"
              aria-label={`Item ${index + 1} portion`}
              maxLength={300}
              className="h-9 text-xs"
            />
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
              {NUMERIC_FIELDS.map((f) => (
                <label key={f.key} className="text-[11px] text-zinc-400">
                  {f.label}
                  <NumberField
                    value={item[f.key]}
                    onChange={(v) => updateItem(item.key, { [f.key]: v })}
                    className="mt-1"
                  />
                </label>
              ))}
            </div>
          </div>
        ))}
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setItems([...draft.items, blankItem()])}
        >
          <Plus className="w-3.5 h-3.5" /> Add item
        </Button>
      </div>

      {draft.assumptions.length > 0 && (
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 px-3.5 py-3">
          <div className="mb-1.5 text-xs font-semibold text-zinc-300">Assumptions</div>
          <ul className="list-disc space-y-1 pl-4 text-xs text-zinc-400">
            {draft.assumptions.map((a, i) => (
              <li key={i}>{a}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3">
        <Select
          value={mealType}
          onChange={(e) => onMealTypeChange(e.target.value)}
          aria-label="Meal type"
        >
          {MEAL_TYPES.map((t) => (
            <option key={t.value} value={t.value}>
              {t.label}
            </option>
          ))}
        </Select>
        <Input
          type="date"
          value={localDate}
          onChange={(e) => e.target.value && onLocalDateChange(e.target.value)}
          aria-label="Date"
        />
      </div>

      <label className="flex cursor-pointer items-center gap-2.5 text-sm text-zinc-300">
        <input
          type="checkbox"
          checked={saveAsFavorite}
          onChange={(e) => onSaveAsFavoriteChange(e.target.checked)}
          className="h-4 w-4 accent-emerald-500"
        />
        <Star className="w-4 h-4 text-amber-400" />
        Save to My Meals for 1-tap logging
      </label>

      {errorBanner}
      <Button
        type="button"
        size="lg"
        className="w-full"
        disabled={busy || draft.items.length === 0}
        onClick={onSave}
      >
        {saving && <Loader2 className="w-4 h-4 animate-spin" />}
        {saving ? "Logging…" : "Confirm & Log Meal"}
      </Button>
    </fieldset>
  );
}
