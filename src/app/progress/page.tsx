import type { Metadata } from "next";
import { ProgressClient } from "@/components/progress/ProgressClient";

export const metadata: Metadata = { title: "Progress & Scale · Swole Goal" };

export default function ProgressPage() {
  return <ProgressClient />;
}
