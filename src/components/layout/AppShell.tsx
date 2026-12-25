"use client";

import React, { useEffect } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Home,
  Dumbbell,
  TrendingUp,
  Sparkles,
  Plus,
  Settings,
  PiggyBank,
  ClipboardList,
  Camera,
  Scale,
  WineOff,
  Command,
  Sun,
  Moon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { QuickCaptureProvider, useQuickCapture } from "./QuickCaptureContext";
import { ThemeProvider, useTheme } from "./ThemeContext";

const DESKTOP_NAV = [
  { href: "/", label: "Today", icon: Home },
  { href: "/lift", label: "Lift", icon: Dumbbell },
  { href: "/plans", label: "AI Plans", icon: ClipboardList },
  { href: "/progress", label: "Progress & Scale", icon: TrendingUp },
  { href: "/sobriety", label: "Sobriety Savings", icon: PiggyBank },
  { href: "/coach", label: "AI Coach", icon: Sparkles },
  { href: "/settings", label: "Settings", icon: Settings },
];

const MOBILE_TABS_LEFT = [
  { href: "/", label: "Today", icon: Home },
  { href: "/lift", label: "Lift", icon: Dumbbell },
];

const MOBILE_TABS_RIGHT = [
  { href: "/progress", label: "Progress", icon: TrendingUp },
  { href: "/coach", label: "Coach", icon: Sparkles },
];

