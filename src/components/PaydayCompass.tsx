"use client";

import React, { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  Cell,
  ReferenceLine,
} from "recharts";
import {
  ArrowDownRight,
  ArrowUpRight,
  Flame,
  Mail,
  PlusCircle,
  Rocket,
  Scale,
  Shield,
  Sun,
  X,
} from "lucide-react";
import { FiatCode, GoalJar, MarketAsset, SolanaPool } from "@/lib/types";
import { CURRENCIES, formatFiat, formatPct } from "@/lib/currencies";
import { NumberTicker, ShimmerButton } from "./MagicUi";

interface PaydayCompassProps {
  assets: MarketAsset[];
  solanaPools: SolanaPool[];
  jars: GoalJar[];
  currency: FiatCode;
  fxRates: Record<FiatCode, number>;
  monthlySavingsUsd: number;
  onChangeMonthlySavingsUsd: (val: number) => void;
  onCreateJarFromAsset: (asset: MarketAsset) => void;
  onAllocateToJars: (amountUsd: number) => Promise<void>;
  onGoToGoalJars: () => void;
  onSendPaydayEmail: () => void;
}

type RiskStyle = "steady" | "balanced" | "growth";

const SPLIT_PROFILES: Record<
  RiskStyle,
  {
    label: string;
    Icon: React.ComponentType<{ className?: string }>;
    desc: string;
    weights: Array<{ label: string; pct: number; color: string; ids: string[] }>;
  }
> = {
  steady: {
    label: "Steady",
    Icon: Shield,
    desc: "Prioritize stability & gold protection",
    weights: [
      { label: "Dollar & Gold", pct: 60, color: "#059669", ids: ["usd-coin", "pax-gold"] },
      { label: "BTC & SOL", pct: 30, color: "#D97706", ids: ["bitcoin", "solana"] },
      { label: "Solana Apps", pct: 10, color: "#0284C7", ids: ["jupiter-exchange-solana", "jito-governance-token"] },
    ],
  },
  balanced: {
    label: "Balanced",
    Icon: Scale,
    desc: "Everyday mix of safety and growth",
    weights: [
      { label: "Dollar & Gold", pct: 40, color: "#059669", ids: ["usd-coin", "pax-gold"] },
      { label: "BTC & SOL", pct: 40, color: "#D97706", ids: ["bitcoin", "solana"] },
      { label: "Solana Apps", pct: 20, color: "#0284C7", ids: ["jupiter-exchange-solana", "jito-governance-token"] },
    ],
  },
  growth: {
    label: "Growth",
    Icon: Rocket,
    desc: "Lean into Solana & dip opportunities",
    weights: [
      { label: "Dollar & Gold", pct: 20, color: "#059669", ids: ["usd-coin", "pax-gold"] },
      { label: "BTC & SOL", pct: 45, color: "#D97706", ids: ["bitcoin", "solana"] },
      { label: "Solana Apps", pct: 35, color: "#0284C7", ids: ["jupiter-exchange-solana", "jito-governance-token", "pyth-network"] },
    ],
  },
};

