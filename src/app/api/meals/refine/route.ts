import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { isGeminiConfigured, MealAnalysisSchema } from "@/lib/ai";
import { verifyRequestAuth } from "@/lib/auth";
import { refineMealWithGemini } from "@/lib/nutrition";

export const runtime = "nodejs";
export const maxDuration = 60;

const BodySchema = z.object({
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

  try {
    return NextResponse.json(
      await refineMealWithGemini({
        currentDraft: body.data.draft,
        correctionText: body.data.correctionText,
      })
    );
  } catch (err) {
    console.error("Meal refinement failed", err);
    return NextResponse.json(
      { error: "Gemini couldn't apply that change. Try again, or edit the items directly." },
      { status: 502 }
    );
  }
}
