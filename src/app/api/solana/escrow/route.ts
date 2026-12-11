import { NextRequest, NextResponse } from "next/server";
import { guardApiRequest } from "@/lib/api-guard";
import { solanaAddressSchema } from "@/lib/schemas";
import { getOnchainGoalJarState, getOnchainSplitState } from "@/lib/solana-verify";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const guard = await guardApiRequest(request, { requireSolanaAuth: false });
  if (guard instanceof NextResponse) return guard;

  const pda = request.nextUrl.searchParams.get("pda") || "";
  const kind = request.nextUrl.searchParams.get("type") || "split";
  const parsed = solanaAddressSchema.safeParse(pda);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid escrow PDA address." }, { status: 400 });
  }

  if (kind === "jar") {
    const state = await getOnchainGoalJarState(parsed.data);
    if (!state) {
      return NextResponse.json(
        { error: "GoalJar escrow account not found on Solana Devnet." },
        { status: 404 }
      );
    }
    return NextResponse.json({ state });
  }

  const state = await getOnchainSplitState(parsed.data);
  if (!state) {
    return NextResponse.json(
      { error: "SplitPay escrow account not found on Solana Devnet." },
      { status: 404 }
    );
  }

  return NextResponse.json({ state });
}
