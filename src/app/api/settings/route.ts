import { NextRequest, NextResponse } from "next/server";
import { guardApiRequest } from "@/lib/api-guard";
import { getUserSettings, upsertUserSettings } from "@/lib/db";
import { updateSettingsSchema } from "@/lib/schemas";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const guard = await guardApiRequest(request, { requireSolanaAuth: true });
  if (guard instanceof NextResponse) return guard;

  return NextResponse.json(getUserSettings(guard.userId));
}

export async function PUT(request: NextRequest) {
  const guard = await guardApiRequest(request, { requireSolanaAuth: true });
  if (guard instanceof NextResponse) return guard;

  try {
    const raw = await request.json();
    const parsed = updateSettingsSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid settings payload." },
        { status: 400 }
      );
    }

    const saved = upsertUserSettings(
      guard.userId,
      parsed.data.currency,
      parsed.data.monthlySavingsUsd
    );
    return NextResponse.json(saved);
  } catch {
    return NextResponse.json({ error: "Invalid settings payload." }, { status: 400 });
  }
}
