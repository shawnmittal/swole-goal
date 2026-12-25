import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { savingsMilestones } from "@/db/schema";
import { verifyRequestAuth } from "@/lib/auth";
import { getSobrietySummary } from "@/lib/sobriety";
import { generateId } from "@/lib/utils";

export const runtime = "nodejs";

const CreateSchema = z.object({
  title: z.string().trim().min(1, "Give this milestone a name.").max(200),
  targetCents: z.number().int().positive("Target must be more than zero.").max(1_000_000_000),
});

export async function GET(req: NextRequest) {
  const denied = verifyRequestAuth(req);
  if (denied) return denied;
  const { milestones } = await getSobrietySummary();
  return NextResponse.json({ milestones });
}

export async function POST(req: NextRequest) {
  const denied = verifyRequestAuth(req);
  if (denied) return denied;

  const parsed = CreateSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: z.prettifyError(parsed.error) }, { status: 400 });
  }
  const id = generateId("ms");
  await db
    .insert(savingsMilestones)
    .values({ id, ...parsed.data, createdAt: new Date().toISOString() });
  const { milestones } = await getSobrietySummary();
  return NextResponse.json(
    { milestone: milestones.find((m) => m.id === id), milestones },
    { status: 201 }
  );
}
