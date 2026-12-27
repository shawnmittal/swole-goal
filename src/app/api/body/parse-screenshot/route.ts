import fs from "node:fs/promises";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import { getUploadsDir } from "@/db";
import { isGeminiConfigured } from "@/lib/ai";
import { completeAiJob, createAiJob, failAiJob, parseRequestId } from "@/lib/ai-jobs";
import { verifyRequestAuth } from "@/lib/auth";
import { parseFitProfileScreenshot, saveScaleImage } from "@/lib/body-comp";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_IMAGE_BYTES = 15 * 1024 * 1024;

async function readImage(
  req: NextRequest
): Promise<{ buffer: Buffer; mimeType: string; requestId: string | null } | null> {
  if ((req.headers.get("content-type") || "").includes("multipart/form-data")) {
    const form = await req.formData();
    const file = form.get("image");
    if (!(file instanceof File) || file.size === 0) return null;
    return {
      buffer: Buffer.from(await file.arrayBuffer()),
      mimeType: file.type || "image/png",
      requestId: parseRequestId(form.get("requestId")),
    };
  }
  const body = (await req.json()) as {
    imageBase64?: unknown;
    mimeType?: unknown;
    requestId?: unknown;
  } | null;
  if (typeof body?.imageBase64 !== "string") return null;
  const dataUrl = body.imageBase64.match(/^data:([^;,]+);base64,/);
  const buffer = Buffer.from(body.imageBase64.slice(dataUrl?.[0].length ?? 0), "base64");
  if (!buffer.length) return null;
  return {
    buffer,
    mimeType: dataUrl?.[1] ?? (typeof body.mimeType === "string" ? body.mimeType : "image/png"),
    requestId: parseRequestId(body.requestId),
  };
}

export async function POST(req: NextRequest) {
  const denied = verifyRequestAuth(req);
  if (denied) return denied;

  if (!isGeminiConfigured()) {
    return NextResponse.json(
      { error: "AI is not configured. Set OPENROUTER_API_KEY or GOOGLE_GENERATIVE_AI_API_KEY, or use Manual Weigh-In." },
      { status: 503 }
    );
  }

  const image = await readImage(req).catch(() => null);
  if (!image) {
    return NextResponse.json(
      { error: "Send a multipart `image` file or JSON `imageBase64`." },
      { status: 400 }
    );
  }
  if (image.buffer.length > MAX_IMAGE_BYTES) {
    return NextResponse.json({ error: "Image is larger than 15 MB." }, { status: 413 });
  }

  const requestId = image.requestId;
  if (requestId) await createAiJob(requestId);

  let imagePath: string;
  try {
    imagePath = await saveScaleImage(image.buffer);
  } catch (err) {
    console.error("Could not process scale image", err);
    const msg = "Could not read that image. Use a PNG or JPEG screenshot.";
    if (requestId) await failAiJob(requestId, msg);
    return NextResponse.json({ error: msg }, { status: 400 });
  }

  try {
    const extracted = await parseFitProfileScreenshot(image.buffer, image.mimeType);
    const payload = { extracted, imagePath };
    if (requestId) await completeAiJob(requestId, payload);
    return NextResponse.json(payload);
  } catch (err) {
    console.error("Fit Profile parse failed", err);
    await fs.unlink(path.join(getUploadsDir(), imagePath)).catch(() => {});
    const msg = "AI could not read this screenshot. Try again or use Manual Weigh-In.";
    if (requestId) await failAiJob(requestId, msg);
    return NextResponse.json({ error: msg }, { status: 502 });
  }
}
