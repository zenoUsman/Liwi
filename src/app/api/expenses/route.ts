import { NextRequest, NextResponse } from "next/server";
import { guardApiRequest } from "@/lib/api-guard";
import {
  claimPaymentSessionAtomic,
  createSplitExpense,
  deleteSplitExpense,
  getPaymentSessionById,
  listSplitExpenses,
  recordSplitContribution,
  recordVerifiedTransaction,
  refundExpiredSplitContributions,
  toggleSplitExpenseSettled,
} from "@/lib/db";
import { verifyProgramTransaction, verifySolanaDevnetPayment } from "@/lib/solana-verify";
import {
  claimSplitCashbackSchema,
  createExpenseSchema,
  deleteIdSchema,
  reopenExpenseSchema,
  settleExpenseSchema,
} from "@/lib/schemas";
import { SplitExpense } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const guard = await guardApiRequest(request, { requireSolanaAuth: true });
  if (guard instanceof NextResponse) return guard;

  return NextResponse.json({ expenses: listSplitExpenses(guard.userId) });
}

export async function POST(request: NextRequest) {
  const guard = await guardApiRequest(request, { requireSolanaAuth: true });
  if (guard instanceof NextResponse) return guard;

  try {
    const raw = await request.json();
    const parsed = createExpenseSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid expense payload." },
        { status: 400 }
      );
    }

    const d = parsed.data;
    const programId = process.env.NEXT_PUBLIC_LIWI_PROGRAM_ID?.trim();
    if (programId && !programId.startsWith("Liwi111")) {
      if (!d.createTxSignature || !d.onchainPda) {
        return NextResponse.json(
          { error: "On-chain create_split_campaign transaction signature and PDA are required." },
          { status: 402 }
        );
      }
      const check = await verifyProgramTransaction({
        txSignature: d.createTxSignature,
        expectedAccount: d.onchainPda,
      });
      if (!check.verified) {
        return NextResponse.json(
          { error: check.error || "On-chain SplitPay campaign creation could not be verified." },
          { status: 402 }
        );
      }
    }

    const now = Date.now();
    const expiresAt = new Date(now + d.expiresInHours * 60 * 60 * 1000).toISOString();

    const expense: SplitExpense = {
      id: `exp-${now}-${Math.random().toString(36).slice(2, 6)}`,
      title: d.title,
      category: d.category,
      amountUsd: d.amountUsd,
      collectedUsd: 0,
      paidBy: d.paidBy,
      participants: d.participants,
      settleAssetId: d.settleAssetId,
      settleAssetSymbol: d.settleAssetSymbol.toUpperCase(),
      recipientWallet: d.recipientWallet || undefined,
      settled: false,
      expiresAt,
      onchainPda: d.onchainPda,
      onchainSeed: d.onchainSeed,
      createTxSignature: d.createTxSignature,
      contributions: [],
      createdAt: new Date(now).toISOString(),
    };

    const created = createSplitExpense(guard.userId, expense);
    return NextResponse.json({ expense: created }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Unable to create expense." },
      { status: 400 }
    );
  }
}

