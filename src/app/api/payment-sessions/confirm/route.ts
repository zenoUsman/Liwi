import { NextRequest, NextResponse } from "next/server";
import { guardApiRequest } from "@/lib/api-guard";
import {
  claimPaymentSessionAtomic,
  getPaymentSessionById,
  isTxSignatureUsed,
  purgeExpiredPaymentSessions,
  recordSplitContribution,
  recordVerifiedTransaction,
  topUpGoalJar,
} from "@/lib/db";
import { confirmPaymentSessionSchema } from "@/lib/schemas";
import { verifySolanaDevnetPayment } from "@/lib/solana-verify";

export const dynamic = "force-dynamic";

/**
 * Friend-facing session confirmation endpoint (called via Server Action with x-api-key).
 * Does NOT require a Liwi login — security is enforced by verifying the actual on-chain
 * Solana Devnet transaction via Helius RPC against the session's escrow/recipient and amount,
 * plus the 30-minute session expiry window and atomic claim lock.
 */
export async function POST(request: NextRequest) {
  const guard = await guardApiRequest(request, { requireSolanaAuth: false });
  if (guard instanceof NextResponse) return guard;

  purgeExpiredPaymentSessions();

  try {
    const raw = await request.json();
    const parsed = confirmPaymentSessionSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid confirmation payload." },
        { status: 400 }
      );
    }

    const { sessionId, txSignature, payerLabel: inputLabel, payerWallet } = parsed.data;
    const session = getPaymentSessionById(sessionId);

    if (!session) {
      return NextResponse.json(
        { error: "This 30-minute payment link has expired or does not exist. Please do not send funds." },
        { status: 410 }
      );
    }

    if (session.status === "confirmed") {
      return NextResponse.json({
        ok: true,
        alreadyConfirmed: true,
        explorerUrl: `https://explorer.solana.com/tx/${encodeURIComponent(
          session.txSignature || txSignature
        )}?cluster=devnet`,
      });
    }

    if (session.status === "expired" || new Date(session.expiresAt).getTime() <= Date.now()) {
      return NextResponse.json(
        { error: "This 30-minute payment link has expired. Please do not send funds now." },
        { status: 410 }
      );
    }

    if (isTxSignatureUsed(txSignature)) {
      return NextResponse.json(
        { error: "This Solana transaction signature has already been claimed." },
        { status: 409 }
      );
    }

    const verified = await verifySolanaDevnetPayment({
      txSignature,
      expectedRecipient: session.recipientWallet,
      minExpectedSol: session.expectedSol,
    });

    if (!verified.verified) {
      return NextResponse.json(
        { error: verified.error || "On-chain Solana Devnet verification failed." },
        { status: 400 }
      );
    }

    const claimed = claimPaymentSessionAtomic(session.id, txSignature);
    if (!claimed) {
      return NextResponse.json({
        ok: true,
        alreadyConfirmed: true,
        explorerUrl: verified.explorerUrl,
      });
    }

    let resolvedLabel = (inputLabel || "").trim();
    if (!resolvedLabel && session.metadataJson) {
      try {
        const meta = JSON.parse(session.metadataJson) as { payerLabel?: string };
        if (meta.payerLabel) resolvedLabel = meta.payerLabel.trim();
      } catch {
        // ignore
      }
    }
    if (!resolvedLabel) resolvedLabel = "Friend (QR)";

    if (session.mode === "split-payment") {
      recordSplitContribution({
        userId: session.userId,
        expenseId: session.targetId,
        payerLabel: resolvedLabel,
        payerWallet: payerWallet || session.referencePubkey,
        amountUsd: session.expectedUsd,
        amountSol: verified.solTransferred,
        txSignature,
      });
      recordVerifiedTransaction({
        txSignature,
        userId: session.userId,
        purpose: "split-payment",
        targetId: session.targetId,
        lamports: verified.lamportsTransferred,
      });
    } else if (session.mode === "jar-topup") {
      topUpGoalJar(session.userId, session.targetId, session.addedUnits);
      recordVerifiedTransaction({
        txSignature,
        userId: session.userId,
        purpose: "jar-topup",
        targetId: session.targetId,
        lamports: verified.lamportsTransferred,
      });
    }

    return NextResponse.json({
      ok: true,
      payerLabel: resolvedLabel,
      explorerUrl: verified.explorerUrl,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Unable to confirm payment session." },
      { status: 400 }
    );
  }
}
