import { CurrencyConfig, FiatCode } from "./types";

export const CURRENCIES: Record<FiatCode, CurrencyConfig> = {
  usd: { code: "usd", symbol: "$", name: "US Dollar", locale: "en-US", fallbackRateFromUsd: 1 },
  pkr: { code: "pkr", symbol: "Rs ", name: "Pakistani Rupee", locale: "en-PK", fallbackRateFromUsd: 278.5 },
  eur: { code: "eur", symbol: "€", name: "Euro", locale: "de-DE", fallbackRateFromUsd: 0.92 },
  gbp: { code: "gbp", symbol: "£", name: "British Pound", locale: "en-GB", fallbackRateFromUsd: 0.79 },
  inr: { code: "inr", symbol: "₹", name: "Indian Rupee", locale: "en-IN", fallbackRateFromUsd: 84.5 },
  aed: { code: "aed", symbol: "AED ", name: "UAE Dirham", locale: "en-AE", fallbackRateFromUsd: 3.67 },
};

export const CURRENCY_LIST: CurrencyConfig[] = Object.values(CURRENCIES);

export function formatFiat(
  amountUsd: number,
  currency: FiatCode,
  fxRates?: Record<FiatCode, number>,
  compact = false
): string {
  const cfg = CURRENCIES[currency] || CURRENCIES.usd;
  const rate = fxRates?.[currency] ?? cfg.fallbackRateFromUsd;
  const converted = amountUsd * rate;

  if (compact && Math.abs(converted) >= 1_000_000) {
    return `${cfg.symbol}${(converted / 1_000_000).toFixed(2)}M`;
  }
  if (compact && Math.abs(converted) >= 10_000) {
    return `${cfg.symbol}${(converted / 1_000).toFixed(1)}K`;
  }

  const abs = Math.abs(converted);
  let decimals = 2;
  if (abs === 0) {
    decimals = 2;
  } else if (abs < 0.0001) {
    // Show 4 significant digits for micro-priced tokens like BONK / PEPE
    const leadingZeros = Math.floor(-Math.log10(abs));
    decimals = Math.min(10, leadingZeros + 4);
  } else if (abs < 0.01) {
    decimals = 6;
  } else if (abs < 1) {
    decimals = 4;
  } else if (abs >= 1000) {
    decimals = 0;
  }

  return `${cfg.symbol}${converted.toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`;
}

export function formatPct(val: number): string {
  const sign = val > 0 ? "+" : "";
  return `${sign}${val.toFixed(1)}%`;
}

export function formatUnits(units: number, symbol: string): string {
  if (units >= 1000) return `${units.toLocaleString("en-US", { maximumFractionDigits: 1 })} ${symbol}`;
  if (units >= 1) return `${units.toFixed(3)} ${symbol}`;
  return `${units.toFixed(5)} ${symbol}`;
}
