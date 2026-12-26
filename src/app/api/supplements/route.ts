import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { supplements } from "@/db/schema";
import { verifyRequestAuth } from "@/lib/auth";
import {
  CreateSupplementSchema,
  getAllSupplements,
  getSupplementsDay,
} from "@/lib/supplements";
import { generateId, isValidLocalDate } from "@/lib/utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PostPayloadSchema = z.union([
  z.object({
    items: z.array(CreateSupplementSchema).min(1).max(20),
  }),
  CreateSupplementSchema,
]);

export async function GET(req: NextRequest) {
  const denied = verifyRequestAuth(req);
  if (denied) return denied;

  const date = req.nextUrl.searchParams.get("date");
  if (date && !isValidLocalDate(date)) {
    return NextResponse.json({ error: "date must be a valid YYYY-MM-DD date." }, { status: 400 });
  }

  const [day, stack] = await Promise.all([
    getSupplementsDay(date || undefined),
    getAllSupplements(),
  ]);

  return NextResponse.json({ ...day, stack });
}

export async function POST(req: NextRequest) {
  const denied = verifyRequestAuth(req);
  if (denied) return denied;

  const parsed = PostPayloadSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return NextResponse.json(
      { error: issue?.message ?? "Invalid supplement." },
      { status: 400 }
    );
  }

  const toCreate = "items" in parsed.data ? parsed.data.items : [parsed.data];
  const existing = await getAllSupplements();
  const existingActiveNames = new Set(
    existing.filter((s) => s.active).map((s) => s.name.trim().toLowerCase())
  );

  const now = new Date().toISOString();
  let nextOrder = existing.length;
  const created = [];

  for (const item of toCreate) {
    if (existingActiveNames.has(item.name.trim().toLowerCase())) continue;
    const [row] = await db
      .insert(supplements)
      .values({
        id: generateId("supp"),
        name: item.name,
        dosage: item.dosage ?? null,
        timing: item.timing,
        sortOrder: nextOrder++,
        active: true,
        createdAt: now,
      })
      .returning();
    existingActiveNames.add(item.name.trim().toLowerCase());
    created.push(row);
  }

  const [day, stack] = await Promise.all([getSupplementsDay(), getAllSupplements()]);
  return NextResponse.json({ created, ...day, stack }, { status: 201 });
}
