import { NextRequest, NextResponse } from "next/server";
import { guardApiRequest } from "@/lib/api-guard";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const guard = await guardApiRequest(request, { requireSolanaAuth: false });
  if (guard instanceof NextResponse) return guard;

  return NextResponse.json({ ok: true });
}
