"use client";

import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Blockhash, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import { QRCodeSVG } from "qrcode.react";
import {
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  Loader2,
  QrCode,
  Send,
  Share2,
  ShieldCheck,
  Wallet,
  X,
} from "lucide-react";
import { FiatCode, PaymentSessionRecord } from "@/lib/types";
import { CURRENCIES, formatFiat } from "@/lib/currencies";
import {
  createPaymentSessionAction,
  getDevnetBlockhashAction,
  getOnchainGoalJarStateAction,
  getOnchainSplitStateAction,
} from "@/app/actions";
import { buildContributeSplitIx, buildDepositGoalJarIx } from "@/lib/liwi-program";

interface SolanaWalletSendProvider {
  publicKey?: { toString(): string };
  connect: () => Promise<{ publicKey: { toString(): string } }>;
  signAndSendTransaction: (
    tx: Transaction
  ) => Promise<{ signature: string } | string>;
}

export interface SolanaPaymentRequest {
  mode: "jar-topup" | "split-payment" | "jar-allocate";
  targetId: string;
  onchainPda?: string;
  title: string;
  subtitle: string;
  requestedBy?: string;
  participants?: string[];
  assetSymbol?: string;
  assetImage?: string;
  defaultAmountUsd: number;
  minAmountUsd?: number;
  maxAmountUsd?: number;
  solPriceUsd: number;
  currency: FiatCode;
  fxRates: Record<FiatCode, number>;
  recipientWallet: string;
  initialTab?: "wallet" | "qr";
  addedUnitsForAmount?: (paidUsd: number) => number;
  allocateTargets?: Array<{
    id: string;
    name: string;
    onchainPda?: string;
    allocUsdForAmount: (paidUsd: number) => number;
  }>;
  metadataJsonForAmount?: (paidUsd: number, taggedFriend?: string) => string | undefined;
  onVerifyAndCommit: (params: {
    txSignature: string;
    expectedRecipient: string;
    expectedSol: number;
    paidUsd: number;
    sessionId?: string;
    payerLabel?: string;
  }) => Promise<{ explorerUrl?: string }>;
}

interface SolanaPaymentModalProps {
  request: SolanaPaymentRequest | null;
  onClose: () => void;
}

