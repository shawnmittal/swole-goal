import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { isGeminiConfigured, MealAnalysisSchema } from "@/lib/ai";
import { completeAiJob, createAiJob, failAiJob, REQUEST_ID_RE } from "@/lib/ai-jobs";
import { verifyRequestAuth } from "@/lib/auth";
import { refineMealWithGemini } from "@/lib/nutrition";

export const runtime = "nodejs";
export const maxDuration = 60;

const BodySchema = z.object({
  requestId: z.string().regex(REQUEST_ID_RE).nullish(),
  draft: MealAnalysisSchema,
  correctionText: z.string().trim().min(1, "Describe what to change.").max(2000),
});

export async function POST(req: NextRequest) {
  const denied = verifyRequestAuth(req);
  if (denied) return denied;

  if (!isGeminiConfigured()) {
    return NextResponse.json(
      { error: "AI refinement isn't set up. Set OPENROUTER_API_KEY or GOOGLE_GENERATIVE_AI_API_KEY and restart." },
      { status: 503 }
    );
  }

  const body = BodySchema.safeParse(await req.json().catch(() => null));
  if (!body.success) {
    return NextResponse.json({ error: z.prettifyError(body.error) }, { status: 400 });
  }

  const requestId = body.data.requestId ?? null;
  if (requestId) await createAiJob(requestId);

  try {
    const result = await refineMealWithGemini({
      currentDraft: body.data.draft,
      correctionText: body.data.correctionText,
    });
    if (requestId) await completeAiJob(requestId, result);
    return NextResponse.json(result);
  } catch (err) {
    console.error("Meal refinement failed", err);
    const msg = "Gemini couldn't apply that change. Try again, or edit the items directly.";
    if (requestId) await failAiJob(requestId, msg);
    return NextResponse.json({ error: msg }, { status: 502 });
  }
}
