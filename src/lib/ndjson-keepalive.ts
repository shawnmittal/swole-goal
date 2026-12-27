import { NextRequest, NextResponse } from "next/server";
import { completeAiJob, createAiJob, failAiJob } from "@/lib/ai-jobs";

/**
 * Keeps long-running AI requests alive through iOS Safari, browsers, and Tailscale Serve
 * by emitting periodic NDJSON heartbeat frames when the client requests `application/x-ndjson`.
 * When `requestId` is provided, also persists completion/error to `ai_jobs` so iOS app-switching
 * or screen-lock disconnects can recover the finished result via `GET /api/ai/jobs/[id]`.
 */
export async function respondWithKeepalive<T>(
  req: NextRequest,
  work: () => Promise<T>,
  options: {
    successStatus?: number;
    errorMessage?: string;
    heartbeatMs?: number;
    requestId?: string | null;
  } = {}
): Promise<Response> {
  const {
    successStatus = 200,
    errorMessage = "Request failed. Please try again.",
    heartbeatMs = 3000,
    requestId = null,
  } = options;

  if (requestId) {
    await createAiJob(requestId);
  }

  const runTracked = async (): Promise<T> => {
    try {
      const data = await work();
      if (requestId) await completeAiJob(requestId, data);
      return data;
    } catch (error) {
      const msg =
        error instanceof Error && error.name === "ClientVisibleError"
          ? error.message
          : errorMessage;
      if (requestId) await failAiJob(requestId, msg);
      throw error;
    }
  };

  const wantsStream = req.headers.get("accept")?.includes("application/x-ndjson");
  if (!wantsStream) {
    try {
      const data = await runTracked();
      return NextResponse.json(data, { status: successStatus });
    } catch (error) {
      console.error(errorMessage, error);
      const msg =
        error instanceof Error && error.name === "ClientVisibleError"
          ? error.message
          : errorMessage;
      return NextResponse.json({ error: msg }, { status: 502 });
    }
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (payload: unknown) => {
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(payload)}\n`));
        } catch {
          // Client already disconnected; let server work finish cleanly.
        }
      };

      // Send an immediate frame so headers & first byte flush right away.
      send({ type: "ping" });
      const timer = setInterval(() => send({ type: "ping" }), heartbeatMs);

      try {
        const data = await runTracked();
        send({ type: "result", data });
      } catch (error) {
        console.error(errorMessage, error);
        const msg =
          error instanceof Error && error.name === "ClientVisibleError"
            ? error.message
            : errorMessage;
        send({ type: "error", error: msg });
      } finally {
        clearInterval(timer);
        try {
          controller.close();
        } catch {
          // Ignore already-closed controller.
        }
      }
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
