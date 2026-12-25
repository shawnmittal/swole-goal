"use client";

import React, { useEffect } from "react";
import { useQuickCapture } from "./QuickCaptureContext";
import { MealCaptureModal } from "@/components/meals/MealCaptureModal";
import { ScaleCaptureModal } from "@/components/progress/ScaleCaptureModal";
import { startOfflineSync } from "@/lib/offline-queue";

export function GlobalCaptureModals() {
  const { mode, captureDate, closeCapture } = useQuickCapture();

  useEffect(() => {
    return startOfflineSync();
  }, []);

  return (
    <>
      <MealCaptureModal
        open={mode === "meal"}
        onClose={closeCapture}
        defaultDate={captureDate ?? undefined}
      />
      <ScaleCaptureModal open={mode === "scale"} onClose={closeCapture} />
    </>
  );
}
