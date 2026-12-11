import { NextRequest, NextResponse } from "next/server";
import { guardApiRequest } from "@/lib/api-guard";
import { consumeAuthNonce, getOrCreateUserProfile } from "@/lib/db";
import {
  buildSolanaSignInMessage,
  createSessionToken,
  verifySignedNonce,
  verifySolanaSignature,
} from "@/lib/solana-auth";
import { verifyLoginSchema } from "@/lib/schemas";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const guard = await guardApiRequest(request, { requireSolanaAuth: false });
  if (guard instanceof NextResponse) return guard;

  try {
    const raw = await request.json();
    const parsed = verifyLoginSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid sign-in payload." },
        { status: 400 }
      );
    }

    const { walletAddress, nonce, signature } = parsed.data;
    let validNonce = false;
    try {
      validNonce = consumeAuthNonce(nonce, walletAddress);
    } catch {
      // fallback to stateless HMAC nonce verification below
    }
    if (!validNonce) {
      validNonce = verifySignedNonce(nonce, walletAddress);
    }
    if (!validNonce) {
      return NextResponse.json(
        { error: "Sign-in challenge expired or already used. Please try again." },
        { status: 401 }
      );
    }

    const message = buildSolanaSignInMessage(walletAddress, nonce);
    const verified = verifySolanaSignature({
      walletAddress,
      message,
      signatureBase58: signature,
    });

    if (!verified) {
      return NextResponse.json(
        { error: "Solana Ed25519 signature verification failed." },
        { status: 401 }
      );
    }

    const profile = getOrCreateUserProfile(walletAddress);
    const sessionToken = createSessionToken(walletAddress);

    return NextResponse.json({ authenticated: true, profile, sessionToken });
  } catch {
    return NextResponse.json({ error: "Authentication failed." }, { status: 400 });
  }
}
