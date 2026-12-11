"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  CheckCircle2,
  Compass,
  Info,
  PiggyBank,
  Receipt,
  RefreshCw,
} from "lucide-react";
import {
  FiatCode,
  GoalJar,
  MarketAsset,
  MarketPayload,
  SplitExpense,
  UserProfile,
} from "@/lib/types";
import { CURRENCY_LIST, formatFiat } from "@/lib/currencies";
import { Blockhash, LAMPORTS_PER_SOL, PublicKey, Transaction } from "@solana/web3.js";
import {
  allocateJarsAction,
  claimSplitCashbackAction,
  createExpenseAction,
  createJarAction,
  deleteExpenseAction,
  deleteJarAction,
  getDevnetBlockhashAction,
  getOnchainGoalJarStateAction,
  getOnchainSplitStateAction,
  refreshMarketAction,
  reopenExpenseAction,
  saveCustomAssetAction,
  settleExpenseAction,
  syncEscrowsFromChainAction,
  topUpJarAction,
  updateSettingsAction,
  withdrawJarAction,
} from "@/app/actions";
import {
  buildContributeSplitIx,
  buildCreateGoalJarIx,
  buildCreateSplitCampaignIx,
  buildDepositGoalJarIx,
  buildWithdrawGoalJarIx,
  buildWithdrawSplitPayoutIx,
  getLiwiProgramId,
} from "@/lib/liwi-program";
import { PaydayCompass } from "./PaydayCompass";
import { GoalJarView } from "./GoalJarView";
import { SplitPayView } from "./SplitPayView";
import { AlertDraft, AlertModal } from "./AlertModal";
import { AuthControls } from "./AuthControls";
import { AssetSearchBar } from "./AssetSearchBar";
import { SolanaPaymentModal, SolanaPaymentRequest } from "./SolanaPaymentModal";

type TabId = "payday" | "goaljar" | "splitpay";

interface LiwiAppProps {
  initialMarket: MarketPayload;
  initialSettings: { currency: FiatCode; monthlySavingsUsd: number };
  initialJars: GoalJar[];
  initialExpenses: SplitExpense[];
  initialCustomAssets: MarketAsset[];
  initialProfile: UserProfile | null;
}

