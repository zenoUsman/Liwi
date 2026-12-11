import { NextRequest, NextResponse } from "next/server";
import { guardApiRequest } from "@/lib/api-guard";
import { listCustomAssets, saveCustomAsset } from "@/lib/db";
import { marketAssetSchema } from "@/lib/schemas";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const guard = await guardApiRequest(request, { requireSolanaAuth: true });
  if (guard instanceof NextResponse) return guard;

  return NextResponse.json({ assets: listCustomAssets(guard.userId) });
}

export async function POST(request: NextRequest) {
  const guard = await guardApiRequest(request, { requireSolanaAuth: true });
  if (guard instanceof NextResponse) return guard;

  try {
    const raw = await request.json();
    const parsed = marketAssetSchema.safeParse(raw?.asset);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Valid asset payload is required." },
        { status: 400 }
      );
    }
    const saved = saveCustomAsset(guard.userId, parsed.data);
    return NextResponse.json({ asset: saved }, { status: 201 });
  } catch {
    return NextResponse.json({ error: "Unable to save custom asset." }, { status: 400 });
  }
}
