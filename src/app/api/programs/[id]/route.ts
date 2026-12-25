import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { trainingPrograms } from "@/db/schema";
import { verifyRequestAuth } from "@/lib/auth";
import { activateProgram, getProgramDetail, readJsonBody } from "@/lib/workouts";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

const notFound = () => NextResponse.json({ error: "Program not found." }, { status: 404 });

export async function GET(req: NextRequest, { params }: Context) {
  const authError = verifyRequestAuth(req);
  if (authError) return authError;

  const program = await getProgramDetail((await params).id);
  return program ? NextResponse.json({ program }) : notFound();
}

const PatchSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  goalFocus: z.enum(["recomp", "hypertrophy", "strength", "fat_loss_retention"]).optional(),
  durationWeeks: z.number().int().min(1).max(52).optional(),
  currentWeek: z.number().int().min(1).optional(),
  deloadWeek: z.number().int().min(1).nullable().optional(),
  scheduleMode: z.enum(["rolling", "fixed_weekdays"]).optional(),
  status: z.enum(["draft", "active", "completed", "archived"]).optional(),
});

/** Setting `status: "active"` resumes at the current week; POST /activate restarts at week 1. */
export async function PATCH(req: NextRequest, { params }: Context) {
  const authError = verifyRequestAuth(req);
  if (authError) return authError;

  const parsed = PatchSchema.safeParse(await readJsonBody(req));
  if (!parsed.success) {
    return NextResponse.json({ error: z.prettifyError(parsed.error) }, { status: 400 });
  }
  const { id } = await params;
  const program = await getProgramDetail(id);
  if (!program) return notFound();

  const { status, ...fields } = parsed.data;
  const durationWeeks = fields.durationWeeks ?? program.durationWeeks;
  const deloadWeek = fields.deloadWeek === undefined ? program.deloadWeek : fields.deloadWeek;
  await db
    .update(trainingPrograms)
    .set({
      ...fields,
      durationWeeks,
      currentWeek: Math.min(fields.currentWeek ?? program.currentWeek, durationWeeks),
      deloadWeek: deloadWeek && deloadWeek <= durationWeeks ? deloadWeek : null,
      ...(status && status !== "active" ? { status } : {}),
    })
    .where(eq(trainingPrograms.id, id));
  if (status === "active") activateProgram(id, { restart: false });

  return NextResponse.json({ program: await getProgramDetail(id) });
}

/** Past workouts survive: their program and template links are set to null. */
export async function DELETE(req: NextRequest, { params }: Context) {
  const authError = verifyRequestAuth(req);
  if (authError) return authError;

  const deleted = await db
    .delete(trainingPrograms)
    .where(eq(trainingPrograms.id, (await params).id))
    .returning();
  return deleted.length ? NextResponse.json({ ok: true }) : notFound();
}
