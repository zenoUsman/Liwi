import { NextRequest, NextResponse } from "next/server";
import { getMarketOverview } from "@/lib/coingecko";
import { guardApiRequest } from "@/lib/api-guard";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const guard = await guardApiRequest(request, { requireSolanaAuth: false });
  if (guard instanceof NextResponse) return guard;

  const forceRefresh = request.nextUrl.searchParams.get("refresh") === "1";
  try {
    const payload = await getMarketOverview(forceRefresh);
    return NextResponse.json(payload);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Unable to load market data" },
      { status: 500 }
    );
  }
}
