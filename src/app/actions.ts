"use server";

import { cookies, headers } from "next/headers";
import { getInternalApiKey } from "@/lib/api-guard";
import { createSessionToken, getServerSolanaSession, SESSION_COOKIE_NAME } from "@/lib/solana-auth";
import {
  allocateJarsSchema,
  claimSplitCashbackSchema,
  confirmPaymentSessionSchema,
  createExpenseSchema,
  createJarSchema,
  createPaymentSessionSchema,
  deleteIdSchema,
  marketAssetSchema,
  nonceRequestSchema,
  paymentSessionIdSchema,
  reopenExpenseSchema,
  searchAssetsSchema,
  sendAlertSchema,
  settleExpenseSchema,
  solanaAddressSchema,
  topUpJarSchema,
  updateSettingsSchema,
  updateUsernameSchema,
  verifyLoginSchema,
  withdrawJarSchema,
} from "@/lib/schemas";
import {
  FiatCode,
  GoalJar,
  MarketAsset,
  MarketPayload,
  PaymentSessionRecord,
  SplitExpense,
  UserProfile,
} from "@/lib/types";

export type ActionResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string };

async function getServerBaseUrl(): Promise<string> {
  const envUrl = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (envUrl) return envUrl.replace(/\/$/, "");
  const h = await headers();
  const host = h.get("x-forwarded-host") || h.get("host") || "localhost:3000";
  const proto = h.get("x-forwarded-proto") || (host.includes("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

async function callProtectedApi<T>(
  path: string,
  init?: RequestInit
): Promise<ActionResult<T>> {
  try {
    const baseUrl = await getServerBaseUrl();
    const apiKey = getInternalApiKey();
    const cookieStore = await cookies();
    const sessionToken = cookieStore.get(SESSION_COOKIE_NAME)?.value;

    const reqHeaders = new Headers(init?.headers);
    reqHeaders.set("x-api-key", apiKey);
    if (init?.body && !reqHeaders.has("Content-Type")) {
      reqHeaders.set("Content-Type", "application/json");
    }
    if (sessionToken) {
      reqHeaders.set("cookie", `${SESSION_COOKIE_NAME}=${sessionToken}`);
    }

    const res = await fetch(`${baseUrl}${path}`, {
      ...init,
      headers: reqHeaders,
      cache: "no-store",
    });

    const json = (await res.json().catch(() => ({}))) as { error?: string } & T;
    if (!res.ok) {
      return { ok: false, error: json.error || `Request failed (${res.status})` };
    }
    return { ok: true, data: json as T };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Server request failed.",
    };
  }
}

async function requireSession(): Promise<{ walletAddress: string } | null> {
  return getServerSolanaSession();
}

/* ---------- Public Market, Search & Solana Blockhash Actions ---------- */

export async function refreshMarketAction(): Promise<ActionResult<MarketPayload>> {
  return callProtectedApi<MarketPayload>("/api/market?refresh=1", { method: "GET" });
}

export async function searchAssetsAction(
  query: string
): Promise<ActionResult<{ assets: MarketAsset[] }>> {
  const parsed = searchAssetsSchema.safeParse({ query });
  if (!parsed.success) {
    return { ok: true, data: { assets: [] } };
  }
  return callProtectedApi<{ assets: MarketAsset[] }>(
    `/api/solana/search?q=${encodeURIComponent(parsed.data.query)}`,
    { method: "GET" }
  );
}

export async function getDevnetBlockhashAction(): Promise<
  ActionResult<{ blockhash: string; lastValidBlockHeight: number; via: string }>
> {
  return callProtectedApi<{ blockhash: string; lastValidBlockHeight: number; via: string }>(
    "/api/solana/blockhash",
    { method: "GET" }
  );
}

/* ---------- Solana Devnet Auth Actions ---------- */

export async function requestNonceAction(input: {
  walletAddress: string;
}): Promise<ActionResult<{ nonce: string; message: string; network: string }>> {
  const parsed = nonceRequestSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message || "Invalid wallet address." };
  }
  return callProtectedApi<{ nonce: string; message: string; network: string }>(
    "/api/auth/nonce",
    {
      method: "POST",
      body: JSON.stringify(parsed.data),
    }
  );
}

export async function verifySolanaLoginAction(input: {
  walletAddress: string;
  nonce: string;
  signature: string;
}): Promise<ActionResult<{ authenticated: true; profile: UserProfile }>> {
  const parsed = verifyLoginSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message || "Invalid sign-in payload." };
  }

  const res = await callProtectedApi<{
    authenticated: true;
    profile: UserProfile;
    sessionToken: string;
  }>("/api/auth/verify", {
    method: "POST",
    body: JSON.stringify(parsed.data),
  });

  if (!res.ok) return res;

  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE_NAME, res.data.sessionToken, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 7,
  });

  return { ok: true, data: { authenticated: true, profile: res.data.profile } };
}

