import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { userSettings } from "@/db/schema";
import { generateWebhookToken, verifyRequestAuth } from "@/lib/auth";

export const dynamic = "force-dynamic";

/** Generates or rotates the webhook token. The raw value is returned once and never stored. */
export async function POST(req: NextRequest) {
  const denied = verifyRequestAuth(req);
  if (denied) return denied;

  const { rawToken, hash, preview } = generateWebhookToken();
  await db
    .update(userSettings)
    .set({
      webhookTokenHash: hash,
      webhookTokenPreview: preview,
      updatedAt: new Date().toISOString(),
    })
    .where(eq(userSettings.id, 1));
  return NextResponse.json({ rawToken, preview }, { headers: { "Cache-Control": "no-store" } });
}
