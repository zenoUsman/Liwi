import { NextRequest, NextResponse } from "next/server";
import { guardApiRequest } from "@/lib/api-guard";
import { getMarketOverview } from "@/lib/coingecko";
import {
  listGoalJars,
  listSplitExpenses,
  syncGoalJarFromOnchain,
  syncSplitExpenseFromOnchain,
} from "@/lib/db";
import { getOnchainGoalJarState, getOnchainSplitState } from "@/lib/solana-verify";

export const dynamic = "force-dynamic";

/**
 * Syncs all on-chain GoalJar and SplitPay escrow PDAs for the authenticated user
 * directly from the Solana Devnet smart contract so SQLite & UI always reflect
 * the true on-chain balance, withdrawn/settled status, and expiration timestamp.
 */
export async function POST(request: NextRequest) {
  const guard = await guardApiRequest(request, { requireSolanaAuth: true });
  if (guard instanceof NextResponse) return guard;

  const jars = listGoalJars(guard.userId);
  const expenses = listSplitExpenses(guard.userId);
  const market = await getMarketOverview().catch(() => null);
  const priceById = new Map((market?.assets || []).map((a) => [a.id, a.priceUsd]));

  let syncedJars = 0;
  let syncedSplits = 0;

  await Promise.all([
    ...jars
      .filter((jar) => Boolean(jar.onchainPda))
      .map(async (jar) => {
        if (!jar.onchainPda) return;
        const st = await getOnchainGoalJarState(jar.onchainPda);
        if (!st) return;

        let syncedUnits = st.collectedSol;
        if (jar.assetId !== "solana") {
          const assetPrice = priceById.get(jar.assetId) || 1;
          const ratio = st.targetLamports > 0 ? st.collectedLamports / st.targetLamports : 0;
          syncedUnits = (jar.targetFiatUsd * ratio) / Math.max(assetPrice, 0.00000001);
        }

        syncGoalJarFromOnchain({
          userId: guard.userId,
          jarId: jar.id,
          assetUnits: st.withdrawn ? 0 : syncedUnits,
          withdrawn: st.withdrawn,
          expiresAtIso:
            st.expiresAtUnix > 0 ? new Date(st.expiresAtUnix * 1000).toISOString() : undefined,
        });
        syncedJars++;
      }),
    ...expenses
      .filter((exp) => Boolean(exp.onchainPda))
      .map(async (exp) => {
        if (!exp.onchainPda) return;
        const st = await getOnchainSplitState(exp.onchainPda);
        if (!st) return;

        const ratio = st.totalLamports > 0 ? Math.min(1, st.collectedLamports / st.totalLamports) : 0;
        const syncedCollectedUsd = st.settled
          ? exp.amountUsd
          : Number((exp.amountUsd * ratio).toFixed(2));

        syncSplitExpenseFromOnchain({
          userId: guard.userId,
          expenseId: exp.id,
          collectedUsd: syncedCollectedUsd,
          settled: st.settled,
          expiresAtIso:
            st.expiresAtUnix > 0 ? new Date(st.expiresAtUnix * 1000).toISOString() : undefined,
        });
        syncedSplits++;
      }),
  ]);

  return NextResponse.json({
    ok: true,
    syncedJars,
    syncedSplits,
    jars: listGoalJars(guard.userId),
    expenses: listSplitExpenses(guard.userId),
  });
}
