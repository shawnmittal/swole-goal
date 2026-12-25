"use client";

import React, { useEffect } from "react";
import { useQuickCapture } from "./QuickCaptureContext";
import { MealCaptureModal } from "@/components/meals/MealCaptureModal";
import { ScaleCaptureModal } from "@/components/progress/ScaleCaptureModal";
import { DrinkLogModal } from "@/components/sobriety/DrinkLogModal";
import { startOfflineSync } from "@/lib/offline-queue";

export function GlobalCaptureModals() {
  const { mode, closeCapture } = useQuickCapture();

  useEffect(() => {
    return startOfflineSync();
  }, []);

  return (
    <>
      <MealCaptureModal open={mode === "meal"} onClose={closeCapture} />
      <ScaleCaptureModal open={mode === "scale"} onClose={closeCapture} />
      <DrinkLogModal open={mode === "drink"} onClose={closeCapture} />
    </>
  );
}
