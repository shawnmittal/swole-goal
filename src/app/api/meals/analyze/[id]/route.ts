import { NextRequest, NextResponse } from "next/server";
import { verifyRequestAuth } from "@/lib/auth";
import { getMealAnalysisJob, REQUEST_ID_RE } from "@/lib/meal-analysis-jobs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: NextRequest, { params }: Ctx) {
  const denied = verifyRequestAuth(req);
  if (denied) return denied;

  const { id } = await params;
  if (!REQUEST_ID_RE.test(id)) {
    return NextResponse.json({ error: "Invalid request ID." }, { status: 400 });
  }

  const job = await getMealAnalysisJob(id);
  if (job.status === "not_found") {
    return NextResponse.json({ status: "not_found" }, { status: 404 });
  }
  return NextResponse.json(job, { headers: { "Cache-Control": "no-store" } });
}
