import { z } from "zod";

export const fiatCodeSchema = z.enum(["usd", "pkr", "eur", "gbp", "inr", "aed"]);

export const solanaAddressSchema = z
  .string()
  .trim()
  .min(32, "Invalid Solana address")
  .max(48, "Invalid Solana address")
  .regex(/^[1-9A-HJ-NP-Za-km-z]+$/, "Invalid Base58 Solana address");

export const solanaSignatureSchema = z
  .string()
  .trim()
  .min(64, "Invalid Solana transaction signature")
  .max(100, "Invalid Solana transaction signature")
  .regex(/^[1-9A-HJ-NP-Za-km-z]+$/, "Invalid Base58 signature");

export const nonceRequestSchema = z.object({
  walletAddress: solanaAddressSchema,
});

export const verifyLoginSchema = z.object({
  walletAddress: solanaAddressSchema,
  nonce: z.string().trim().min(16).max(128),
  signature: solanaSignatureSchema,
});

export const updateUsernameSchema = z.object({
  username: z
    .string()
    .trim()
    .min(2, "Username must be at least 2 characters")
    .max(24, "Username must be 24 characters or less")
    .regex(/^[a-zA-Z0-9_.-]+$/, "Only letters, numbers, _, ., and - are allowed"),
});

export const updateSettingsSchema = z.object({
  currency: fiatCodeSchema,
  monthlySavingsUsd: z.number().finite().min(0).max(1_000_000),
});

export const searchAssetsSchema = z.object({
  query: z.string().trim().min(2).max(80),
});

export const createJarSchema = z
  .object({
    name: z.string().trim().min(1, "Jar name is required").max(60),
    emoji: z.string().trim().min(1).max(24).default("target"),
    targetFiatUsd: z.number().finite().min(10, "Minimum target is $10").max(1_000_000),
    assetId: z.string().trim().min(1).max(120),
    assetSymbol: z.string().trim().min(1).max(24),
    assetUnits: z.number().finite().min(0).max(1_000_000_000_000),
    monthlyContributionUsd: z.number().finite().min(1, "Minimum top-up is $1").max(1_000_000),
    dipAlertPct: z.number().finite().min(-90).max(0).optional().default(-4),
    expiresInDays: z.number().int().min(1).max(365).optional().default(30),
    onchainPda: solanaAddressSchema.optional(),
    onchainSeed: z.string().trim().min(1).max(32).optional(),
    createTxSignature: solanaSignatureSchema.optional(),
  })
  .refine((d) => d.monthlyContributionUsd <= d.targetFiatUsd, {
    message: "Minimum top-up cannot exceed goal target",
    path: ["monthlyContributionUsd"],
  });

export const topUpJarSchema = z.object({
  id: z.string().trim().min(1).max(80),
  addedUnits: z.number().finite().positive("Added units must be greater than 0"),
  txSignature: solanaSignatureSchema,
  expectedRecipient: solanaAddressSchema,
  expectedSol: z.number().finite().positive().max(10_000),
});

export const allocateJarsSchema = z.object({
  action: z.literal("allocate-all"),
  updates: z
    .array(
      z.object({
        id: z.string().trim().min(1).max(80),
        addedUnits: z.number().finite().positive(),
      })
    )
    .min(1)
    .max(50),
  txSignature: solanaSignatureSchema,
  expectedRecipient: solanaAddressSchema,
  expectedSol: z.number().finite().positive().max(10_000),
});

export const deleteIdSchema = z.object({
  id: z.string().trim().min(1).max(80),
});

export const createExpenseSchema = z.object({
  title: z.string().trim().min(1, "Title is required").max(80),
  category: z.enum(["dinner", "rent", "trip", "subscription", "other"]),
  amountUsd: z.number().finite().min(1, "Minimum total is $1").max(100_000),
  paidBy: z.string().trim().min(1).max(40),
  participants: z
    .array(z.string().trim().min(1).max(40))
    .min(2, "At least 2 participants required")
    .max(20, "Maximum 20 participants"),
  settleAssetId: z.string().trim().min(1).max(120),
  settleAssetSymbol: z.string().trim().min(1).max(24),
  recipientWallet: z
    .union([solanaAddressSchema, z.literal(""), z.undefined()])
    .optional(),
  expiresInHours: z.number().int().min(1).max(720).optional().default(72),
  onchainPda: solanaAddressSchema.optional(),
  onchainSeed: z.string().trim().min(1).max(32).optional(),
  createTxSignature: solanaSignatureSchema.optional(),
});

