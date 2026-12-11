import { PublicKey, SystemProgram, TransactionInstruction } from "@solana/web3.js";

/**
 * Deployed Liwi Escrow Anchor Program ID on Solana Devnet.
 */
export function getLiwiProgramId(): PublicKey | null {
  const raw = process.env.NEXT_PUBLIC_LIWI_PROGRAM_ID?.trim();
  if (!raw || raw.startsWith("Liwi111")) return null;
  try {
    return new PublicKey(raw);
  } catch {
    return null;
  }
}

async function anchorDiscriminator(name: string): Promise<Uint8Array> {
  const data = new TextEncoder().encode(`global:${name}`);
  const hash = await crypto.subtle.digest("SHA-256", data);
  return new Uint8Array(hash).slice(0, 8);
}

function encodeBorshString(str: string): Uint8Array {
  const bytes = new TextEncoder().encode(str);
  const out = new Uint8Array(4 + bytes.length);
  new DataView(out.buffer).setUint32(0, bytes.length, true);
  out.set(bytes, 4);
  return out;
}

function encodeU64(val: bigint): Uint8Array {
  const out = new Uint8Array(8);
  new DataView(out.buffer).setBigUint64(0, val, true);
  return out;
}

function encodeI64(val: bigint): Uint8Array {
  const out = new Uint8Array(8);
  new DataView(out.buffer).setBigInt64(0, val, true);
  return out;
}