export async function logoutAction(): Promise<ActionResult<{ ok: true }>> {
  await callProtectedApi<{ ok: true }>("/api/auth/logout", { method: "POST" });
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
  return { ok: true, data: { ok: true } };
}

/* ---------- Strictly Authenticated User-Scoped Actions ---------- */

export async function updateUsernameAction(input: {
  username: string;
}): Promise<ActionResult<{ profile: UserProfile }>> {
  const session = await requireSession();
  if (!session) return { ok: false, error: "Connect your Solana Devnet wallet to continue." };

  const parsed = updateUsernameSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message || "Invalid username." };
  }

  const res = await callProtectedApi<{ profile: UserProfile }>("/api/profile", {
    method: "PATCH",
    body: JSON.stringify(parsed.data),
  });
  if (res.ok) {
    const cookieStore = await cookies();
    cookieStore.set(
      SESSION_COOKIE_NAME,
      createSessionToken(session.walletAddress, res.data.profile.username),
      {
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
        path: "/",
        maxAge: 60 * 60 * 24 * 7,
      }
    );
  }
  return res;
}

export async function updateSettingsAction(input: {
  currency: FiatCode;
  monthlySavingsUsd: number;
}): Promise<ActionResult<{ currency: FiatCode; monthlySavingsUsd: number }>> {
  const session = await requireSession();
  if (!session) return { ok: false, error: "Connect your Solana Devnet wallet to save settings." };

  const parsed = updateSettingsSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message || "Invalid settings." };
  }

  return callProtectedApi<{ currency: FiatCode; monthlySavingsUsd: number }>("/api/settings", {
    method: "PUT",
    body: JSON.stringify(parsed.data),
  });
}

export async function saveCustomAssetAction(
  asset: MarketAsset
): Promise<ActionResult<{ asset: MarketAsset }>> {
  const session = await requireSession();
  if (!session) return { ok: false, error: "Connect your Solana Devnet wallet to save assets." };

  const parsed = marketAssetSchema.safeParse(asset);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message || "Invalid asset." };
  }

  return callProtectedApi<{ asset: MarketAsset }>("/api/custom-assets", {
    method: "POST",
    body: JSON.stringify({ asset: parsed.data }),
  });
}

export async function createJarAction(input: {
  name: string;
  emoji: string;
  targetFiatUsd: number;
  assetId: string;
  assetSymbol: string;
  assetUnits: number;
  monthlyContributionUsd: number;
  dipAlertPct?: number;
  expiresInDays?: number;
  onchainPda?: string;
  onchainSeed?: string;
  createTxSignature?: string;
}): Promise<ActionResult<{ jar: GoalJar }>> {
  const session = await requireSession();
  if (!session) return { ok: false, error: "Connect your Solana Devnet wallet to create a GoalJar." };

  const parsed = createJarSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message || "Invalid GoalJar input." };
  }

  return callProtectedApi<{ jar: GoalJar }>("/api/jars", {
    method: "POST",
    body: JSON.stringify(parsed.data),
  });
}

export async function topUpJarAction(input: {
  id: string;
  addedUnits: number;
  txSignature: string;
  expectedRecipient: string;
  expectedSol: number;
  sessionId?: string;
}): Promise<ActionResult<{ jar: GoalJar; verifiedTx?: { explorerUrl?: string } }>> {
  const session = await requireSession();
  if (!session) return { ok: false, error: "Connect your Solana Devnet wallet to top up a GoalJar." };

  const parsed = topUpJarSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message || "Invalid top-up payload." };
  }

  return callProtectedApi<{ jar: GoalJar; verifiedTx?: { explorerUrl?: string } }>("/api/jars", {
    method: "PATCH",
    body: JSON.stringify({ ...parsed.data, sessionId: input.sessionId }),
  });
}

export async function allocateJarsAction(input: {
  updates: Array<{ id: string; addedUnits: number }>;
  txSignature: string;
  expectedRecipient: string;
  expectedSol: number;
  sessionId?: string;
}): Promise<ActionResult<{ jars: GoalJar[]; verifiedTx?: { explorerUrl?: string } }>> {
  const session = await requireSession();
  if (!session) return { ok: false, error: "Connect your Solana Devnet wallet to allocate GoalJars." };

  const parsed = allocateJarsSchema.safeParse({ action: "allocate-all", ...input });
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message || "Invalid allocation payload." };
  }

  return callProtectedApi<{ jars: GoalJar[]; verifiedTx?: { explorerUrl?: string } }>("/api/jars", {
    method: "PATCH",
    body: JSON.stringify({ ...parsed.data, sessionId: input.sessionId }),
  });
}

