import { NextRequest, NextResponse } from "next/server";
import { isGeminiConfigured } from "@/lib/ai";
import { verifyRequestAuth } from "@/lib/auth";
import { getActiveProgramWithTemplates, getAllProgramDetails } from "@/lib/workouts";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const authError = verifyRequestAuth(req);
  if (authError) return authError;

  const [programs, active] = await Promise.all([
    getAllProgramDetails(),
    getActiveProgramWithTemplates(),
  ]);
  return NextResponse.json({
    programs,
    activeProgress: active && {
      programId: active.program.id,
      completedThisWeek: active.completedThisWeek,
      sessionsPerWeek: active.sessionsPerWeek,
      totalProgramWorkouts: active.totalProgramWorkouts,
      upNextTemplateId: active.upNextTemplate?.id ?? null,
      upNextTemplateName: active.upNextTemplate?.name ?? null,
    },
    aiConfigured: isGeminiConfigured(),
  });
}
