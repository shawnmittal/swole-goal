import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { supplements } from "@/db/schema";
import { verifyRequestAuth } from "@/lib/auth";
import {
  getAllSupplements,
  getSupplementsDay,
  UpdateSupplementSchema,
} from "@/lib/supplements";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(req: NextRequest, { params }: Ctx) {
  const denied = verifyRequestAuth(req);
  if (denied) return denied;

  const { id } = await params;
  const [existing] = await db.select().from(supplements).where(eq(supplements.id, id));
  if (!existing) {
    return NextResponse.json({ error: "Supplement not found." }, { status: 404 });
  }

  const parsed = UpdateSupplementSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return NextResponse.json(
      { error: issue?.message ?? "Invalid supplement update." },
      { status: 400 }
    );
  }

  const patch: Record<string, unknown> = {};
  if (parsed.data.name !== undefined) patch.name = parsed.data.name;
  if (parsed.data.dosage !== undefined) patch.dosage = parsed.data.dosage;
  if (parsed.data.timing !== undefined) patch.timing = parsed.data.timing;
  if (parsed.data.active !== undefined) patch.active = parsed.data.active;
  if (parsed.data.sortOrder !== undefined) patch.sortOrder = parsed.data.sortOrder;

  if (Object.keys(patch).length > 0) {
    await db.update(supplements).set(patch).where(eq(supplements.id, id));
  }

  const [day, stack] = await Promise.all([getSupplementsDay(), getAllSupplements()]);
  return NextResponse.json({ ...day, stack });
}

export async function DELETE(req: NextRequest, { params }: Ctx) {
  const denied = verifyRequestAuth(req);
  if (denied) return denied;

  const { id } = await params;
  const [existing] = await db.select().from(supplements).where(eq(supplements.id, id));
  if (!existing) {
    return NextResponse.json({ error: "Supplement not found." }, { status: 404 });
  }

  await db.delete(supplements).where(eq(supplements.id, id));
  const [day, stack] = await Promise.all([getSupplementsDay(), getAllSupplements()]);
  return NextResponse.json({ deleted: true, ...day, stack });
}
