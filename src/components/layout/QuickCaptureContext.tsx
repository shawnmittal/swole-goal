"use client";

import React, { createContext, useContext, useState, useCallback, useEffect } from "react";

export type QuickCaptureMode = "menu" | "meal" | "scale" | "drink" | null;

interface QuickCaptureContextValue {
  mode: QuickCaptureMode;
  openCapture: (mode?: QuickCaptureMode) => void;
  closeCapture: () => void;
  notifyDataChanged: () => void;
  dataVersion: number;
}

const QuickCaptureContext = createContext<QuickCaptureContextValue>({
  mode: null,
  openCapture: () => {},
  closeCapture: () => {},
  notifyDataChanged: () => {},
  dataVersion: 0,
});

export function QuickCaptureProvider({ children }: { children: React.ReactNode }) {
  const [mode, setMode] = useState<QuickCaptureMode>(null);
  const [dataVersion, setDataVersion] = useState(0);

  const openCapture = useCallback((nextMode: QuickCaptureMode = "menu") => {
    setMode(nextMode);
  }, []);

  const closeCapture = useCallback(() => {
    setMode(null);
  }, []);

  const notifyDataChanged = useCallback(() => {
    setDataVersion((v) => v + 1);
  }, []);

  // Desktop Cmd+K / Ctrl+K shortcut for quick capture
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setMode((curr) => (curr ? null : "menu"));
      } else if (e.key === "Escape") {
        setMode(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <QuickCaptureContext.Provider
      value={{ mode, openCapture, closeCapture, notifyDataChanged, dataVersion }}
    >
      {children}
    </QuickCaptureContext.Provider>
  );
}

export function useQuickCapture() {
  return useContext(QuickCaptureContext);
}
