import { NextRequest, NextResponse } from "next/server";
import { Keypair } from "@solana/web3.js";
import { getMarketOverview } from "@/lib/coingecko";
import { guardApiRequest } from "@/lib/api-guard";
import {
  createPaymentSession,
  listGoalJars,
  listSplitExpenses,
  logAlertDispatch,
} from "@/lib/db";
import {
  buildGoalJarAlertBody,
  buildPaydayDigestBody,
  buildSplitPayBody,
  sendEmailWithFallback,
} from "@/lib/emails";
import { sendAlertSchema } from "@/lib/schemas";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const guard = await guardApiRequest(request, { requireSolanaAuth: true });
  if (guard instanceof NextResponse) return guard;

  try {
    const raw = await request.json();
    const parsed = sendAlertSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid alert payload." },
        { status: 400 }
      );
    }

    const d = parsed.data;

    if (d.type === "payday-digest") {
      const market = await getMarketOverview();
      const htmlBody = buildPaydayDigestBody({
        monthlySavingsUsd: d.monthlySavingsUsd,
        currency: d.currency,
        fxRates: market.fxRates,
        assets: market.assets,
      });

      const result = await sendEmailWithFallback({
        to: d.email,
        subject: "Your Liwi Payday Compass — What's on sale today",
        badge: "Payday Compass",
        title: "Your Payday Purchasing Power Brief",
        bodyHtml: htmlBody,
      });

      logAlertDispatch(guard.userId, {
        type: d.type,
        recipientEmail: d.email,
        subject: result.subject,
        status: result.mode,
      });

      return NextResponse.json(result);
    }

    if (d.type === "goaljar-dip") {
      if (d.progressPct >= 100) {
        return NextResponse.json(
          { error: "Reminders are turned off once a GoalJar is completed." },
          { status: 400 }
        );
      }
      if (d.jarId) {
        const jar = listGoalJars(guard.userId).find((j) => j.id === d.jarId);
        if (
          jar &&
          (jar.withdrawn ||
            (jar.expiresAt && new Date(jar.expiresAt).getTime() <= Date.now()))
        ) {
          return NextResponse.json(
            { error: "Reminders are turned off for withdrawn or expired GoalJars." },
            { status: 400 }
          );
        }
      }

      const htmlBody = buildGoalJarAlertBody({
        jarName: d.jarName,
        assetSymbol: d.assetSymbol,
        progressPct: d.progressPct,
        currentValueFormatted: d.currentValueFormatted,
        targetFormatted: d.targetFormatted,
        discountVs30dPct: d.discountVs30dPct,
      });

      const result = await sendEmailWithFallback({
        to: d.email,
        subject: `GoalJar check-in: ${d.jarName} (${d.assetSymbol})`,
        badge: "GoalJar Alert",
        title: `${d.jarName} Market Update`,
        bodyHtml: htmlBody,
      });

      logAlertDispatch(guard.userId, {
        type: d.type,
        recipientEmail: d.email,
        subject: result.subject,
        status: result.mode,
      });

      return NextResponse.json(result);
    }

    if (d.expenseId) {
      const exp = listSplitExpenses(guard.userId).find((e) => e.id === d.expenseId);
      if (
        exp &&
        (exp.settled ||
          (exp.collectedUsd || 0) >= exp.amountUsd - 0.01 ||
          (exp.expiresAt && new Date(exp.expiresAt).getTime() <= Date.now()))
      ) {
        return NextResponse.json(
          { error: "Reminders are turned off for completed or expired SplitPay campaigns." },
          { status: 400 }
        );
      }
    }

    let payUrl: string | undefined;
    const targetEscrowOrWallet = (d.escrowPda || d.walletAddress || "").trim();
    if (d.expenseId && targetEscrowOrWallet && d.shareSol && d.shareUsd) {
      const now = Date.now();
      const expiresAtMs = now + 30 * 60 * 1000;
      const kp = await Keypair.generate();
      const refPubkey = kp.publicKey.toBase58();
      const sess = createPaymentSession({
        id: `ps_${now}_${Math.random().toString(36).slice(2, 8)}`,
        userId: guard.userId,
        mode: "split-payment",
        targetId: d.expenseId,
        referencePubkey: refPubkey,
        recipientWallet: targetEscrowOrWallet,
        expectedSol: d.shareSol,
        expectedUsd: d.shareUsd,
        addedUnits: 0,
        metadataJson: d.friendName ? JSON.stringify({ payerLabel: d.friendName }) : undefined,
        status: "pending",
        createdAt: new Date(now).toISOString(),
        expiresAt: new Date(expiresAtMs).toISOString(),
      });
      const baseOrigin = (d.originUrl || request.nextUrl.origin || "").replace(/\/$/, "");
      if (baseOrigin) {
        payUrl = `${baseOrigin}/pay?session=${encodeURIComponent(sess.id)}&ref=${encodeURIComponent(
          refPubkey
        )}&exp=${expiresAtMs}&mode=split-payment${
          d.escrowPda ? `&escrow=${encodeURIComponent(d.escrowPda)}` : ""
        }${
          d.walletAddress ? `&payout=${encodeURIComponent(d.walletAddress)}` : ""
        }${
          d.friendName ? `&for=${encodeURIComponent(d.friendName)}` : ""
        }&title=${encodeURIComponent(`Pay ${d.expenseTitle}`)}&sol=${d.shareSol}&fiat=${encodeURIComponent(
          d.shareFiatFormatted
        )}&to=${encodeURIComponent(targetEscrowOrWallet)}&by=${encodeURIComponent(d.paidBy)}`;
      }
    }

    const htmlBody = buildSplitPayBody({
      expenseTitle: d.expenseTitle,
      paidBy: d.paidBy,
      shareFiatFormatted: d.shareFiatFormatted,
      shareCryptoFormatted: d.shareCryptoFormatted,
      walletAddress: targetEscrowOrWallet || d.walletAddress,
      friendName: d.friendName,
      payUrl,
    });

    const result = await sendEmailWithFallback({
      to: d.email,
      subject: `Settle up on Liwi: ${d.expenseTitle} (${d.shareCryptoFormatted})`,
      badge: "SplitPay",
      title: `Settle up for ${d.expenseTitle}`,
      bodyHtml: htmlBody,
    });

    logAlertDispatch(guard.userId, {
      type: d.type,
      recipientEmail: d.email,
      subject: result.subject,
      status: result.mode,
    });

    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Unable to send alert." },
      { status: 500 }
    );
  }
}
