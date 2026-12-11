import { CURRENCIES } from "./currencies";
import { AssetCategory, FiatCode, MarketAsset, MarketPayload, SolanaPool } from "./types";

const TRACKED_COINS: Array<{ id: string; category: AssetCategory }> = [
  { id: "solana", category: "major" },
  { id: "bitcoin", category: "major" },
  { id: "pax-gold", category: "gold" },
  { id: "usd-coin", category: "stable" },
  { id: "jupiter-exchange-solana", category: "solana" },
  { id: "jito-governance-token", category: "solana" },
  { id: "pyth-network", category: "solana" },
  { id: "helium", category: "solana" },
  { id: "render-token", category: "solana" },
  { id: "bonk", category: "solana" },
];

const CACHE_TTL_MS = 60_000; // 60s server cache to prevent 429s
let cachedPayload: { data: MarketPayload; expiresAt: number } | null = null;

function computeValueZone(change30d: number): {
  discountVs30dPct: number;
  valueZone: "on-sale" | "fair" | "heated";
} {
  // Approximate current price vs 30d midpoint:
  // If 30d change is -10%, price is ~5% below 30d midpoint ("on-sale")
  const discountVs30dPct = Number((change30d * 0.55).toFixed(2));
  if (discountVs30dPct <= -3) return { discountVs30dPct, valueZone: "on-sale" };
  if (discountVs30dPct >= 7) return { discountVs30dPct, valueZone: "heated" };
  return { discountVs30dPct, valueZone: "fair" };
}

async function fetchWithTimeout(url: string, headers: Record<string, string>, timeoutMs = 8000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { headers, signal: controller.signal, cache: "no-store" });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Normal fallback chain for CoinGecko v3:
 * 1. Demo API (api.coingecko.com/api/v3) with x-cg-demo-api-key
 * 2. Pro API (pro-api.coingecko.com/api/v3) with x-cg-pro-api-key (if key is Pro)
 * 3. Public keyless CoinGecko v3
 */
async function fetchCoinGeckoJson<T>(pathAndQuery: string): Promise<{ data: T; via: string } | null> {
  const apiKey = process.env.COINGECKO_API?.trim();

  const attempts: Array<{ url: string; headers: Record<string, string>; via: string }> = [];

  if (apiKey) {
    attempts.push({
      url: `https://api.coingecko.com/api/v3${pathAndQuery}`,
      headers: { Accept: "application/json", "x-cg-demo-api-key": apiKey },
      via: "coingecko-demo",
    });
    attempts.push({
      url: `https://pro-api.coingecko.com/api/v3${pathAndQuery}`,
      headers: { Accept: "application/json", "x-cg-pro-api-key": apiKey },
      via: "coingecko-pro",
    });
  }

  attempts.push({
    url: `https://api.coingecko.com/api/v3${pathAndQuery}`,
    headers: { Accept: "application/json" },
    via: "coingecko-public",
  });

  for (const attempt of attempts) {
    try {
      const res = await fetchWithTimeout(attempt.url, attempt.headers);
      if (res.ok) {
        const json = (await res.json()) as T;
        return { data: json, via: attempt.via };
      }
    } catch {
      // fall through to next tier
    }
  }
  return null;
}

/**
 * GeckoTerminal v2 Onchain API for Solana DEX pools (with Pro onchain fallback)
 */
async function fetchGeckoTerminalV2<T>(pathAndQuery: string): Promise<T | null> {
  const apiKey = process.env.COINGECKO_API?.trim();
  const attempts: Array<{ url: string; headers: Record<string, string> }> = [
    {
      url: `https://api.geckoterminal.com/api/v2${pathAndQuery}`,
      headers: { Accept: "application/json;version=20230203" },
    },
  ];

  if (apiKey) {
    attempts.push({
      url: `https://pro-api.coingecko.com/api/v3/onchain${pathAndQuery}`,
      headers: { Accept: "application/json", "x-cg-pro-api-key": apiKey },
    });
  }

  for (const attempt of attempts) {
    try {
      const res = await fetchWithTimeout(attempt.url, attempt.headers);
      if (res.ok) {
        return (await res.json()) as T;
      }
    } catch {
      // continue
    }
  }
  return null;
}

