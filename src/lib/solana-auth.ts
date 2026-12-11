import crypto from "node:crypto";
import bs58 from "bs58";
import nacl from "tweetnacl";
import { cookies } from "next/headers";

export const SESSION_COOKIE_NAME = "liwi_solana_session";
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days

function getSessionSecret(): string {
  return (
    process.env.SESSION_SECRET?.trim() ||
    process.env.INTERNAL_API_KEY?.trim() ||
    "liwi-devnet-local-session-secret-change-me"
  );
}

export function createSignedNonce(walletAddress: string, ttlSeconds = 300): string {
  const rand = crypto.randomBytes(12).toString("hex");
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const sig = crypto
    .createHmac("sha256", getSessionSecret())
    .update(`${walletAddress}|${rand}|${exp}`)
    .digest("hex")
    .slice(0, 24);
  return `${rand}.${exp}.${sig}`;
}

export function verifySignedNonce(nonce: string, walletAddress: string): boolean {
  const parts = nonce.split(".");
  if (parts.length !== 3) return false;
  const [rand, expStr, providedSig] = parts;
  const exp = Number(expStr);
  if (!rand || !Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) {
    return false;
  }
  const expectedSig = crypto
    .createHmac("sha256", getSessionSecret())
    .update(`${walletAddress}|${rand}|${exp}`)
    .digest("hex")
    .slice(0, 24);
  if (providedSig.length !== expectedSig.length) return false;
  return crypto.timingSafeEqual(Buffer.from(providedSig), Buffer.from(expectedSig));
}

export function buildSolanaSignInMessage(walletAddress: string, nonce: string): string {
  return [
    "Sign in to Liwi (Solana Devnet)",
    "",
    `Wallet: ${walletAddress}`,
    "Network: devnet",
    `Nonce: ${nonce}`,
    "",
    "This signature only proves wallet ownership. No transaction or SOL fee is required.",
  ].join("\n");
}

export function verifySolanaSignature(params: {
  walletAddress: string;
  message: string;
  signatureBase58: string;
}): boolean {
  try {
    const publicKeyBytes = bs58.decode(params.walletAddress);
    const signatureBytes = bs58.decode(params.signatureBase58);
    if (publicKeyBytes.length !== 32 || signatureBytes.length !== 64) {
      return false;
    }
    const messageBytes = new TextEncoder().encode(params.message);
    return nacl.sign.detached.verify(messageBytes, signatureBytes, publicKeyBytes);
  } catch {
    return false;
  }
}

export function createSessionToken(walletAddress: string, username?: string): string {
  const payload: { sub: string; net: string; exp: number; usr?: string } = {
    sub: walletAddress,
    net: "devnet",
    exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS,
  };
  if (username?.trim()) {
    payload.usr = username.trim();
  }
  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto
    .createHmac("sha256", getSessionSecret())
    .update(encoded)
    .digest("base64url");
  return `${encoded}.${sig}`;
}

export function verifySessionToken(
  token: string | undefined
): { walletAddress: string; username?: string } | null {
  if (!token || !token.includes(".")) return null;
  const [encoded, providedSig] = token.split(".");
  if (!encoded || !providedSig) return null;

  const expectedSig = crypto
    .createHmac("sha256", getSessionSecret())
    .update(encoded)
    .digest("base64url");

  const a = Buffer.from(providedSig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as {
      sub?: string;
      usr?: string;
      exp?: number;
    };
    if (!parsed.sub || !parsed.exp || parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return { walletAddress: parsed.sub, username: parsed.usr };
  } catch {
    return null;
  }
}

export async function getServerSolanaSession(): Promise<{
  walletAddress: string;
  username?: string;
} | null> {
  const cookieStore = await cookies();
  const raw = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  return verifySessionToken(raw);
}
