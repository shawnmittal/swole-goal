import { NextRequest, NextResponse } from "next/server";
import { verifyRequestAuth } from "@/lib/auth";
import { activateProgram, getProgramDetail } from "@/lib/workouts";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const authError = verifyRequestAuth(req);
  if (authError) return authError;

  const { id } = await params;
  if (!activateProgram(id, { restart: true })) {
    return NextResponse.json({ error: "Program not found." }, { status: 404 });
  }
  return NextResponse.json({ program: await getProgramDetail(id) });
}
