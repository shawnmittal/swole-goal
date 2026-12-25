import type { Metadata } from "next";
import { SobrietyClient } from "@/components/sobriety/SobrietyClient";

export const metadata: Metadata = { title: "Sobriety Savings · Swole Goal" };

// Data loads through the API so that verifyRequestAuth covers it.
export default function SobrietyPage() {
  return <SobrietyClient />;
}
