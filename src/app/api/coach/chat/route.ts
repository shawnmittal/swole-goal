import { NextRequest, NextResponse } from "next/server";
import { streamText } from "ai";
import { asc, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { aiCoachMessages } from "@/db/schema";
import { getProModel, isGeminiConfigured } from "@/lib/ai";
import { verifyRequestAuth } from "@/lib/auth";
import { assembleCoachContext, COACH_SYSTEM_PROMPT } from "@/lib/coach";
import { generateId } from "@/lib/utils";

export const dynamic = "force-dynamic";

const HISTORY_LIMIT = 20;

const ChatRequestSchema = z.object({
  message: z.string().trim().min(1).max(4000),
  threadId: z.string().min(1).max(100).default("default"),
});

const threadIdOf = (req: NextRequest) => req.nextUrl.searchParams.get("threadId") || "default";

export async function GET(req: NextRequest) {
  const denied = verifyRequestAuth(req);
  if (denied) return denied;

  const threadId = threadIdOf(req);
  const messages = await db
    .select({
      id: aiCoachMessages.id,
      role: aiCoachMessages.role,
      content: aiCoachMessages.content,
      createdAt: aiCoachMessages.createdAt,
    })
    .from(aiCoachMessages)
    .where(eq(aiCoachMessages.threadId, threadId))
    .orderBy(asc(aiCoachMessages.createdAt));
  return NextResponse.json({ threadId, messages });
}

export async function POST(req: NextRequest) {
  const denied = verifyRequestAuth(req);
  if (denied) return denied;

  if (!isGeminiConfigured()) {
    return NextResponse.json(
      {
        error:
          "AI provider isn't configured. Set OPENROUTER_API_KEY or GOOGLE_GENERATIVE_AI_API_KEY and restart to enable the AI Coach.",
      },
      { status: 503 }
    );
  }

  const parsed = ChatRequestSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Send a message between 1 and 4000 characters." },
      { status: 400 }
    );
  }
  const { message, threadId } = parsed.data;

  const userMessageId = generateId("msg");
  await db.insert(aiCoachMessages).values({
    id: userMessageId,
    threadId,
    role: "user",
    content: message,
    createdAt: new Date().toISOString(),
  });
  // A turn with no usable answer is dropped entirely so a retry doesn't duplicate the question.
  const discardTurn = () =>
    db.delete(aiCoachMessages).where(eq(aiCoachMessages.id, userMessageId));

  try {
    const [context, recent] = await Promise.all([
      assembleCoachContext(),
      db
        .select({ role: aiCoachMessages.role, content: aiCoachMessages.content })
        .from(aiCoachMessages)
        .where(eq(aiCoachMessages.threadId, threadId))
        .orderBy(desc(aiCoachMessages.createdAt))
        .limit(HISTORY_LIMIT),
    ]);
    const history = recent.reverse();
    while (history.length > 1 && history[0].role !== "user") history.shift();
    const contextJson = JSON.stringify(context);

    let failed = false;
    const result = streamText({
      model: getProModel(),
      system: `${COACH_SYSTEM_PROMPT}\n\nCurrent data briefing (JSON):\n${contextJson}`,
      messages: history.map((m) => ({
        role: m.role === "assistant" ? ("assistant" as const) : ("user" as const),
        content: m.content,
      })),
      onError: async ({ error }) => {
        failed = true;
        console.error("[coach/chat] Gemini stream failed:", error);
        await discardTurn();
      },
      onFinish: async ({ text, totalUsage }) => {
        if (failed) return;
        if (!text.trim()) {
          await discardTurn();
          return;
        }
        await db.insert(aiCoachMessages).values({
          id: generateId("msg"),
          threadId,
          role: "assistant",
          content: text,
          contextSnapshotJson: contextJson,
          tokensUsed: totalUsage.totalTokens ?? null,
          createdAt: new Date().toISOString(),
        });
      },
    });

    // Drain server-side too, so the reply is saved even if the phone locks mid-answer.
    void result.consumeStream();
    return result.toTextStreamResponse();
  } catch (error) {
    console.error("[coach/chat] failed:", error);
    await discardTurn();
    return NextResponse.json(
      { error: "The coach couldn't answer just now. Please try again." },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  const denied = verifyRequestAuth(req);
  if (denied) return denied;

  await db.delete(aiCoachMessages).where(eq(aiCoachMessages.threadId, threadIdOf(req)));
  return NextResponse.json({ ok: true });
}
