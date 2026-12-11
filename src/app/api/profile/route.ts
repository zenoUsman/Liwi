import { NextRequest, NextResponse } from "next/server";
import { guardApiRequest } from "@/lib/api-guard";
import { getOrCreateUserProfile, updateUsername } from "@/lib/db";
import { updateUsernameSchema } from "@/lib/schemas";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const guard = await guardApiRequest(request, { requireSolanaAuth: true });
  if (guard instanceof NextResponse) return guard;

  const profile = getOrCreateUserProfile(guard.userId);
  return NextResponse.json({ profile });
}

export async function PATCH(request: NextRequest) {
  const guard = await guardApiRequest(request, { requireSolanaAuth: true });
  if (guard instanceof NextResponse) return guard;

  try {
    const raw = await request.json();
    const parsed = updateUsernameSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid username." },
        { status: 400 }
      );
    }
    const profile = updateUsername(guard.userId, parsed.data.username);
    return NextResponse.json({ profile });
  } catch {
    return NextResponse.json({ error: "Unable to update username." }, { status: 400 });
  }
}