function concatBytes(parts: Uint8Array[]): Buffer {
  const total = parts.reduce((acc, p) => acc + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return Buffer.from(out);
}

export async function deriveGoalJarPda(
  owner: PublicKey,
  jarSeed: string
): Promise<[PublicKey, number] | null> {
  const programId = getLiwiProgramId();
  if (!programId) return null;
  const enc = new TextEncoder();
  return PublicKey.findProgramAddress(
    [enc.encode("goal_jar"), owner.toBytes(), enc.encode(jarSeed.slice(0, 32))],
    programId
  );
}

export async function deriveSplitCampaignPda(
  creator: PublicKey,
  splitSeed: string
): Promise<[PublicKey, number] | null> {
  const programId = getLiwiProgramId();
  if (!programId) return null;
  const enc = new TextEncoder();
  return PublicKey.findProgramAddress(
    [enc.encode("split_campaign"), creator.toBytes(), enc.encode(splitSeed.slice(0, 32))],
    programId
  );
}

export async function deriveSplitContributionPda(
  campaignPda: PublicKey,
  contributor: PublicKey,
  contribSeed: string
): Promise<[PublicKey, number] | null> {
  const programId = getLiwiProgramId();
  if (!programId) return null;
  const enc = new TextEncoder();
  return PublicKey.findProgramAddress(
    [
      enc.encode("split_contrib"),
      campaignPda.toBytes(),
      contributor.toBytes(),
      enc.encode(contribSeed.slice(0, 32)),
    ],
    programId
  );
}

/**
 * Anchor instruction: create_goal_jar(jar_seed, target_lamports, expires_at)
 */
export async function buildCreateGoalJarIx(params: {
  owner: PublicKey;
  jarSeed: string;
  targetLamports: bigint;
  expiresAtUnix: bigint;
}): Promise<{ ix: TransactionInstruction; goalJarPda: PublicKey } | null> {
  const programId = getLiwiProgramId();
  const derived = await deriveGoalJarPda(params.owner, params.jarSeed);
  if (!programId || !derived) return null;
  const [goalJarPda] = derived;

  const disc = await anchorDiscriminator("create_goal_jar");
  const data = concatBytes([
    disc,
    encodeBorshString(params.jarSeed.slice(0, 32)),
    encodeU64(params.targetLamports),
    encodeI64(params.expiresAtUnix),
  ]);

  const ix = new TransactionInstruction({
    programId,
    keys: [
      { pubkey: goalJarPda, isSigner: false, isWritable: true },
      { pubkey: params.owner, isSigner: true, isWritable: true },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data,
  });

  return { ix, goalJarPda };
}

/**
 * Anchor instruction: deposit_goal_jar(amount_lamports)
 */
export async function buildDepositGoalJarIx(params: {
  goalJarPda: PublicKey;
  depositor: PublicKey;
  amountLamports: bigint;
  referencePubkey?: PublicKey;
}): Promise<TransactionInstruction | null> {
  const programId = getLiwiProgramId();
  if (!programId) return null;

  const disc = await anchorDiscriminator("deposit_goal_jar");
  const data = concatBytes([disc, encodeU64(params.amountLamports)]);

  const keys = [
    { pubkey: params.goalJarPda, isSigner: false, isWritable: true },
    { pubkey: params.depositor, isSigner: true, isWritable: true },
    { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
  ];
  if (params.referencePubkey) {
    keys.push({ pubkey: params.referencePubkey, isSigner: false, isWritable: false });
  }

  return new TransactionInstruction({ programId, keys, data });
}

/**
 * Anchor instruction: withdraw_goal_jar()
 */
export async function buildWithdrawGoalJarIx(params: {
  goalJarPda: PublicKey;
  owner: PublicKey;
}): Promise<TransactionInstruction | null> {
  const programId = getLiwiProgramId();
  if (!programId) return null;

  const disc = await anchorDiscriminator("withdraw_goal_jar");
  return new TransactionInstruction({
    programId,
    keys: [
      { pubkey: params.goalJarPda, isSigner: false, isWritable: true },
      { pubkey: params.owner, isSigner: true, isWritable: true },
    ],
    data: Buffer.from(disc),
  });
}

/**
 * Anchor instruction: create_split_campaign(split_seed, total_lamports, payout_wallet, expires_at)
 */
export async function buildCreateSplitCampaignIx(params: {
  creator: PublicKey;
  payoutWallet: PublicKey;
  splitSeed: string;
  totalLamports: bigint;
  expiresAtUnix: bigint;
}): Promise<{ ix: TransactionInstruction; campaignPda: PublicKey } | null> {
  const programId = getLiwiProgramId();
  const derived = await deriveSplitCampaignPda(params.creator, params.splitSeed);
  if (!programId || !derived) return null;
  const [campaignPda] = derived;

  const disc = await anchorDiscriminator("create_split_campaign");
  const data = concatBytes([
    disc,
    encodeBorshString(params.splitSeed.slice(0, 32)),
    encodeU64(params.totalLamports),
    params.payoutWallet.toBytes(),
    encodeI64(params.expiresAtUnix),
  ]);

  const ix = new TransactionInstruction({
    programId,
    keys: [
      { pubkey: campaignPda, isSigner: false, isWritable: true },
      { pubkey: params.creator, isSigner: true, isWritable: true },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data,
  });

  return { ix, campaignPda };
}

/**
 * Anchor instruction: contribute_split(contrib_seed, amount_lamports)
 */
export async function buildContributeSplitIx(params: {
  campaignPda: PublicKey;
  payoutWallet: PublicKey;
  contributor: PublicKey;
  contribSeed: string;
  amountLamports: bigint;
  referencePubkey?: PublicKey;
}): Promise<{ ix: TransactionInstruction; contributionPda: PublicKey } | null> {
  const programId = getLiwiProgramId();
  const derived = await deriveSplitContributionPda(
    params.campaignPda,
    params.contributor,
    params.contribSeed
  );
  if (!programId || !derived) return null;
  const [contributionPda] = derived;

  const disc = await anchorDiscriminator("contribute_split");
  const data = concatBytes([
    disc,
    encodeBorshString(params.contribSeed.slice(0, 32)),
    encodeU64(params.amountLamports),
  ]);

  const keys = [
    { pubkey: params.campaignPda, isSigner: false, isWritable: true },
    { pubkey: contributionPda, isSigner: false, isWritable: true },
    { pubkey: params.payoutWallet, isSigner: false, isWritable: true },
    { pubkey: params.contributor, isSigner: true, isWritable: true },
    { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
  ];
  if (params.referencePubkey) {
    keys.push({ pubkey: params.referencePubkey, isSigner: false, isWritable: false });
  }

  return {
    ix: new TransactionInstruction({ programId, keys, data }),
    contributionPda,
  };
}

/**
 * Anchor instruction: withdraw_split_payout()
 * Dedicated creator withdrawal (creates NO extra PDA) once >= 95% of target lamports is collected.
 */
export async function buildWithdrawSplitPayoutIx(params: {
  campaignPda: PublicKey;
  payoutWallet: PublicKey;
  creator: PublicKey;
}): Promise<TransactionInstruction | null> {
  const programId = getLiwiProgramId();
  if (!programId) return null;

  const disc = await anchorDiscriminator("withdraw_split_payout");

  return new TransactionInstruction({
    programId,
    keys: [
      { pubkey: params.campaignPda, isSigner: false, isWritable: true },
      { pubkey: params.payoutWallet, isSigner: false, isWritable: true },
      { pubkey: params.creator, isSigner: true, isWritable: true },
    ],
    data: Buffer.from(disc),
  });
}