export async function withdrawJarAction(
  id: string,
  txSignature?: string
): Promise<ActionResult<{ jar: GoalJar }>> {
  const session = await requireSession();
  if (!session) return { ok: false, error: "Connect your Solana Devnet wallet to withdraw." };

  const parsed = withdrawJarSchema.safeParse({ id, action: "withdraw", txSignature });
  if (!parsed.success) return { ok: false, error: "Invalid jar id." };

  return callProtectedApi<{ jar: GoalJar }>("/api/jars", {
    method: "PATCH",
    body: JSON.stringify(parsed.data),
  });
}

export async function deleteJarAction(id: string): Promise<ActionResult<{ deleted: boolean }>> {
  const session = await requireSession();
  if (!session) return { ok: false, error: "Connect your Solana Devnet wallet to delete a GoalJar." };

  const parsed = deleteIdSchema.safeParse({ id });
  if (!parsed.success) return { ok: false, error: "Invalid jar id." };

  return callProtectedApi<{ deleted: boolean }>(
    `/api/jars?id=${encodeURIComponent(parsed.data.id)}`,
    { method: "DELETE" }
  );
}

export async function createExpenseAction(input: {
  title: string;
  category: SplitExpense["category"];
  amountUsd: number;
  paidBy: string;
  participants: string[];
  settleAssetId: string;
  settleAssetSymbol: string;
  recipientWallet?: string;
  expiresInHours?: number;
  onchainPda?: string;
  onchainSeed?: string;
  createTxSignature?: string;
}): Promise<ActionResult<{ expense: SplitExpense }>> {
  const session = await requireSession();
  if (!session) return { ok: false, error: "Connect your Solana Devnet wallet to add an expense." };

  const parsed = createExpenseSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message || "Invalid expense input." };
  }

  return callProtectedApi<{ expense: SplitExpense }>("/api/expenses", {
    method: "POST",
    body: JSON.stringify(parsed.data),
  });
}

export async function settleExpenseAction(input: {
  id: string;
  txSignature: string;
  expectedRecipient: string;
  expectedSol: number;
  paidUsd: number;
  payerLabel?: string;
  sessionId?: string;
}): Promise<ActionResult<{ expense: SplitExpense; verifiedTx?: { explorerUrl?: string } }>> {
  const session = await requireSession();
  if (!session) return { ok: false, error: "Connect your Solana Devnet wallet to settle an expense." };

  const parsed = settleExpenseSchema.safeParse({ action: "settle", ...input });
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message || "Invalid settlement payload." };
  }

  return callProtectedApi<{ expense: SplitExpense; verifiedTx?: { explorerUrl?: string } }>(
    "/api/expenses",
    {
      method: "PATCH",
      body: JSON.stringify({
        ...parsed.data,
        paidUsd: input.paidUsd,
        payerLabel: input.payerLabel,
        sessionId: input.sessionId,
      }),
    }
  );
}

export async function claimSplitCashbackAction(
  id: string
): Promise<ActionResult<{ expense: SplitExpense }>> {
  const session = await requireSession();
  if (!session) return { ok: false, error: "Connect your Solana Devnet wallet to claim cashback." };

  const parsed = claimSplitCashbackSchema.safeParse({ id, action: "cashback" });
  if (!parsed.success) return { ok: false, error: "Invalid expense id." };

  return callProtectedApi<{ expense: SplitExpense }>("/api/expenses", {
    method: "PATCH",
    body: JSON.stringify(parsed.data),
  });
}

export async function createPaymentSessionAction(input: {
  mode: "jar-topup" | "split-payment" | "jar-allocate";
  targetId: string;
  recipientWallet: string;
  expectedSol: number;
  expectedUsd: number;
  addedUnits?: number;
  metadataJson?: string;
}): Promise<ActionResult<{ session: PaymentSessionRecord }>> {
  const session = await requireSession();
  if (!session) return { ok: false, error: "Connect your Solana Devnet wallet to create a payment QR." };

  const parsed = createPaymentSessionSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message || "Invalid payment session." };
  }

  return callProtectedApi<{ session: PaymentSessionRecord }>("/api/payment-sessions", {
    method: "POST",
    body: JSON.stringify(parsed.data),
  });
}