export function LiwiApp({
  initialMarket,
  initialSettings,
  initialJars,
  initialExpenses,
  initialCustomAssets,
  initialProfile,
}: LiwiAppProps) {
  const router = useRouter();
  const [tab, setTab] = useState<TabId>("payday");
  const [market, setMarket] = useState<MarketPayload>(initialMarket);
  const [customAssets, setCustomAssets] = useState<MarketAsset[]>(initialCustomAssets);
  const [refreshing, setRefreshing] = useState(false);

  const [profile, setProfile] = useState<UserProfile | null>(initialProfile);
  const [currency, setCurrency] = useState<FiatCode>(initialSettings.currency);
  const [monthlySavingsUsd, setMonthlySavingsUsd] = useState<number>(
    initialSettings.monthlySavingsUsd
  );
  const [jars, setJars] = useState<GoalJar[]>(initialJars);
  const [expenses, setExpenses] = useState<SplitExpense[]>(initialExpenses);
  const [preselectedJarAssetId, setPreselectedJarAssetId] = useState<string | null>(null);
  const [preselectedSplitAssetId, setPreselectedSplitAssetId] = useState<string | null>(null);
  const [alertDraft, setAlertDraft] = useState<AlertDraft | null>(null);
  const [paymentRequest, setPaymentRequest] = useState<SolanaPaymentRequest | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Sync user-scoped SSR data whenever Solana session changes (login/logout)
  useEffect(() => {
    setProfile(initialProfile);
    setCurrency(initialSettings.currency);
    setMonthlySavingsUsd(initialSettings.monthlySavingsUsd);
    setJars(initialJars);
    setExpenses(initialExpenses);
    setCustomAssets(initialCustomAssets);
  }, [
    initialProfile,
    initialSettings.currency,
    initialSettings.monthlySavingsUsd,
    initialJars,
    initialExpenses,
    initialCustomAssets,
  ]);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 2800);
  };

  const mergedAssets = useMemo(() => {
    const map = new Map<string, MarketAsset>();
    for (const a of market.assets) map.set(a.id, a);
    for (const c of customAssets) {
      if (!map.has(c.id)) map.set(c.id, c);
    }
    return Array.from(map.values());
  }, [market.assets, customAssets]);

  const settingsTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const persistSettings = (nextCurrency: FiatCode, nextSavingsUsd: number) => {
    if (!profile) return;
    if (settingsTimer.current) clearTimeout(settingsTimer.current);
    settingsTimer.current = setTimeout(() => {
      updateSettingsAction({ currency: nextCurrency, monthlySavingsUsd: nextSavingsUsd }).then(
        (res) => {
          if (!res.ok) setStatusError(res.error);
        }
      );
    }, 350);
  };

  const handleCurrencyChange = (nextCurrency: FiatCode) => {
    setCurrency(nextCurrency);
    persistSettings(nextCurrency, monthlySavingsUsd);
  };

  const handleMonthlySavingsChange = (nextUsd: number) => {
    setMonthlySavingsUsd(nextUsd);
    persistSettings(currency, nextUsd);
  };

  // Auto-sync GoalJar & SplitPay balances/status directly from Solana Devnet smart contract
  useEffect(() => {
    if (!profile?.walletAddress) return;
    let cancelled = false;
    syncEscrowsFromChainAction().then((res) => {
      if (!cancelled && res.ok) {
        setJars(res.data.jars);
        setExpenses(res.data.expenses);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [profile?.walletAddress, tab]);

  const handleRefreshMarket = async () => {
    setRefreshing(true);
    setStatusError(null);
    try {
      const [res, syncRes] = await Promise.all([
        refreshMarketAction(),
        profile ? syncEscrowsFromChainAction() : Promise.resolve(null),
      ]);
      if (!res.ok) throw new Error(res.error);
      setMarket(res.data);
      if (syncRes && syncRes.ok) {
        setJars(syncRes.data.jars);
        setExpenses(syncRes.data.expenses);
      }
      showToast("Prices & on-chain Solana escrows synced");
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : "Failed to refresh market data");
    } finally {
      setRefreshing(false);
    }
  };

  const ensureAssetTracked = async (asset: MarketAsset) => {
    if (!mergedAssets.some((a) => a.id === asset.id)) {
      setCustomAssets((prev) => [asset, ...prev.filter((p) => p.id !== asset.id)]);
      if (profile) {
        await saveCustomAssetAction(asset).catch(() => undefined);
      }
    }
  };

  const handleSearchAddToPayday = async (asset: MarketAsset) => {
    await ensureAssetTracked(asset);
    setTab("payday");
    showToast(`Added ${asset.symbol} to Payday Compass`);
  };

  const handleSearchCreateJar = async (asset: MarketAsset) => {
    await ensureAssetTracked(asset);
    setPreselectedJarAssetId(asset.id);
    setTab("goaljar");
  };

  const handleSearchCreateSplit = async (asset: MarketAsset) => {
    await ensureAssetTracked(asset);
    setPreselectedSplitAssetId(asset.id);
    setTab("splitpay");
  };

  const solPriceUsd = useMemo(
    () => mergedAssets.find((a) => a.id === "solana")?.priceUsd || 180,
    [mergedAssets]
  );

  const getActiveSolanaSigner = async () => {
    const w = window as unknown as {
      phantom?: {
        solana?: {
          publicKey?: { toString(): string };
          connect: () => Promise<{ publicKey: { toString(): string } }>;
          signAndSendTransaction: (t: Transaction) => Promise<{ signature: string } | string>;
        };
      };
      solana?: {
        publicKey?: { toString(): string };
        connect: () => Promise<{ publicKey: { toString(): string } }>;
        signAndSendTransaction: (t: Transaction) => Promise<{ signature: string } | string>;
      };
    };
    const provider = w.phantom?.solana || w.solana;
    if (!provider) {
      throw new Error("Phantom or Solflare wallet is required to sign on-chain transactions.");
    }
    const conn = await provider.connect();
    const addr = conn.publicKey?.toString() || provider.publicKey?.toString();
    if (!addr) throw new Error("Unable to read connected Solana wallet address.");
    return { provider, address: addr, pubkey: new PublicKey(addr) };
  };

  const sendOnchainTx = async (tx: Transaction): Promise<string> => {
    const { provider, address } = await getActiveSolanaSigner();
    if (tx.feePayer && tx.feePayer.toBase58() !== address) {
      const expected = tx.feePayer.toBase58();
      throw new Error(
        `Phantom is currently on ${address.slice(0, 4)}…${address.slice(-4)}, but this action requires your logged-in wallet ${expected.slice(0, 4)}…${expected.slice(-4)}. Switch accounts in Phantom and retry.`
      );
    }
    const sent = await provider.signAndSendTransaction(tx);
    const sig = typeof sent === "string" ? sent : sent.signature;
    if (!sig) throw new Error("Wallet did not return a transaction signature.");
    return sig;
  };

  const handleAddJar = async (
    jar: GoalJar & { expiresInDays?: number },
    onStatus?: (msg: string) => void
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!profile) {
      return { ok: false, error: "Connect your Solana Devnet wallet to create a GoalJar." };
    }
    setStatusError(null);
    try {
      let onchainPda: string | undefined;
      let onchainSeed: string | undefined;
      let createTxSignature: string | undefined;

      if (getLiwiProgramId()) {
        onStatus?.("Building create_goal_jar transaction...");
        const ownerKey = new PublicKey(profile.walletAddress);
        const seed = `jar_${Date.now().toString(36)}`;
        const targetSol = Math.max(0.01, jar.targetFiatUsd / Math.max(solPriceUsd, 1));
        const targetLamports = BigInt(Math.max(10_000, Math.round(targetSol * LAMPORTS_PER_SOL)));
        const expiresInDays = jar.expiresInDays ?? 30;
        const expiresAtUnix = BigInt(Math.floor(Date.now() / 1000) + expiresInDays * 86400);

        const built = await buildCreateGoalJarIx({
          owner: ownerKey,
          jarSeed: seed,
          targetLamports,
          expiresAtUnix,
        });

        if (built) {
          const bhRes = await getDevnetBlockhashAction();
          if (!bhRes.ok) throw new Error(bhRes.error);
          const tx = new Transaction({
            recentBlockhash: bhRes.data.blockhash as Blockhash,
            feePayer: ownerKey,
          }).add(built.ix);

          const assetPrice = mergedAssets.find((a) => a.id === jar.assetId)?.priceUsd || 1;
          const initialUsd = jar.assetUnits * assetPrice;
          if (initialUsd >= 0.5) {
            const initSol = initialUsd / Math.max(solPriceUsd, 1);
            const rawInitLamports = BigInt(Math.max(10_000, Math.round(initSol * LAMPORTS_PER_SOL)));
            const depositLamports =
              initialUsd >= jar.targetFiatUsd - 0.01 || rawInitLamports > targetLamports
                ? targetLamports
                : rawInitLamports;
            const depIx = await buildDepositGoalJarIx({
              goalJarPda: built.goalJarPda,
              depositor: ownerKey,
              amountLamports: depositLamports,
            });
            if (depIx) tx.add(depIx);
          }

          onStatus?.("Approve transaction in wallet...");
          createTxSignature = await sendOnchainTx(tx);
          onchainPda = built.goalJarPda.toBase58();
          onchainSeed = seed;
        }
      }

      onStatus?.("Verifying on Solana Devnet...");
      const res = await createJarAction({
        name: jar.name,
        emoji: jar.emoji,
        targetFiatUsd: jar.targetFiatUsd,
        assetId: jar.assetId,
        assetSymbol: jar.assetSymbol,
        assetUnits: jar.assetUnits,
        monthlyContributionUsd: jar.monthlyContributionUsd,
        dipAlertPct: jar.dipAlertPct,
        expiresInDays: jar.expiresInDays,
        onchainPda,
        onchainSeed,
        createTxSignature,
      });
      if (!res.ok) {
        return { ok: false, error: res.error };
      }
      setJars((prev) => [res.data.jar, ...prev]);
      showToast(
        onchainPda
          ? `"${res.data.jar.name}" GoalJar created on Solana Devnet!`
          : `"${res.data.jar.name}" GoalJar created`
      );
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : "On-chain GoalJar creation cancelled.",
      };
    }
  };

  const handleWithdrawJar = async (jarId: string) => {
    if (!profile) return;
    setStatusError(null);
    const jar = jars.find((j) => j.id === jarId);
    try {
      let txSignature: string | undefined;
      if (jar?.onchainPda && getLiwiProgramId()) {
        // Read live on-chain GoalJar state first (no reliance on stale DB)
        const onchainRes = await getOnchainGoalJarStateAction(jar.onchainPda);
        if (onchainRes.ok) {
          const st = onchainRes.data.state;
          if (st.withdrawn) {
            const res = await withdrawJarAction(jarId);
            if (res.ok) setJars((prev) => prev.map((j) => (j.id === jarId ? res.data.jar : j)));
            showToast(`"${jar.name}" was already withdrawn on-chain.`);
            return;
          }
          if (st.collectedLamports <= 0) {
            setStatusError(
              `"${jar.name}" has 0 SOL locked in its on-chain escrow PDA (${jar.onchainPda.slice(0, 4)}…${jar.onchainPda.slice(-4)}).`
            );
            return;
          }
          if (!st.canWithdraw) {
            setStatusError(
              `"${jar.name}" has ${st.collectedSol.toFixed(4)} / ${st.targetSol.toFixed(4)} SOL on-chain (not yet at 95% or expired).`
            );
            return;
          }
        }

        showToast("Approve withdraw in wallet...");
        const ownerKey = new PublicKey(profile.walletAddress);
        const ix = await buildWithdrawGoalJarIx({
          goalJarPda: new PublicKey(jar.onchainPda),
          owner: ownerKey,
        });
        if (ix) {
          const bhRes = await getDevnetBlockhashAction();
          if (!bhRes.ok) throw new Error(bhRes.error);
          const tx = new Transaction({
            recentBlockhash: bhRes.data.blockhash as Blockhash,
            feePayer: ownerKey,
          }).add(ix);
          txSignature = await sendOnchainTx(tx);
        }
      }

      const res = await withdrawJarAction(jarId, txSignature);
      if (!res.ok) {
        setStatusError(res.error);
        return;
      }
      setJars((prev) => prev.map((j) => (j.id === jarId ? res.data.jar : j)));
      showToast(`Withdrew "${res.data.jar.name}" funds on-chain`);
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : "Withdraw cancelled.");
    }
  };

  const handleOpenJarTopUp = (
    jar: GoalJar,
    _addUsd: number,
    assetPriceUsd: number,
    initialTab: "wallet" | "qr"
  ) => {
    if (!profile) {
      showToast("Connect your Solana Devnet wallet to top up a GoalJar");
      return;
    }
    const assetObj = mergedAssets.find((a) => a.id === jar.assetId);
    const currentValUsd = jar.assetUnits * assetPriceUsd;
    const remainingUsd = Math.max(0.01, Number((jar.targetFiatUsd - currentValUsd).toFixed(2)));
    const minTopUpUsd = Math.min(Math.max(1, jar.monthlyContributionUsd), remainingUsd);

    setPaymentRequest({
      mode: "jar-topup",
      targetId: jar.id,
      onchainPda: jar.onchainPda,
      title: `Top up ${jar.name}`,
      subtitle: `GoalJar top-up (${jar.assetSymbol})`,
      requestedBy: profile.username ? `@${profile.username}` : "You",
      assetSymbol: jar.assetSymbol,
      assetImage: assetObj?.image,
      defaultAmountUsd: minTopUpUsd,
      minAmountUsd: minTopUpUsd,
      maxAmountUsd: remainingUsd,
      solPriceUsd,
      currency,
      fxRates: market.fxRates,
      recipientWallet: profile.walletAddress,
      initialTab,
      addedUnitsForAmount: (paidUsd) => (assetPriceUsd > 0 ? paidUsd / assetPriceUsd : 0),
      onVerifyAndCommit: async ({ txSignature, expectedRecipient, expectedSol, paidUsd, sessionId }) => {
        const addedUnits = assetPriceUsd > 0 ? paidUsd / assetPriceUsd : 0;
        const res = await topUpJarAction({
          id: jar.id,
          addedUnits,
          txSignature,
          expectedRecipient,
          expectedSol,
          sessionId,
        });
        if (!res.ok) throw new Error(res.error);
        setJars((prev) => prev.map((j) => (j.id === jar.id ? res.data.jar : j)));
        showToast(`Verified on Solana Devnet & topped up ${res.data.jar.name}`);
        return { explorerUrl: res.data.verifiedTx?.explorerUrl };
      },
    });
  };

  const handleAllocateToJars = async (amountUsd: number) => {
    if (!profile) {
      showToast("Connect your Solana Devnet wallet to allocate to GoalJars");
      return;
    }
    const priceMap = new Map(mergedAssets.map((a) => [a.id, a.priceUsd]));
    const nowMs = Date.now();
    const eligibleJars = jars
      .map((jar) => {
        const price = priceMap.get(jar.assetId) || 1;
        const currentUsd = jar.assetUnits * price;
        const remainingUsd = Math.max(0, jar.targetFiatUsd - currentUsd);
        const pct = (currentUsd / Math.max(jar.targetFiatUsd, 1)) * 100;
        const isExpired = Boolean(jar.expiresAt && new Date(jar.expiresAt).getTime() <= nowMs);
        const isComplete = remainingUsd <= 0.01 || pct >= 99.5;
        return { jar, price, remainingUsd, isEligible: !jar.withdrawn && !isExpired && !isComplete };
      })
      .filter((item) => item.isEligible);

    if (eligibleJars.length === 0) {
      showToast("No open GoalJars available — completed, withdrawn, and expired jars cannot be funded.");
      setTab("goaljar");
      return;
    }

    const totalRemainingUsd = eligibleJars.reduce((acc, j) => acc + j.remainingUsd, 0);
    const solAsset = mergedAssets.find((a) => a.id === "solana");
    const clampedUsd = Math.min(totalRemainingUsd, Math.max(0.01, amountUsd));

    const buildUpdates = (paidUsd: number) => {
      const perJarUsd = paidUsd / eligibleJars.length;
      return eligibleJars
        .map(({ jar, price, remainingUsd }) => {
          const allocUsd = Math.min(perJarUsd, remainingUsd);
          return { id: jar.id, addedUnits: Number((allocUsd / price).toFixed(6)) };
        })
        .filter((u) => u.addedUnits > 0);
    };

    setPaymentRequest({
      mode: "jar-allocate",
      targetId: "allocate-all",
      onchainPda: eligibleJars.length === 1 ? eligibleJars[0].jar.onchainPda : undefined,
      title: `Allocate Payday (${eligibleJars.length} Open GoalJar${eligibleJars.length > 1 ? "s" : ""})`,
      subtitle: `Split across ${eligibleJars.length} active GoalJar${eligibleJars.length > 1 ? "s" : ""}`,
      requestedBy: profile.username ? `@${profile.username}` : "You",
      assetSymbol: "SOL",
      assetImage: solAsset?.image,
      defaultAmountUsd: Number(clampedUsd.toFixed(2)),
      minAmountUsd: Math.min(1, Number(totalRemainingUsd.toFixed(2))),
      maxAmountUsd: Number(totalRemainingUsd.toFixed(2)),
      solPriceUsd,
      currency,
      fxRates: market.fxRates,
      recipientWallet: profile.walletAddress,
      initialTab: "wallet",
      allocateTargets: eligibleJars.map(({ jar, remainingUsd }) => ({
        id: jar.id,
        name: jar.name,
        onchainPda: jar.onchainPda,
        allocUsdForAmount: (paidUsd: number) => Math.min(paidUsd / eligibleJars.length, remainingUsd),
      })),
      metadataJsonForAmount: (paidUsd) => JSON.stringify({ updates: buildUpdates(paidUsd) }),
      onVerifyAndCommit: async ({ txSignature, expectedRecipient, expectedSol, paidUsd, sessionId }) => {
        const updates = buildUpdates(paidUsd);
        const res = await allocateJarsAction({
          updates,
          txSignature,
          expectedRecipient,
          expectedSol,
          sessionId,
        });
        if (!res.ok) throw new Error(res.error);
        setJars(res.data.jars);
        showToast(
          `Verified on Solana Devnet & allocated across ${updates.length} open GoalJar${updates.length > 1 ? "s" : ""}`
        );
        return { explorerUrl: res.data.verifiedTx?.explorerUrl };
      },
    });
  };

  const handleDeleteJar = async (id: string) => {
    if (!profile) return;
    setStatusError(null);
    const res = await deleteJarAction(id);
    if (!res.ok) {
      setStatusError(res.error);
      return;
    }
    setJars((prev) => prev.filter((j) => j.id !== id));
  };

  const handleAddExpense = async (
    exp: SplitExpense & { expiresInHours?: number },
    onStatus?: (msg: string) => void
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!profile) {
      return { ok: false, error: "Connect your Solana Devnet wallet to create a SplitPay campaign." };
    }
    setStatusError(null);
    try {
      let onchainPda: string | undefined;
      let onchainSeed: string | undefined;
      let createTxSignature: string | undefined;

      if (getLiwiProgramId()) {
        onStatus?.("Building create_split_campaign transaction...");
        const creatorKey = new PublicKey(profile.walletAddress);
        const payoutKey = new PublicKey(exp.recipientWallet?.trim() || profile.walletAddress);
        const seed = `sp_${Date.now().toString(36)}`;
        const totalSol = Math.max(0.01, exp.amountUsd / Math.max(solPriceUsd, 1));
        const totalLamports = BigInt(Math.max(10_000, Math.round(totalSol * LAMPORTS_PER_SOL)));
        const expiresInHours = exp.expiresInHours ?? 72;
        const expiresAtUnix = BigInt(Math.floor(Date.now() / 1000) + expiresInHours * 3600);

        const built = await buildCreateSplitCampaignIx({
          creator: creatorKey,
          payoutWallet: payoutKey,
          splitSeed: seed,
          totalLamports,
          expiresAtUnix,
        });

        if (built) {
          const bhRes = await getDevnetBlockhashAction();
          if (!bhRes.ok) throw new Error(bhRes.error);
          const tx = new Transaction({
            recentBlockhash: bhRes.data.blockhash as Blockhash,
            feePayer: creatorKey,
          }).add(built.ix);

          onStatus?.("Approve transaction in wallet...");
          createTxSignature = await sendOnchainTx(tx);
          onchainPda = built.campaignPda.toBase58();
          onchainSeed = seed;
        }
      }

      onStatus?.("Verifying on Solana Devnet...");
      const res = await createExpenseAction({
        title: exp.title,
        category: exp.category,
        amountUsd: exp.amountUsd,
        paidBy: exp.paidBy,
        participants: exp.participants,
        settleAssetId: exp.settleAssetId,
        settleAssetSymbol: exp.settleAssetSymbol,
        recipientWallet: exp.recipientWallet || profile.walletAddress,
        expiresInHours: exp.expiresInHours,
        onchainPda,
        onchainSeed,
        createTxSignature,
      });
      if (!res.ok) {
        return { ok: false, error: res.error };
      }
      setExpenses((prev) => [res.data.expense, ...prev]);
      showToast(
        onchainPda
          ? `"${res.data.expense.title}" SplitPay created on Solana Devnet!`
          : `Added "${res.data.expense.title}" to SplitPay`
      );
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : "On-chain SplitPay creation cancelled.",
      };
    }
  };

  const handleClaimSplitCashback = async (id: string) => {
    if (!profile) return;
    setStatusError(null);
    const res = await claimSplitCashbackAction(id);
    if (!res.ok) {
      setStatusError(res.error);
      return;
    }
    setExpenses((prev) => prev.map((e) => (e.id === id ? res.data.expense : e)));
    showToast(`Cashback refunded to contributors for "${res.data.expense.title}"`);
  };

  const handleReleaseSplitEscrow = async (exp: SplitExpense) => {
    if (!profile) {
      showToast("Connect your Solana Devnet wallet to check or release escrow.");
      return;
    }
    if (!exp.onchainPda) {
      showToast("This SplitPay receipt has no on-chain escrow vault.");
      return;
    }
    setStatusError(null);
    try {
      const stateRes = await getOnchainSplitStateAction(exp.onchainPda);
      if (!stateRes.ok) {
        setStatusError(stateRes.error);
        return;
      }
      const st = stateRes.data.state;
      if (st.settled || st.remainingLamports <= 0) {
        showToast(
          `Already released on-chain! All ${st.totalSol.toFixed(4)} SOL has been sent to your wallet.`
        );
        return;
      }

      // Use dedicated `withdraw_split_payout` (creates NO extra PDA, requires >= 95% collected
      // so SOL/USD price drift never blocks payout).
      const { provider, pubkey: activeKey } = await getActiveSolanaSigner();
      const payoutKey = new PublicKey(exp.recipientWallet || profile.walletAddress);
      const campaignKey = new PublicKey(exp.onchainPda);

      let ix = null;
      if (st.collectedLamports * 100 >= st.totalLamports * 95) {
        ix = await buildWithdrawSplitPayoutIx({
          campaignPda: campaignKey,
          payoutWallet: payoutKey,
          creator: activeKey,
        });
      } else {
        const built = await buildContributeSplitIx({
          campaignPda: campaignKey,
          payoutWallet: payoutKey,
          contributor: activeKey,
          contribSeed: `fin_${Date.now().toString(36)}`.slice(0, 32),
          amountLamports: BigInt(st.remainingLamports),
        });
        ix = built?.ix ?? null;
      }

      if (!ix) {
        setStatusError("Escrow program ID is not configured.");
        return;
      }

      const bhRes = await getDevnetBlockhashAction();
      if (!bhRes.ok) {
        setStatusError(bhRes.error);
        return;
      }
      const tx = new Transaction({
        recentBlockhash: bhRes.data.blockhash as Blockhash,
        feePayer: activeKey,
      }).add(ix);

      const sent = await provider.signAndSendTransaction(tx);
      const sig = typeof sent === "string" ? sent : sent.signature;
      if (!sig) throw new Error("Wallet did not return a transaction signature.");
      const syncRes = await syncEscrowsFromChainAction();
      if (syncRes.ok) {
        setJars(syncRes.data.jars);
        setExpenses(syncRes.data.expenses);
      }
      showToast(
        `Escrow released! All ${st.collectedSol.toFixed(4)} SOL has been sent directly to your payout wallet.`
      );
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : "Escrow release cancelled or failed.");
    }
  };

  const handleOpenSplitPayment = (
    exp: SplitExpense,
    shareUsd: number,
    initialTab: "wallet" | "qr"
  ) => {
    if (!profile) {
      showToast("Connect your Solana Devnet wallet to verify SplitPay payments");
      return;
    }
    const assetObj = mergedAssets.find((a) => a.id === exp.settleAssetId);
    const remainingUsd = Math.max(0.5, exp.amountUsd - (exp.collectedUsd || 0));
    const defaultPayUsd = Math.min(shareUsd, remainingUsd);

    setPaymentRequest({
      mode: "split-payment",
      targetId: exp.id,
      onchainPda: exp.onchainPda,
      title: `Pay ${exp.title}`,
      subtitle: `SplitPay escrow for ${exp.paidBy}`,
      requestedBy: exp.paidBy,
      participants: exp.participants,
      assetSymbol: exp.settleAssetSymbol,
      assetImage: assetObj?.image,
      defaultAmountUsd: defaultPayUsd,
      minAmountUsd: Math.min(defaultPayUsd, Math.max(0.5, Number((shareUsd * 0.5).toFixed(2)))),
      maxAmountUsd: Math.max(defaultPayUsd, remainingUsd),
      solPriceUsd,
      currency,
      fxRates: market.fxRates,
      recipientWallet: exp.recipientWallet || profile.walletAddress,
      initialTab,
      metadataJsonForAmount: (_paidUsd, taggedFriend) =>
        JSON.stringify({
          payerLabel: taggedFriend || (profile.username ? `@${profile.username}` : "Payee"),
        }),
      onVerifyAndCommit: async ({
        txSignature,
        expectedRecipient,
        expectedSol,
        paidUsd,
        sessionId,
        payerLabel,
      }) => {
        const res = await settleExpenseAction({
          id: exp.id,
          txSignature,
          expectedRecipient,
          expectedSol,
          paidUsd,
          payerLabel: payerLabel || (profile.username ? `@${profile.username}` : "Payee"),
          sessionId,
        });
        if (!res.ok) throw new Error(res.error);
        setExpenses((prev) => prev.map((e) => (e.id === exp.id ? res.data.expense : e)));
        showToast(
          res.data.expense.settled
            ? `Campaign full — funds released for "${res.data.expense.title}"`
            : `Contribution verified for "${res.data.expense.title}"`
        );
        return { explorerUrl: res.data.verifiedTx?.explorerUrl };
      },
    });
  };

  const handleReopenExpense = async (id: string) => {
    if (!profile) return;
    setStatusError(null);
    const res = await reopenExpenseAction(id);
    if (!res.ok) {
      setStatusError(res.error);
      return;
    }
    setExpenses((prev) => prev.map((e) => (e.id === id ? res.data.expense : e)));
    showToast(`Reopened "${res.data.expense.title}"`);
  };

  const handleDeleteExpense = async (id: string) => {
    if (!profile) return;
    setStatusError(null);
    const res = await deleteExpenseAction(id);
    if (!res.ok) {
      setStatusError(res.error);
      return;
    }
    setExpenses((prev) => prev.filter((e) => e.id !== id));
  };

  const handleCreateJarFromAsset = (asset: MarketAsset) => {
    setPreselectedJarAssetId(asset.id);
    setTab("goaljar");
  };

  const openEmailAlert = (draft: AlertDraft) => {
    if (!profile) {
      showToast("Connect your Solana Devnet wallet to send email alerts");
      return;
    }
    setAlertDraft(draft);
  };

  const openSplitCount = expenses.filter((e) => !e.settled).length;

  return (
    <div className="min-h-screen flex bg-[#FAFAFA] text-[#09090B]">
      {/* Architectural Left Studio Rail (Desktop) */}
      <aside className="hidden lg:flex flex-col justify-between w-60 shrink-0 border-r border-[#E4E4E7] bg-white sticky top-0 h-screen p-5">
        <div className="space-y-8">
          {/* Brand */}
          <button
            onClick={() => setTab("payday")}
            className="flex items-center gap-3 cursor-pointer group text-left"
          >
            <img
              src="/liwi-cloud.jpg"
              alt="Liwi"
              className="w-10 h-10 rounded-2xl object-cover shadow-xs transition-transform duration-200 group-hover:scale-105"
            />
            <div>
              <span className="font-bold text-xl tracking-tight text-[#09090B] block leading-none">
                Liwi
              </span>
              <span className="text-[11px] font-normal text-[#71717A] block mt-0.5">
                Personal finance
              </span>
            </div>
          </button>

          {/* Vertical Navigation */}
          <nav className="space-y-1.5">
            <button
              onClick={() => setTab("payday")}
              className={`fun-btn w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl text-sm font-bold cursor-pointer ${tab === "payday"
                ? "bg-[#09090B] text-white"
                : "text-[#52525B] hover:bg-[#F4F4F5] hover:text-[#09090B]"
                }`}
            >
              <span className="inline-flex items-center gap-2.5">
                <Compass className={`w-4 h-4 ${tab === "payday" ? "text-[#34D399]" : "text-[#71717A]"}`} />
                Payday Compass
              </span>
            </button>

            <button
              onClick={() => setTab("goaljar")}
              className={`fun-btn w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl text-sm font-bold cursor-pointer ${tab === "goaljar"
                ? "bg-[#09090B] text-white"
                : "text-[#52525B] hover:bg-[#F4F4F5] hover:text-[#09090B]"
                }`}
            >
              <span className="inline-flex items-center gap-2.5">
                <PiggyBank className={`w-4 h-4 ${tab === "goaljar" ? "text-[#34D399]" : "text-[#71717A]"}`} />
                GoalJar
              </span>
              <span
                className={`text-[11px] px-2 py-0.5 rounded-full tabular-nums ${tab === "goaljar" ? "bg-white/15 text-white" : "bg-[#ECFDF5] text-[#059669]"
                  }`}
              >
                {jars.length}
              </span>
            </button>

            <button
              onClick={() => setTab("splitpay")}
              className={`fun-btn w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl text-sm font-bold cursor-pointer ${tab === "splitpay"
                ? "bg-[#09090B] text-white"
                : "text-[#52525B] hover:bg-[#F4F4F5] hover:text-[#09090B]"
                }`}
            >
              <span className="inline-flex items-center gap-2.5">
                <Receipt className={`w-4 h-4 ${tab === "splitpay" ? "text-[#34D399]" : "text-[#71717A]"}`} />
                SplitPay
              </span>
              <span
                className={`text-[11px] px-2 py-0.5 rounded-full tabular-nums ${tab === "splitpay" ? "bg-white/15 text-white" : "bg-[#FFFBEB] text-[#D97706]"
                  }`}
              >
                {openSplitCount}
              </span>
            </button>

            <Link
              href="/info"
              className="fun-btn w-full flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl text-sm font-bold text-[#52525B] hover:bg-[#F4F4F5] hover:text-[#09090B]"
            >
              <Info className="w-4 h-4 text-[#71717A]" />
              How Liwi Works
            </Link>
          </nav>
        </div>

        {/* Bottom Rail Controls */}
        <div className="space-y-3 pt-5 border-t border-[#E4E4E7]">
          <div className="flex items-center justify-between gap-2">
            <button
              onClick={handleRefreshMarket}
              disabled={refreshing}
              className="fun-btn inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] hover:bg-[#F4F4F5] text-xs font-medium text-[#52525B] cursor-pointer"
              title="Refresh live CoinGecko & GeckoTerminal v2 prices"
            >
              <span className="relative flex h-2 w-2">
                {market.source === "live" && (
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#059669] opacity-75" />
                )}
                <span
                  className={`relative inline-flex rounded-full h-2 w-2 ${market.source === "live"
                    ? "bg-[#059669]"
                    : market.source === "cached"
                      ? "bg-[#059669]/70"
                      : "bg-[#D97706]"
                    }`}
                />
              </span>
              <span className="capitalize">{market.source}</span>
              <RefreshCw className={`w-3 h-3 ${refreshing ? "animate-spin" : ""}`} />
            </button>

            <select
              value={currency}
              onChange={(e) => handleCurrencyChange(e.target.value as FiatCode)}
              aria-label="Display currency"
              className="px-2.5 py-1.5 rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] text-xs font-bold text-[#09090B] focus:outline-none focus:border-[#09090B] cursor-pointer"
            >
              {CURRENCY_LIST.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.code.toUpperCase()}
                </option>
              ))}
            </select>
          </div>

          <div className="w-full">
            <AuthControls
              profile={profile}
              onProfileChange={setProfile}
              onAuthSuccess={() => router.refresh()}
            />
          </div>
        </div>
      </aside>

      {/* Main Studio Canvas */}
      <div className="flex-1 min-w-0 flex flex-col pb-28 lg:pb-0">
        {/* Mobile Top Bar */}
        <header className="lg:hidden sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-[#E4E4E7] px-4 h-14 flex items-center justify-between gap-2">
          <button onClick={() => setTab("payday")} className="flex items-center gap-2 cursor-pointer">
            <img src="/liwi-cloud.jpg" alt="Liwi" className="w-8 h-8 rounded-xl object-cover" />
            <span className="font-black text-lg tracking-tight text-[#09090B]">Liwi</span>
          </button>
          <div className="flex items-center gap-2">
            <select
              value={currency}
              onChange={(e) => handleCurrencyChange(e.target.value as FiatCode)}
              aria-label="Display currency"
              className="px-2 py-1 rounded-lg border border-[#E4E4E7] bg-white text-xs font-bold text-[#09090B]"
            >
              {CURRENCY_LIST.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.code.toUpperCase()}
                </option>
              ))}
            </select>
            <AuthControls
              profile={profile}
              onProfileChange={setProfile}
              onAuthSuccess={() => router.refresh()}
            />
          </div>
        </header>

        {/* Top Command Search Strip */}
        <div className="max-w-5xl w-full mx-auto px-4 sm:px-8 pt-6">
          <AssetSearchBar
            currency={currency}
            fxRates={market.fxRates}
            onAddToPayday={handleSearchAddToPayday}
            onCreateJar={handleSearchCreateJar}
            onCreateSplit={handleSearchCreateSplit}
          />
        </div>

        {statusError && (
          <div className="max-w-5xl w-full mx-auto px-4 sm:px-8 pt-3">
            <div className="rounded-xl bg-[#FEF2F2] border border-[#FECACA] px-4 py-2.5 text-xs text-[#DC2626] flex items-center justify-between">
              <span>{statusError}</span>
              <button
                onClick={() => setStatusError(null)}
                className="font-bold underline ml-3 cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {/* Active Stage */}
        <main key={tab} className="animate-pop-in flex-1 max-w-5xl w-full mx-auto px-4 sm:px-8 py-8">
          {tab === "payday" && (
            <PaydayCompass
              assets={mergedAssets}
              solanaPools={market.solanaPools}
              jars={jars}
              currency={currency}
              fxRates={market.fxRates}
              monthlySavingsUsd={monthlySavingsUsd}
              onChangeMonthlySavingsUsd={handleMonthlySavingsChange}
              onCreateJarFromAsset={handleCreateJarFromAsset}
              onAllocateToJars={handleAllocateToJars}
              onGoToGoalJars={() => setTab("goaljar")}
              onSendPaydayEmail={() =>
                openEmailAlert({
                  type: "payday-digest",
                  title: "Send Payday Compass Brief",
                  subtitle:
                    "Dispatches a clean HTML purchasing-power & value-zone digest using live CoinGecko data.",
                  payload: { currency, monthlySavingsUsd },
                })
              }
            />
          )}

          {tab === "goaljar" && (
            <GoalJarView
              jars={jars}
              assets={mergedAssets}
              currency={currency}
              fxRates={market.fxRates}
              preselectedAssetId={preselectedJarAssetId}
              onClearPreselectedAsset={() => setPreselectedJarAssetId(null)}
              onAddJar={handleAddJar}
              onTopUpJar={handleOpenJarTopUp}
              onWithdrawJar={handleWithdrawJar}
              onDeleteJar={handleDeleteJar}
              onSendJarAlert={(jar, stats) =>
                openEmailAlert({
                  type: "goaljar-dip",
                  title: `Send ${jar.name} Alert`,
                  subtitle: `Email a live progress & dip-check update for ${jar.name} (${jar.assetSymbol}).`,
                  payload: {
                    jarId: jar.id,
                    jarName: jar.name,
                    assetSymbol: jar.assetSymbol,
                    progressPct: stats.progressPct,
                    currentValueFormatted: formatFiat(stats.currentValueUsd, currency, market.fxRates),
                    targetFormatted: formatFiat(jar.targetFiatUsd, currency, market.fxRates),
                    discountVs30dPct: stats.discountVs30dPct,
                  },
                })
              }
            />
          )}

          {tab === "splitpay" && (
            <SplitPayView
              expenses={expenses}
              assets={mergedAssets}
              currency={currency}
              fxRates={market.fxRates}
              preselectedAssetId={preselectedSplitAssetId}
              defaultPaidBy={profile?.username ? `@${profile.username}` : "You"}
              defaultWallet={profile?.walletAddress || ""}
              onClearPreselectedAsset={() => setPreselectedSplitAssetId(null)}
              onAddExpense={handleAddExpense}
              onPayExpense={handleOpenSplitPayment}
              onReleaseEscrow={handleReleaseSplitEscrow}
              onClaimCashback={handleClaimSplitCashback}
              onReopenExpense={handleReopenExpense}
              onDeleteExpense={handleDeleteExpense}
              onSendSplitReminder={(exp, shareFiat, shareCrypto) => {
                const shareUsd = exp.amountUsd / Math.max(exp.participants.length, 1);
                const shareSol = Math.max(0.0001, Number((shareUsd / Math.max(solPriceUsd, 1)).toFixed(5)));
                openEmailAlert({
                  type: "splitpay-reminder",
                  title: "Send Settle-Up Reminder",
                  subtitle: `Email a tagged 30-minute SplitPay payment link for "${exp.title}".`,
                  participants: exp.participants,
                  payload: {
                    expenseTitle: exp.title,
                    paidBy: exp.paidBy,
                    shareFiatFormatted: shareFiat,
                    shareCryptoFormatted: shareCrypto,
                    walletAddress: exp.recipientWallet || profile?.walletAddress,
                    expenseId: exp.id,
                    escrowPda: exp.onchainPda,
                    shareUsd: Number(shareUsd.toFixed(2)),
                    shareSol,
                    originUrl: typeof window !== "undefined" ? window.location.origin : "",
                  },
                });
              }}
            />
          )}
        </main>

        {/* Minimal Footer */}
        <footer className="max-w-5xl w-full mx-auto px-4 sm:px-8 py-6 border-t border-[#E4E4E7] flex flex-wrap items-center justify-between gap-2 text-xs text-[#71717A]">
          <span>Liwi on Solana Devnet</span>
          <span>
            Prices by{" "}
            <a
              href="https://www.coingecko.com/en/api"
              target="_blank"
              rel="noreferrer"
              className="text-[#09090B] font-medium hover:underline"
            >
              CoinGecko API
            </a>{" "}
            and GeckoTerminal
          </span>
        </footer>
      </div>

      {/* Floating Mobile Bottom Dock (Icon above, name below, no counters) */}
      <nav
        aria-label="Mobile navigation"
        className="lg:hidden fixed bottom-3 left-1/2 -translate-x-1/2 z-40 w-[calc(100%-24px)] max-w-sm grid grid-cols-4 gap-1 p-1.5 rounded-2xl bg-[#09090B]/95 backdrop-blur text-white shadow-2xl border border-white/10"
      >
        <button
          onClick={() => setTab("payday")}
          className={`fun-btn flex flex-col items-center justify-center gap-1 py-2 rounded-xl text-[11px] font-medium cursor-pointer ${tab === "payday" ? "bg-white text-[#09090B]" : "text-white/75 hover:text-white"
            }`}
        >
          <Compass className="w-4 h-4 shrink-0" />
          <span className="leading-none">Payday</span>
        </button>
        <button
          onClick={() => setTab("goaljar")}
          className={`fun-btn flex flex-col items-center justify-center gap-1 py-2 rounded-xl text-[11px] font-medium cursor-pointer ${tab === "goaljar" ? "bg-white text-[#09090B]" : "text-white/75 hover:text-white"
            }`}
        >
          <PiggyBank className="w-4 h-4 shrink-0" />
          <span className="leading-none">GoalJar</span>
        </button>
        <button
          onClick={() => setTab("splitpay")}
          className={`fun-btn flex flex-col items-center justify-center gap-1 py-2 rounded-xl text-[11px] font-medium cursor-pointer ${tab === "splitpay" ? "bg-white text-[#09090B]" : "text-white/75 hover:text-white"
            }`}
        >
          <Receipt className="w-4 h-4 shrink-0" />
          <span className="leading-none">SplitPay</span>
        </button>
        <Link
          href="/info"
          className="fun-btn flex flex-col items-center justify-center gap-1 py-2 rounded-xl text-[11px] font-medium text-white/75 hover:text-white"
        >
          <Info className="w-4 h-4 shrink-0" />
          <span className="leading-none">Info</span>
        </Link>
      </nav>

      <AlertModal draft={alertDraft} defaultEmail="" onClose={() => setAlertDraft(null)} />
      <SolanaPaymentModal request={paymentRequest} onClose={() => setPaymentRequest(null)} />

      {toast && (
        <div className="animate-toast fixed bottom-20 lg:bottom-6 left-1/2 z-50 inline-flex items-center gap-2 px-4 py-2.5 rounded-full bg-[#09090B] text-white text-xs font-bold shadow-xl border border-white/10">
          <CheckCircle2 className="w-4 h-4 text-[#34D399]" />
          <span>{toast}</span>
        </div>
      )}
    </div>
  );
}
