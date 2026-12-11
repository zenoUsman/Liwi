import { NextRequest, NextResponse } from "next/server";
import { searchUnifiedAssets } from "@/lib/coingecko";
import { guardApiRequest } from "@/lib/api-guard";
import { searchAssetsSchema } from "@/lib/schemas";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const guard = await guardApiRequest(request, { requireSolanaAuth: false });
  if (guard instanceof NextResponse) return guard;

  const parsed = searchAssetsSchema.safeParse({
    query: request.nextUrl.searchParams.get("q") || "",
  });
  if (!parsed.success) {
    return NextResponse.json({ assets: [] });
  }

  try {
    const assets = await searchUnifiedAssets(parsed.data.query);
    return NextResponse.json({ assets });
  } catch {
    return NextResponse.json({ assets: [] });
  }
}
