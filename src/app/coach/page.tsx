import type { Metadata } from "next";
import { CoachClient } from "@/components/coach/CoachClient";

export const metadata: Metadata = { title: "AI Coach — Swole Goal" };

export default function CoachPage() {
  return <CoachClient />;
}