interface RawCoinMarket {
  id: string;
  symbol: string;
  name: string;
  image?: string;
  current_price?: number;
  price_change_percentage_24h?: number;
  price_change_percentage_7d_in_currency?: number;
  price_change_percentage_30d_in_currency?: number;
  high_24h?: number;
  low_24h?: number;
  market_cap?: number;
  total_volume?: number;
  sparkline_in_7d?: { price?: number[] };
}

interface RawGeckoPool {
  id: string;
  attributes: {
    address: string;
    name: string;
    base_token_price_usd?: string;
    price_change_percentage?: { h24?: string };
    volume_usd?: { h24?: string };
    reserve_in_usd?: string;
    transactions?: { h24?: { buys?: number; sells?: number } };
  };
  relationships?: {
    dex?: { data?: { id?: string } };
  };
}

function parseSolanaPools(rawPools: RawGeckoPool[]): SolanaPool[] {
  return rawPools
    .slice(0, 12)
    .map((p) => {
      const attr = p.attributes;
      const parts = (attr.name || "TOKEN / SOL").split("/").map((s) => s.trim());
      const buys = attr.transactions?.h24?.buys ?? 0;
      const sells = attr.transactions?.h24?.sells ?? 0;
      const totalTx = buys + sells;
      const buyRatioPct = totalTx > 0 ? Math.round((buys / totalTx) * 100) : 50;
      const liquidityUsd = Number(attr.reserve_in_usd || 0);
      const volume24hUsd = Number(attr.volume_usd?.h24 || 0);

      // Simple health score: rewards real liquidity, balanced tx count, reasonable vol/liq ratio
      const liqScore = Math.min(45, (Math.log10(Math.max(liquidityUsd, 100)) / 7) * 45);
      const txScore = Math.min(30, (Math.log10(Math.max(totalTx, 10)) / 4) * 30);
      const balanceScore = Math.max(0, 25 - Math.abs(buyRatioPct - 55) * 0.5);
      const healthScore = Math.round(Math.min(100, Math.max(10, liqScore + txScore + balanceScore)));

      return {
        id: p.id,
        address: attr.address,
        name: attr.name,
        baseSymbol: parts[0] || "TOKEN",
        quoteSymbol: parts[1] || "SOL",
        dex: p.relationships?.dex?.data?.id?.replace(/-/g, " ") || "Solana DEX",
        priceUsd: Number(attr.base_token_price_usd || 0),
        change24h: Number(attr.price_change_percentage?.h24 || 0),
        volume24hUsd,
        liquidityUsd,
        buys24h: buys,
        sells24h: sells,
        buyRatioPct,
        healthScore,
        source: "geckoterminal-v2" as const,
      };
    })
    .filter((p) => p.priceUsd > 0 && p.liquidityUsd > 5_000)
    .slice(0, 8);
}

async function fetchFxRates(): Promise<Record<FiatCode, number>> {
  const fallback: Record<FiatCode, number> = {
    usd: CURRENCIES.usd.fallbackRateFromUsd,
    pkr: CURRENCIES.pkr.fallbackRateFromUsd,
    eur: CURRENCIES.eur.fallbackRateFromUsd,
    gbp: CURRENCIES.gbp.fallbackRateFromUsd,
    inr: CURRENCIES.inr.fallbackRateFromUsd,
    aed: CURRENCIES.aed.fallbackRateFromUsd,
  };

  // CoinGecko simple price for USDC across target fiats gives live FX rates in 1 call!
  const res = await fetchCoinGeckoJson<{ "usd-coin"?: Record<string, number> }>(
    "/simple/price?ids=usd-coin&vs_currencies=usd,pkr,eur,gbp,inr,aed"
  );
  const usdc = res?.data?.["usd-coin"];
  if (!usdc) return fallback;

  return {
    usd: 1,
    pkr: usdc.pkr || fallback.pkr,
    eur: usdc.eur || fallback.eur,
    gbp: usdc.gbp || fallback.gbp,
    inr: usdc.inr || fallback.inr,
    aed: usdc.aed || fallback.aed,
  };
}

