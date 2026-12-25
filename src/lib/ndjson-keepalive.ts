import { NextRequest, NextResponse } from "next/server";

/**
 * Keeps long-running AI requests alive through iOS Safari, browsers, and Tailscale Serve
 * by emitting periodic NDJSON heartbeat frames when the client requests `application/x-ndjson`.
 * Falls back to normal JSON for standard callers.
 */
export async function respondWithKeepalive<T>(
  req: NextRequest,
  work: () => Promise<T>,
  options: {
    successStatus?: number;
    errorMessage?: string;
    heartbeatMs?: number;
  } = {}
): Promise<Response> {
  const {
    successStatus = 200,
    errorMessage = "Request failed. Please try again.",
    heartbeatMs = 3000,
  } = options;

  const wantsStream = req.headers.get("accept")?.includes("application/x-ndjson");
  if (!wantsStream) {
    try {
      const data = await work();
      return NextResponse.json(data, { status: successStatus });
    } catch (error) {
      console.error(errorMessage, error);
      return NextResponse.json({ error: errorMessage }, { status: 502 });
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
        const data = await work();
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
