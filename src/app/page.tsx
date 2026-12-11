import { getMarketOverview } from "@/lib/coingecko";
import { getServerSolanaSession } from "@/lib/solana-auth";
import {
  getOrCreateUserProfile,
  getUserSettings,
  listCustomAssets,
  listGoalJars,
  listSplitExpenses,
} from "@/lib/db";
import { LiwiApp } from "@/components/LiwiApp";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const session = await getServerSolanaSession();
  const initialMarket = await getMarketOverview();

  if (!session?.walletAddress) {
    return (
      <LiwiApp
        initialMarket={initialMarket}
        initialSettings={{ currency: "usd", monthlySavingsUsd: 500 }}
        initialJars={[]}
        initialExpenses={[]}
        initialCustomAssets={[]}
        initialProfile={null}
      />
    );
  }

  const userId = session.walletAddress;
  const initialProfile = getOrCreateUserProfile(userId);
  const initialSettings = getUserSettings(userId);
  const initialJars = listGoalJars(userId);
  const initialExpenses = listSplitExpenses(userId);
  const initialCustomAssets = listCustomAssets(userId);

  return (
    <LiwiApp
      initialMarket={initialMarket}
      initialSettings={initialSettings}
      initialJars={initialJars}
      initialExpenses={initialExpenses}
      initialCustomAssets={initialCustomAssets}
      initialProfile={initialProfile}
    />
  );
}