function getFallbackAssets(): MarketAsset[] {
  const makeSpark = (base: number, drift: number) =>
    Array.from({ length: 14 }, (_, i) => Number((base * (1 + drift * (i / 13) + Math.sin(i) * 0.015)).toFixed(4)));

  const seed: Array<Omit<MarketAsset, "discountVs30dPct" | "valueZone" | "source">> = [
    { id: "solana", symbol: "SOL", name: "Solana", category: "major", priceUsd: 186.4, change24h: 2.8, change7d: -4.2, change30d: -8.6, marketCapUsd: 88_000_000_000, volume24hUsd: 4_100_000_000, sparkline7d: makeSpark(194, -0.04) },
    { id: "bitcoin", symbol: "BTC", name: "Bitcoin", category: "major", priceUsd: 96420, change24h: 1.4, change7d: 3.1, change30d: 9.4, marketCapUsd: 1_900_000_000_000, volume24hUsd: 38_000_000_000, sparkline7d: makeSpark(93500, 0.03) },
    { id: "pax-gold", symbol: "PAXG", name: "PAX Gold", category: "gold", priceUsd: 2685, change24h: 0.4, change7d: 1.2, change30d: 3.8, marketCapUsd: 530_000_000, volume24hUsd: 42_000_000, sparkline7d: makeSpark(2650, 0.013) },
    { id: "usd-coin", symbol: "USDC", name: "USD Coin", category: "stable", priceUsd: 1.0, change24h: 0.0, change7d: 0.0, change30d: 0.0, marketCapUsd: 41_000_000_000, volume24hUsd: 7_200_000_000, sparkline7d: makeSpark(1, 0) },
    { id: "jupiter-exchange-solana", symbol: "JUP", name: "Jupiter", category: "solana", priceUsd: 0.94, change24h: 3.6, change7d: -6.1, change30d: -11.4, marketCapUsd: 1_270_000_000, volume24hUsd: 195_000_000, sparkline7d: makeSpark(1.0, -0.06) },
    { id: "jito-governance-token", symbol: "JTO", name: "Jito", category: "solana", priceUsd: 3.18, change24h: 1.9, change7d: -2.4, change30d: -6.2, marketCapUsd: 890_000_000, volume24hUsd: 84_000_000, sparkline7d: makeSpark(3.26, -0.024) },
    { id: "pyth-network", symbol: "PYTH", name: "Pyth Network", category: "solana", priceUsd: 0.41, change24h: -0.9, change7d: -5.3, change30d: -9.8, marketCapUsd: 1_480_000_000, volume24hUsd: 92_000_000, sparkline7d: makeSpark(0.43, -0.05) },
    { id: "helium", symbol: "HNT", name: "Helium", category: "solana", priceUsd: 6.45, change24h: 2.1, change7d: 4.5, change30d: 6.1, marketCapUsd: 1_120_000_000, volume24hUsd: 31_000_000, sparkline7d: makeSpark(6.17, 0.045) },
  ];

  return seed.map((item) => ({
    ...item,
    ...computeValueZone(item.change30d),
    source: "fallback" as const,
  }));
}

