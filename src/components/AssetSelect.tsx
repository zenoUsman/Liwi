"use client";

import React, { useEffect, useRef, useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import { FiatCode, MarketAsset } from "@/lib/types";
import { formatFiat } from "@/lib/currencies";

interface AssetSelectProps {
  assets: MarketAsset[];
  value: string;
  onChange: (assetId: string) => void;
  currency: FiatCode;
  fxRates: Record<FiatCode, number>;
  showPrice?: boolean;
}

export function AssetSelect({
  assets,
  value,
  onChange,
  currency,
  fxRates,
  showPrice = true,
}: AssetSelectProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const selected = assets.find((a) => a.id === value) || assets[0];

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onOutside);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onOutside);
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl border border-[#E4E4E7] hover:border-[#09090B] bg-white text-sm text-left transition-colors cursor-pointer"
      >
        {selected ? (
          <span className="flex items-center gap-2.5 min-w-0">
            {selected.image ? (
              <img
                src={selected.image}
                alt={selected.symbol}
                className="w-5 h-5 rounded-full object-cover bg-[#F4F4F5] shrink-0"
              />
            ) : (
              <span className="w-5 h-5 rounded-full bg-[#ECFDF5] text-[#059669] text-[10px] font-bold flex items-center justify-center shrink-0">
                {selected.symbol.slice(0, 2)}
              </span>
            )}
            <span className="font-medium text-[#09090B] truncate">
              {selected.name} ({selected.symbol})
              {showPrice ? ` · ${formatFiat(selected.priceUsd, currency, fxRates)}` : ""}
            </span>
          </span>
        ) : (
          <span className="text-[#71717A]">Select asset</span>
        )}
        <ChevronDown
          className={`w-4 h-4 text-[#71717A] shrink-0 transition-transform ${
            open ? "rotate-180" : ""
          }`}
        />
      </button>

      {open && (
        <div className="animate-modal-spring absolute left-0 right-0 top-12 z-50 bg-white border border-[#E4E4E7] rounded-2xl shadow-xl max-h-60 overflow-y-auto py-1">
          {assets.map((a) => {
            const isSelected = a.id === selected?.id;
            return (
              <button
                key={a.id}
                type="button"
                onClick={() => {
                  onChange(a.id);
                  setOpen(false);
                }}
                className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-xs text-left transition-colors cursor-pointer ${
                  isSelected ? "bg-[#F4F4F5] font-bold text-[#09090B]" : "hover:bg-[#FAFAFA] text-[#09090B]"
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  {a.image ? (
                    <img
                      src={a.image}
                      alt={a.symbol}
                      className="w-5 h-5 rounded-full object-cover bg-[#F4F4F5] shrink-0"
                    />
                  ) : (
                    <span className="w-5 h-5 rounded-full bg-[#ECFDF5] text-[#059669] text-[10px] font-bold flex items-center justify-center shrink-0">
                      {a.symbol.slice(0, 2)}
                    </span>
                  )}
                  <span className="truncate">
                    {a.name} <span className="text-[#71717A]">({a.symbol})</span>
                  </span>
                </span>
                <span className="flex items-center gap-2 shrink-0 tabular-nums text-[#52525B]">
                  {showPrice && <span>{formatFiat(a.priceUsd, currency, fxRates)}</span>}
                  {isSelected && <Check className="w-3.5 h-3.5 text-[#059669]" />}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
