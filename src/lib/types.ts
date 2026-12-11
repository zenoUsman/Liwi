export type FiatCode = "usd" | "pkr" | "eur" | "gbp" | "inr" | "aed";

export interface CurrencyConfig {
  code: FiatCode;
  symbol: string;
  name: string;
  locale: string;
  fallbackRateFromUsd: number;
}

export type AssetCategory = "stable" | "gold" | "major" | "solana" | "long-tail";

export interface MarketAsset {
  id: string;
  symbol: string;
  name: string;
  image?: string;
  category: AssetCategory;
  priceUsd: number;
  change24h: number;
  change7d: number;
  change30d: number;
  high24h?: number;
  low24h?: number;
  marketCapUsd: number;
  volume24hUsd: number;
  sparkline7d: number[];
  discountVs30dPct: number;
  valueZone: "on-sale" | "fair" | "heated";
  source: "coingecko-v3" | "geckoterminal-v2" | "fallback";
}

export interface SolanaPool {
  id: string;
  address: string;
  name: string;
  baseSymbol: string;
  quoteSymbol: string;
  dex: string;
  priceUsd: number;
  change24h: number;
  volume24hUsd: number;
  liquidityUsd: number;
  buys24h: number;
  sells24h: number;
  buyRatioPct: number;
  healthScore: number;
  source: "geckoterminal-v2" | "fallback";
}

export interface MarketPayload {
  updatedAt: string;
  source: "live" | "cached" | "fallback";
  fxRates: Record<FiatCode, number>;
  assets: MarketAsset[];
  solanaPools: SolanaPool[];
  note?: string;
}

export interface UserProfile {
  walletAddress: string;
  username: string;
  network: "devnet";
  createdAt: string;
}

export interface PaydayCard {
  id: string;
  title: string;
  riskStyle: "steady" | "balanced" | "growth";
  monthlySavingsUsd: number;
  currency: FiatCode;
  highlightAssetSymbol: string;
  createdAt: string;
}

export interface GoalJar {
  id: string;
  name: string;
  emoji: string;
  targetFiatUsd: number;
  assetId: string;
  assetSymbol: string;
  assetUnits: number;
  monthlyContributionUsd: number;
  dipAlertPct: number;
  expiresAt?: string;
  withdrawn?: boolean;
  onchainPda?: string;
  onchainSeed?: string;
  createTxSignature?: string;
  createdAt: string;
}

export interface SplitContributionRecord {
  id: string;
  expenseId: string;
  payerLabel: string;
  payerWallet: string;
  amountUsd: number;
  amountSol: number;
  txSignature: string;
  refunded: boolean;
  createdAt: string;
}

export interface SplitExpense {
  id: string;
  title: string;
  category: "dinner" | "rent" | "trip" | "subscription" | "other";
  amountUsd: number;
  collectedUsd: number;
  paidBy: string;
  participants: string[];
  settleAssetId: string;
  settleAssetSymbol: string;
  recipientWallet?: string;
  settled: boolean;
  expiresAt?: string;
  onchainPda?: string;
  onchainSeed?: string;
  createTxSignature?: string;
  contributions?: SplitContributionRecord[];
  createdAt: string;
}

export interface PaymentSessionRecord {
  id: string;
  userId: string;
  mode: "jar-topup" | "split-payment" | "jar-allocate";
  targetId: string;
  referencePubkey: string;
  recipientWallet: string;
  expectedSol: number;
  expectedUsd: number;
  addedUnits: number;
  metadataJson?: string;
  status: "pending" | "confirmed" | "expired";
  txSignature?: string;
  createdAt: string;
  expiresAt: string;
}
