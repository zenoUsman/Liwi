"use client";

import React, { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowDownToLine,
  Bell,
  Clock,
  Flame,
  Loader2,
  Plus,
  Share2,
  Sparkles,
  Sprout,
  Target,
  Trash2,
  TrendingDown,
  Trophy,
  X,
  Zap,
} from "lucide-react";
import { FiatCode, GoalJar, MarketAsset } from "@/lib/types";
import { CURRENCIES, formatFiat, formatPct, formatUnits } from "@/lib/currencies";
import { JAR_ICON_OPTIONS, JarIcon } from "@/lib/icons";
import { NumberTicker } from "./MagicUi";
import { AssetSelect } from "./AssetSelect";

interface GoalJarViewProps {
  jars: GoalJar[];
  assets: MarketAsset[];
  currency: FiatCode;
  fxRates: Record<FiatCode, number>;
  preselectedAssetId?: string | null;
  onClearPreselectedAsset: () => void;
  onAddJar: (
    jar: GoalJar & { expiresInDays?: number },
    onStatus?: (msg: string) => void
  ) => Promise<{ ok: boolean; error?: string }>;
  onTopUpJar: (jar: GoalJar, addUsd: number, assetPriceUsd: number, initialTab: "wallet" | "qr") => void;
  onWithdrawJar: (jarId: string) => void;
  onDeleteJar: (jarId: string) => void;
  onSendJarAlert: (
    jar: GoalJar,
    stats: { progressPct: number; currentValueUsd: number; discountVs30dPct: number }
  ) => void;
}