function getFallbackPools(): SolanaPool[] {
  return [
    { id: "sol-usdc-raydium", address: "58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2", name: "SOL / USDC", baseSymbol: "SOL", quoteSymbol: "USDC", dex: "raydium", priceUsd: 186.4, change24h: 2.8, volume24hUsd: 142_000_000, liquidityUsd: 68_500_000, buys24h: 18420, sells24h: 15910, buyRatioPct: 54, healthScore: 95, source: "fallback" },
    { id: "jup-sol-meteora", address: "C1MgLjobCdHA69f2f7K6p2q5kM6e4W8z3u8b4L7m2Q1x", name: "JUP / SOL", baseSymbol: "JUP", quoteSymbol: "SOL", dex: "meteora", priceUsd: 0.94, change24h: 3.6, volume24hUsd: 18_400_000, liquidityUsd: 9_200_000, buys24h: 6210, sells24h: 4980, buyRatioPct: 55, healthScore: 88, source: "fallback" },
    { id: "bonk-sol-orca", address: "8QaXeHBrShJTdtN1rWHbp3p2s8K2f9M1x4v7B2n6P3qL", name: "BONK / SOL", baseSymbol: "BONK", quoteSymbol: "SOL", dex: "orca", priceUsd: 0.000034, change24h: 5.2, volume24hUsd: 24_900_000, liquidityUsd: 7_800_000, buys24h: 9410, sells24h: 7820, buyRatioPct: 55, healthScore: 84, source: "fallback" },
    { id: "jito-sol-orca", address: "7qbRF6YsyGuLUVs6Y1q64bdVrfe4ZcUUz1JRdoVNUJnm", name: "JTO / SOL", baseSymbol: "JTO", quoteSymbol: "SOL", dex: "orca", priceUsd: 3.18, change24h: 1.9, volume24hUsd: 9_600_000, liquidityUsd: 5_400_000, buys24h: 3120, sells24h: 2890, buyRatioPct: 52, healthScore: 82, source: "fallback" },
  ];
}

export async function getMarketOverview(forceRefresh = false): Promise<MarketPayload> {
  const now = Date.now();
  if (!forceRefresh && cachedPayload && cachedPayload.expiresAt > now) {
    return { ...cachedPayload.data, source: "cached" };
  }

  const ids = TRACKED_COINS.map((c) => c.id).join(",");
  const categoryMap = new Map(TRACKED_COINS.map((c) => [c.id, c.category]));

  const [marketsRes, poolsRes, fxRates] = await Promise.all([
    fetchCoinGeckoJson<RawCoinMarket[]>(
      `/coins/markets?vs_currency=usd&ids=${ids}&order=market_cap_desc&per_page=20&page=1&sparkline=true&price_change_percentage=24h,7d,30d`
    ),
    fetchGeckoTerminalV2<{ data?: RawGeckoPool[] }>("/networks/solana/trending_pools?page=1"),
    fetchFxRates(),
  ]);

  const liveAssets: MarketAsset[] = marketsRes?.data?.length
    ? marketsRes.data.map((m) => {
        const c30 = m.price_change_percentage_30d_in_currency ?? (m.price_change_percentage_7d_in_currency ?? 0) * 1.6;
        const { discountVs30dPct, valueZone } = computeValueZone(c30);
        const rawSpark = m.sparkline_in_7d?.price ?? [];
        // Downsample 168 hourly points to ~24 clean points for fast charts
        const step = Math.max(1, Math.floor(rawSpark.length / 24));
        const sparkline7d = rawSpark.filter((_, idx) => idx % step === 0);

        return {
          id: m.id,
          symbol: m.symbol.toUpperCase(),
          name: m.name,
          image: m.image,
          category: categoryMap.get(m.id) ?? "solana",
          priceUsd: m.current_price ?? 0,
          change24h: Number((m.price_change_percentage_24h ?? 0).toFixed(2)),
          change7d: Number((m.price_change_percentage_7d_in_currency ?? 0).toFixed(2)),
          change30d: Number(c30.toFixed(2)),
          high24h: m.high_24h,
          low24h: m.low_24h,
          marketCapUsd: m.market_cap ?? 0,
          volume24hUsd: m.total_volume ?? 0,
          sparkline7d,
          discountVs30dPct,
          valueZone,
          source: "coingecko-v3",
        };
      })
    : [];

  const livePools = poolsRes?.data?.length ? parseSolanaPools(poolsRes.data) : [];

  const hasLive = liveAssets.length > 0 || livePools.length > 0;
  const payload: MarketPayload = {
    updatedAt: new Date().toISOString(),
    source: hasLive ? "live" : cachedPayload ? "cached" : "fallback",
    fxRates,
    assets: liveAssets.length > 0 ? liveAssets : cachedPayload?.data.assets ?? getFallbackAssets(),
    solanaPools: livePools.length > 0 ? livePools : cachedPayload?.data.solanaPools ?? getFallbackPools(),
    note: !hasLive ? "Showing fallback snapshot while CoinGecko rate-limits recover." : undefined,
  };

  if (hasLive) {
    cachedPayload = { data: payload, expiresAt: now + CACHE_TTL_MS };
  }

  return payload;
}