export const createPaymentSessionSchema = z.object({
  mode: z.enum(["jar-topup", "split-payment", "jar-allocate"]),
  targetId: z.string().trim().min(1).max(80),
  recipientWallet: solanaAddressSchema,
  expectedSol: z.number().finite().positive().max(10_000),
  expectedUsd: z.number().finite().positive().max(1_000_000),
  addedUnits: z.number().finite().nonnegative().optional().default(0),
  metadataJson: z.string().max(4000).optional(),
});

export const paymentSessionIdSchema = z.object({
  sessionId: z.string().trim().min(4).max(80),
});

export const withdrawJarSchema = z.object({
  id: z.string().trim().min(1).max(80),
  action: z.literal("withdraw"),
  txSignature: solanaSignatureSchema.optional(),
});

export const claimSplitCashbackSchema = z.object({
  id: z.string().trim().min(1).max(80),
  action: z.literal("cashback"),
});

export const settleExpenseSchema = z.object({
  id: z.string().trim().min(1).max(80),
  action: z.literal("settle"),
  txSignature: solanaSignatureSchema,
  expectedRecipient: solanaAddressSchema,
  expectedSol: z.number().finite().positive().max(10_000),
});

export const reopenExpenseSchema = z.object({
  id: z.string().trim().min(1).max(80),
  action: z.literal("reopen"),
});

export const marketAssetSchema = z.object({
  id: z.string().trim().min(1).max(120),
  symbol: z.string().trim().min(1).max(24),
  name: z.string().trim().min(1).max(120),
  image: z.string().url().optional(),
  category: z.enum(["stable", "gold", "major", "solana", "long-tail"]),
  priceUsd: z.number().finite().nonnegative(),
  change24h: z.number().finite(),
  change7d: z.number().finite(),
  change30d: z.number().finite(),
  marketCapUsd: z.number().finite().nonnegative(),
  volume24hUsd: z.number().finite().nonnegative(),
  sparkline7d: z.array(z.number().finite()).max(200),
  discountVs30dPct: z.number().finite(),
  valueZone: z.enum(["on-sale", "fair", "heated"]),
  source: z.enum(["coingecko-v3", "geckoterminal-v2", "fallback"]),
});

export const sendAlertSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("payday-digest"),
    email: z.string().trim().email("Enter a valid email address"),
    currency: fiatCodeSchema,
    monthlySavingsUsd: z.number().finite().min(0).max(1_000_000),
  }),
  z.object({
    type: z.literal("goaljar-dip"),
    email: z.string().trim().email("Enter a valid email address"),
    jarId: z.string().trim().max(80).optional(),
    jarName: z.string().trim().min(1).max(80),
    assetSymbol: z.string().trim().min(1).max(24),
    progressPct: z.number().finite().min(0).max(100),
    currentValueFormatted: z.string().trim().min(1).max(40),
    targetFormatted: z.string().trim().min(1).max(40),
    discountVs30dPct: z.number().finite(),
  }),
  z.object({
    type: z.literal("splitpay-reminder"),
    email: z.string().trim().email("Enter a valid email address"),
    expenseTitle: z.string().trim().min(1).max(80),
    paidBy: z.string().trim().min(1).max(40),
    shareFiatFormatted: z.string().trim().min(1).max(40),
    shareCryptoFormatted: z.string().trim().min(1).max(40),
    walletAddress: z.string().trim().max(64).optional(),
    friendName: z.string().trim().max(40).optional(),
    expenseId: z.string().trim().max(80).optional(),
    escrowPda: z.string().trim().max(64).optional(),
    shareUsd: z.number().finite().positive().optional(),
    shareSol: z.number().finite().positive().optional(),
    originUrl: z.string().trim().max(200).optional(),
  }),
]);

export const confirmPaymentSessionSchema = z.object({
  sessionId: z.string().trim().min(6).max(80),
  txSignature: solanaSignatureSchema,
  payerLabel: z.string().trim().min(1).max(40).optional(),
  payerWallet: solanaAddressSchema.optional(),
});
