"use client";

import React, { useEffect, useRef, useState } from "react";
import { AlertCircle, Compass, Loader2, PiggyBank, Receipt, Search, X } from "lucide-react";
import { FiatCode, MarketAsset } from "@/lib/types";
import { formatFiat, formatPct } from "@/lib/currencies";
import { searchAssetsAction } from "@/app/actions";

interface AssetSearchBarProps {
  currency: FiatCode;
  fxRates: Record<FiatCode, number>;
  onAddToPayday: (asset: MarketAsset) => void;
  onCreateJar: (asset: MarketAsset) => void;
  onCreateSplit: (asset: MarketAsset) => void;
}

export function AssetSearchBar({
  currency,
  fxRates,
  onAddToPayday,
  onCreateJar,
  onCreateSplit,
}: AssetSearchBarProps) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<MarketAsset[]>([]);
  const [loading, setLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setResults([]);
      setSearchError(null);
      setActiveIndex(0);
      return;
    }
    const timer = setTimeout(async () => {
      setLoading(true);
      setSearchError(null);
      try {
        const res = await searchAssetsAction(trimmed);
        if (!res.ok) throw new Error(res.error);
        setResults(res.data.assets || []);
        setActiveIndex(0);
        setOpen(true);
      } catch (err) {
        setResults([]);
        setSearchError(err instanceof Error ? err.message : "Search failed. Please retry.");
        setOpen(true);
      } finally {
        setLoading(false);
      }
    }, 300);

    return () => clearTimeout(timer);
  }, [query]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!open || results.length === 0) {
      if (e.key === "Escape") setOpen(false);
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((prev) => (prev + 1) % results.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((prev) => (prev - 1 + results.length) % results.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const picked = results[activeIndex];
      if (picked) {
        onAddToPayday(picked);
        setOpen(false);
      }
    } else if (e.key === "Escape") {
      setOpen(false);
    }
  };

  return (
    <div ref={containerRef} className="relative w-full">
      <div className="flex items-center gap-2.5 bg-white border border-[#DCE3DD] focus-within:border-[#16A36E] focus-within:ring-2 focus-within:ring-[#16A36E]/15 rounded-2xl px-4 py-2.5 transition-all">
        {loading ? (
          <Loader2 className="w-4 h-4 text-[#16A36E] animate-spin shrink-0" />
        ) : (
          <Search className="w-4 h-4 text-[#7A8881] shrink-0" />
        )}
        <input
          type="text"
          value={query}
          onFocus={() => (results.length > 0 || searchError) && setOpen(true)}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={handleKeyDown}
          aria-label="Search CoinGecko assets and Solana pools"
          placeholder="Search any coin or Solana pool (e.g. BONK, WIF, RAY, JUP, PAXG)"
          className="w-full bg-transparent text-sm text-[#111815] placeholder:text-[#7A8881] focus:outline-none"
        />
        {query && (
          <button
            onClick={() => {
              setQuery("");
              setResults([]);
              setSearchError(null);
              setOpen(false);
            }}
            className="text-[#7A8881] hover:text-[#111815] cursor-pointer"
            aria-label="Clear search"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {open && (
        <div className="animate-modal-spring absolute left-0 right-0 top-13 z-40 bg-white border border-[#DCE3DD] rounded-2xl shadow-xl overflow-hidden max-h-96 overflow-y-auto">
          {searchError ? (
            <div className="p-4 text-xs text-[#C81E1E] flex items-center justify-center gap-2">
              <AlertCircle className="w-4 h-4" />
              <span>{searchError}</span>
            </div>
          ) : results.length === 0 && !loading ? (
            <div className="p-4 text-xs text-[#52605A] text-center">
              No matching tokens or Solana pools found for &ldquo;{query}&rdquo;.
            </div>
          ) : (
            <div className="divide-y divide-[#EBF0EC]">
              {results.map((asset, idx) => (
                <div
                  key={asset.id}
                  onMouseEnter={() => setActiveIndex(idx)}
                  className={`p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors ${
                    idx === activeIndex ? "bg-[#F4F6F3]" : "bg-white"
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    {asset.image ? (
                      <img
                        src={asset.image}
                        alt={asset.symbol}
                        className="w-8 h-8 rounded-full bg-[#F4F6F3] shrink-0"
                      />
                    ) : (
                      <div className="w-8 h-8 rounded-full bg-[#E6F7F0] text-[#0E7C5B] text-xs font-bold flex items-center justify-center shrink-0">
                        {asset.symbol.slice(0, 3)}
                      </div>
                    )}
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-sm text-[#111815] truncate">
                          {asset.name}
                        </span>
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#EBF0EC] text-[#52605A] shrink-0">
                          {asset.source === "geckoterminal-v2" ? "Solana Pool" : "CoinGecko"}
                        </span>
                      </div>
                      <div className="text-xs text-[#52605A] tabular-nums mt-0.5">
                        {asset.symbol} ·{" "}
                        <strong className="text-[#111815]">
                          {formatFiat(asset.priceUsd, currency, fxRates)}
                        </strong>{" "}
                        <span className={asset.change24h >= 0 ? "text-[#16A36E]" : "text-[#C81E1E]"}>
                          ({formatPct(asset.change24h)})
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <button
                      onClick={() => {
                        onAddToPayday(asset);
                        setOpen(false);
                      }}
                      className="fun-btn inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#E6F7F0] hover:bg-[#16A36E] text-[#0E7C5B] hover:text-white text-xs font-bold cursor-pointer"
                    >
                      <Compass className="w-3.5 h-3.5" />
                      Payday
                    </button>
                    <button
                      onClick={() => {
                        onCreateJar(asset);
                        setOpen(false);
                      }}
                      className="fun-btn inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#102A22] hover:bg-[#16A36E] text-white text-xs font-bold cursor-pointer"
                    >
                      <PiggyBank className="w-3.5 h-3.5" />
                      GoalJar
                    </button>
                    <button
                      onClick={() => {
                        onCreateSplit(asset);
                        setOpen(false);
                      }}
                      className="fun-btn inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#FEF3C7] hover:bg-[#F59E0B] text-[#B45309] hover:text-white text-xs font-bold cursor-pointer"
                    >
                      <Receipt className="w-3.5 h-3.5" />
                      SplitPay
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