export function SolanaPaymentModal({ request, onClose }: SolanaPaymentModalProps) {
  const [tab, setTab] = useState<"wallet" | "qr">(request?.initialTab || "wallet");
  const [recipient, setRecipient] = useState(request?.recipientWallet || "");
  const [amountLocalInput, setAmountLocalInput] = useState("50");
  const [manualSig, setManualSig] = useState("");
  const [step, setStep] = useState<"idle" | "building" | "approving" | "verifying" | "done">("idle");
  const [error, setError] = useState<string | null>(null);
  const [verifiedUrl, setVerifiedUrl] = useState<string | null>(null);
  const [copiedShare, setCopiedShare] = useState(false);
  const [paymentSession, setPaymentSession] = useState<PaymentSessionRecord | null>(null);
  const [secondsLeft, setSecondsLeft] = useState<number>(30 * 60);
  const [creatingSession, setCreatingSession] = useState(false);
  const [taggedFriend, setTaggedFriend] = useState<string>("");

  useEffect(() => {
    if (!request) return;
    const rate = request.fxRates[request.currency] || CURRENCIES[request.currency].fallbackRateFromUsd;
    setTab(request.initialTab || "wallet");
    setRecipient(request.recipientWallet || "");
    setAmountLocalInput(String(Number((request.defaultAmountUsd * rate).toFixed(2))));
    setManualSig("");
    setStep("idle");
    setError(null);
    setVerifiedUrl(null);
    setPaymentSession(null);
    setSecondsLeft(30 * 60);
    setTaggedFriend("");
  }, [request]);

  // Live 30-minute anti-spam countdown ticker
  useEffect(() => {
    if (!paymentSession) return;
    const tick = () => {
      const rem = Math.max(0, Math.floor((new Date(paymentSession.expiresAt).getTime() - Date.now()) / 1000));
      setSecondsLeft(rem);
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [paymentSession]);

  // Auto-create a 30-minute session immediately when on the QR/Share tab
  useEffect(() => {
    if (!request || tab !== "qr" || paymentSession) return;
    const targetAddr = (request.onchainPda || recipient).trim();
    if (!targetAddr) return;
    let cancelled = false;
    const rate = request.fxRates[request.currency] || CURRENCIES[request.currency].fallbackRateFromUsd;
    const usd = Math.max(0.01, Number(amountLocalInput) || request.defaultAmountUsd * rate) / rate;
    const sol = Math.max(0.0001, Number((usd / Math.max(request.solPriceUsd, 1)).toFixed(5)));
    setCreatingSession(true);
    createPaymentSessionAction({
      mode: request.mode,
      targetId: request.targetId,
      recipientWallet: targetAddr,
      expectedSol: sol,
      expectedUsd: Number(usd.toFixed(2)),
      addedUnits: request.addedUnitsForAmount ? request.addedUnitsForAmount(usd) : 0,
      metadataJson: request.metadataJsonForAmount
        ? request.metadataJsonForAmount(usd, taggedFriend || undefined)
        : taggedFriend
          ? JSON.stringify({ payerLabel: taggedFriend })
          : undefined,
    })
      .then((res) => {
        if (cancelled) return;
        if (res.ok) {
          setPaymentSession(res.data.session);
        } else {
          setError(res.error || "Unable to create 30-minute payment session.");
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Unable to create 30-minute payment session.");
        }
      })
      .finally(() => {
        if (!cancelled) setCreatingSession(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request, tab, paymentSession, taggedFriend]);

  if (!request || typeof document === "undefined") return null;

  const fxRate = request.fxRates[request.currency] || CURRENCIES[request.currency].fallbackRateFromUsd;
  const minUsd = request.minAmountUsd ?? 0.01;
  const maxUsd = request.maxAmountUsd ?? 100_000;
  const parsedLocal = Math.max(0.01, Number(amountLocalInput) || 0.01);
  const paidUsd = parsedLocal / fxRate;
  const belowMinimum = paidUsd + 0.001 < minUsd;
  const aboveMaximum = paidUsd - 0.001 > maxUsd;
  const solAmountFixed = Math.max(0.0001, Number((paidUsd / Math.max(request.solPriceUsd, 1)).toFixed(5)));
  const formattedFiat = formatFiat(paidUsd, request.currency, request.fxRates);
  const sessionExpired = Boolean(paymentSession && secondsLeft <= 0);
  const escrowDestination = (request.onchainPda || recipient).trim();

  const ensureActiveSession = async (): Promise<PaymentSessionRecord | null> => {
    if (paymentSession && secondsLeft > 0) return paymentSession;
    if (!escrowDestination) return null;
    setCreatingSession(true);
    try {
      const res = await createPaymentSessionAction({
        mode: request.mode,
        targetId: request.targetId,
        recipientWallet: escrowDestination,
        expectedSol: solAmountFixed,
        expectedUsd: Number(paidUsd.toFixed(2)),
        addedUnits: request.addedUnitsForAmount ? request.addedUnitsForAmount(paidUsd) : 0,
        metadataJson: request.metadataJsonForAmount
          ? request.metadataJsonForAmount(paidUsd, taggedFriend || undefined)
          : taggedFriend
            ? JSON.stringify({ payerLabel: taggedFriend })
            : undefined,
      });
      if (res.ok) {
        setPaymentSession(res.data.session);
        return res.data.session;
      }
      return null;
    } finally {
      setCreatingSession(false);
    }
  };

  const solanaPayUri = escrowDestination
    ? `solana:${escrowDestination}?amount=${solAmountFixed}${paymentSession?.referencePubkey ? `&reference=${paymentSession.referencePubkey}` : ""
    }&label=${encodeURIComponent(`Liwi: ${request.title}`)}&message=${encodeURIComponent(
      request.subtitle
    )}`
    : "";

  const expiresAtMs = paymentSession
    ? new Date(paymentSession.expiresAt).getTime()
    : Date.now() + 30 * 60 * 1000;

  const friendShareUrl =
    typeof window !== "undefined" && escrowDestination
      ? `${window.location.origin}/pay?${paymentSession?.id ? `session=${encodeURIComponent(paymentSession.id)}&` : ""
      }${paymentSession?.referencePubkey ? `ref=${encodeURIComponent(paymentSession.referencePubkey)}&` : ""
      }exp=${expiresAtMs}&mode=${encodeURIComponent(request.mode)}${request.onchainPda ? `&escrow=${encodeURIComponent(request.onchainPda)}` : ""
      }${recipient.trim() ? `&payout=${encodeURIComponent(recipient.trim())}` : ""
      }${taggedFriend ? `&for=${encodeURIComponent(taggedFriend)}` : ""
      }${request.participants && request.participants.length > 0
        ? `&friends=${encodeURIComponent(request.participants.join(","))}`
        : ""
      }&title=${encodeURIComponent(request.title)}&sol=${solAmountFixed}&fiat=${encodeURIComponent(
        formattedFiat
      )}&to=${encodeURIComponent(escrowDestination)}&by=${encodeURIComponent(
        request.requestedBy || "Your friend"
      )}`
      : "";

  const formatCountdown = (secs: number) => {
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  };

  const handleSharePayment = async () => {
    const shareText = friendShareUrl
      ? `${request.title} (${formattedFiat} / ${solAmountFixed} SOL on Solana Devnet)\nPay here: ${friendShareUrl}`
      : `${request.title} (${formattedFiat} / ${solAmountFixed} SOL on Solana Devnet)\n${solanaPayUri || recipient}`;
    try {
      if (navigator.share && friendShareUrl) {
        await navigator.share({
          title: `Liwi — ${request.title}`,
          text: `${request.title} (${formattedFiat} / ${solAmountFixed} SOL)`,
          url: friendShareUrl,
        });
      } else {
        await navigator.clipboard.writeText(friendShareUrl || shareText);
      }
      setCopiedShare(true);
      setTimeout(() => setCopiedShare(false), 2000);
    } catch {
      // ignore cancel
    }
  };

  const handleWalletSend = async () => {
    setError(null);
    if (sessionExpired) {
      setError("This 30-minute payment session expired. Close and open a fresh one.");
      return;
    }
    if (belowMinimum) {
      setError(`Minimum amount is ${formatFiat(minUsd, request.currency, request.fxRates)}.`);
      return;
    }
    if (aboveMaximum) {
      setError(`Maximum amount is ${formatFiat(maxUsd, request.currency, request.fxRates)}.`);
      return;
    }
    const w = window as unknown as {
      phantom?: { solana?: SolanaWalletSendProvider };
      solana?: SolanaWalletSendProvider;
    };
    const provider = w.phantom?.solana || w.solana;

    if (!provider) {
      setError("No Solana wallet found. Switch to the QR Code tab to scan with Phantom Mobile.");
      return;
    }

    const targetRecipient = recipient.trim();
    if (!targetRecipient) {
      setError("Enter a valid Solana Devnet recipient wallet address.");
      return;
    }

    try {
      const toPubkey = new PublicKey(targetRecipient);
      setStep("building");

      const activeSess = await ensureActiveSession();
      const connResp = await provider.connect();
      const fromAddr = connResp.publicKey?.toString() || provider.publicKey?.toString();
      if (!fromAddr) throw new Error("Unable to read connected wallet address.");
      const fromPubkey = new PublicKey(fromAddr);

      // Fetch fresh Devnet blockhash via our Helius-backed Server Action
      const bhRes = await getDevnetBlockhashAction();
      if (!bhRes.ok) throw new Error(bhRes.error);
      const { blockhash } = bhRes.data;
      const lamports = Math.max(10_000, Math.round(solAmountFixed * LAMPORTS_PER_SOL));
      const refKey = activeSess?.referencePubkey ? new PublicKey(activeSess.referencePubkey) : undefined;

      let ixs = [];
      let verifyTargetAddress = toPubkey.toBase58();
      let verifyExpectedSol = solAmountFixed;

      // Use deployed Liwi Anchor smart contract instructions when on-chain PDA exists!
      if (request.mode === "jar-allocate" && request.allocateTargets && request.allocateTargets.length > 0) {
        const onchainTargets = request.allocateTargets.filter((t) => Boolean(t.onchainPda));
        if (onchainTargets.length > 0) {
          for (let i = 0; i < onchainTargets.length; i++) {
            const t = onchainTargets[i];
            const allocUsd = t.allocUsdForAmount(paidUsd);
            if (allocUsd <= 0.001 || !t.onchainPda) continue;
            const allocSol = Math.max(0.0001, Number((allocUsd / Math.max(request.solPriceUsd, 1)).toFixed(5)));
            let allocLamports = Math.max(10_000, Math.round(allocSol * LAMPORTS_PER_SOL));
            const stRes = await getOnchainGoalJarStateAction(t.onchainPda);
            if (stRes.ok) {
              const rem = stRes.data.state.remainingLamports;
              if (rem <= 0) continue;
              if (allocLamports > rem) allocLamports = rem;
            }
            const pda = new PublicKey(t.onchainPda);
            const depIx = await buildDepositGoalJarIx({
              goalJarPda: pda,
              depositor: fromPubkey,
              amountLamports: BigInt(allocLamports),
              referencePubkey: i === 0 ? refKey : undefined,
            });
            if (depIx) {
              ixs.push(depIx);
              if (ixs.length === 1) {
                verifyTargetAddress = pda.toBase58();
                verifyExpectedSol = allocLamports / LAMPORTS_PER_SOL;
              }
            }
          }
        }
      } else if (request.onchainPda && request.mode === "jar-topup") {
        let depositLamports = lamports;
        const stRes = await getOnchainGoalJarStateAction(request.onchainPda);
        if (stRes.ok) {
          const rem = stRes.data.state.remainingLamports;
          if (rem <= 0) {
            throw new Error("This GoalJar is already 100% funded on-chain. Refresh to withdraw.");
          }
          if (depositLamports > rem) {
            depositLamports = rem;
          }
        }
        const pda = new PublicKey(request.onchainPda);
        const depIx = await buildDepositGoalJarIx({
          goalJarPda: pda,
          depositor: fromPubkey,
          amountLamports: BigInt(depositLamports),
          referencePubkey: refKey,
        });
        if (depIx) {
          ixs.push(depIx);
          verifyTargetAddress = pda.toBase58();
          verifyExpectedSol = depositLamports / LAMPORTS_PER_SOL;
        }
      } else if (request.onchainPda && request.mode === "split-payment") {
        let contribLamports = lamports;
        const stRes = await getOnchainSplitStateAction(request.onchainPda);
        if (stRes.ok) {
          const rem = stRes.data.state.remainingLamports;
          if (rem <= 0 || stRes.data.state.settled) {
            throw new Error("This SplitPay campaign is already 100% funded on-chain.");
          }
          if (contribLamports > rem) {
            contribLamports = rem;
          }
        }
        const campaignPda = new PublicKey(request.onchainPda);
        const built = await buildContributeSplitIx({
          campaignPda,
          payoutWallet: toPubkey,
          contributor: fromPubkey,
          contribSeed: `c_${Date.now().toString(36)}`,
          amountLamports: BigInt(contribLamports),
          referencePubkey: refKey,
        });
        if (built?.ix) {
          ixs.push(built.ix);
          verifyTargetAddress = campaignPda.toBase58();
          verifyExpectedSol = contribLamports / LAMPORTS_PER_SOL;
        }
      }

      if (ixs.length === 0) {
        const transferIx = SystemProgram.transfer({
          fromPubkey,
          toPubkey,
          lamports,
        });
        if (refKey) {
          transferIx.keys.push({
            pubkey: refKey,
            isSigner: false,
            isWritable: false,
          });
        }
        ixs = [transferIx];
      }

      const tx = new Transaction({
        recentBlockhash: blockhash as Blockhash,
        feePayer: fromPubkey,
      });
      for (const instruction of ixs) {
        tx.add(instruction);
      }

      setStep("approving");
      const sent = await provider.signAndSendTransaction(tx);
      const signature = typeof sent === "string" ? sent : sent.signature;
      if (!signature) throw new Error("Wallet did not return a transaction signature.");

      setManualSig(signature);
      setStep("verifying");
      const res = await request.onVerifyAndCommit({
        txSignature: signature,
        expectedRecipient: verifyTargetAddress,
        expectedSol: verifyExpectedSol,
        paidUsd,
        sessionId: activeSess?.id,
      });

      setVerifiedUrl(
        res.explorerUrl ||
        `https://explorer.solana.com/tx/${encodeURIComponent(signature)}?cluster=devnet`
      );
      setStep("done");
    } catch (err) {
      setStep("idle");
      setError(
        err instanceof Error
          ? err.message
          : "Transaction cancelled or failed on Solana Devnet."
      );
    }
  };

  const handleManualVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (sessionExpired) {
      setError("This 30-minute payment session expired and is closed.");
      return;
    }
    if (belowMinimum) {
      setError(`Minimum amount is ${formatFiat(minUsd, request.currency, request.fxRates)}.`);
      return;
    }
    if (aboveMaximum) {
      setError(`Maximum amount is ${formatFiat(maxUsd, request.currency, request.fxRates)}.`);
      return;
    }
    const sig = manualSig.trim();
    const targetRecipient = escrowDestination;
    if (!sig || !targetRecipient) {
      setError("Enter both the escrow vault address and the Solana Devnet transaction signature.");
      return;
    }

    setStep("verifying");
    try {
      const res = await request.onVerifyAndCommit({
        txSignature: sig,
        expectedRecipient: targetRecipient,
        expectedSol: solAmountFixed,
        paidUsd,
        sessionId: paymentSession?.id,
        payerLabel: taggedFriend || undefined,
      });
      setVerifiedUrl(
        res.explorerUrl ||
        `https://explorer.solana.com/tx/${encodeURIComponent(sig)}?cluster=devnet`
      );
      setStep("done");
    } catch (err) {
      setStep("idle");
      setError(err instanceof Error ? err.message : "Could not verify transaction on Devnet.");
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[100] bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && step !== "verifying") onClose();
      }}
      role="dialog"
      aria-modal="true"
    >
      <div className="animate-modal-spring bg-white rounded-3xl max-w-md w-full border border-[#E4E4E7] overflow-hidden shadow-2xl max-h-[92vh] flex flex-col">
        {/* Header */}
        <div className="p-4 sm:p-5 bg-[#09090B] text-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            {request.assetImage ? (
              <img
                src={request.assetImage}
                alt={request.assetSymbol || "Token"}
                className="w-9 h-9 rounded-full object-cover bg-white/10 shrink-0 ring-1 ring-white/20"
              />
            ) : request.assetSymbol ? (
              <div className="w-9 h-9 rounded-full bg-white/15 text-[#34D399] text-xs font-bold flex items-center justify-center shrink-0">
                {request.assetSymbol.slice(0, 3)}
              </div>
            ) : null}
            <div className="min-w-0">
              <div className="text-sm sm:text-base font-bold truncate">{request.title}</div>
              <div className="text-xs text-[#34D399] tabular-nums mt-0.5 truncate">
                {formattedFiat} · {solAmountFixed} SOL (Devnet)
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleSharePayment}
              className="fun-btn inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-medium text-white cursor-pointer"
              title="Share payment request"
            >
              {copiedShare ? <Check className="w-3.5 h-3.5 text-[#34D399]" /> : <Share2 className="w-3.5 h-3.5" />}
              <span>{copiedShare ? "Copied" : "Share"}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-white/70 hover:text-white hover:bg-white/10 cursor-pointer"
              aria-label="Close"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-6 space-y-4 overflow-y-auto">
          {step === "done" ? (
            <div className="py-4 text-center space-y-4">
              <div className="w-14 h-14 rounded-2xl bg-[#ECFDF5] text-[#059669] flex items-center justify-center mx-auto">
                <CheckCircle2 className="w-8 h-8" />
              </div>
              <div className="space-y-1">
                <h3 className="text-lg font-bold text-[#09090B]">
                  Payment verified on Solana Devnet
                </h3>
                <p className="text-xs text-[#52525B]">
                  Confirmed {solAmountFixed} SOL ({formattedFiat}) on-chain and saved.
                </p>
              </div>
              {verifiedUrl && (
                <a
                  href={verifiedUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 text-xs font-bold text-[#059669] hover:underline"
                >
                  View on Solana Explorer
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
              <div>
                <button
                  onClick={onClose}
                  className="fun-btn px-6 py-2.5 rounded-full bg-[#09090B] text-white text-xs font-bold cursor-pointer"
                >
                  Done
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* Editable Payment Amount */}
              <div className="rounded-2xl bg-[#FAFAFA] border border-[#E4E4E7] p-3.5 space-y-2.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-[#52525B]">
                    Amount to pay ({CURRENCIES[request.currency].code.toUpperCase()})
                  </label>
                  <span className="text-xs font-bold text-[#059669] tabular-nums">
                    = {solAmountFixed} SOL
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-lg font-bold text-[#71717A]">
                    {CURRENCIES[request.currency].symbol}
                  </span>
                  <input
                    type="number"
                    step="any"
                    min={0.01}
                    value={amountLocalInput}
                    onChange={(e) => setAmountLocalInput(e.target.value)}
                    className="w-full bg-white px-3 py-1.5 rounded-xl border border-[#E4E4E7] text-lg font-bold tabular-nums text-[#09090B] focus:outline-none focus:border-[#09090B]"
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {request.mode === "jar-topup" ? (
                    <div className="flex items-center gap-1.5">
                      {[1, 2, 3].map((mult) => {
                        const presetUsd = Math.min(maxUsd, Number((minUsd * mult).toFixed(2)));
                        return (
                          <button
                            key={mult}
                            type="button"
                            onClick={() =>
                              setAmountLocalInput(String(Number((presetUsd * fxRate).toFixed(2))))
                            }
                            className="fun-btn px-2.5 py-1 rounded-full bg-white border border-[#E4E4E7] hover:border-[#09090B] text-[11px] font-bold text-[#52525B] tabular-nums cursor-pointer"
                          >
                            {formatFiat(presetUsd, request.currency, request.fxRates, true)}
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <span className="text-[11px] text-[#71717A]">Editable share amount</span>
                  )}
                  <span
                    className={`text-[11px] font-medium tabular-nums ${belowMinimum || aboveMaximum ? "text-[#DC2626]" : "text-[#71717A]"
                      }`}
                  >
                    Min {formatFiat(minUsd, request.currency, request.fxRates, true)} · Max{" "}
                    {formatFiat(maxUsd, request.currency, request.fxRates, true)}
                  </span>
                </div>
              </div>

              {/* Payment Method Tabs */}
              <div className="grid grid-cols-2 gap-1.5 bg-[#F4F4F5] p-1 rounded-xl">
                <button
                  type="button"
                  onClick={() => setTab("wallet")}
                  className={`fun-btn inline-flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-bold cursor-pointer ${tab === "wallet" ? "bg-white text-[#09090B] shadow-xs" : "text-[#52525B]"
                    }`}
                >
                  <Wallet className="w-3.5 h-3.5" />
                  Send from wallet
                </button>
                <button
                  type="button"
                  onClick={() => setTab("qr")}
                  className={`fun-btn inline-flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-bold cursor-pointer ${tab === "qr" ? "bg-white text-[#09090B] shadow-xs" : "text-[#52525B]"
                    }`}
                >
                  <QrCode className="w-3.5 h-3.5" />
                  Scan QR code
                </button>
              </div>

              {/* Destination Escrow Contract / Wallet Display */}
              <div>
                <label className="block text-xs font-bold text-[#52525B] mb-1">
                  {request.mode === "jar-allocate" &&
                    request.allocateTargets?.some((t) => Boolean(t.onchainPda))
                    ? "Smart Contract Escrow Vaults (Solana Devnet)"
                    : request.onchainPda
                      ? "Smart Contract Escrow Vault (Solana Devnet)"
                      : request.mode === "jar-topup"
                        ? "Destination vault wallet (Solana Devnet)"
                        : "Recipient wallet (Solana Devnet)"}
                </label>
                {request.mode === "jar-allocate" &&
                  request.allocateTargets?.some((t) => Boolean(t.onchainPda)) ? (
                  <div className="space-y-1.5">
                    {request.allocateTargets
                      .filter((t) => Boolean(t.onchainPda))
                      .map((t) => (
                        <div
                          key={t.id}
                          className="w-full px-3 py-2 rounded-xl border border-[#A7F3D0] bg-[#ECFDF5]/60 text-xs flex items-center justify-between gap-2"
                        >
                          <span className="font-bold text-[#09090B] shrink-0">{t.name}</span>
                          <span className="font-mono text-[11px] text-[#059669] truncate">
                            {t.onchainPda}
                          </span>
                        </div>
                      ))}
                  </div>
                ) : request.onchainPda ? (
                  <div className="space-y-1">
                    <div className="w-full px-3 py-2 rounded-xl border border-[#A7F3D0] bg-[#ECFDF5]/60 text-xs font-mono text-[#09090B] truncate">
                      {request.onchainPda}
                    </div>
                    {request.mode === "split-payment" && recipient.trim() && (
                      <div className="text-[11px] text-[#71717A] font-mono truncate">
                        Auto-releases to payout wallet when full: {recipient.trim()}
                      </div>
                    )}
                  </div>
                ) : (
                  <input
                    type="text"
                    value={recipient}
                    onChange={(e) => setRecipient(e.target.value)}
                    placeholder="Paste Solana Devnet wallet address..."
                    className="w-full px-3 py-2 rounded-xl border border-[#E4E4E7] text-xs font-mono text-[#09090B] focus:outline-none focus:border-[#09090B]"
                  />
                )}
              </div>

              {tab === "wallet" ? (
                <div className="space-y-4">
                  {step !== "idle" && (
                    <div className="rounded-2xl bg-[#FAFAFA] border border-[#E4E4E7] p-4 space-y-2.5 text-xs">
                      {[
                        { key: "building", label: "Building Solana Devnet transfer" },
                        { key: "approving", label: "Waiting for wallet confirmation" },
                        { key: "verifying", label: "Verifying transaction on Devnet" },
                      ].map((s, idx) => {
                        const order = ["building", "approving", "verifying"];
                        const curIdx = order.indexOf(step);
                        const isActive = idx === curIdx;
                        const isDone = idx < curIdx;
                        return (
                          <div key={s.key} className="flex items-center gap-2.5">
                            {isDone ? (
                              <CheckCircle2 className="w-4 h-4 text-[#059669] shrink-0" />
                            ) : isActive ? (
                              <Loader2 className="w-4 h-4 text-[#059669] animate-spin shrink-0" />
                            ) : (
                              <span className="w-4 h-4 rounded-full border border-[#D4D4D8] shrink-0" />
                            )}
                            <span
                              className={
                                isActive
                                  ? "font-bold text-[#09090B]"
                                  : isDone
                                    ? "text-[#059669] font-medium"
                                    : "text-[#71717A]"
                              }
                            >
                              {s.label}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  <button
                    type="button"
                    disabled={step !== "idle"}
                    onClick={handleWalletSend}
                    className="fun-btn w-full py-3 px-4 rounded-full bg-[#059669] hover:bg-[#047857] disabled:opacity-60 text-white text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    {step !== "idle" ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        Processing on Devnet...
                      </>
                    ) : (
                      <>
                        <Send className="w-4 h-4" />
                        Send {solAmountFixed} SOL &amp; verify
                      </>
                    )}
                  </button>
                </div>
              ) : (
                <div className="space-y-4">
                  {/* Friend Tag Selector for SplitPay */}
                  {request.mode === "split-payment" &&
                    request.participants &&
                    request.participants.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-bold text-[#52525B]">
                          Requesting payment from (tags friend automatically)
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setTaggedFriend("");
                              setPaymentSession(null);
                            }}
                            className={`px-3 py-1 rounded-full text-[11px] font-bold border transition-colors cursor-pointer ${!taggedFriend
                              ? "bg-[#09090B] text-white border-[#09090B]"
                              : "bg-white text-[#52525B] border-[#E4E4E7] hover:border-[#09090B]"
                              }`}
                          >
                            Anyone (group link)
                          </button>
                          {request.participants.map((p) => (
                            <button
                              key={p}
                              type="button"
                              onClick={() => {
                                setTaggedFriend(p);
                                setPaymentSession(null);
                              }}
                              className={`px-3 py-1 rounded-full text-[11px] font-bold border transition-colors cursor-pointer ${taggedFriend === p
                                ? "bg-[#059669] text-white border-[#059669]"
                                : "bg-white text-[#52525B] border-[#E4E4E7] hover:border-[#059669]"
                                }`}
                            >
                              {p}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                  {/* 30-Minute Anti-Spam Countdown Pill */}
                  <div className="flex items-center justify-between text-xs px-3 py-2 rounded-xl bg-[#FAFAFA] border border-[#E4E4E7]">
                    <span className="inline-flex items-center gap-1.5 font-medium text-[#52525B]">
                      <Clock className="w-3.5 h-3.5 text-[#D97706]" />
                      {sessionExpired
                        ? "QR session expired"
                        : creatingSession
                          ? "Creating 30-min QR session..."
                          : "QR & link valid for 30 min"}
                    </span>
                    <span
                      className={`font-bold tabular-nums ${sessionExpired ? "text-[#DC2626]" : "text-[#059669]"
                        }`}
                    >
                      {sessionExpired ? "Closed" : formatCountdown(secondsLeft)}
                    </span>
                  </div>

                  {sessionExpired ? (
                    <div className="rounded-2xl bg-[#FEF2F2] border border-[#FECACA] p-6 text-center space-y-2.5">
                      <div className="text-sm font-bold text-[#DC2626]">
                        Payment link expired — Please do not send funds now
                      </div>
                      <p className="text-xs text-[#7F1D1D] leading-relaxed">
                        This 30-minute payment window has closed. Do not send SOL to the previous QR or link. Generate a fresh 30-minute session below.
                      </p>
                      <button
                        type="button"
                        onClick={async () => {
                          setPaymentSession(null);
                          setSecondsLeft(30 * 60);
                        }}
                        className="fun-btn inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#09090B] hover:bg-[#059669] text-white text-xs font-bold cursor-pointer"
                      >
                        Generate fresh 30-min link
                      </button>
                    </div>
                  ) : (
                    <div className="flex flex-col items-center">
                      <div className="relative p-4 rounded-2xl bg-[#FAFAFA] border border-[#E4E4E7] overflow-hidden">
                        <span className="absolute top-2 left-2 w-4 h-4 border-t-2 border-l-2 border-[#059669] rounded-tl" />
                        <span className="absolute top-2 right-2 w-4 h-4 border-t-2 border-r-2 border-[#059669] rounded-tr" />
                        <span className="absolute bottom-2 left-2 w-4 h-4 border-b-2 border-l-2 border-[#059669] rounded-bl" />
                        <span className="absolute bottom-2 right-2 w-4 h-4 border-b-2 border-r-2 border-[#059669] rounded-br" />
                        <div
                          aria-hidden="true"
                          className="qr-scan-beam pointer-events-none absolute left-3 right-3 top-3 h-0.5 bg-gradient-to-r from-transparent via-[#059669] to-transparent shadow-[0_0_8px_#059669]"
                        />

                        {escrowDestination ? (
                          <QRCodeSVG
                            value={solanaPayUri}
                            size={176}
                            fgColor="#09090B"
                            bgColor="#FAFAFA"
                          />
                        ) : (
                          <div className="w-44 h-44 flex items-center justify-center text-xs text-[#71717A] text-center px-4">
                            Enter a Solana Devnet wallet above to generate QR
                          </div>
                        )}
                      </div>
                      {friendShareUrl && (
                        <div className="w-full mt-3 space-y-1.5">
                          <div className="text-[11px] font-bold text-[#52525B]">
                            Send payment link to friend
                          </div>
                          <div className="flex items-center gap-1.5 bg-[#FAFAFA] border border-[#E4E4E7] rounded-xl px-3 py-2">
                            <span className="text-[11px] text-[#52525B] truncate flex-1 font-mono">
                              {friendShareUrl}
                            </span>
                            <button
                              type="button"
                              disabled={creatingSession}
                              onClick={handleSharePayment}
                              className="fun-btn inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#09090B] hover:bg-[#059669] disabled:opacity-60 text-white text-[11px] font-bold shrink-0 cursor-pointer"
                            >
                              {creatingSession ? (
                                <>
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                  Creating...
                                </>
                              ) : copiedShare ? (
                                <>
                                  <Check className="w-3 h-3" />
                                  Copied
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3 h-3" />
                                  Copy link
                                </>
                              )}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  <form onSubmit={handleManualVerify} className="space-y-2.5 pt-2 border-t border-[#E4E4E7]">
                    <label className="block text-xs font-bold text-[#52525B]">
                      Paste Devnet transaction signature to verify
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        required
                        value={manualSig}
                        onChange={(e) => setManualSig(e.target.value)}
                        placeholder="Solana Devnet transaction signature..."
                        className="flex-1 px-3 py-2 rounded-xl border border-[#E4E4E7] text-xs font-mono focus:outline-none focus:border-[#09090B]"
                      />
                      <button
                        type="submit"
                        disabled={step === "verifying"}
                        className="fun-btn px-4 py-2 rounded-xl bg-[#09090B] hover:bg-[#059669] text-white text-xs font-bold cursor-pointer disabled:opacity-60"
                      >
                        {step === "verifying" ? "Checking..." : "Verify"}
                      </button>
                    </div>
                  </form>
                </div>
              )}

              {error && (
                <div className="rounded-xl bg-[#FEF2F2] border border-[#FECACA] px-3 py-2 text-xs text-[#DC2626] space-y-1">
                  <div>{error}</div>
                  {manualSig && tab === "wallet" && (
                    <button
                      type="button"
                      onClick={() => setTab("qr")}
                      className="underline font-bold cursor-pointer"
                    >
                      Retry verification with captured signature
                    </button>
                  )}
                </div>
              )}

              <div className="flex items-center gap-1.5 text-[11px] text-[#71717A]">
                <ShieldCheck className="w-3.5 h-3.5 text-[#059669] shrink-0" />
                <span>
                  Verified on Solana Devnet (Helius RPC) before updating your balance.
                </span>
              </div>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