export function GoalJarView({
  jars,
  assets,
  currency,
  fxRates,
  preselectedAssetId,
  onClearPreselectedAsset,
  onAddJar,
  onTopUpJar,
  onWithdrawJar,
  onDeleteJar,
  onSendJarAlert,
}: GoalJarViewProps) {
  const fxRate = fxRates[currency] || CURRENCIES[currency].fallbackRateFromUsd;
  const assetMap = useMemo(() => new Map(assets.map((a) => [a.id, a])), [assets]);

  const [showCreate, setShowCreate] = useState(Boolean(preselectedAssetId));
  const [name, setName] = useState("");
  const [emoji, setEmoji] = useState("laptop");
  const [targetLocal, setTargetLocal] = useState(String(Math.round(1200 * fxRate)));
  const [selectedAssetId, setSelectedAssetId] = useState(preselectedAssetId || "solana");
  const [initialLocal, setInitialLocal] = useState(String(Math.round(150 * fxRate)));
  const [monthlyLocal, setMonthlyLocal] = useState(String(Math.round(150 * fxRate)));
  const [expiresInDays, setExpiresInDays] = useState<number>(30);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitStatus, setSubmitStatus] = useState<string>("");

  React.useEffect(() => {
    if (preselectedAssetId) {
      setSelectedAssetId(preselectedAssetId);
      setShowCreate(true);
    }
  }, [preselectedAssetId]);

  const enrichedJars = useMemo(() => {
    return jars.map((jar) => {
      const asset = assetMap.get(jar.assetId);
      const priceUsd = asset?.priceUsd ?? 1;
      const currentValueUsd = jar.assetUnits * priceUsd;
      const rawPct = (currentValueUsd / Math.max(jar.targetFiatUsd, 1)) * 100;
      const rawRemainingUsd = Math.max(0, jar.targetFiatUsd - currentValueUsd);
      const isComplete = rawRemainingUsd <= 0.01 || rawPct >= 99.5;
      const progressPct = isComplete ? 100 : Math.min(100, rawPct);
      const remainingUsd = isComplete ? 0 : rawRemainingUsd;
      const monthsLeft =
        jar.monthlyContributionUsd > 0 ? Math.ceil(remainingUsd / jar.monthlyContributionUsd) : null;
      const change30d = asset?.change30d ?? 0;
      const discountVs30dPct = asset?.discountVs30dPct ?? 0;
      const marketDeltaUsd = currentValueUsd * (change30d / 100);
      const dailySaveUsd = Math.max(jar.monthlyContributionUsd / 30, 1);
      const daysImpact = Math.round(marketDeltaUsd / dailySaveUsd);

      return {
        jar,
        asset,
        priceUsd,
        currentValueUsd,
        progressPct,
        remainingUsd,
        monthsLeft,
        discountVs30dPct,
        daysImpact,
      };
    });
  }, [jars, assetMap]);

  const totalSavedUsd = enrichedJars.reduce((acc, item) => acc + item.currentValueUsd, 0);
  const totalTargetUsd = enrichedJars.reduce((acc, item) => acc + item.jar.targetFiatUsd, 0);
  const overallPct = totalTargetUsd > 0 ? Math.min(100, (totalSavedUsd / totalTargetUsd) * 100) : 0;
  const dipCount = enrichedJars.filter((item) => item.discountVs30dPct <= -3).length;

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setFormError(null);
    const trimmed = name.trim();
    if (!trimmed) return;
    const asset = assetMap.get(selectedAssetId) || assets[0];
    const targetUsd = Number(targetLocal) / fxRate;
    const initialUsd = Number(initialLocal) / fxRate;
    const monthlyUsd = Number(monthlyLocal) / fxRate;

    if (targetUsd < 10 || targetUsd > 1_000_000) {
      setFormError(`Target must be between ${formatFiat(10, currency, fxRates)} and ${formatFiat(1_000_000, currency, fxRates)}.`);
      return;
    }
    if (initialUsd < 0 || initialUsd > targetUsd) {
      setFormError("Starting amount must be between 0 and your goal target.");
      return;
    }
    if (monthlyUsd < 1 || monthlyUsd > targetUsd) {
      setFormError(`Minimum top-up must be between ${formatFiat(1, currency, fxRates)} and your goal target.`);
      return;
    }

    const units = asset && asset.priceUsd > 0 ? initialUsd / asset.priceUsd : 0;

    const newJar: GoalJar & { expiresInDays?: number } = {
      id: `jar-${Date.now()}`,
      name: trimmed,
      emoji,
      targetFiatUsd: targetUsd,
      assetId: asset?.id || "solana",
      assetSymbol: asset?.symbol || "SOL",
      assetUnits: Number(units.toFixed(6)),
      monthlyContributionUsd: monthlyUsd,
      dipAlertPct: -4,
      expiresInDays,
      createdAt: new Date().toISOString(),
    };

    setSubmitting(true);
    setSubmitStatus("Preparing Solana Devnet transaction...");
    try {
      const res = await onAddJar(newJar, (msg) => setSubmitStatus(msg));
      if (!res.ok) {
        setFormError(res.error || "Unable to create GoalJar.");
        return;
      }
      setName("");
      setShowCreate(false);
      onClearPreselectedAsset();
    } finally {
      setSubmitting(false);
      setSubmitStatus("");
    }
  };

  return (
    <div className="space-y-10">
      {/* Editorial Vault Header */}
      <section className="flex flex-col md:flex-row md:items-end justify-between gap-6 pb-8 border-b border-[#E4E4E7]">
        <div className="space-y-1.5">
          <div className="text-xs font-medium text-[#059669]">GoalJar</div>
          <h1 className="text-4xl sm:text-5xl font-bold tracking-tight text-[#09090B]">
            <NumberTicker
              value={Math.round(totalSavedUsd * fxRate)}
              prefix={CURRENCIES[currency].symbol}
            />
          </h1>
          <p className="text-xs text-[#52525B] tabular-nums">
            {overallPct.toFixed(1)}% of {formatFiat(totalTargetUsd, currency, fxRates)} combined goals
            {dipCount > 0 ? ` · ${dipCount} backing asset${dipCount > 1 ? "s" : ""} on sale today` : ""}
          </p>
        </div>

        <button
          onClick={() => setShowCreate(true)}
          className="fun-btn inline-flex items-center gap-2 px-6 py-3 rounded-full bg-[#09090B] hover:bg-[#059669] text-white text-sm font-bold cursor-pointer self-start md:self-auto"
        >
          <Plus className="w-4 h-4" />
          New GoalJar
        </button>
      </section>

      {/* Vault Gallery or Empty State */}
      {enrichedJars.length === 0 ? (
        <div className="bg-white border-2 border-dashed border-[#D4D4D8] rounded-3xl p-12 text-center space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-[#ECFDF5] text-[#059669] flex items-center justify-center mx-auto animate-float">
            <Target className="w-7 h-7" />
          </div>
          <h3 className="text-base font-bold text-[#09090B]">No GoalJars yet</h3>
          <p className="text-xs text-[#52525B] max-w-sm mx-auto leading-relaxed">
            Create a jar for something you are saving for, like a laptop, a trip, or an emergency fund, and track it in live SOL, gold, or USDC.
          </p>
          <button
            onClick={() => setShowCreate(true)}
            className="fun-btn inline-flex items-center gap-1.5 px-5 py-2.5 rounded-full bg-[#059669] hover:bg-[#047857] text-white text-xs font-bold cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Create GoalJar
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {enrichedJars.map(
            ({
              jar,
              asset,
              priceUsd,
              currentValueUsd,
              progressPct,
              remainingUsd,
              monthsLeft,
              discountVs30dPct,
              daysImpact,
            }) => {
              const isOnSale = discountVs30dPct <= -3;
              const MilestoneIcon =
                progressPct >= 100
                  ? Trophy
                  : progressPct >= 75
                  ? Zap
                  : progressPct >= 40
                  ? Flame
                  : Sprout;
              const milestoneLabel =
                progressPct >= 100
                  ? "Goal unlocked"
                  : progressPct >= 75
                  ? "Almost yours"
                  : progressPct >= 40
                  ? "Great momentum"
                  : "Stacking up";

              return (
                <div
                  key={jar.id}
                  className="relative bg-white border border-[#E4E4E7] hover:border-[#09090B] transition-colors rounded-3xl p-6 min-h-[300px] flex flex-col justify-between overflow-hidden"
                >
                  {/* Full-Card Rising Liquid Fill Backdrop */}
                  <div
                    aria-hidden="true"
                    className="vault-liquid pointer-events-none absolute bottom-0 left-0 right-0 border-t border-[#059669]/25"
                    style={{ height: `${Math.max(8, progressPct)}%` }}
                  />

                  <div className="relative z-10 space-y-5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="w-11 h-11 rounded-2xl bg-[#09090B] text-white flex items-center justify-center shrink-0">
                        <JarIcon value={jar.emoji} className="w-5 h-5" />
                      </div>

                      <div className="flex items-center gap-2">
                        <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-1 rounded-full bg-white/90 border border-[#E4E4E7] text-[#09090B]">
                          <MilestoneIcon className="w-3 h-3 text-[#D97706]" />
                          {milestoneLabel}
                        </span>
                        <button
                          onClick={() => onDeleteJar(jar.id)}
                          className="p-1.5 rounded-lg text-[#A1A1AA] hover:text-[#DC2626] hover:bg-white cursor-pointer"
                          aria-label={`Delete ${jar.name}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    <div>
                      <h3 className="text-lg font-bold text-[#09090B] leading-tight">{jar.name}</h3>
                      <div className="flex items-center gap-1.5 text-xs text-[#52525B] mt-1.5 tabular-nums">
                        {asset?.image ? (
                          <img
                            src={asset.image}
                            alt={jar.assetSymbol}
                            className="w-4 h-4 rounded-full object-cover shrink-0 bg-[#F4F4F5]"
                          />
                        ) : (
                          <span className="w-4 h-4 rounded-full bg-[#ECFDF5] text-[#059669] text-[9px] font-bold flex items-center justify-center shrink-0">
                            {jar.assetSymbol.slice(0, 2)}
                          </span>
                        )}
                        <span className="truncate">
                          {formatUnits(jar.assetUnits, jar.assetSymbol)} · {formatFiat(priceUsd, currency, fxRates)}
                        </span>
                      </div>
                    </div>

                    <div>
                      <div className="flex items-baseline justify-between">
                        <span className="text-3xl font-black tabular-nums text-[#09090B]">
                          {formatFiat(currentValueUsd, currency, fxRates)}
                        </span>
                        <span className="text-sm font-black tabular-nums text-[#059669]">
                          {progressPct.toFixed(0)}%
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-xs text-[#52525B] mt-1">
                        <span>Target {formatFiat(jar.targetFiatUsd, currency, fxRates)}</span>
                        <span>
                          {remainingUsd <= 1
                            ? "Complete"
                            : monthsLeft
                            ? `~${monthsLeft} mo left`
                            : ""}
                        </span>
                      </div>
                    </div>

                    <div className="text-xs flex items-center gap-1.5 text-[#52525B]">
                      {isOnSale ? (
                        <>
                          <TrendingDown className="w-3.5 h-3.5 text-[#D97706] shrink-0" />
                          <span>
                            <strong className="text-[#09090B]">{jar.assetSymbol} on sale</strong> ({formatPct(discountVs30dPct)})
                          </span>
                        </>
                      ) : (
                        <>
                          <Sparkles className="w-3.5 h-3.5 text-[#059669] shrink-0" />
                          <span>
                            {daysImpact > 0
                              ? `Market shaved ~${daysImpact} days off your goal`
                              : `${asset?.name || jar.assetSymbol} holding steady`}
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="relative z-10 flex items-center gap-1.5 pt-5">
                    {jar.withdrawn ? (
                      <div className="flex-1 py-2.5 px-3 rounded-full bg-[#F4F4F5] text-[#52525B] text-xs font-bold text-center">
                        Withdrawn
                      </div>
                    ) : progressPct >= 100 || (jar.expiresAt && new Date(jar.expiresAt).getTime() <= Date.now()) ? (
                      <button
                        onClick={() => onWithdrawJar(jar.id)}
                        className="fun-btn flex-1 py-2.5 px-3 rounded-full bg-[#059669] hover:bg-[#047857] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <ArrowDownToLine className="w-3.5 h-3.5" />
                        {progressPct >= 100 ? "Withdraw Goal" : "Claim Cashback"}
                      </button>
                    ) : (
                      <>
                        <button
                          onClick={() =>
                            onTopUpJar(
                              jar,
                              Math.min(Math.max(1, jar.monthlyContributionUsd), Math.max(0.01, remainingUsd)),
                              priceUsd,
                              "wallet"
                            )
                          }
                          className="fun-btn flex-1 py-2.5 px-3 rounded-full bg-[#09090B] hover:bg-[#059669] text-white text-xs font-bold cursor-pointer tabular-nums"
                        >
                          Top up{" "}
                          {formatFiat(
                            Math.min(Math.max(1, jar.monthlyContributionUsd), Math.max(0.01, remainingUsd)),
                            currency,
                            fxRates
                          )}
                        </button>
                        <button
                          onClick={() =>
                            onTopUpJar(
                              jar,
                              Math.min(Math.max(1, jar.monthlyContributionUsd), Math.max(0.01, remainingUsd)),
                              priceUsd,
                              "qr"
                            )
                          }
                          className="fun-btn inline-flex items-center gap-1 py-2.5 px-3 rounded-full bg-white border border-[#E4E4E7] hover:border-[#09090B] text-xs font-bold text-[#09090B] cursor-pointer"
                          title="Share 30-min QR code for top-up"
                        >
                          <Share2 className="w-3.5 h-3.5 text-[#059669]" />
                          Share
                        </button>
                      </>
                    )}
                    {!jar.withdrawn &&
                      progressPct < 100 &&
                      !(jar.expiresAt && new Date(jar.expiresAt).getTime() <= Date.now()) && (
                        <button
                          onClick={() =>
                            onSendJarAlert(jar, {
                              progressPct,
                              currentValueUsd,
                              discountVs30dPct,
                            })
                          }
                          className="fun-btn p-2.5 rounded-full bg-white border border-[#E4E4E7] hover:border-[#09090B] text-[#D97706] cursor-pointer"
                          title="Email GoalJar alert"
                          aria-label="Email alert"
                        >
                          <Bell className="w-3.5 h-3.5" />
                        </button>
                      )}
                  </div>
                  {jar.expiresAt && !jar.withdrawn && (
                    <div className="relative z-10 mt-2 flex items-center gap-1 text-[11px] text-[#71717A]">
                      <Clock className="w-3 h-3" />
                      <span>
                        Escrow deadline:{" "}
                        {new Date(jar.expiresAt).toLocaleDateString("en-US", {
                          month: "short",
                          day: "numeric",
                          year: "numeric",
                        })}
                      </span>
                    </div>
                  )}
                </div>
              );
            }
          )}
        </div>
      )}

      {/* Create Jar Modal (Portal) */}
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
                <h3 className="text-lg font-black text-[#09090B]">Create a GoalJar</h3>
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
                <label className="block text-xs font-bold text-[#52525B] mb-1.5">Icon</label>
                <div className="flex flex-wrap gap-1.5">
                  {JAR_ICON_OPTIONS.map(({ id, label, Icon }) => (
                    <button
                      key={id}
                      type="button"
                      title={label}
                      onClick={() => setEmoji(id)}
                      className={`fun-btn w-9 h-9 rounded-xl border flex items-center justify-center cursor-pointer ${
                        emoji === id
                          ? "border-[#09090B] bg-[#09090B] text-white"
                          : "border-[#E4E4E7] bg-white text-[#52525B] hover:border-[#09090B]"
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-[#52525B] mb-1">
                  What are you saving for?
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. MacBook Pro, Northern Trip, Gold Reserve"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#E4E4E7] text-sm focus:outline-none focus:border-[#09090B]"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-[#52525B] mb-1">Save in asset</label>
                <AssetSelect
                  assets={assets}
                  value={selectedAssetId}
                  onChange={setSelectedAssetId}
                  currency={currency}
                  fxRates={fxRates}
                  showPrice
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-[#52525B] mb-1">
                    Target ({CURRENCIES[currency].code.toUpperCase()})
                  </label>
                  <input
                    type="number"
                    min={1}
                    required
                    value={targetLocal}
                    onChange={(e) => setTargetLocal(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#E4E4E7] text-sm tabular-nums focus:outline-none focus:border-[#09090B]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-[#52525B] mb-1">
                    Starting ({CURRENCIES[currency].code.toUpperCase()})
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={initialLocal}
                    onChange={(e) => setInitialLocal(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#E4E4E7] text-sm tabular-nums focus:outline-none focus:border-[#09090B]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-[#52525B] mb-1">
                    Minimum top-up ({CURRENCIES[currency].code.toUpperCase()})
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={monthlyLocal}
                    onChange={(e) => setMonthlyLocal(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#E4E4E7] text-sm tabular-nums focus:outline-none focus:border-[#09090B]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-[#52525B] mb-1">
                    Escrow expiry
                  </label>
                  <select
                    value={expiresInDays}
                    onChange={(e) => setExpiresInDays(Number(e.target.value))}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#E4E4E7] text-sm bg-white focus:outline-none focus:border-[#09090B]"
                  >
                    <option value={30}>30 days</option>
                    <option value={90}>90 days</option>
                    <option value={180}>180 days</option>
                    <option value={365}>1 year</option>
                  </select>
                </div>
              </div>

              {submitting && (
                <div className="rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] px-3.5 py-2.5 text-xs text-[#059669] flex items-center gap-2 font-medium">
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                  <span>{submitStatus || "Creating GoalJar on Solana Devnet..."}</span>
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
                  {submitting ? "Creating on-chain..." : "Create GoalJar"}
                </button>
              </div>
            </form>
          </div>,
          document.body
        )}
    </div>
  );
}