export async function getPaymentSessionAction(
  sessionId: string
): Promise<ActionResult<{ session: PaymentSessionRecord }>> {
  const parsed = paymentSessionIdSchema.safeParse({ sessionId });
  if (!parsed.success) return { ok: false, error: "Invalid session id." };

  return callProtectedApi<{ session: PaymentSessionRecord }>(
    `/api/payment-sessions?id=${encodeURIComponent(parsed.data.sessionId)}`,
    { method: "GET" }
  );
}

export async function confirmPaymentSessionAction(input: {
  sessionId: string;
  txSignature: string;
  payerLabel?: string;
  payerWallet?: string;
}): Promise<ActionResult<{ ok: boolean; payerLabel?: string; explorerUrl?: string; alreadyConfirmed?: boolean }>> {
  const parsed = confirmPaymentSessionSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message || "Invalid confirmation payload." };
  }

  return callProtectedApi<{
    ok: boolean;
    payerLabel?: string;
    explorerUrl?: string;
    alreadyConfirmed?: boolean;
  }>("/api/payment-sessions/confirm", {
    method: "POST",
    body: JSON.stringify(parsed.data),
  });
}

export async function reopenExpenseAction(
  id: string
): Promise<ActionResult<{ expense: SplitExpense }>> {
  const session = await requireSession();
  if (!session) return { ok: false, error: "Connect your Solana Devnet wallet to reopen an expense." };

  const parsed = reopenExpenseSchema.safeParse({ id, action: "reopen" });
  if (!parsed.success) return { ok: false, error: "Invalid expense id." };

  return callProtectedApi<{ expense: SplitExpense }>("/api/expenses", {
    method: "PATCH",
    body: JSON.stringify(parsed.data),
  });
}

export async function deleteExpenseAction(
  id: string
): Promise<ActionResult<{ deleted: boolean }>> {
  const session = await requireSession();
  if (!session) return { ok: false, error: "Connect your Solana Devnet wallet to delete an expense." };

  const parsed = deleteIdSchema.safeParse({ id });
  if (!parsed.success) return { ok: false, error: "Invalid expense id." };

  return callProtectedApi<{ deleted: boolean }>(
    `/api/expenses?id=${encodeURIComponent(parsed.data.id)}`,
    { method: "DELETE" }
  );
}

import type { OnchainGoalJarState, OnchainSplitState } from "@/lib/solana-verify";

export async function getOnchainSplitStateAction(
  pda: string
): Promise<ActionResult<{ state: OnchainSplitState }>> {
  const parsed = solanaAddressSchema.safeParse(pda);
  if (!parsed.success) return { ok: false, error: "Invalid escrow PDA address." };

  return callProtectedApi<{ state: OnchainSplitState }>(
    `/api/solana/escrow?type=split&pda=${encodeURIComponent(parsed.data)}`,
    { method: "GET" }
  );
}

export async function getOnchainGoalJarStateAction(
  pda: string
): Promise<ActionResult<{ state: OnchainGoalJarState }>> {
  const parsed = solanaAddressSchema.safeParse(pda);
  if (!parsed.success) return { ok: false, error: "Invalid escrow PDA address." };

  return callProtectedApi<{ state: OnchainGoalJarState }>(
    `/api/solana/escrow?type=jar&pda=${encodeURIComponent(parsed.data)}`,
    { method: "GET" }
  );
}

export async function syncEscrowsFromChainAction(): Promise<
  ActionResult<{
    ok: boolean;
    syncedJars: number;
    syncedSplits: number;
    jars: GoalJar[];
    expenses: SplitExpense[];
  }>
> {
  const session = await requireSession();
  if (!session) return { ok: false, error: "Connect your Solana Devnet wallet to sync." };

  return callProtectedApi<{
    ok: boolean;
    syncedJars: number;
    syncedSplits: number;
    jars: GoalJar[];
    expenses: SplitExpense[];
  }>("/api/solana/sync", { method: "POST" });
}

export async function sendAlertAction(input: Record<string, unknown>): Promise<
  ActionResult<{
    sent: boolean;
    mode: string;
    subject: string;
    previewHtml: string;
    error?: string;
  }>
> {
  const session = await requireSession();
  if (!session) return { ok: false, error: "Connect your Solana Devnet wallet to send email alerts." };

  const parsed = sendAlertSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message || "Invalid email alert payload." };
  }

  return callProtectedApi<{
    sent: boolean;
    mode: string;
    subject: string;
    previewHtml: string;
    error?: string;
  }>("/api/alerts/send", {
    method: "POST",
    body: JSON.stringify(parsed.data),
  });
}
