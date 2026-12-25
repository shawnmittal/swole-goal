import fs from "node:fs/promises";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import { getUploadsDir } from "@/db";
import { verifyRequestAuth } from "@/lib/auth";

export const runtime = "nodejs";

const CONTENT_TYPES: Record<string, string> = {
  ".webp": "image/webp",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".gif": "image/gif",
  ".avif": "image/avif",
};

const notFound = () => NextResponse.json({ error: "File not found." }, { status: 404 });

export async function GET(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  const denied = verifyRequestAuth(req);
  if (denied) return denied;

  const segments = (await params).path;
  const contentType = CONTENT_TYPES[path.extname(segments.at(-1) ?? "").toLowerCase()];
  if (!contentType || segments.some((s) => s === ".." || /[\0/\\]/.test(s))) return notFound();

  const root = getUploadsDir();
  const filePath = path.resolve(root, ...segments);
  if (!filePath.startsWith(root + path.sep)) return notFound();

  try {
    const data = await fs.readFile(filePath);
    return new NextResponse(new Uint8Array(data), {
      headers: {
        "Content-Type": contentType,
        "Cache-Control": "private, max-age=86400",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return notFound();
  }
}
