"use client";

import React, { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Blockhash, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import { QRCodeSVG } from "qrcode.react";
import {
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  Loader2,
  Send,
  ShieldCheck,
} from "lucide-react";
import {
  confirmPaymentSessionAction,
  getDevnetBlockhashAction,
  getOnchainGoalJarStateAction,
  getOnchainSplitStateAction,
  getPaymentSessionAction,
} from "@/app/actions";
import { buildContributeSplitIx, buildDepositGoalJarIx } from "@/lib/liwi-program";

interface SolanaWalletSendProvider {
  publicKey?: { toString(): string };
  connect: () => Promise<{ publicKey: { toString(): string } }>;
  signAndSendTransaction: (tx: Transaction) => Promise<{ signature: string } | string>;
}

function PayPageContent() {
  const params = useSearchParams();
  const sessionId = (params.get("session") || "").trim();
  const refParam = (params.get("ref") || "").trim();
  const expParam = Number(params.get("exp") || 0);
  const forParam = (params.get("for") || "").trim();
  const friendsParam = (params.get("friends") || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const modeParam = (params.get("mode") || "").trim();
  const escrowParam = (params.get("escrow") || "").trim();
  const payoutParam = (params.get("payout") || "").trim();
  const title = params.get("title") || "Shared Payment";
  const by = params.get("by") || "A friend";
  const fiat = params.get("fiat") || "";
  const amountSol = Math.max(0.0001, Number(params.get("sol") || 0.01));
  const to = (escrowParam || params.get("to") || "").trim();

  const [sending, setSending] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [verifiedFor, setVerifiedFor] = useState<string | null>(null);
  const [txUrl, setTxUrl] = useState<string | null>(null);
  const [txSig, setTxSig] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copiedSig, setCopiedSig] = useState(false);
  const [sessionStatus, setSessionStatus] = useState<"active" | "expired" | "confirmed">("active");
  const [referencePubkey, setReferencePubkey] = useState<string>(refParam);
  const [expiresAtMs, setExpiresAtMs] = useState<number>(() =>
    expParam > 0 ? expParam : Date.now() + 30 * 60 * 1000
  );
  const [secondsLeft, setSecondsLeft] = useState<number>(() =>
    expParam > 0 ? Math.max(0, Math.floor((expParam - Date.now()) / 1000)) : 30 * 60
  );
  const [selectedFriend, setSelectedFriend] = useState<string>(forParam);

  // Sync authoritative session status + expiry from backend
  useEffect(() => {
    if (!sessionId) return;
    getPaymentSessionAction(sessionId).then((res) => {
      if (!res.ok) {
        setSessionStatus("expired");
        setSecondsLeft(0);
        return;
      }
      const sess = res.data.session;
      setReferencePubkey(sess.referencePubkey);
      if (sess.metadataJson && !forParam) {
        try {
          const meta = JSON.parse(sess.metadataJson) as { payerLabel?: string };
          if (meta.payerLabel) setSelectedFriend(meta.payerLabel);
        } catch {
          // ignore
        }
      }
      if (sess.status === "confirmed") {
        setSessionStatus("confirmed");
        return;
      }
      const sessExpMs = new Date(sess.expiresAt).getTime();
      setExpiresAtMs(sessExpMs);
      if (sess.status === "expired" || sessExpMs <= Date.now()) {
        setSessionStatus("expired");
        setSecondsLeft(0);
      }
    });
  }, [sessionId, forParam]);

  // Always tick the 30-minute countdown timer live
  useEffect(() => {
    if (sessionStatus === "confirmed") return;
    const tick = () => {
      const rem = Math.max(0, Math.floor((expiresAtMs - Date.now()) / 1000));
      setSecondsLeft(rem);
      if (rem <= 0) setSessionStatus("expired");
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [expiresAtMs, sessionStatus]);

  const solanaPayUri = to
    ? `solana:${to}?amount=${amountSol.toFixed(5)}${referencePubkey ? `&reference=${referencePubkey}` : ""
    }&label=${encodeURIComponent(`Liwi: ${title}`)}`
    : "";

  const handlePayNow = async () => {
    setError(null);
    if (sessionStatus === "expired" || (secondsLeft !== null && secondsLeft <= 0)) {
      setSessionStatus("expired");
      setError("This 30-minute payment link has expired. Please do not send funds now.");
      return;
    }
    const w = window as unknown as {
      phantom?: { solana?: SolanaWalletSendProvider };
      solana?: SolanaWalletSendProvider;
    };
    const provider = w.phantom?.solana || w.solana;
    if (!provider) {
      setError("Install Phantom or Solflare on desktop, or scan the QR code with Phantom Mobile.");
      return;
    }
    if (!to) {
      setError("Missing escrow contract or recipient address in this payment link.");
      return;
    }

    setSending(true);
    try {
      const toPubkey = new PublicKey(to);
      const conn = await provider.connect();
      const fromAddr = conn.publicKey?.toString() || provider.publicKey?.toString();
      if (!fromAddr) throw new Error("Unable to read your wallet address.");
      const fromPubkey = new PublicKey(fromAddr);

      const bhRes = await getDevnetBlockhashAction();
      if (!bhRes.ok) throw new Error(bhRes.error);
      const { blockhash } = bhRes.data;
      let lamports = Math.max(10_000, Math.round(amountSol * LAMPORTS_PER_SOL));

      let ix = null;
      if (escrowParam && modeParam === "split-payment" && payoutParam) {
        const stRes = await getOnchainSplitStateAction(escrowParam);
        if (stRes.ok) {
          const rem = stRes.data.state.remainingLamports;
          if (rem <= 0 || stRes.data.state.settled) {
            throw new Error("This SplitPay campaign is already 100% funded and released.");
          }
          if (lamports > rem) lamports = rem;
        }
        const contribSeed = `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`.slice(0, 32);
        const built = await buildContributeSplitIx({
          campaignPda: new PublicKey(escrowParam),
          payoutWallet: new PublicKey(payoutParam),
          contributor: fromPubkey,
          contribSeed,
          amountLamports: BigInt(lamports),
        });
        if (built) ix = built.ix;
      } else if (escrowParam && modeParam === "jar-topup") {
        const stRes = await getOnchainGoalJarStateAction(escrowParam);
        if (stRes.ok) {
          const rem = stRes.data.state.remainingLamports;
          if (rem <= 0 || stRes.data.state.withdrawn) {
            throw new Error("This GoalJar is already 100% funded or closed.");
          }
          if (lamports > rem) lamports = rem;
        }
        ix = await buildDepositGoalJarIx({
          goalJarPda: new PublicKey(escrowParam),
          depositor: fromPubkey,
          amountLamports: BigInt(lamports),
        });
      }

      if (!ix) {
        ix = SystemProgram.transfer({
          fromPubkey,
          toPubkey,
          lamports,
        });
      }

      if (referencePubkey) {
        ix.keys.push({
          pubkey: new PublicKey(referencePubkey),
          isSigner: false,
          isWritable: false,
        });
      }

      const tx = new Transaction({
        recentBlockhash: blockhash as Blockhash,
        feePayer: fromPubkey,
      }).add(ix);

      const sent = await provider.signAndSendTransaction(tx);
      const sig = typeof sent === "string" ? sent : sent.signature;
      setTxSig(sig);
      setTxUrl(`https://explorer.solana.com/tx/${encodeURIComponent(sig)}?cluster=devnet`);

      // Automatically verify on Helius Devnet RPC & tag friend (no login needed!)
      if (sessionId && sig) {
        setVerifying(true);
        try {
          const confirmRes = await confirmPaymentSessionAction({
            sessionId,
            txSignature: sig,
            payerLabel: selectedFriend.trim() || forParam || undefined,
            payerWallet: fromAddr,
          });
          if (confirmRes.ok) {
            setVerifiedFor(confirmRes.data.payerLabel || selectedFriend || "Friend");
            if (confirmRes.data.explorerUrl) setTxUrl(confirmRes.data.explorerUrl);
          }
        } finally {
          setVerifying(false);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Payment cancelled or failed.");
    } finally {
      setSending(false);
    }
  };

  const copySig = async () => {
    if (!txSig) return;
    try {
      await navigator.clipboard.writeText(txSig);
      setCopiedSig(true);
      setTimeout(() => setCopiedSig(false), 1800);
    } catch {
      // ignore
    }
  };

  return (
    <div className="min-h-screen bg-[#FAFAFA] text-[#09090B] flex flex-col">
      <header className="bg-white border-b border-[#E4E4E7]">
        <div className="max-w-lg mx-auto px-4 h-16 flex items-center justify-between">
          <Link href="/" className="flex items-center gap-2.5">
            <img src="/liwi-cloud.jpg" alt="Liwi" className="w-8 h-8 rounded-xl object-cover" />
            <span className="font-bold text-lg text-[#09090B]">Liwi</span>
          </Link>
          <span className="text-xs font-medium px-2.5 py-1 rounded-full bg-[#ECFDF5] text-[#059669]">
            Solana Devnet
          </span>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-white border border-[#E4E4E7] rounded-3xl overflow-hidden shadow-sm">
          <div className="p-6 bg-[#09090B] text-white space-y-1">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs text-[#34D399] font-medium">Payment request from {by}</div>
              {(selectedFriend || forParam) && (
                <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-white/10 text-white">
                  For: {selectedFriend || forParam}
                </span>
              )}
            </div>
            <h1 className="text-xl font-bold">{title}</h1>
            <div className="pt-2 flex items-baseline gap-2.5">
              <span className="text-3xl font-bold tabular-nums">{amountSol.toFixed(5)} SOL</span>
              {fiat && <span className="text-sm text-white/70 tabular-nums">({fiat})</span>}
            </div>
          </div>

          <div className="p-6 space-y-5">
            {sessionStatus === "expired" || (secondsLeft !== null && secondsLeft <= 0) ? (
              <div className="rounded-2xl bg-[#FEF2F2] border border-[#FECACA] text-center space-y-3 p-6">
                <div className="w-12 h-12 rounded-2xl bg-white border border-[#FECACA] text-[#DC2626] flex items-center justify-center mx-auto">
                  <Clock className="w-6 h-6" />
                </div>
                <h2 className="text-base font-bold text-[#DC2626]">
                  Payment link expired — Please do not send funds now
                </h2>
                <p className="text-xs text-[#7F1D1D] leading-relaxed">
                  This 30-minute payment window has closed. Do not send SOL to this link or QR code. Ask {by} to generate a fresh payment link.
                </p>
              </div>
            ) : sessionStatus === "confirmed" ? (
              <div className="text-center space-y-3 py-6">
                <div className="w-12 h-12 rounded-2xl bg-[#ECFDF5] text-[#059669] flex items-center justify-center mx-auto">
                  <CheckCircle2 className="w-7 h-7" />
                </div>
                <h2 className="text-base font-bold text-[#09090B]">Already paid &amp; verified</h2>
                <p className="text-xs text-[#52525B]">
                  This payment request has already been confirmed on Solana Devnet.
                </p>
              </div>
            ) : txUrl ? (
              <div className="text-center space-y-4 py-2">
                <div className="w-12 h-12 rounded-2xl bg-[#ECFDF5] text-[#059669] flex items-center justify-center mx-auto">
                  <CheckCircle2 className="w-7 h-7" />
                </div>
                <div>
                  <h2 className="text-base font-bold text-[#09090B]">
                    {verifying
                      ? "Verifying on Solana Devnet..."
                      : verifiedFor
                        ? `Verified & tagged as ${verifiedFor}`
                        : "Payment sent on Devnet"}
                  </h2>
                  <p className="text-xs text-[#52525B] mt-1">
                    {verifying
                      ? "Confirming your escrow deposit..."
                      : verifiedFor
                        ? `${by}'s SplitPay receipt has been updated automatically.`
                        : `Share this signature with ${by} so they can verify it in Liwi.`}
                  </p>
                </div>
                {txSig && (
                  <div className="flex items-center gap-2 bg-[#F4F4F5] border border-[#E4E4E7] rounded-xl px-3 py-2">
                    <span className="text-[11px] font-mono text-[#09090B] truncate">{txSig}</span>
                    <button
                      type="button"
                      onClick={copySig}
                      className="text-[#059669] shrink-0 cursor-pointer"
                      title="Copy transaction signature"
                    >
                      {copiedSig ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                )}
                <a
                  href={txUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 text-xs font-bold text-[#059669] hover:underline"
                >
                  View on Solana Explorer
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
            ) : (
              <>
                <div className="flex flex-col items-center">
                  <div className="mb-3 inline-flex items-center gap-1.5 text-xs font-bold text-[#059669] bg-[#ECFDF5] border border-[#A7F3D0] px-3 py-1.5 rounded-full tabular-nums">
                    <Clock className="w-3.5 h-3.5" />
                    Expires in {String(Math.floor(secondsLeft / 60)).padStart(2, "0")}:
                    {String(secondsLeft % 60).padStart(2, "0")}
                  </div>

                  {/* Friend self-tagging (no login required) */}
                  {modeParam === "split-payment" && (
                    <div className="w-full mb-4 p-3 rounded-2xl bg-[#FAFAFA] border border-[#E4E4E7] space-y-2">
                      <div className="text-[11px] font-bold text-[#52525B]">
                        {forParam ? `Paying as ${selectedFriend || forParam}` : "Who are you? (tags your payment)"}
                      </div>
                      {friendsParam.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {friendsParam.map((name) => (
                            <button
                              key={name}
                              type="button"
                              onClick={() => setSelectedFriend(name)}
                              className={`px-3 py-1 rounded-full text-[11px] font-bold border transition-colors cursor-pointer ${selectedFriend === name
                                ? "bg-[#059669] text-white border-[#059669]"
                                : "bg-white text-[#52525B] border-[#E4E4E7] hover:border-[#059669]"
                                }`}
                            >
                              {name}
                            </button>
                          ))}
                        </div>
                      )}
                      <input
                        type="text"
                        value={selectedFriend}
                        onChange={(e) => setSelectedFriend(e.target.value)}
                        placeholder="Or type your name (e.g. tony)..."
                        className="w-full px-3 py-1.5 rounded-xl bg-white border border-[#E4E4E7] text-xs text-[#09090B] focus:outline-none focus:border-[#09090B]"
                      />
                    </div>
                  )}
                  <div className="relative p-4 rounded-2xl bg-[#FAFAFA] border border-[#E4E4E7] overflow-hidden">
                    <span className="absolute top-2 left-2 w-4 h-4 border-t-2 border-l-2 border-[#059669] rounded-tl" />
                    <span className="absolute top-2 right-2 w-4 h-4 border-t-2 border-r-2 border-[#059669] rounded-tr" />
                    <span className="absolute bottom-2 left-2 w-4 h-4 border-b-2 border-l-2 border-[#059669] rounded-bl" />
                    <span className="absolute bottom-2 right-2 w-4 h-4 border-b-2 border-r-2 border-[#059669] rounded-br" />
                    <div
                      aria-hidden="true"
                      className="qr-scan-beam pointer-events-none absolute left-3 right-3 top-3 h-0.5 bg-gradient-to-r from-transparent via-[#059669] to-transparent shadow-[0_0_8px_#059669]"
                    />
                    {to ? (
                      <QRCodeSVG
                        value={solanaPayUri}
                        size={176}
                        fgColor="#09090B"
                        bgColor="#FAFAFA"
                      />
                    ) : (
                      <div className="w-44 h-44 flex items-center justify-center text-xs text-[#71717A] text-center">
                        Invalid payment link
                      </div>
                    )}
                  </div>
                  {to && (
                    <div className="mt-2.5 text-[11px] font-mono text-[#71717A] break-all text-center space-y-0.5">
                      <div className="font-sans font-bold text-[#059669]">
                        {escrowParam ? "Smart Contract Escrow Vault (Devnet)" : "Recipient Wallet (Devnet)"}
                      </div>
                      <div>{to}</div>
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  disabled={sending || !to}
                  onClick={handlePayNow}
                  className="fun-btn w-full py-3 px-4 rounded-full bg-[#059669] hover:bg-[#047857] disabled:opacity-60 text-white text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  {sending ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Waiting for wallet...
                    </>
                  ) : (
                    <>
                      <Send className="w-4 h-4" />
                      Pay {amountSol.toFixed(5)} SOL with Wallet
                    </>
                  )}
                </button>

                {error && (
                  <div className="rounded-xl bg-[#FEF2F2] border border-[#FECACA] px-3 py-2 text-xs text-[#DC2626]">
                    {error}
                  </div>
                )}

                <div className="flex items-center justify-center gap-1.5 text-[11px] text-[#71717A]">
                  <ShieldCheck className="w-3.5 h-3.5 text-[#059669]" />
                  <span>Direct Solana Devnet transfer — non-custodial</span>
                </div>
              </>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}

export default function PayPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#FAFAFA] flex items-center justify-center text-xs text-[#71717A]">
          Loading payment request...
        </div>
      }
    >
      <PayPageContent />
    </Suspense>
  );
}