export async function searchSolanaPools(query: string): Promise<SolanaPool[]> {
  const q = query.trim();
  if (!q) return [];
  const res = await fetchGeckoTerminalV2<{ data?: RawGeckoPool[] }>(
    `/search/pools?query=${encodeURIComponent(q)}&network=solana&page=1`
  );
  if (!res?.data?.length) return [];
  return parseSolanaPools(res.data);
}

export async function searchUnifiedAssets(query: string): Promise<MarketAsset[]> {
  const q = query.trim();
  if (q.length < 2) return [];

  const [cgSearch, solPools] = await Promise.all([
    fetchCoinGeckoJson<{ coins?: Array<{ id: string; symbol: string; name: string; thumb?: string }> }>(
      `/search?query=${encodeURIComponent(q)}`
    ),
    searchSolanaPools(q),
  ]);

  const results: MarketAsset[] = [];

  // Fetch live market data for top 5 CoinGecko coin matches
  const topIds = (cgSearch?.data?.coins || []).slice(0, 5).map((c) => c.id);
  if (topIds.length > 0) {
    const marketsRes = await fetchCoinGeckoJson<RawCoinMarket[]>(
      `/coins/markets?vs_currency=usd&ids=${encodeURIComponent(topIds.join(","))}&sparkline=true&price_change_percentage=24h,7d,30d`
    );
    if (marketsRes?.data?.length) {
      for (const m of marketsRes.data) {
        const c30 =
          m.price_change_percentage_30d_in_currency ??
          (m.price_change_percentage_7d_in_currency ?? 0) * 1.5;
        const { discountVs30dPct, valueZone } = computeValueZone(c30);
        const rawSpark = m.sparkline_in_7d?.price ?? [];
        const step = Math.max(1, Math.floor(rawSpark.length / 20));
        results.push({
          id: m.id,
          symbol: m.symbol.toUpperCase(),
          name: m.name,
          image: m.image,
          category: "long-tail",
          priceUsd: m.current_price ?? 0,
          change24h: Number((m.price_change_percentage_24h ?? 0).toFixed(2)),
          change7d: Number((m.price_change_percentage_7d_in_currency ?? 0).toFixed(2)),
          change30d: Number(c30.toFixed(2)),
          marketCapUsd: m.market_cap ?? 0,
          volume24hUsd: m.total_volume ?? 0,
          sparkline7d: rawSpark.filter((_, idx) => idx % step === 0),
          discountVs30dPct,
          valueZone,
          source: "coingecko-v3",
        });
      }
    }
  }

  // Append GeckoTerminal v2 Solana long-tail pools
  for (const pool of solPools.slice(0, 5)) {
    const { discountVs30dPct, valueZone } = computeValueZone(pool.change24h * 2.5);
    results.push({
      id: `gt-${pool.address}`,
      symbol: pool.baseSymbol.toUpperCase(),
      name: `${pool.name} (${pool.dex})`,
      category: "long-tail",
      priceUsd: pool.priceUsd,
      change24h: Number(pool.change24h.toFixed(2)),
      change7d: Number((pool.change24h * 1.4).toFixed(2)),
      change30d: Number((pool.change24h * 2.5).toFixed(2)),
      marketCapUsd: pool.liquidityUsd,
      volume24hUsd: pool.volume24hUsd,
      sparkline7d: [pool.priceUsd * 0.98, pool.priceUsd * 1.01, pool.priceUsd],
      discountVs30dPct,
      valueZone,
      source: "geckoterminal-v2",
    });
  }

  return results.filter((r) => r.priceUsd > 0);
}