export async function PATCH(request: NextRequest) {
  const guard = await guardApiRequest(request, { requireSolanaAuth: true });
  if (guard instanceof NextResponse) return guard;

  try {
    const raw = await request.json();

    if (raw?.action === "reopen") {
      const parsed = reopenExpenseSchema.safeParse(raw);
      if (!parsed.success) {
        return NextResponse.json({ error: "Valid expense id is required." }, { status: 400 });
      }
      const updated = toggleSplitExpenseSettled(guard.userId, parsed.data.id);
      if (!updated) return NextResponse.json({ error: "Expense not found." }, { status: 404 });
      return NextResponse.json({ expense: updated });
    }

    if (raw?.action === "cashback") {
      const parsed = claimSplitCashbackSchema.safeParse(raw);
      if (!parsed.success) {
        return NextResponse.json({ error: "Valid expense id is required." }, { status: 400 });
      }
      const updated = refundExpiredSplitContributions(guard.userId, parsed.data.id);
      if (!updated) {
        return NextResponse.json(
          { error: "Cannot refund: split is already settled or not found." },
          { status: 400 }
        );
      }
      return NextResponse.json({ expense: updated });
    }

    // Optional 30-min payment session check (rejects expired sessions!)
    const sessionId = typeof raw?.sessionId === "string" ? raw.sessionId.trim() : "";
    if (sessionId) {
      const sess = getPaymentSessionById(sessionId);
      if (!sess || sess.status === "expired") {
        return NextResponse.json(
          { error: "This payment link expired after 30 minutes and is closed." },
          { status: 410 }
        );
      }
      if (sess.status === "confirmed") {
        const existing = listSplitExpenses(guard.userId).find((e) => e.id === raw?.id);
        return NextResponse.json({ expense: existing, alreadyConfirmed: true });
      }
    }

    const parsed = settleExpenseSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid settlement payload." },
        { status: 400 }
      );
    }

    const { id, txSignature, expectedRecipient, expectedSol } = parsed.data;
    const paidUsd = Math.max(0.01, Number(raw?.paidUsd || 0));
    const payerLabel = String(raw?.payerLabel || "Contributor").trim().slice(0, 40);

    const existingExp = listSplitExpenses(guard.userId).find((e) => e.id === id);
    if (!existingExp) {
      return NextResponse.json({ error: "SplitPay campaign not found." }, { status: 404 });
    }
    if (existingExp.settled) {
      return NextResponse.json(
        { error: "This SplitPay campaign is already full and settled." },
        { status: 400 }
      );
    }
    const remainingUsd = Math.max(0, existingExp.amountUsd - (existingExp.collectedUsd || 0));
    if (paidUsd > remainingUsd + 0.05) {
      return NextResponse.json(
        {
          error: `Amount ($${paidUsd.toFixed(2)}) exceeds the remaining SplitPay target ($${remainingUsd.toFixed(2)} left).`,
        },
        { status: 400 }
      );
    }

    const check = await verifySolanaDevnetPayment({
      txSignature,
      expectedRecipient,
      minExpectedSol: expectedSol,
    });

    if (!check.verified) {
      return NextResponse.json(
        { error: check.error || "On-chain payment verification failed.", explorerUrl: check.explorerUrl },
        { status: 402 }
      );
    }

    if (sessionId && !claimPaymentSessionAtomic(sessionId, txSignature)) {
      const existing = listSplitExpenses(guard.userId).find((e) => e.id === id);
      return NextResponse.json({ expense: existing, alreadyConfirmed: true });
    }

    const updated = recordSplitContribution({
      userId: guard.userId,
      expenseId: id,
      payerLabel,
      payerWallet: guard.userId,
      amountUsd: paidUsd,
      amountSol: check.solTransferred,
      txSignature,
    });

    if (!updated) {
      return NextResponse.json({ error: "Expense not found." }, { status: 404 });
    }

    recordVerifiedTransaction({
      txSignature,
      userId: guard.userId,
      purpose: "split-payment",
      targetId: id,
      lamports: check.lamportsTransferred,
    });

    return NextResponse.json({
      expense: updated,
      verifiedTx: { signature: txSignature, explorerUrl: check.explorerUrl, sol: check.solTransferred },
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Unable to verify and settle expense." },
      { status: 400 }
    );
  }
}

export async function DELETE(request: NextRequest) {
  const guard = await guardApiRequest(request, { requireSolanaAuth: true });
  if (guard instanceof NextResponse) return guard;

  const parsed = deleteIdSchema.safeParse({
    id: request.nextUrl.searchParams.get("id") || "",
  });
  if (!parsed.success) {
    return NextResponse.json({ error: "Valid expense id is required." }, { status: 400 });
  }

  const deleted = deleteSplitExpense(guard.userId, parsed.data.id);
  return NextResponse.json({ deleted });
}
