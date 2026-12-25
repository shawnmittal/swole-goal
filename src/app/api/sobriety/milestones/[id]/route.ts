import { eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { savingsMilestones } from "@/db/schema";
import { verifyRequestAuth } from "@/lib/auth";
import { getSobrietySummary } from "@/lib/sobriety";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

const PatchSchema = z
  .object({
    title: z.string().trim().min(1, "Give this milestone a name.").max(200),
    targetCents: z.number().int().positive("Target must be more than zero.").max(1_000_000_000),
    claimed: z.boolean(),
  })
  .partial()
  .refine((v) => Object.values(v).some((x) => x !== undefined), "Nothing to update.");

const notFound = () => NextResponse.json({ error: "Milestone not found." }, { status: 404 });

export async function PATCH(req: NextRequest, { params }: Ctx) {
  const denied = verifyRequestAuth(req);
  if (denied) return denied;

  const { id } = await params;
  const parsed = PatchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: z.prettifyError(parsed.error) }, { status: 400 });
  }
  const patch = parsed.data;

  // Reading through the summary first applies any pending auto-unlock.
  const { milestones, netMoneySavedCents } = await getSobrietySummary();
  const existing = milestones.find((m) => m.id === id);
  if (!existing) return notFound();

  const targetChanged =
    patch.targetCents !== undefined && patch.targetCents !== existing.targetCents;
  const unlocked = targetChanged
    ? netMoneySavedCents >= patch.targetCents!
    : Boolean(existing.unlockedAt);
  if (patch.claimed && !unlocked) {
    return NextResponse.json({ error: "This milestone isn't unlocked yet." }, { status: 409 });
  }

  await db
    .update(savingsMilestones)
    .set({
      ...patch,
      // Raising the target past current savings locks the milestone again.
      ...(targetChanged && !unlocked ? { unlockedAt: null, claimed: false } : {}),
    })
    .where(eq(savingsMilestones.id, id));

  const updated = (await getSobrietySummary()).milestones;
  return NextResponse.json({
    milestone: updated.find((m) => m.id === id),
    milestones: updated,
  });
}

export async function DELETE(req: NextRequest, { params }: Ctx) {
  const denied = verifyRequestAuth(req);
  if (denied) return denied;

  const { id } = await params;
  const [deleted] = await db
    .delete(savingsMilestones)
    .where(eq(savingsMilestones.id, id))
    .returning();
  return deleted ? NextResponse.json({ ok: true }) : notFound();
}
