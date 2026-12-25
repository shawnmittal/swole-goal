import type { Metadata } from "next";
import { LiftClient } from "@/components/lift/LiftClient";

export const metadata: Metadata = { title: "Lift — Swole Goal" };

export default function LiftPage() {
  return <LiftClient />;
}
