import type { Metadata } from "next";
import { PlansClient } from "@/components/lift/PlansClient";

export const metadata: Metadata = { title: "AI Lifting Plans — Swole Goal" };

export default function PlansPage() {
  return <PlansClient />;
}