function MiniSparkline({ data, positive }: { data: number[]; positive: boolean }) {
  if (!data || data.length < 2) return null;
  const min = Math.min(...data);
  const max = Math.max(...data);
  const range = max - min || 1;
  const width = 72;
  const height = 22;
  const points = data
    .map((v, i) => {
      const x = (i / (data.length - 1)) * width;
      const y = height - ((v - min) / range) * (height - 4) - 2;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");

  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="overflow-visible">
      <polyline
        fill="none"
        stroke={positive ? "#059669" : "#DC2626"}
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={points}
      />
    </svg>
  );
}

export function PaydayCompass({
  assets,
  solanaPools,
  jars,
  currency,
  fxRates,
  monthlySavingsUsd,
  onChangeMonthlySavingsUsd,
  onCreateJarFromAsset,
  onAllocateToJars,
  onGoToGoalJars,
  onSendPaydayEmail,
}: PaydayCompassProps) {
  const [riskStyle, setRiskStyle] = useState<RiskStyle>("balanced");
  const [hoveredSlice, setHoveredSlice] = useState<number | null>(null);
  const [spotlightAssetId, setSpotlightAssetId] = useState<string>("solana");
  const [showAllocateModal, setShowAllocateModal] = useState(false);
  const [allocating, setAllocating] = useState(false);
  const [selectedChartIds, setSelectedChartIds] = useState<string[]>([
    "usd-coin",
    "pax-gold",
    "bitcoin",
    "solana",
    "jupiter-exchange-solana",
    "jito-governance-token",
  ]);

  const fxRate = fxRates[currency] || CURRENCIES[currency].fallbackRateFromUsd;
  const displaySavingsLocal = Math.round(monthlySavingsUsd * fxRate);

  const onSaleAssets = useMemo(
    () =>
      assets
        .filter((a) => a.category !== "stable" && a.valueZone === "on-sale")
        .sort((a, b) => a.discountVs30dPct - b.discountVs30dPct),
    [assets]
  );

  const bestDip = onSaleAssets[0] || assets.find((a) => a.id === "solana") || assets[0];

  const chartData = useMemo(() => {
    return selectedChartIds
      .map((id) => assets.find((a) => a.id === id))
      .filter((a): a is MarketAsset => Boolean(a))
      .map((a) => {
        const endValueUsd = monthlySavingsUsd * (1 + a.change30d / 100);
        const endValueLocal = Math.round(endValueUsd * fxRate);
        return {
          id: a.id,
          symbol: a.symbol,
          name: a.name,
          valueLocal: endValueLocal,
          change30d: a.change30d,
        };
      });
  }, [assets, selectedChartIds, monthlySavingsUsd, fxRate]);

  const spotlightAsset =
    assets.find((a) => a.id === spotlightAssetId) ||
    assets.find((a) => a.id === "solana") ||
    assets[0];

  const spotlightEndUsd = spotlightAsset
    ? monthlySavingsUsd * (1 + spotlightAsset.change30d / 100)
    : monthlySavingsUsd;
  const spotlightDeltaUsd = spotlightEndUsd - monthlySavingsUsd;

  const toggleChartAsset = (id: string) => {
    setSelectedChartIds((prev) => {
      if (prev.includes(id)) {
        return prev.length > 2 ? prev.filter((item) => item !== id) : prev;
      }
      return [...prev, id];
    });
  };

  const handleLocalInput = (raw: string) => {
    const num = Number(raw.replace(/[^0-9.]/g, ""));
    if (!Number.isNaN(num) && num >= 0) {
      onChangeMonthlySavingsUsd(num / fxRate);
    }
  };

  const handleConfirmAllocate = async () => {
    setAllocating(true);
    try {
      await onAllocateToJars(monthlySavingsUsd);
      setShowAllocateModal(false);
    } finally {
      setAllocating(false);
    }
  };

  const profile = SPLIT_PROFILES[riskStyle];

  // Radial SVG Donut geometry
  const radius = 92;
  const circumference = 2 * Math.PI * radius;
  let cumulativePct = 0;
  const radialSegments = profile.weights.map((w, idx) => {
    const dashLength = (w.pct / 100) * circumference;
    const gap = 8;
    const strokeDasharray = `${Math.max(4, dashLength - gap)} ${circumference}`;
    const strokeDashoffset = -(cumulativePct / 100) * circumference;
    cumulativePct += w.pct;
    return { ...w, idx, strokeDasharray, strokeDashoffset };
  });

  const activeSlice = hoveredSlice !== null ? profile.weights[hoveredSlice] : null;
  const centerDisplayLocal = activeSlice
    ? Math.round(((monthlySavingsUsd * activeSlice.pct) / 100) * fxRate)
    : displaySavingsLocal;

  return (
    <div className="space-y-14">
      {/* STAGE 1: Asymmetric Editorial Payday Stage + Animated Radial Donut */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center pb-12 border-b border-[#E4E4E7]">
        {/* Left Editorial Column */}
        <div className="lg:col-span-7 space-y-6">
          <div className="inline-flex items-center gap-2 text-xs font-bold text-[#059669]">
            {onSaleAssets.length > 0 ? (
              <>
                <Flame className="w-4 h-4 text-[#D97706]" />
                <span>
                  {onSaleAssets.length} asset{onSaleAssets.length > 1 ? "s" : ""} trading below 30-day average
                </span>
              </>
            ) : (
              <>
                <Sun className="w-4 h-4 text-[#D97706]" />
                <span>Steady market today</span>
              </>
            )}
          </div>

          <h1 className="text-3xl sm:text-5xl font-bold tracking-tight text-[#09090B] leading-[1.1]">
            Plan where your payday goes.
          </h1>

          {/* Oversized Inline Savings Input + Tactile Slider */}
          <div className="space-y-4 pt-2">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <label className="block text-xs font-bold text-[#71717A] mb-1">
                  Monthly payday savings ({CURRENCIES[currency].code.toUpperCase()})
                </label>
                <div className="flex items-baseline gap-2">
                  <span className="text-3xl sm:text-4xl font-black text-[#059669]">
                    {CURRENCIES[currency].symbol}
                  </span>
                  <input
                    type="number"
                    min={0}
                    value={displaySavingsLocal}
                    onChange={(e) => handleLocalInput(e.target.value)}
                    className="w-48 sm:w-64 bg-transparent text-5xl sm:text-6xl font-black tracking-tighter tabular-nums text-[#09090B] focus:outline-none border-b-2 border-transparent focus:border-[#09090B] transition-colors"
                  />
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                {[250, 500, 1000, 2500].map((presetUsd) => (
                  <button
                    key={presetUsd}
                    type="button"
                    onClick={() => onChangeMonthlySavingsUsd(presetUsd)}
                    className={`fun-btn px-3 py-1.5 rounded-full text-xs font-bold tabular-nums border cursor-pointer ${
                      Math.round(monthlySavingsUsd) === presetUsd
                        ? "bg-[#09090B] border-[#09090B] text-white"
                        : "bg-white border-[#E4E4E7] text-[#52525B] hover:border-[#09090B] hover:text-[#09090B]"
                    }`}
                  >
                    {formatFiat(presetUsd, currency, fxRates, true)}
                  </button>
                ))}
              </div>
            </div>

            <input
              type="range"
              min={50}
              max={5000}
              step={25}
              value={Math.min(5000, Math.max(50, Math.round(monthlySavingsUsd)))}
              onChange={(e) => onChangeMonthlySavingsUsd(Number(e.target.value))}
              aria-label="Adjust monthly savings"
              className="liwi-slider"
            />
          </div>

          {/* Strategy Selector Strip */}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {(["steady", "balanced", "growth"] as RiskStyle[]).map((style) => {
              const StyleIcon = SPLIT_PROFILES[style].Icon;
              const isSelected = riskStyle === style;
              return (
                <button
                  key={style}
                  onClick={() => setRiskStyle(style)}
                  className={`fun-btn inline-flex items-center gap-2 px-4 py-2.5 rounded-full text-xs font-bold border cursor-pointer ${
                    isSelected
                      ? "bg-[#09090B] border-[#09090B] text-white shadow-xs"
                      : "bg-white border-[#E4E4E7] text-[#52525B] hover:border-[#09090B] hover:text-[#09090B]"
                  }`}
                >
                  <StyleIcon className={`w-3.5 h-3.5 ${isSelected ? "text-[#34D399]" : ""}`} />
                  <span>{SPLIT_PROFILES[style].label}</span>
                </button>
              );
            })}
            <span className="text-xs text-[#71717A] ml-1">{profile.desc}</span>
          </div>

          {/* Action Row */}
          <div className="flex flex-wrap items-center gap-2.5 pt-2">
            <ShimmerButton
              onClick={() => setShowAllocateModal(true)}
              className="px-6 py-3 rounded-full bg-[#059669] hover:bg-[#047857] text-white text-sm font-bold cursor-pointer shadow-xs"
            >
              Allocate to GoalJars
            </ShimmerButton>
            <button
              onClick={onSendPaydayEmail}
              className="fun-btn inline-flex items-center gap-1.5 px-4 py-3 rounded-full bg-white border border-[#E4E4E7] hover:border-[#09090B] text-[#09090B] text-xs font-bold cursor-pointer"
            >
              <Mail className="w-3.5 h-3.5 text-[#059669]" />
              Email brief
            </button>
          </div>
        </div>

        {/* Right Stage: Interactive Animated Radial Donut Visualizer */}
        <div className="lg:col-span-5 flex flex-col items-center">
          <div className="relative w-64 h-64 flex items-center justify-center">
            <svg viewBox="0 0 220 220" className="w-full h-full -rotate-90">
              <circle
                cx="110"
                cy="110"
                r={radius}
                fill="none"
                stroke="#F4F4F5"
                strokeWidth="22"
              />
              {radialSegments.map((seg) => (
                <circle
                  key={seg.label}
                  cx="110"
                  cy="110"
                  r={radius}
                  fill="none"
                  stroke={seg.color}
                  strokeWidth={hoveredSlice === seg.idx ? 26 : 20}
                  strokeLinecap="round"
                  strokeDasharray={seg.strokeDasharray}
                  strokeDashoffset={seg.strokeDashoffset}
                  onMouseEnter={() => setHoveredSlice(seg.idx)}
                  onMouseLeave={() => setHoveredSlice(null)}
                  className="radial-arc cursor-pointer"
                />
              ))}
            </svg>

            {/* Donut Center Readout */}
            <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none px-8">
              <span className="text-[11px] font-bold text-[#71717A]">
                {activeSlice ? activeSlice.label : `${profile.label} Split`}
              </span>
              <div className="text-2xl font-black text-[#09090B] mt-0.5">
                <NumberTicker value={centerDisplayLocal} prefix={CURRENCIES[currency].symbol} />
              </div>
              <span className="text-xs font-bold text-[#059669] mt-0.5 tabular-nums">
                {activeSlice ? `${activeSlice.pct}% allocation` : "100% allocated"}
              </span>
            </div>
          </div>

          {/* Minimal Interactive Legend */}
          <div className="w-full max-w-sm mt-5 divide-y divide-[#E4E4E7] border-t border-b border-[#E4E4E7]">
            {profile.weights.map((bucket, idx) => {
              const bucketLocal = Math.round(((monthlySavingsUsd * bucket.pct) / 100) * fxRate);
              return (
                <div
                  key={bucket.label}
                  onMouseEnter={() => setHoveredSlice(idx)}
                  onMouseLeave={() => setHoveredSlice(null)}
                  className={`py-2.5 px-2 flex items-center justify-between text-xs transition-colors cursor-pointer ${
                    hoveredSlice === idx ? "bg-[#F4F4F5]" : ""
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: bucket.color }}
                    />
                    <span className="font-bold text-[#09090B]">{bucket.label}</span>
                  </div>
                  <div className="flex items-center gap-3 tabular-nums">
                    <span className="text-[#71717A] font-medium">{bucket.pct}%</span>
                    <span className="font-black text-[#09090B] w-20 text-right">
                      <NumberTicker value={bucketLocal} prefix={CURRENCIES[currency].symbol} />
                    </span>
                  </div>
                </div>
              );
            })}
          </div>

          {bestDip && (
            <div className="w-full max-w-sm mt-3 flex items-center justify-between text-xs px-2">
              <span className="text-[#71717A]">Best value dip today</span>
              <span className="font-bold text-[#059669] tabular-nums">
                {bestDip.symbol} ({formatPct(bestDip.discountVs30dPct)} vs 30d avg)
              </span>
            </div>
          )}
        </div>
      </section>

      {/* STAGE 2: Purchasing Power Arena (Spotlight Delta + Animated Chart) */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start pb-12 border-b border-[#E4E4E7]">
        <div className="lg:col-span-5 space-y-5">
          <div>
            <h2 className="text-xl font-bold tracking-tight text-[#09090B]">
              30-day purchasing power
            </h2>
            <p className="text-xs text-[#52525B] mt-1 leading-relaxed">
              Click any asset below to see what saving{" "}
              <strong className="text-[#09090B] tabular-nums">
                {formatFiat(monthlySavingsUsd, currency, fxRates)}
              </strong>{" "}
              30 days ago would be worth today.
            </p>
          </div>

          {/* Spotlight Readout */}
          {spotlightAsset && (
            <div className="py-5 border-y border-[#E4E4E7] space-y-1">
              <div className="text-xs font-bold text-[#71717A]">
                {spotlightAsset.name} ({spotlightAsset.symbol}) vs holding cash
              </div>
              <div className="flex items-baseline gap-3">
                <span className="text-4xl font-black tracking-tight tabular-nums text-[#09090B]">
                  {formatFiat(spotlightEndUsd, currency, fxRates)}
                </span>
                <span
                  className={`text-sm font-black tabular-nums ${
                    spotlightDeltaUsd >= 0 ? "text-[#059669]" : "text-[#DC2626]"
                  }`}
                >
                  {spotlightDeltaUsd >= 0 ? "+" : "-"}
                  {formatFiat(Math.abs(spotlightDeltaUsd), currency, fxRates)} ({formatPct(spotlightAsset.change30d)})
                </span>
              </div>
            </div>
          )}

          {/* 4-Asset Quick Spotlight Selector */}
          <div className="grid grid-cols-2 gap-2.5">
            {["usd-coin", "pax-gold", "bitcoin", "solana"].map((id) => {
              const a = assets.find((item) => item.id === id);
              if (!a) return null;
              const active = spotlightAsset?.id === a.id;
              return (
                <button
                  key={a.id}
                  onClick={() => setSpotlightAssetId(a.id)}
                  className={`fun-btn text-left p-3.5 rounded-2xl border cursor-pointer ${
                    active
                      ? "bg-[#09090B] border-[#09090B] text-white"
                      : "bg-white border-[#E4E4E7] text-[#09090B] hover:border-[#09090B]"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold">{a.symbol}</span>
                    <span
                      className={`text-[11px] font-bold tabular-nums ${
                        a.change30d >= 0
                          ? active
                            ? "text-[#34D399]"
                            : "text-[#059669]"
                          : active
                          ? "text-[#FCA5A5]"
                          : "text-[#DC2626]"
                      }`}
                    >
                      {formatPct(a.change30d)}
                    </span>
                  </div>
                  <div className={`text-[11px] mt-1 ${active ? "text-white/70" : "text-[#71717A]"}`}>
                    {a.name}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        <div className="lg:col-span-7 bg-white border border-[#E4E4E7] rounded-3xl p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {assets.slice(0, 8).map((a) => {
                const active = selectedChartIds.includes(a.id);
                return (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => toggleChartAsset(a.id)}
                    className={`fun-btn px-2.5 py-1 rounded-full text-[11px] font-bold border cursor-pointer ${
                      active
                        ? "bg-[#09090B] border-[#09090B] text-white"
                        : "bg-[#FAFAFA] border-[#E4E4E7] text-[#52525B] hover:text-[#09090B]"
                    }`}
                  >
                    {a.symbol}
                  </button>
                );
              })}
            </div>
            <span className="text-[11px] font-bold text-[#71717A] tabular-nums">
              Baseline: {formatFiat(monthlySavingsUsd, currency, fxRates)}
            </span>
          </div>

          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <XAxis
                  dataKey="symbol"
                  axisLine={false}
                  tickLine={false}
                  tick={{ fill: "#52525B", fontSize: 12, fontWeight: 700 }}
                />
                <YAxis
                  axisLine={false}
                  tickLine={false}
                  width={64}
                  tick={{ fill: "#71717A", fontSize: 11 }}
                  tickFormatter={(v) =>
                    v >= 1000
                      ? `${CURRENCIES[currency].symbol}${(v / 1000).toFixed(0)}k`
                      : `${CURRENCIES[currency].symbol}${v}`
                  }
                />
                <Tooltip
                  cursor={{ fill: "#F4F4F5" }}
                  content={({ active, payload }) => {
                    if (!active || !payload?.length) return null;
                    const d = payload[0].payload;
                    return (
                      <div className="bg-[#09090B] text-white text-xs rounded-xl px-3.5 py-2.5 shadow-xl">
                        <div className="font-bold">{d.name}</div>
                        <div className="tabular-nums mt-0.5">
                          Value: {CURRENCIES[currency].symbol}
                          {d.valueLocal.toLocaleString("en-US")}
                        </div>
                        <div className="tabular-nums text-[#34D399]">
                          30d move: {formatPct(d.change30d)}
                        </div>
                      </div>
                    );
                  }}
                />
                <ReferenceLine
                  y={Math.round(monthlySavingsUsd * fxRate)}
                  stroke="#A1A1AA"
                  strokeDasharray="4 4"
                />
                <Bar dataKey="valueLocal" radius={[8, 8, 0, 0]} maxBarSize={44}>
                  {chartData.map((entry) => (
                    <Cell
                      key={entry.symbol}
                      fill={
                        entry.id === spotlightAsset?.id
                          ? "#09090B"
                          : entry.symbol === "USDC"
                          ? "#A1A1AA"
                          : entry.change30d >= 0
                          ? "#059669"
                          : "#D97706"
                      }
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </section>

      {/* STAGE 3: Editorial Value Zones Ledger */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-xl font-bold tracking-tight text-[#09090B]">
              Market value zones
            </h2>
            <p className="text-xs text-[#52525B] mt-0.5">
              Live CoinGecko v3 prices compared against 30-day averages.
            </p>
          </div>
          <div className="flex items-center gap-4 text-xs font-medium text-[#52525B]">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-[#059669]" /> On sale
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-[#A1A1AA]" /> Fair value
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-[#D97706]" /> Heated
            </span>
          </div>
        </div>

        <div className="bg-white border border-[#E4E4E7] rounded-3xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-[#71717A] border-b border-[#E4E4E7]">
                  <th className="py-3.5 px-6 font-bold">Asset</th>
                  <th className="py-3.5 px-4 font-bold text-right">Price</th>
                  <th className="py-3.5 px-4 font-bold text-right">24h</th>
                  <th className="py-3.5 px-4 font-bold text-right">vs 30d avg</th>
                  <th className="py-3.5 px-4 font-bold">7d</th>
                  <th className="py-3.5 px-4 font-bold">Zone</th>
                  <th className="py-3.5 px-6 font-bold text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F4F4F5]">
                {assets.map((asset) => {
                  const isUp = asset.change24h >= 0;
                  return (
                    <tr key={asset.id} className="hover:bg-[#FAFAFA] transition-colors">
                      <td className="py-3.5 px-6">
                        <div className="flex items-center gap-3">
                          {asset.image ? (
                            <img src={asset.image} alt={asset.symbol} className="w-7 h-7 rounded-full bg-[#F4F4F5]" />
                          ) : (
                            <div className="w-7 h-7 rounded-full bg-[#ECFDF5] text-[#059669] text-xs font-bold flex items-center justify-center">
                              {asset.symbol.slice(0, 2)}
                            </div>
                          )}
                          <div>
                            <div className="font-bold text-[#09090B]">{asset.name}</div>
                            <div className="text-xs text-[#71717A]">{asset.symbol}</div>
                          </div>
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-right font-bold tabular-nums text-[#09090B]">
                        {formatFiat(asset.priceUsd, currency, fxRates)}
                      </td>
                      <td className="py-3.5 px-4 text-right tabular-nums">
                        <span
                          className={`inline-flex items-center gap-0.5 text-xs font-bold ${
                            isUp ? "text-[#059669]" : "text-[#DC2626]"
                          }`}
                        >
                          {isUp ? <ArrowUpRight className="w-3.5 h-3.5" /> : <ArrowDownRight className="w-3.5 h-3.5" />}
                          {formatPct(asset.change24h)}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-right tabular-nums font-medium text-xs text-[#09090B]">
                        {formatPct(asset.discountVs30dPct)}
                      </td>
                      <td className="py-3.5 px-4">
                        <MiniSparkline data={asset.sparkline7d} positive={asset.change7d >= 0} />
                      </td>
                      <td className="py-3.5 px-4">
                        {asset.valueZone === "on-sale" && (
                          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold bg-[#ECFDF5] text-[#059669]">
                            On sale
                          </span>
                        )}
                        {asset.valueZone === "fair" && (
                          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-[#F4F4F5] text-[#52525B]">
                            Fair value
                          </span>
                        )}
                        {asset.valueZone === "heated" && (
                          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold bg-[#FFFBEB] text-[#D97706]">
                            Heated
                          </span>
                        )}
                      </td>
                      <td className="py-3.5 px-6 text-right">
                        <button
                          onClick={() => onCreateJarFromAsset(asset)}
                          className="fun-btn inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold text-[#09090B] hover:bg-[#09090B] hover:text-white cursor-pointer"
                        >
                          <PlusCircle className="w-3.5 h-3.5" />
                          Open Jar
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* STAGE 4: Live Solana DEX Long-Tail Strip */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-xl font-bold tracking-tight text-[#09090B]">
              Solana DEX pools
            </h2>
            <p className="text-xs text-[#52525B]">
              Live trending Solana DEX pools via GeckoTerminal v2.
            </p>
          </div>
          <span className="text-xs font-bold px-3 py-1 rounded-full bg-[#F0F9FF] text-[#0284C7]">
            GeckoTerminal v2
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          {solanaPools.map((pool) => (
            <div
              key={pool.id}
              className="bg-white border border-[#E4E4E7] hover:border-[#09090B] transition-colors rounded-2xl p-4 flex flex-col justify-between gap-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="font-bold text-sm text-[#09090B]">{pool.name}</div>
                  <div className="text-xs text-[#71717A] capitalize">{pool.dex}</div>
                </div>
                <span
                  className={`text-xs font-bold tabular-nums ${
                    pool.change24h >= 0 ? "text-[#059669]" : "text-[#DC2626]"
                  }`}
                >
                  {formatPct(pool.change24h)}
                </span>
              </div>

              <div className="space-y-1 text-xs">
                <div className="flex justify-between">
                  <span className="text-[#71717A]">Price</span>
                  <span className="font-bold tabular-nums text-[#09090B]">
                    {formatFiat(pool.priceUsd, currency, fxRates)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#71717A]">Liquidity</span>
                  <span className="font-medium tabular-nums text-[#09090B]">
                    {formatFiat(pool.liquidityUsd, currency, fxRates, true)}
                  </span>
                </div>
              </div>

              <div>
                <div className="flex justify-between text-[11px] font-medium text-[#71717A] mb-1">
                  <span>Buys {pool.buyRatioPct}%</span>
                  <span>Health {pool.healthScore}</span>
                </div>
                <div className="h-1.5 w-full bg-[#F4F4F5] rounded-full overflow-hidden">
                  <div
                    className="h-full bg-[#059669] rounded-full"
                    style={{ width: `${pool.buyRatioPct}%` }}
                  />
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Allocate Preview Modal (Portal) */}
      {showAllocateModal &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className="fixed inset-0 z-[100] bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
            onClick={(e) => {
              if (e.target === e.currentTarget) setShowAllocateModal(false);
            }}
          >
            <div className="animate-modal-spring bg-white rounded-3xl max-w-md w-full border border-[#E4E4E7] overflow-hidden shadow-2xl">
              <div className="p-5 bg-[#09090B] text-white flex items-center justify-between">
                <div>
                  <div className="text-base font-bold">Allocate Payday to GoalJars</div>
                  <div className="text-xs text-[#34D399] tabular-nums mt-0.5">
                    Total: {formatFiat(monthlySavingsUsd, currency, fxRates)}
                  </div>
                </div>
                <button
                  onClick={() => setShowAllocateModal(false)}
                  className="text-white/70 hover:text-white cursor-pointer"
                  aria-label="Close modal"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-6 space-y-4">
                {(() => {
                  const nowMs = Date.now();
                  const eligibleJars = jars
                    .map((jar) => {
                      const price = assets.find((a) => a.id === jar.assetId)?.priceUsd || 1;
                      const currentUsd = jar.assetUnits * price;
                      const remainingUsd = Math.max(0, jar.targetFiatUsd - currentUsd);
                      const pct = (currentUsd / Math.max(jar.targetFiatUsd, 1)) * 100;
                      const isExpired = Boolean(jar.expiresAt && new Date(jar.expiresAt).getTime() <= nowMs);
                      const isComplete = remainingUsd <= 0.01 || pct >= 99.5;
                      return { jar, price, remainingUsd, isEligible: !jar.withdrawn && !isExpired && !isComplete };
                    })
                    .filter((item) => item.isEligible);

                  if (eligibleJars.length === 0) {
                    return (
                      <div className="text-center space-y-3 py-2">
                        <p className="text-sm text-[#52525B]">
                          {jars.length === 0
                            ? "You do not have any GoalJars yet. Create your first GoalJar to allocate your monthly savings."
                            : "All your GoalJars are already completed, withdrawn, or expired. Funding is disabled for ended campaigns — create a new GoalJar first."}
                        </p>
                        <button
                          onClick={() => {
                            setShowAllocateModal(false);
                            onGoToGoalJars();
                          }}
                          className="fun-btn px-5 py-2.5 rounded-full bg-[#09090B] hover:bg-[#059669] text-white text-xs font-bold cursor-pointer"
                        >
                          Go to GoalJars
                        </button>
                      </div>
                    );
                  }

                  const rawPerJar = monthlySavingsUsd / eligibleJars.length;
                  const allocations = eligibleJars.map((item) => {
                    const allocUsd = Math.min(rawPerJar, item.remainingUsd);
                    return { ...item, allocUsd, units: allocUsd / item.price };
                  });
                  const totalAllocUsd = allocations.reduce((acc, a) => acc + a.allocUsd, 0);

                  return (
                    <>
                      <p className="text-xs text-[#52525B]">
                        {formatFiat(totalAllocUsd, currency, fxRates)} will be allocated across your{" "}
                        {eligibleJars.length} open GoalJar{eligibleJars.length > 1 ? "s" : ""} (completed &amp; expired jars are excluded):
                      </p>
                      <div className="divide-y divide-[#F4F4F5] border border-[#E4E4E7] rounded-2xl overflow-hidden">
                        {allocations.map(({ jar, allocUsd, units, remainingUsd }) => (
                          <div key={jar.id} className="px-4 py-3 flex items-center justify-between text-xs">
                            <div>
                              <div className="font-bold text-[#09090B]">{jar.name}</div>
                              <div className="text-[#71717A] tabular-nums">
                                +{units.toFixed(4)} {jar.assetSymbol} · {formatFiat(remainingUsd, currency, fxRates)} left
                              </div>
                            </div>
                            <div className="font-bold tabular-nums text-[#059669]">
                              +{formatFiat(allocUsd, currency, fxRates)}
                            </div>
                          </div>
                        ))}
                      </div>
                      <div className="flex justify-end gap-2 pt-2">
                        <button
                          type="button"
                          onClick={() => setShowAllocateModal(false)}
                          className="px-4 py-2 rounded-full border border-[#E4E4E7] text-xs font-bold text-[#52525B] cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={allocating || totalAllocUsd <= 0.01}
                          onClick={handleConfirmAllocate}
                          className="fun-btn px-5 py-2 rounded-full bg-[#059669] hover:bg-[#047857] text-white text-xs font-bold cursor-pointer disabled:opacity-60"
                        >
                          {allocating ? "Allocating..." : "Confirm allocation"}
                        </button>
                      </div>
                    </>
                  );
                })()}
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
