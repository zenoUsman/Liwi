import { NextRequest, NextResponse } from "next/server";
import { guardApiRequest } from "@/lib/api-guard";
import {
  claimPaymentSessionAtomic,
  listActivePendingSessions,
  purgeExpiredPaymentSessions,
  recordSplitContribution,
  recordVerifiedTransaction,
  topUpGoalJar,
} from "@/lib/db";
import { findConfirmedTxByReference, verifySolanaDevnetPayment } from "@/lib/solana-verify";

export const dynamic = "force-dynamic";

/**
 * Background Worker Validator Endpoint:
 * Protected strictly with `x-api-key: INTERNAL_API_KEY`.
 * 1. Removes all pending payment sessions that passed their 30-minute expiry window.
 * 2. Scans ONLY currently `pending` (unclaimed) sessions via Helius Devnet RPC using each session's
 *    unique Solana Pay `reference_pubkey`.
 * 3. Uses atomic SQLite `claimPaymentSessionAtomic` (`WHERE status = 'pending'`) so it NEVER
 *    clashes with a live user approving payment in the browser at the same moment.
 */
export async function POST(request: NextRequest) {
  const guard = await guardApiRequest(request, { requireSolanaAuth: false });
  if (guard instanceof NextResponse) return guard;

  const purgedExpired = purgeExpiredPaymentSessions();
  const pendingSessions = listActivePendingSessions();

  const confirmedSessions: Array<{ sessionId: string; mode: string; txSignature: string }> = [];

  for (const session of pendingSessions) {
    try {
      const found = await findConfirmedTxByReference(session.referencePubkey);
      if (!found?.signature) continue;

      const verified = await verifySolanaDevnetPayment({
        txSignature: found.signature,
        expectedRecipient: session.recipientWallet,
        minExpectedSol: session.expectedSol,
      });
      if (!verified.verified) continue;

      // Atomic claim: if the live user already confirmed this session, `claimed` is false -> skip!
      const claimed = claimPaymentSessionAtomic(session.id, found.signature);
      if (!claimed) continue;

      if (session.mode === "jar-topup") {
        topUpGoalJar(session.userId, session.targetId, session.addedUnits);
        recordVerifiedTransaction({
          txSignature: found.signature,
          userId: session.userId,
          purpose: "jar-topup",
          targetId: session.targetId,
          lamports: verified.lamportsTransferred,
        });
      } else if (session.mode === "jar-allocate" && session.metadataJson) {
        const meta = JSON.parse(session.metadataJson) as {
          updates?: Array<{ id: string; addedUnits: number }>;
        };
        for (const item of meta.updates || []) {
          topUpGoalJar(session.userId, item.id, item.addedUnits);
        }
        recordVerifiedTransaction({
          txSignature: found.signature,
          userId: session.userId,
          purpose: "jar-topup",
          targetId: "allocate-all",
          lamports: verified.lamportsTransferred,
        });
      } else if (session.mode === "split-payment") {
        let payerLabel = "Friend (QR)";
        if (session.metadataJson) {
          try {
            const meta = JSON.parse(session.metadataJson) as { payerLabel?: string };
            if (meta.payerLabel) payerLabel = meta.payerLabel;
          } catch {
            // ignore
          }
        }
        recordSplitContribution({
          userId: session.userId,
          expenseId: session.targetId,
          payerLabel,
          payerWallet: found.payer || session.referencePubkey,
          amountUsd: session.expectedUsd,
          amountSol: verified.solTransferred,
          txSignature: found.signature,
        });
        recordVerifiedTransaction({
          txSignature: found.signature,
          userId: session.userId,
          purpose: "split-payment",
          targetId: session.targetId,
          lamports: verified.lamportsTransferred,
        });
      }

      confirmedSessions.push({
        sessionId: session.id,
        mode: session.mode,
        txSignature: found.signature,
      });
    } catch {
      // keep scanning other pending sessions
    }
  }

  return NextResponse.json({
    ok: true,
    checkedAt: new Date().toISOString(),
    purgedExpired,
    checkedPending: pendingSessions.length,
    confirmedCount: confirmedSessions.length,
    confirmedSessions,
  });
}
