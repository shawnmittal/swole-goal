"use client";

import React, { createContext, useContext, useState, useCallback, useEffect } from "react";

export type QuickCaptureMode = "menu" | "meal" | "scale" | "water" | null;

interface QuickCaptureContextValue {
  mode: QuickCaptureMode;
  captureDate: string | null;
  openCapture: (mode?: QuickCaptureMode, defaultDate?: string | null) => void;
  closeCapture: () => void;
  notifyDataChanged: () => void;
  dataVersion: number;
}

const QuickCaptureContext = createContext<QuickCaptureContextValue>({
  mode: null,
  captureDate: null,
  openCapture: () => {},
  closeCapture: () => {},
  notifyDataChanged: () => {},
  dataVersion: 0,
});

export function QuickCaptureProvider({ children }: { children: React.ReactNode }) {
  const [mode, setMode] = useState<QuickCaptureMode>(null);
  const [captureDate, setCaptureDate] = useState<string | null>(null);
  const [dataVersion, setDataVersion] = useState(0);

  const openCapture = useCallback(
    (nextMode: QuickCaptureMode = "menu", defaultDate?: string | null) => {
      setCaptureDate(defaultDate ?? null);
      setMode(nextMode);
    },
    []
  );

  const closeCapture = useCallback(() => {
    setMode(null);
    setCaptureDate(null);
  }, []);

  const notifyDataChanged = useCallback(() => {
    setDataVersion((v) => v + 1);
  }, []);

  // Desktop Cmd+K / Ctrl+K shortcut for quick capture
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCaptureDate(null);
        setMode((curr) => (curr ? null : "menu"));
      } else if (e.key === "Escape") {
        setMode(null);
        setCaptureDate(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <QuickCaptureContext.Provider
      value={{ mode, captureDate, openCapture, closeCapture, notifyDataChanged, dataVersion }}
    >
      {children}
    </QuickCaptureContext.Provider>
  );
}

export function useQuickCapture() {
  return useContext(QuickCaptureContext);
}
