import { NextRequest, NextResponse } from "next/server";
import { desc, gte } from "drizzle-orm";
import { db } from "@/db";
import { bodyMeasurements } from "@/db/schema";
import { verifyRequestAuth } from "@/lib/auth";
import {
  computeAdaptiveTdee,
  computeMeasurementDelta,
  getUserContext,
  MeasurementInputError,
  normalizeMeasurementPayload,
  upsertBodyMeasurement,
  type MeasurementsResponse,
} from "@/lib/body-comp";
import { getLocalDateString, shiftLocalDate } from "@/lib/utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const denied = verifyRequestAuth(req);
  if (denied) return denied;

  const requested = Math.floor(Number(req.nextUrl.searchParams.get("days") ?? 90));
  const days = requested >= 1 ? Math.min(requested, 3650) : 90;
  const { unitSystem, timezone } = await getUserContext();
  const since = shiftLocalDate(getLocalDateString(new Date(), timezone), -(days - 1));

  const [measurements, [latest], adaptiveTdee] = await Promise.all([
    db
      .select()
      .from(bodyMeasurements)
      .where(gte(bodyMeasurements.localDate, since))
      .orderBy(desc(bodyMeasurements.measuredAt)),
    db.select().from(bodyMeasurements).orderBy(desc(bodyMeasurements.measuredAt)).limit(1),
    computeAdaptiveTdee(),
  ]);
  const [d7, d30] = latest
    ? await Promise.all([computeMeasurementDelta(latest, 7), computeMeasurementDelta(latest, 30)])
    : [null, null];

  const response: MeasurementsResponse = {
    measurements,
    latest: latest ?? null,
    deltas: { d7, d30 },
    adaptiveTdee,
    unitSystem,
  };
  return NextResponse.json(response);
}

export async function POST(req: NextRequest) {
  const denied = verifyRequestAuth(req);
  if (denied) return denied;

  const body = await req.json().catch(() => undefined);
  if (body === undefined) {
    return NextResponse.json({ error: "Body must be valid JSON." }, { status: 400 });
  }

  try {
    const { unitSystem, timezone } = await getUserContext();
    const source = body?.source === "ai_screenshot" ? "ai_screenshot" : "manual";
    const input = normalizeMeasurementPayload(body, { source, unitSystem, timezone, strict: true });
    if (body.imagePath) {
      if (!/^scales\/[\w-]+\.webp$/.test(String(body.imagePath))) {
        throw new MeasurementInputError("imagePath is invalid.");
      }
      input.imagePath = String(body.imagePath);
    }
    const measurement = await upsertBodyMeasurement(input);
    return NextResponse.json({ ok: true, measurement });
  } catch (err) {
    if (err instanceof MeasurementInputError) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    console.error("Saving measurement failed", err);
    return NextResponse.json({ error: "Failed to save measurement." }, { status: 500 });
  }
}
