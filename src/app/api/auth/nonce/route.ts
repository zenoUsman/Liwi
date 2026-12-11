import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { guardApiRequest } from "@/lib/api-guard";
import { saveAuthNonce } from "@/lib/db";
import { buildSolanaSignInMessage } from "@/lib/solana-auth";
import { nonceRequestSchema } from "@/lib/schemas";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const guard = await guardApiRequest(request, { requireSolanaAuth: false });
  if (guard instanceof NextResponse) return guard;

  try {
    const raw = await request.json();
    const parsed = nonceRequestSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid Solana wallet address." },
        { status: 400 }
      );
    }

    const nonce = crypto.randomBytes(16).toString("hex");
    saveAuthNonce(nonce, parsed.data.walletAddress, 300);
    const message = buildSolanaSignInMessage(parsed.data.walletAddress, nonce);

    return NextResponse.json({ nonce, message, network: "devnet" });
  } catch {
    return NextResponse.json({ error: "Unable to create sign-in challenge." }, { status: 400 });
  }
}
