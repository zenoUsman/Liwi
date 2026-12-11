"use client";

import React, { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import {
  Check,
  CheckCircle2,
  Clock,
  ExternalLink,
  Loader2,
  Mail,
  Plus,
  Receipt,
  RotateCcw,
  Share2,
  Trash2,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { FiatCode, MarketAsset, SplitExpense } from "@/lib/types";
import { CURRENCIES, formatFiat, formatUnits } from "@/lib/currencies";
import { ExpenseCategoryIcon } from "@/lib/icons";
import { NumberTicker } from "./MagicUi";
import { AssetSelect } from "./AssetSelect";

interface SplitPayViewProps {
  expenses: SplitExpense[];
  assets: MarketAsset[];
  currency: FiatCode;
  fxRates: Record<FiatCode, number>;
  preselectedAssetId?: string | null;
  defaultPaidBy?: string;
  defaultWallet?: string;
  onClearPreselectedAsset: () => void;
  onAddExpense: (
    exp: SplitExpense & { expiresInHours?: number },
    onStatus?: (msg: string) => void
  ) => Promise<{ ok: boolean; error?: string }>;
  onPayExpense: (exp: SplitExpense, shareUsd: number, initialTab: "wallet" | "qr") => void;
  onReleaseEscrow: (exp: SplitExpense) => Promise<void>;
  onClaimCashback: (id: string) => void;
  onReopenExpense: (id: string) => void;
  onDeleteExpense: (id: string) => void;
  onSendSplitReminder: (exp: SplitExpense, shareFiat: string, shareCrypto: string) => void;
}

export function SplitPayView({
  expenses,
  assets,
  currency,
  fxRates,
  preselectedAssetId,
  defaultPaidBy,
  defaultWallet,
  onClearPreselectedAsset,
  onAddExpense,
  onPayExpense,
  onReleaseEscrow,
  onClaimCashback,
  onReopenExpense,
  onDeleteExpense,
  onSendSplitReminder,
}: SplitPayViewProps) {
  const fxRate = fxRates[currency] || CURRENCIES[currency].fallbackRateFromUsd;
  const assetMap = useMemo(() => new Map(assets.map((a) => [a.id, a])), [assets]);
  const solPriceUsd = assetMap.get("solana")?.priceUsd || 180;

  const [showCreate, setShowCreate] = useState(Boolean(preselectedAssetId));

  const [title, setTitle] = useState("");
  const [category, setCategory] = useState<SplitExpense["category"]>("dinner");
  const [amountLocal, setAmountLocal] = useState(String(Math.round(45 * fxRate)));
  const [paidBy, setPaidBy] = useState(defaultPaidBy || "You");
  const [friendsText, setFriendsText] = useState(`${defaultPaidBy || "You"}, `);
  const [settleAssetId, setSettleAssetId] = useState(preselectedAssetId || "solana");
  const [wallet, setWallet] = useState(defaultWallet || "");
  const [expiresInHours, setExpiresInHours] = useState<number>(72);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitStatus, setSubmitStatus] = useState<string>("");
  const [releasingId, setReleasingId] = useState<string | null>(null);

  React.useEffect(() => {
    if (preselectedAssetId) {
      setSettleAssetId(preselectedAssetId);
      setShowCreate(true);
    }
  }, [preselectedAssetId]);

  const normHandle = (s?: string) => (s || "").trim().replace(/^@/, "").toLowerCase();

  const summary = useMemo(() => {
    let owedToYouUsd = 0;
    let youOweUsd = 0;
    const me = normHandle(defaultPaidBy || "You");

    for (const exp of expenses) {
      if (exp.settled) continue;
      const count = Math.max(exp.participants.length, 1);
      const perPerson = exp.amountUsd / count;
      const payer = normHandle(exp.paidBy);
      const isCreator =
        payer === "you" ||
        (Boolean(me) && payer === me) ||
        (Boolean(defaultWallet) && exp.recipientWallet === defaultWallet);

      const activeContribs = (exp.contributions || []).filter((c) => !c.refunded);
      const myPaidUsd = activeContribs
        .filter(
          (c) =>
            (Boolean(defaultWallet) && c.payerWallet === defaultWallet) ||
            (Boolean(me) && normHandle(c.payerLabel) === me)
        )
        .reduce((acc, c) => acc + c.amountUsd, 0);
      const totalCollected = exp.collectedUsd || 0;
      const othersPaidUsd = Math.max(0, totalCollected - myPaidUsd);
      const remainingGoal = Math.max(0, exp.amountUsd - totalCollected);

      if (isCreator) {
        const others = exp.participants.filter((p) => {
          const pn = normHandle(p);
          return pn !== "you" && pn !== me;
        }).length;
        const owedByOthers = Math.max(0, perPerson * others - othersPaidUsd);
        owedToYouUsd += Math.min(remainingGoal, owedByOthers);
      } else if (
        exp.participants.some((p) => {
          const pn = normHandle(p);
          return pn === "you" || (Boolean(me) && pn === me);
        })
      ) {
        youOweUsd += Math.max(0, perPerson - myPaidUsd);
      }
    }

    return { owedToYouUsd, youOweUsd };
  }, [expenses, defaultPaidBy, defaultWallet]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setFormError(null);
    const trimmed = title.trim();
    if (!trimmed) return;

    const amountUsd = Number(amountLocal) / fxRate;
    if (amountUsd < 1 || amountUsd > 100_000) {
      setFormError(`Total must be between ${formatFiat(1, currency, fxRates)} and ${formatFiat(100_000, currency, fxRates)}.`);
      return;
    }

    const participants = friendsText
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    if (participants.length < 2 || participants.length > 20) {
      setFormError("Enter between 2 and 20 people (separated by commas).");
      return;
    }

    const asset = assetMap.get(settleAssetId) || assets[0];

    const newExp: SplitExpense & { expiresInHours?: number } = {
      id: `exp-${Date.now()}`,
      title: trimmed,
      category,
      amountUsd,
      collectedUsd: 0,
      paidBy: paidBy.trim() || "You",
      participants,
      settleAssetId: asset?.id || "solana",
      settleAssetSymbol: asset?.symbol || "SOL",
      recipientWallet: wallet.trim() || undefined,
      settled: false,
      expiresInHours,
      createdAt: new Date().toISOString(),
    };

    setSubmitting(true);
    setSubmitStatus("Preparing SplitPay escrow on Solana Devnet...");
    try {
      const res = await onAddExpense(newExp, (msg) => setSubmitStatus(msg));
      if (!res.ok) {
        setFormError(res.error || "Unable to create SplitPay campaign.");
        return;
      }
      setTitle("");
      setShowCreate(false);
      onClearPreselectedAsset();
    } finally {
      setSubmitting(false);
      setSubmitStatus("");
    }
  };

  return (
    <div className="space-y-10">
      {/* Swiss Settlement Header */}
      <section className="flex flex-col md:flex-row md:items-end justify-between gap-6 pb-8 border-b border-[#E4E4E7]">
        <div className="flex flex-wrap items-end gap-10">
          <div>
            <div className="text-xs font-medium text-[#059669]">Owed to you</div>
            <div className="text-4xl sm:text-5xl font-bold tracking-tight text-[#09090B] mt-1">
              <NumberTicker
                value={Math.round(summary.owedToYouUsd * fxRate)}
                prefix={CURRENCIES[currency].symbol}
              />
            </div>
            <div className="text-xs text-[#71717A] tabular-nums mt-0.5">
              ≈ {formatUnits(summary.owedToYouUsd / solPriceUsd, "SOL")}
            </div>
          </div>

          <div className="h-12 w-px bg-[#E4E4E7] hidden sm:block" />

          <div>
            <div className="text-xs font-medium text-[#D97706]">You owe</div>
            <div className="text-4xl sm:text-5xl font-bold tracking-tight text-[#09090B] mt-1">
              <NumberTicker
                value={Math.round(summary.youOweUsd * fxRate)}
                prefix={CURRENCIES[currency].symbol}
              />
            </div>
            <div className="text-xs text-[#71717A] tabular-nums mt-0.5">
              {expenses.filter((e) => !e.settled).length} open receipt
              {expenses.filter((e) => !e.settled).length === 1 ? "" : "s"}
            </div>
          </div>
        </div>

        <button
          onClick={() => setShowCreate(true)}
          className="fun-btn inline-flex items-center gap-2 px-6 py-3 rounded-full bg-[#09090B] hover:bg-[#059669] text-white text-sm font-bold cursor-pointer self-start md:self-auto"
        >
          <Plus className="w-4 h-4" />
          Add expense
        </button>
      </section>

      {/* Receipt Ledger or Empty State */}
      {expenses.length === 0 ? (
        <div className="bg-white border-2 border-dashed border-[#D4D4D8] rounded-3xl p-12 text-center space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-[#ECFDF5] text-[#059669] flex items-center justify-center mx-auto animate-float">
            <Receipt className="w-7 h-7" />
          </div>
          <h3 className="text-base font-bold text-[#09090B]">No shared expenses yet</h3>
          <p className="text-xs text-[#52525B] max-w-sm mx-auto leading-relaxed">
            Add a dinner, rent bill, or trip. Liwi splits the total into your local currency and live SOL or USDC rates with a Solana Pay QR.
          </p>
          <button
            onClick={() => setShowCreate(true)}
            className="fun-btn inline-flex items-center gap-1.5 px-5 py-2.5 rounded-full bg-[#059669] hover:bg-[#047857] text-white text-xs font-bold cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Add first expense
          </button>
        </div>
      ) : (
        <div className="bg-white border border-[#E4E4E7] rounded-3xl divide-y divide-dashed divide-[#E4E4E7] overflow-hidden">
          {expenses.map((exp) => {
            const asset = assetMap.get(exp.settleAssetId);
            const assetPriceUsd = asset?.priceUsd || 1;
            const shareUsd = exp.amountUsd / Math.max(exp.participants.length, 1);
            const shareCryptoUnits = shareUsd / assetPriceUsd;
            const shareFiatStr = formatFiat(shareUsd, currency, fxRates);
            const shareCryptoStr = formatUnits(shareCryptoUnits, exp.settleAssetSymbol);
            const collectedUsd = exp.collectedUsd || 0;
            const collectedPct = Math.min(100, (collectedUsd / Math.max(exp.amountUsd, 1)) * 100);
            const isExpired = Boolean(
              !exp.settled && exp.expiresAt && new Date(exp.expiresAt).getTime() <= Date.now()
            );
            const me = normHandle(defaultPaidBy || "You");
            const myPaidUsd = (exp.contributions || [])
              .filter(
                (c) =>
                  !c.refunded &&
                  ((Boolean(defaultWallet) && c.payerWallet === defaultWallet) ||
                    (Boolean(me) && normHandle(c.payerLabel) === me))
              )
              .reduce((acc, c) => acc + c.amountUsd, 0);
            const mySharePaid = myPaidUsd >= shareUsd - 0.01;

            return (
              <div
                key={exp.id}
                className={`p-5 sm:p-6 space-y-3 hover:bg-[#FAFAFA] transition-colors ${exp.settled ? "opacity-70" : ""
                  }`}
              >
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                  <div className="space-y-1.5 flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="w-9 h-9 rounded-xl bg-[#09090B] text-white flex items-center justify-center shrink-0">
                        <ExpenseCategoryIcon category={exp.category} className="w-4 h-4" />
                      </span>
                      <h3 className="font-bold text-[#09090B] text-base">{exp.title}</h3>
                      <span className="text-xs px-2.5 py-0.5 rounded-full bg-[#F4F4F5] text-[#52525B] font-medium capitalize">
                        {exp.category}
                      </span>
                      {exp.settled && (
                        <span className="inline-flex items-center gap-1 text-xs px-2.5 py-0.5 rounded-full bg-[#ECFDF5] text-[#059669] font-bold">
                          <Check className="w-3 h-3" /> Full · Released to wallet
                        </span>
                      )}
                      {!exp.settled && !isExpired && mySharePaid && (
                        <span className="inline-flex items-center gap-1 text-xs px-2.5 py-0.5 rounded-full bg-[#ECFDF5] text-[#059669] font-bold">
                          <Check className="w-3 h-3" /> Your share paid
                        </span>
                      )}
                      {isExpired && (
                        <span className="inline-flex items-center gap-1 text-xs px-2.5 py-0.5 rounded-full bg-[#FEF2F2] text-[#DC2626] font-bold">
                          <Clock className="w-3 h-3" /> Expired · Cashback ready
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-xs text-[#52525B] pl-11">
                      <span>
                        Creator <strong className="text-[#09090B]">{exp.paidBy}</strong> · Goal{" "}
                        <strong className="text-[#09090B] tabular-nums">
                          {formatFiat(exp.amountUsd, currency, fxRates)}
                        </strong>
                      </span>
                      <span className="inline-flex items-center gap-1 text-[#71717A]">
                        <Users className="w-3.5 h-3.5" />
                        {exp.participants.join(", ")}
                      </span>
                      {exp.onchainPda && (
                        <a
                          href={`https://solscan.io/account/${encodeURIComponent(exp.onchainPda)}?cluster=devnet`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-[#059669] hover:underline font-mono text-[11px]"
                        >
                          Escrow {exp.onchainPda.slice(0, 4)}…{exp.onchainPda.slice(-4)}
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                    </div>

                    {/* Escrow Total Collected Progress Bar */}
                    <div className="pl-11 pt-1 max-w-md space-y-1">
                      <div className="flex items-center justify-between text-[11px] font-medium">
                        <span className="text-[#059669] font-bold tabular-nums">
                          Collected {formatFiat(collectedUsd, currency, fxRates)} of{" "}
                          {formatFiat(exp.amountUsd, currency, fxRates)} ({collectedPct.toFixed(0)}%)
                        </span>
                        {exp.expiresAt && !exp.settled && (
                          <span className="text-[#71717A]">
                            Ends{" "}
                            {new Date(exp.expiresAt).toLocaleDateString("en-US", {
                              month: "short",
                              day: "numeric",
                              year: "numeric",
                            })}
                          </span>
                        )}
                      </div>
                      <div className="h-1.5 w-full bg-[#F4F4F5] rounded-full overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all duration-500 ${isExpired ? "bg-[#DC2626]" : "bg-[#059669]"
                            }`}
                          style={{ width: `${collectedPct}%` }}
                        />
                      </div>
                      {exp.contributions && exp.contributions.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {exp.contributions.map((c) => (
                            <span
                              key={c.id}
                              className={`text-[10px] px-2 py-0.5 rounded-full border tabular-nums ${c.refunded
                                ? "bg-[#FEF2F2] border-[#FECACA] text-[#DC2626] line-through"
                                : "bg-[#ECFDF5] border-[#A7F3D0] text-[#059669]"
                                }`}
                            >
                              {c.payerLabel}: {formatFiat(c.amountUsd, currency, fxRates)}
                              {c.refunded ? " (refunded)" : ""}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 sm:gap-2.5 md:justify-end">
                    <div className="text-left md:text-right mr-2">
                      <div className="text-[11px] font-medium text-[#71717A]">Per person</div>
                      <div className="text-lg font-bold tabular-nums text-[#09090B]">
                        {shareFiatStr}
                      </div>
                      <div className="inline-flex items-center gap-1.5 text-xs font-bold tabular-nums text-[#059669]">
                        {asset?.image ? (
                          <img
                            src={asset.image}
                            alt={exp.settleAssetSymbol}
                            className="w-4 h-4 rounded-full object-cover shrink-0 bg-[#F4F4F5]"
                          />
                        ) : (
                          <span className="w-4 h-4 rounded-full bg-[#ECFDF5] text-[#059669] text-[9px] font-bold flex items-center justify-center shrink-0">
                            {exp.settleAssetSymbol.slice(0, 2)}
                          </span>
                        )}
                        <span>{shareCryptoStr}</span>
                      </div>
                    </div>

                    {isExpired ? (
                      <button
                        onClick={() => onClaimCashback(exp.id)}
                        className="fun-btn inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-[#DC2626] hover:bg-[#B91C1C] text-white text-xs font-bold cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        Refund Cashback
                      </button>
                    ) : !exp.settled && collectedPct >= 95 && exp.onchainPda ? (
                      <button
                        disabled={releasingId === exp.id}
                        onClick={async () => {
                          setReleasingId(exp.id);
                          try {
                            await onReleaseEscrow(exp);
                          } finally {
                            setReleasingId(null);
                          }
                        }}
                        className="fun-btn inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#059669] hover:bg-[#047857] disabled:opacity-60 text-white text-xs font-bold cursor-pointer"
                        title="Release full escrowed balance directly to your payout wallet"
                      >
                        {releasingId === exp.id ? (
                          <>
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            Releasing...
                          </>
                        ) : (
                          <>
                            <Wallet className="w-3.5 h-3.5" />
                            Claim Payout
                          </>
                        )}
                      </button>
                    ) : !exp.settled ? (
                      <>
                        <button
                          onClick={() => onPayExpense(exp, shareUsd, "wallet")}
                          className="fun-btn inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-[#09090B] hover:bg-[#059669] text-white text-xs font-bold cursor-pointer"
                        >
                          <Wallet className="w-3.5 h-3.5" />
                          {mySharePaid ? "Pay more" : "Pay & Verify"}
                        </button>
                        <button
                          onClick={() => onPayExpense(exp, shareUsd, "qr")}
                          className="fun-btn inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full border border-[#E4E4E7] bg-white hover:border-[#09090B] text-xs font-bold text-[#09090B] cursor-pointer"
                          title="Share 30-min Solana Pay QR & friend link"
                        >
                          <Share2 className="w-3.5 h-3.5 text-[#059669]" />
                          Share
                        </button>
                        {!isExpired && !exp.settled && collectedPct < 100 && (
                          <button
                            onClick={() => onSendSplitReminder(exp, shareFiatStr, shareCryptoStr)}
                            className="fun-btn inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-[#FFFBEB] hover:bg-[#FEF3C7] text-xs font-bold text-[#B45309] cursor-pointer"
                          >
                            <Mail className="w-3.5 h-3.5" />
                            Remind
                          </button>
                        )}
                      </>
                    ) : (
                      <>
                        {exp.onchainPda && (
                          <button
                            disabled={releasingId === exp.id}
                            onClick={async () => {
                              setReleasingId(exp.id);
                              try {
                                await onReleaseEscrow(exp);
                              } finally {
                                setReleasingId(null);
                              }
                            }}
                            className="fun-btn inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-[#059669] hover:bg-[#047857] disabled:opacity-60 text-white text-xs font-bold cursor-pointer"
                            title="Check on-chain escrow & release any remaining SOL to your wallet"
                          >
                            {releasingId === exp.id ? (
                              <>
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                Checking...
                              </>
                            ) : (
                              <>
                                <Wallet className="w-3.5 h-3.5" />
                                Claim
                              </>
                            )}
                          </button>
                        )}
                        <button
                          onClick={() => onReopenExpense(exp.id)}
                          className="fun-btn inline-flex items-center gap-1 px-3.5 py-2 rounded-full border border-[#E4E4E7] text-[#52525B] hover:border-[#09090B] text-xs font-bold cursor-pointer"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Reopen
                        </button>
                      </>
                    )}

                    <button
                      onClick={() => onDeleteExpense(exp.id)}
                      className="p-2 text-[#A1A1AA] hover:text-[#DC2626] cursor-pointer"
                      aria-label={`Delete ${exp.title}`}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Add Expense Modal (Portal) */}
      {showCreate &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className="fixed inset-0 z-[100] bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
            onClick={(e) => {
              if (e.target === e.currentTarget && !submitting) {
                setShowCreate(false);
                onClearPreselectedAsset();
              }
            }}
          >
            <form
              onSubmit={handleCreate}
              className="animate-modal-spring bg-white rounded-3xl max-w-md w-full border border-[#E4E4E7] p-6 space-y-4 shadow-2xl"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-lg font-black text-[#09090B]">Add shared expense</h3>
                <button
                  type="button"
                  onClick={() => {
                    setShowCreate(false);
                    onClearPreselectedAsset();
                  }}
                  className="text-[#71717A] hover:text-[#09090B] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div>
                <label className="block text-xs font-bold text-[#52525B] mb-1">Description</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Friday Dinner, Fiber Bill, Road Trip"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#E4E4E7] text-sm focus:outline-none focus:border-[#09090B]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-[#52525B] mb-1">
                    Total ({CURRENCIES[currency].code.toUpperCase()})
                  </label>
                  <input
                    type="number"
                    min={1}
                    required
                    value={amountLocal}
                    onChange={(e) => setAmountLocal(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#E4E4E7] text-sm tabular-nums focus:outline-none focus:border-[#09090B]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-[#52525B] mb-1">Category</label>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value as SplitExpense["category"])}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#E4E4E7] text-sm bg-white focus:outline-none focus:border-[#09090B]"
                  >
                    <option value="dinner">Dinner</option>
                    <option value="rent">Rent &amp; Bills</option>
                    <option value="trip">Trip</option>
                    <option value="subscription">Subscription</option>
                    <option value="other">Other</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-[#52525B] mb-1">Paid by</label>
                  <input
                    type="text"
                    value={paidBy}
                    onChange={(e) => setPaidBy(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#E4E4E7] text-sm focus:outline-none focus:border-[#09090B]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-[#52525B] mb-1">Settle in</label>
                  <AssetSelect
                    assets={assets}
                    value={settleAssetId}
                    onChange={setSettleAssetId}
                    currency={currency}
                    fxRates={fxRates}
                    showPrice={false}
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-[#52525B] mb-1">
                  Split between (comma-separated)
                </label>
                <input
                  type="text"
                  value={friendsText}
                  onChange={(e) => setFriendsText(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#E4E4E7] text-sm focus:outline-none focus:border-[#09090B]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-[#52525B] mb-1">
                    Payout wallet (Solana Devnet)
                  </label>
                  <input
                    type="text"
                    value={wallet}
                    onChange={(e) => setWallet(e.target.value)}
                    placeholder="Receives funds when full"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#E4E4E7] text-xs font-mono focus:outline-none focus:border-[#09090B]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-[#52525B] mb-1">
                    Campaign expiry (cashback if unfilled)
                  </label>
                  <select
                    value={expiresInHours}
                    onChange={(e) => setExpiresInHours(Number(e.target.value))}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#E4E4E7] text-sm bg-white focus:outline-none focus:border-[#09090B]"
                  >
                    <option value={24}>24 hours</option>
                    <option value={72}>3 days</option>
                    <option value={168}>7 days</option>
                    <option value={720}>30 days</option>
                  </select>
                </div>
              </div>

              {submitting && (
                <div className="rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] px-3.5 py-2.5 text-xs text-[#059669] flex items-center gap-2 font-medium">
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                  <span>{submitStatus || "Creating SplitPay on Solana Devnet..."}</span>
                </div>
              )}

              {formError && (
                <div className="rounded-xl bg-[#FEF2F2] border border-[#FECACA] px-3 py-2 text-xs text-[#DC2626]">
                  {formError}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => {
                    setShowCreate(false);
                    onClearPreselectedAsset();
                  }}
                  className="px-4 py-2 rounded-full border border-[#E4E4E7] text-xs font-bold text-[#52525B] cursor-pointer disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="fun-btn inline-flex items-center gap-1.5 px-5 py-2 rounded-full bg-[#09090B] hover:bg-[#059669] text-white text-xs font-bold cursor-pointer disabled:opacity-60"
                >
                  {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {submitting ? "Creating on-chain..." : "Save split"}
                </button>
              </div>
            </form>
          </div>,
          document.body
        )}
    </div>
  );
}
