import { NextRequest, NextResponse } from "next/server";
import { verifyRequestAuth } from "@/lib/auth";
import { deleteBodyMeasurement } from "@/lib/body-comp";

export const runtime = "nodejs";

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = verifyRequestAuth(req);
  if (denied) return denied;

  const { id } = await params;
  if (!(await deleteBodyMeasurement(id))) {
    return NextResponse.json({ error: "Measurement not found." }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}
