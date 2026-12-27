import fs from "node:fs/promises";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getUploadsDir } from "@/db";
import { isGeminiConfigured } from "@/lib/ai";
import { verifyRequestAuth } from "@/lib/auth";
import {
  completeMealAnalysisJob,
  createMealAnalysisJob,
  failMealAnalysisJob,
  pruneOldMealAnalysisJobs,
  REQUEST_ID_RE,
} from "@/lib/meal-analysis-jobs";
import { analyzeMealWithGemini, MealInputModeSchema, saveMealImage } from "@/lib/nutrition";

export const runtime = "nodejs";
export const maxDuration = 60;

const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
const MAX_IMAGES = 5;

const FieldsSchema = z.object({
  requestId: z.string().regex(REQUEST_ID_RE).nullish(),
  inputMode: MealInputModeSchema.optional(),
  contextNote: z.string().trim().max(2000).nullish(),
  text: z.string().trim().max(5000).nullish(),
});

const badRequest = (error: string) => NextResponse.json({ error }, { status: 400 });

export async function POST(req: NextRequest) {
  const denied = verifyRequestAuth(req);
  if (denied) return denied;

  if (!isGeminiConfigured()) {
    return NextResponse.json(
      {
        error:
          "AI analysis isn't set up. Set OPENROUTER_API_KEY or GOOGLE_GENERATIVE_AI_API_KEY and restart, or log this meal manually.",
      },
      { status: 503 }
    );
  }

  let rawFields: unknown;
  const uploads: Buffer[] = [];
  try {
    if ((req.headers.get("content-type") ?? "").includes("multipart/form-data")) {
      const form = await req.formData();
      const rawFiles = [...form.getAll("images"), ...form.getAll("image")];
      const files = rawFiles.filter((f): f is File => f instanceof File && f.size > 0);
      if (files.length > MAX_IMAGES) {
        return badRequest(`You can attach up to ${MAX_IMAGES} images per meal.`);
      }
      for (const file of files) {
        if (file.size > MAX_IMAGE_BYTES) return badRequest("Image is too large (15 MB max).");
        uploads.push(Buffer.from(await file.arrayBuffer()));
      }
      rawFields = {
        requestId: form.get("requestId") ?? undefined,
        inputMode: form.get("inputMode") ?? undefined,
        contextNote: form.get("contextNote"),
        text: form.get("text"),
      };
    } else {
      const body = await req.json();
      rawFields = body;
      const base64List: string[] = [];
      if (Array.isArray(body?.imagesBase64)) {
        for (const item of body.imagesBase64) {
          if (typeof item === "string" && item) base64List.push(item);
        }
      } else if (typeof body?.imageBase64 === "string" && body.imageBase64) {
        base64List.push(body.imageBase64);
      }
      if (base64List.length > MAX_IMAGES) {
        return badRequest(`You can attach up to ${MAX_IMAGES} images per meal.`);
      }
      for (const b64 of base64List) {
        const buf = Buffer.from(b64.replace(/^data:[^,]*,/, ""), "base64");
        if (buf.length > MAX_IMAGE_BYTES) return badRequest("Image is too large (15 MB max).");
        if (buf.length > 0) uploads.push(buf);
      }
    }
  } catch {
    return badRequest("Could not read the request body.");
  }

  const fields = FieldsSchema.safeParse(rawFields);
  if (!fields.success) return badRequest(z.prettifyError(fields.error));
  const text = fields.data.text || undefined;
  if (uploads.length === 0 && !text) return badRequest("Provide a photo or a meal description.");

  const requestId = fields.data.requestId ?? null;
  if (requestId) {
    void pruneOldMealAnalysisJobs().catch(() => {});
    await createMealAnalysisJob(requestId);
  }

  const savedPaths: string[] = [];
  const processedImages: Array<{ buffer: Buffer; mimeType: string }> = [];
  if (uploads.length > 0) {
    try {
      for (const buf of uploads) {
        const imagePath = await saveMealImage(buf);
        savedPaths.push(imagePath);
        const webpBuf = await fs.readFile(path.join(getUploadsDir(), imagePath));
        processedImages.push({ buffer: webpBuf, mimeType: "image/webp" });
      }
    } catch (err) {
      console.error("Failed to process meal image", err);
      await Promise.all(
        savedPaths.map((p) => fs.rm(path.join(getUploadsDir(), p), { force: true }))
      );
      const msg = "One of the images couldn't be processed. Try JPEG or PNG.";
      if (requestId) await failMealAnalysisJob(requestId, msg);
      return badRequest(msg);
    }
  }

  // Run analysis detached from client disconnects so iOS Safari app-switching never loses the result.
  const work = (async () => {
    try {
      const result = await analyzeMealWithGemini({
        images: processedImages,
        text,
        contextNote: fields.data.contextNote || undefined,
        inputMode: fields.data.inputMode ?? (uploads.length > 0 ? "photo" : "text"),
      });
      const payload = {
        ...result,
        imagePath: savedPaths[0] ?? null,
        imagePaths: savedPaths,
      };
      if (requestId) await completeMealAnalysisJob(requestId, payload);
      return { ok: true as const, payload };
    } catch (err) {
      console.error("Meal analysis failed", err);
      await Promise.all(
        savedPaths.map((p) => fs.rm(path.join(getUploadsDir(), p), { force: true }))
      );
      const msg = "Gemini couldn't analyze this meal. Try again, or log it manually.";
      if (requestId) await failMealAnalysisJob(requestId, msg);
      return { ok: false as const, error: msg };
    }
  })();

  const outcome = await work;
  if (!outcome.ok) {
    return NextResponse.json({ error: outcome.error }, { status: 502 });
  }
  return NextResponse.json(outcome.payload);
}
