import { NextRequest, NextResponse } from "next/server";
import { guardApiRequest } from "@/lib/api-guard";
import {
  claimPaymentSessionAtomic,
  createGoalJar,
  deleteGoalJar,
  getPaymentSessionById,
  listGoalJars,
  recordVerifiedTransaction,
  topUpGoalJar,
  withdrawGoalJar,
} from "@/lib/db";
import { verifyProgramTransaction, verifySolanaDevnetPayment } from "@/lib/solana-verify";
import {
  allocateJarsSchema,
  createJarSchema,
  deleteIdSchema,
  topUpJarSchema,
  withdrawJarSchema,
} from "@/lib/schemas";
import { GoalJar } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const guard = await guardApiRequest(request, { requireSolanaAuth: true });
  if (guard instanceof NextResponse) return guard;

  return NextResponse.json({ jars: listGoalJars(guard.userId) });
}

export async function POST(request: NextRequest) {
  const guard = await guardApiRequest(request, { requireSolanaAuth: true });
  if (guard instanceof NextResponse) return guard;

  try {
    const raw = await request.json();
    const parsed = createJarSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid GoalJar input." },
        { status: 400 }
      );
    }

    const d = parsed.data;
    const programId = process.env.NEXT_PUBLIC_LIWI_PROGRAM_ID?.trim();
    if (programId && !programId.startsWith("Liwi111")) {
      if (!d.createTxSignature || !d.onchainPda) {
        return NextResponse.json(
          { error: "On-chain create_goal_jar transaction signature and PDA are required." },
          { status: 402 }
        );
      }
      const check = await verifyProgramTransaction({
        txSignature: d.createTxSignature,
        expectedAccount: d.onchainPda,
      });
      if (!check.verified) {
        return NextResponse.json(
          { error: check.error || "On-chain GoalJar creation could not be verified." },
          { status: 402 }
        );
      }
    }

    const now = Date.now();
    const expiresAt = new Date(now + d.expiresInDays * 24 * 60 * 60 * 1000).toISOString();

    const jar: GoalJar = {
      id: `jar-${now}-${Math.random().toString(36).slice(2, 6)}`,
      name: d.name,
      emoji: d.emoji,
      targetFiatUsd: d.targetFiatUsd,
      assetId: d.assetId,
      assetSymbol: d.assetSymbol.toUpperCase(),
      assetUnits: d.assetUnits,
      monthlyContributionUsd: d.monthlyContributionUsd,
      dipAlertPct: d.dipAlertPct,
      expiresAt,
      withdrawn: false,
      onchainPda: d.onchainPda,
      onchainSeed: d.onchainSeed,
      createTxSignature: d.createTxSignature,
      createdAt: new Date(now).toISOString(),
    };

    const created = createGoalJar(guard.userId, jar);
    return NextResponse.json({ jar: created }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Unable to create GoalJar." },
      { status: 400 }
    );
  }
}