function ShellInner({
  children,
  captureOverlay,
}: {
  children: React.ReactNode;
  captureOverlay?: React.ReactNode;
}) {
  const pathname = usePathname();
  const { mode, openCapture, closeCapture } = useQuickCapture();
  const { resolvedTheme, toggleTheme } = useTheme();

  useEffect(() => {
    if (process.env.NODE_ENV === "production" && "serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }
  }, []);

  const isActive = (href: string) =>
    href === "/" ? pathname === "/" : pathname.startsWith(href);

  return (
    <div className="min-h-dvh bg-zinc-950 text-zinc-100 flex">
      {/* Desktop Left Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:fixed lg:inset-y-0 border-r border-zinc-800/80 bg-zinc-950/95 z-30">
        <div className="flex items-center gap-3 px-5 h-16 border-b border-zinc-800/70">
          <img src="/icon.svg" alt="Swole Goal" className="w-8 h-8 rounded-lg" />
          <div>
            <div className="font-bold tracking-tight text-zinc-100 leading-none">
              Swole Goal
            </div>
            <div className="text-[11px] text-emerald-400 mt-0.5 font-medium">
              AI Fitness Command
            </div>
          </div>
        </div>

        <div className="px-3 pt-4 pb-2">
          <button
            onClick={() => openCapture("menu")}
            className="w-full flex items-center justify-between gap-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-semibold px-3.5 py-2.5 text-sm shadow-sm shadow-emerald-500/20 transition cursor-pointer"
          >
            <span className="flex items-center gap-2">
              <Plus className="w-4 h-4 stroke-[2.5]" />
              Quick Capture
            </span>
            <kbd className="inline-flex items-center gap-0.5 rounded bg-zinc-950/15 px-1.5 py-0.5 text-[10px] font-mono">
              <Command className="w-2.5 h-2.5" />K
            </kbd>
          </button>
        </div>

        <nav className="flex-1 px-3 py-2 space-y-1 overflow-y-auto">
          {DESKTOP_NAV.map((item) => {
            const Icon = item.icon;
            const active = isActive(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  "flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium transition",
                  active
                    ? "bg-zinc-800/90 text-emerald-400"
                    : "text-zinc-400 hover:bg-zinc-900 hover:text-zinc-100"
                )}
              >
                <Icon className="w-4 h-4 shrink-0" />
                {item.label}
              </Link>
            );
          })}
        </nav>

        <div className="p-3 border-t border-zinc-800/70 space-y-2">
          <button
            type="button"
            onClick={toggleTheme}
            className="w-full flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs font-medium text-zinc-400 hover:bg-zinc-900 hover:text-zinc-100 transition cursor-pointer"
            aria-label={resolvedTheme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
          >
            <span className="flex items-center gap-2.5">
              {resolvedTheme === "dark" ? (
                <Sun className="w-4 h-4 text-amber-400" />
              ) : (
                <Moon className="w-4 h-4 text-sky-400" />
              )}
              {resolvedTheme === "dark" ? "Light mode" : "Dark mode"}
            </span>
            <span className="text-[10px] text-zinc-500">
              {resolvedTheme === "dark" ? "Dark" : "Light"}
            </span>
          </button>
          <div className="px-3 text-[11px] text-zinc-500">
            Local-first · Tailscale Private · Gemini AI
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col lg:pl-64 min-w-0">
        {/* Mobile Top Bar */}
        <header className="lg:hidden sticky top-0 z-30 border-b border-zinc-800/80 bg-zinc-950/90 backdrop-blur-md safe-pt">
          <div className="flex items-center justify-between px-4 h-14">
            <Link href="/" className="flex items-center gap-2.5">
              <img src="/icon.svg" alt="Swole Goal" className="w-7 h-7 rounded-lg" />
              <span className="font-bold tracking-tight text-sm text-zinc-100">
                Swole Goal
              </span>
            </Link>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={toggleTheme}
                className="p-2 rounded-lg text-zinc-400 hover:bg-zinc-800/70 hover:text-zinc-100 transition cursor-pointer"
                aria-label={resolvedTheme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
              >
                {resolvedTheme === "dark" ? (
                  <Sun className="w-5 h-5" />
                ) : (
                  <Moon className="w-5 h-5" />
                )}
              </button>
              <Link
                href="/plans"
                className={cn(
                  "p-2 rounded-lg transition",
                  isActive("/plans") ? "text-emerald-400 bg-zinc-800/80" : "text-zinc-400"
                )}
                aria-label="AI Plans"
              >
                <ClipboardList className="w-5 h-5" />
              </Link>
              <Link
                href="/sobriety"
                className={cn(
                  "p-2 rounded-lg transition",
                  isActive("/sobriety") ? "text-emerald-400 bg-zinc-800/80" : "text-zinc-400"
                )}
                aria-label="Sobriety Savings"
              >
                <PiggyBank className="w-5 h-5" />
              </Link>
              <Link
                href="/settings"
                className={cn(
                  "p-2 rounded-lg transition",
                  isActive("/settings") ? "text-emerald-400 bg-zinc-800/80" : "text-zinc-400"
                )}
                aria-label="Settings"
              >
                <Settings className="w-5 h-5" />
              </Link>
            </div>
          </div>
        </header>

        {/* Page Container */}
        <main className="flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-5 pb-28 lg:pb-10">
          {children}
        </main>
      </div>

      {/* Mobile Bottom Navigation */}
      <nav className="lg:hidden fixed bottom-0 inset-x-0 z-30 border-t border-zinc-800/90 bg-zinc-950/95 backdrop-blur-lg safe-pb">
        <div className="grid grid-cols-5 items-center h-16 px-2">
          {MOBILE_TABS_LEFT.map((item) => {
            const Icon = item.icon;
            const active = isActive(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  "flex flex-col items-center justify-center gap-1 text-[11px] font-medium transition",
                  active ? "text-emerald-400" : "text-zinc-500"
                )}
              >
                <Icon className="w-5 h-5" />
                {item.label}
              </Link>
            );
          })}

          <div className="flex items-center justify-center">
            <button
              onClick={() => openCapture("menu")}
              className="flex items-center justify-center w-12 h-12 -mt-5 rounded-full bg-emerald-500 text-zinc-950 shadow-lg shadow-emerald-500/30 active:scale-95 transition cursor-pointer"
              aria-label="Quick Capture"
            >
              <Plus className="w-6 h-6 stroke-[2.5]" />
            </button>
          </div>

          {MOBILE_TABS_RIGHT.map((item) => {
            const Icon = item.icon;
            const active = isActive(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  "flex flex-col items-center justify-center gap-1 text-[11px] font-medium transition",
                  active ? "text-emerald-400" : "text-zinc-500"
                )}
              >
                <Icon className="w-5 h-5" />
                {item.label}
              </Link>
            );
          })}
        </div>
      </nav>

      {/* Default Quick Capture Menu Sheet */}
      {mode === "menu" && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="fixed inset-0 bg-black/75 backdrop-blur-xs" onClick={closeCapture} />
          <div className="relative z-10 w-full max-w-md rounded-t-3xl sm:rounded-2xl border border-zinc-800 bg-zinc-950 p-5 safe-pb shadow-2xl">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-base font-semibold text-zinc-100">Quick Capture</h2>
              <button
                onClick={closeCapture}
                className="text-zinc-400 hover:text-zinc-100 p-1 cursor-pointer"
              >
                ✕
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <button
                onClick={() => openCapture("meal")}
                className="flex flex-col items-start gap-2 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-left hover:bg-emerald-500/15 transition cursor-pointer"
              >
                <Camera className="w-6 h-6 text-emerald-400" />
                <div>
                  <div className="text-sm font-semibold text-zinc-100">Snap Meal</div>
                  <div className="text-xs text-zinc-400">Photo, label, or text AI</div>
                </div>
              </button>

              <button
                onClick={() => openCapture("scale")}
                className="flex flex-col items-start gap-2 rounded-2xl border border-sky-500/30 bg-sky-500/10 p-4 text-left hover:bg-sky-500/15 transition cursor-pointer"
              >
                <Scale className="w-6 h-6 text-sky-400" />
                <div>
                  <div className="text-sm font-semibold text-zinc-100">GE Scale Sync</div>
                  <div className="text-xs text-zinc-400">Fit Profile screenshot / log</div>
                </div>
              </button>

              <button
                onClick={() => openCapture("drink")}
                className="flex flex-col items-start gap-2 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 text-left hover:bg-amber-500/15 transition cursor-pointer"
              >
                <WineOff className="w-6 h-6 text-amber-400" />
                <div>
                  <div className="text-sm font-semibold text-zinc-100">Sobriety Check-In</div>
                  <div className="text-xs text-zinc-400">Mark dry or log drink</div>
                </div>
              </button>

              <Link
                href="/lift"
                onClick={closeCapture}
                className="flex flex-col items-start gap-2 rounded-2xl border border-violet-500/30 bg-violet-500/10 p-4 text-left hover:bg-violet-500/15 transition"
              >
                <Dumbbell className="w-6 h-6 text-violet-400" />
                <div>
                  <div className="text-sm font-semibold text-zinc-100">Start Workout</div>
                  <div className="text-xs text-zinc-400">Gym mode & AI plans</div>
                </div>
              </Link>
            </div>
          </div>
        </div>
      )}

      {captureOverlay}
    </div>
  );
}

export function AppShell({
  children,
  captureOverlay,
}: {
  children: React.ReactNode;
  captureOverlay?: React.ReactNode;
}) {
  return (
    <ThemeProvider>
      <QuickCaptureProvider>
        <ShellInner captureOverlay={captureOverlay}>{children}</ShellInner>
      </QuickCaptureProvider>
    </ThemeProvider>
  );
}
