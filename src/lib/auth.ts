import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { userSettings } from "@/db/schema";

export function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export function generateWebhookToken(): {
  rawToken: string;
  hash: string;
  preview: string;
} {
  const rawToken = `sg_${crypto.randomBytes(24).toString("hex")}`;
  return {
    rawToken,
    hash: hashToken(rawToken),
    preview: `${rawToken.slice(0, 8)}...${rawToken.slice(-4)}`,
  };
}

/**
 * Verifies Tailscale Serve identity header when ALLOWED_TAILSCALE_LOGIN is set.
 * Allows local development on 127.0.0.1 / localhost when ALLOW_LOCALHOST_DEV !== 'false'.
 */
export function verifyRequestAuth(req: NextRequest): NextResponse | null {
  const allowedLogin = process.env.ALLOWED_TAILSCALE_LOGIN?.trim().toLowerCase();
  if (!allowedLogin) return null;

  const tsLogin = req.headers.get("tailscale-user-login")?.trim().toLowerCase();
  if (tsLogin && tsLogin === allowedLogin) {
    return null;
  }

  const allowLocalhost = process.env.ALLOW_LOCALHOST_DEV !== "false";
  const host = req.headers.get("host") || "";
  if (allowLocalhost && (host.startsWith("localhost") || host.startsWith("127.0.0.1"))) {
    return null;
  }

  return NextResponse.json(
    { error: "Unauthorized: Tailscale identity does not match ALLOWED_TAILSCALE_LOGIN." },
    { status: 401 }
  );
}

/**
 * Verifies Bearer token for iOS Shortcuts Apple Health webhook.
 */
export async function verifyWebhookBearer(req: NextRequest): Promise<NextResponse | null> {
  const authHeader = req.headers.get("authorization") || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!token) {
    return NextResponse.json({ error: "Missing Authorization: Bearer <token> header." }, { status: 401 });
  }

  const [settings] = await db.select().from(userSettings).where(eq(userSettings.id, 1));
  if (!settings?.webhookTokenHash) {
    return NextResponse.json(
      { error: "No webhook token configured yet. Generate one in Settings -> Integrations." },
      { status: 403 }
    );
  }

  const incomingHash = hashToken(token);
  const expectedBuf = Buffer.from(settings.webhookTokenHash, "hex");
  const incomingBuf = Buffer.from(incomingHash, "hex");
  if (
    expectedBuf.length !== incomingBuf.length ||
    !crypto.timingSafeEqual(expectedBuf, incomingBuf)
  ) {
    return NextResponse.json({ error: "Invalid webhook token." }, { status: 401 });
  }

  return null;
}