export async function PATCH(request: NextRequest) {
  const guard = await guardApiRequest(request, { requireSolanaAuth: true });
  if (guard instanceof NextResponse) return guard;

  try {
    const raw = await request.json();

    // GoalJar Withdraw / Cashback
    if (raw?.action === "withdraw") {
      const parsed = withdrawJarSchema.safeParse(raw);
      if (!parsed.success) {
        return NextResponse.json({ error: "Valid jar id is required." }, { status: 400 });
      }
      if (parsed.data.txSignature) {
        const check = await verifyProgramTransaction({ txSignature: parsed.data.txSignature });
        if (!check.verified) {
          return NextResponse.json(
            { error: check.error || "On-chain withdraw transaction verification failed." },
            { status: 402 }
          );
        }
      }
      const updated = withdrawGoalJar(guard.userId, parsed.data.id);
      if (!updated) return NextResponse.json({ error: "GoalJar not found." }, { status: 404 });
      return NextResponse.json({ jar: updated });
    }

    // Optional 30-min payment session check (rejects expired sessions!)
    const sessionId = typeof raw?.sessionId === "string" ? raw.sessionId.trim() : "";
    if (sessionId) {
      const sess = getPaymentSessionById(sessionId);
      if (!sess || sess.status === "expired") {
        return NextResponse.json(
          { error: "This payment session expired after 30 minutes and is closed." },
          { status: 410 }
        );
      }
      if (sess.status === "confirmed") {
        return NextResponse.json({
          jars: listGoalJars(guard.userId),
          alreadyConfirmed: true,
        });
      }
    }

    if (raw?.action === "allocate-all") {
      const parsed = allocateJarsSchema.safeParse(raw);
      if (!parsed.success) {
        return NextResponse.json(
          { error: parsed.error.issues[0]?.message || "Invalid allocation payload." },
          { status: 400 }
        );
      }

      const { updates, txSignature, expectedRecipient, expectedSol } = parsed.data;
      const existingById = new Map(listGoalJars(guard.userId).map((j) => [j.id, j]));
      const nowMs = Date.now();
      for (const item of updates) {
        const targetJar = existingById.get(item.id);
        if (!targetJar) {
          return NextResponse.json({ error: "One or more GoalJars were not found." }, { status: 404 });
        }
        if (targetJar.withdrawn) {
          return NextResponse.json(
            { error: `"${targetJar.name}" is already withdrawn and cannot be funded.` },
            { status: 400 }
          );
        }
        if (targetJar.expiresAt && new Date(targetJar.expiresAt).getTime() <= nowMs) {
          return NextResponse.json(
            { error: `"${targetJar.name}" has expired and cannot be funded.` },
            { status: 400 }
          );
        }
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
        return NextResponse.json({
          jars: listGoalJars(guard.userId),
          alreadyConfirmed: true,
        });
      }

      for (const item of updates) {
        topUpGoalJar(guard.userId, item.id, item.addedUnits);
      }

      recordVerifiedTransaction({
        txSignature,
        userId: guard.userId,
        purpose: "jar-topup",
        targetId: "allocate-all",
        lamports: check.lamportsTransferred,
      });

      return NextResponse.json({
        jars: listGoalJars(guard.userId),
        verifiedTx: { signature: txSignature, explorerUrl: check.explorerUrl, sol: check.solTransferred },
      });
    }

    const parsed = topUpJarSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid top-up payload." },
        { status: 400 }
      );
    }

    const { id, addedUnits, txSignature, expectedRecipient, expectedSol } = parsed.data;
    const existingJar = listGoalJars(guard.userId).find((j) => j.id === id);
    if (!existingJar) {
      return NextResponse.json({ error: "GoalJar not found." }, { status: 404 });
    }
    if (existingJar.withdrawn) {
      return NextResponse.json({ error: "This GoalJar is already closed." }, { status: 400 });
    }
    const paidUsd = Number(raw?.paidUsd || 0);
    if (paidUsd > 0 && existingJar.assetUnits > 0) {
      const impliedUnitPrice = addedUnits > 0 ? paidUsd / addedUnits : 0;
      const projectedUsd = (existingJar.assetUnits + addedUnits) * impliedUnitPrice;
      if (impliedUnitPrice > 0 && projectedUsd > existingJar.targetFiatUsd + 0.05) {
        const rem = Math.max(0, existingJar.targetFiatUsd - existingJar.assetUnits * impliedUnitPrice);
        return NextResponse.json(
          {
            error: `Deposit exceeds the GoalJar target ($${rem.toFixed(2)} remaining).`,
          },
          { status: 400 }
        );
      }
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
      const existing = listGoalJars(guard.userId).find((j) => j.id === id);
      return NextResponse.json({ jar: existing, alreadyConfirmed: true });
    }

    const updated = topUpGoalJar(guard.userId, id, addedUnits);
    if (!updated) {
      return NextResponse.json({ error: "GoalJar not found." }, { status: 404 });
    }

    recordVerifiedTransaction({
      txSignature,
      userId: guard.userId,
      purpose: "jar-topup",
      targetId: id,
      lamports: check.lamportsTransferred,
    });

    return NextResponse.json({
      jar: updated,
      verifiedTx: { signature: txSignature, explorerUrl: check.explorerUrl, sol: check.solTransferred },
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Unable to verify and update GoalJar." },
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
    return NextResponse.json({ error: "Valid jar id is required." }, { status: 400 });
  }

  const deleted = deleteGoalJar(guard.userId, parsed.data.id);
  return NextResponse.json({ deleted });
}
