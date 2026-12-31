import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { dayStatus } from "@/db/schema";
import { verifyRequestAuth } from "@/lib/auth";
import { recomputeDailySummary } from "@/lib/daily-summary";
import { isValidLocalDate } from "@/lib/utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ date: string }> };

const PutSchema = z.object({
  isSick: z.boolean(),
  note: z
    .string()
    .trim()
    .max(300)
    .nullish()
    .transform((v) => (v ? v : null)),
});

export async function GET(req: NextRequest, { params }: Ctx) {
  const denied = verifyRequestAuth(req);
  if (denied) return denied;

  const { date } = await params;
  if (!isValidLocalDate(date)) {
    return NextResponse.json({ error: "date must be a valid YYYY-MM-DD date." }, { status: 400 });
  }

  const [row] = await db.select().from(dayStatus).where(eq(dayStatus.localDate, date));
  return NextResponse.json({
    localDate: date,
    isSick: Boolean(row?.isSick),
    note: row?.note ?? null,
  });
}

export async function PUT(req: NextRequest, { params }: Ctx) {
  const denied = verifyRequestAuth(req);
  if (denied) return denied;

  const { date } = await params;
  if (!isValidLocalDate(date)) {
    return NextResponse.json({ error: "date must be a valid YYYY-MM-DD date." }, { status: 400 });
  }

  const parsed = PutSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid day status payload." }, { status: 400 });
  }

  const { isSick, note } = parsed.data;
  const now = new Date().toISOString();

  if (!isSick && !note) {
    await db.delete(dayStatus).where(eq(dayStatus.localDate, date));
  } else {
    await db
      .insert(dayStatus)
      .values({
        localDate: date,
        isSick,
        note: isSick ? note : null,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: dayStatus.localDate,
        set: {
          isSick,
          note: isSick ? note : null,
          updatedAt: now,
        },
      });
  }

  await recomputeDailySummary(date);

  return NextResponse.json({
    localDate: date,
    isSick,
    note: isSick ? note : null,
  });
}
