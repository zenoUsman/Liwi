import { NextRequest, NextResponse } from "next/server";
import { Keypair } from "@solana/web3.js";
import { guardApiRequest } from "@/lib/api-guard";
import {
  createPaymentSession,
  getPaymentSessionById,
  purgeExpiredPaymentSessions,
} from "@/lib/db";
import { createPaymentSessionSchema, paymentSessionIdSchema } from "@/lib/schemas";
import { PaymentSessionRecord } from "@/lib/types";

export const dynamic = "force-dynamic";

const THIRTY_MINUTES_MS = 30 * 60 * 1000;

export async function GET(request: NextRequest) {
  const guard = await guardApiRequest(request, { requireSolanaAuth: false });
  if (guard instanceof NextResponse) return guard;

  // Clean up any expired pending sessions first
  purgeExpiredPaymentSessions();

  const parsed = paymentSessionIdSchema.safeParse({
    sessionId: request.nextUrl.searchParams.get("id") || "",
  });
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid payment session id." }, { status: 400 });
  }

  const session = getPaymentSessionById(parsed.data.sessionId);
  if (!session || session.status === "expired") {
    return NextResponse.json(
      { error: "This payment link expired after 30 minutes and is now closed." },
      { status: 410 }
    );
  }

  return NextResponse.json({ session });
}

export async function POST(request: NextRequest) {
  const guard = await guardApiRequest(request, { requireSolanaAuth: true });
  if (guard instanceof NextResponse) return guard;

  try {
    // Purge expired sessions on creation to prevent spam accumulation
    purgeExpiredPaymentSessions();

    const raw = await request.json();
    const parsed = createPaymentSessionSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid payment session payload." },
        { status: 400 }
      );
    }

    const now = Date.now();
    const keypair = await Keypair.generate();
    const referencePubkey = keypair.publicKey.toBase58();
    const d = parsed.data;

    const record: PaymentSessionRecord = {
      id: `ps_${now}_${Math.random().toString(36).slice(2, 8)}`,
      userId: guard.userId,
      mode: d.mode,
      targetId: d.targetId,
      referencePubkey,
      recipientWallet: d.recipientWallet,
      expectedSol: d.expectedSol,
      expectedUsd: d.expectedUsd,
      addedUnits: d.addedUnits,
      metadataJson: d.metadataJson,
      status: "pending",
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + THIRTY_MINUTES_MS).toISOString(),
    };

    const created = createPaymentSession(record);
    return NextResponse.json({ session: created }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Unable to create payment session." },
      { status: 400 }
    );
  }
}
