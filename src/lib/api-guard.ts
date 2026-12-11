import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE_NAME, verifySessionToken } from "./solana-auth";

const RATE_WINDOW_MS = 60_000;
const RATE_MAX_REQUESTS = 120;
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function getClientIp(req: NextRequest): string {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0].trim();
  return req.headers.get("x-real-ip") || "local";
}

function checkRateLimit(ip: string): boolean {
  const now = Date.now();
  const bucket = rateBuckets.get(ip);
  if (!bucket || bucket.resetAt <= now) {
    rateBuckets.set(ip, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return true;
  }
  if (bucket.count >= RATE_MAX_REQUESTS) {
    return false;
  }
  bucket.count += 1;
  return true;
}

export function getInternalApiKey(): string {
  const key = process.env.INTERNAL_API_KEY?.trim();
  if (!key) {
    throw new Error("INTERNAL_API_KEY is not configured in environment variables.");
  }
  return key;
}

function hasValidApiKey(req: NextRequest): boolean {
  const configuredKey = process.env.INTERNAL_API_KEY?.trim();
  if (!configuredKey) return false;
  const providedKey = req.headers.get("x-api-key")?.trim();
  if (!providedKey) return false;
  return safeEqual(providedKey, configuredKey);
}

export interface GuardResult {
  ok: true;
  userId: string;
  authenticated: boolean;
}

/**
 * Strict API Route Guard:
 * 1. ALWAYS requires a valid `x-api-key` matching `process.env.INTERNAL_API_KEY`
 *    (blocks all direct browser/external calls).
 * 2. Verifies the HttpOnly HMAC-signed `liwi_solana_session` cookie.
 * 3. When `requireSolanaAuth` is true (default for all user-data routes), rejects
 *    unauthenticated requests with 401 so only the signed-in owner can access their data.
 */
export async function guardApiRequest(
  req: NextRequest,
  options: { requireSolanaAuth?: boolean } = { requireSolanaAuth: true }
): Promise<GuardResult | NextResponse> {
  const ip = getClientIp(req);
  if (!checkRateLimit(ip)) {
    return NextResponse.json(
      { error: "Rate limit exceeded. Try again in a minute." },
      { status: 429 }
    );
  }

  if (!hasValidApiKey(req)) {
    return NextResponse.json(
      { error: "Forbidden: valid internal API key required." },
      { status: 403 }
    );
  }

  const cookieToken = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  const session = verifySessionToken(cookieToken);

  if (session?.walletAddress) {
    return { ok: true, userId: session.walletAddress, authenticated: true };
  }

  if (options.requireSolanaAuth !== false) {
    return NextResponse.json(
      { error: "Unauthorized: connect your Solana Devnet wallet to access your data." },
      { status: 401 }
    );
  }

  return { ok: true, userId: "", authenticated: false };
}
