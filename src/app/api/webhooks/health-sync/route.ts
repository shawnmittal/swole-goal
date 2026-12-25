import { NextRequest, NextResponse } from "next/server";
import { verifyWebhookBearer } from "@/lib/auth";
import {
  getUserContext,
  MeasurementInputError,
  normalizeMeasurementPayload,
  upsertBodyMeasurement,
} from "@/lib/body-comp";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Called by the iOS Shortcut over Tailscale; authenticated by Bearer token only. */
export async function POST(req: NextRequest) {
  const denied = await verifyWebhookBearer(req);
  if (denied) return denied;

  const body = await req.json().catch(() => undefined);
  if (body === undefined) {
    return NextResponse.json({ error: "Body must be valid JSON." }, { status: 400 });
  }

  try {
    const { unitSystem, timezone } = await getUserContext();
    const measurement = await upsertBodyMeasurement(
      normalizeMeasurementPayload(body, { source: "apple_health_shortcut", unitSystem, timezone })
    );
    return NextResponse.json({ ok: true, measurement });
  } catch (err) {
    if (err instanceof MeasurementInputError) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    console.error("health-sync failed", err);
    return NextResponse.json({ error: "Failed to save measurement." }, { status: 500 });
  }
}
