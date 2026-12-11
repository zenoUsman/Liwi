import { Connection, LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import { isTxSignatureUsed } from "./db";

export function getSolanaDevnetRpcUrls(): string[] {
  const urls: string[] = [];
  const heliusRaw = process.env.HELIUS_API_KEY?.trim();
  if (heliusRaw && heliusRaw !== "your-helius-api-key") {
    if (heliusRaw.startsWith("http://") || heliusRaw.startsWith("https://")) {
      urls.push(heliusRaw);
    } else {
      urls.push(`https://devnet.helius-rpc.com/?api-key=${encodeURIComponent(heliusRaw)}`);
    }
  }
  const customRpc = process.env.SOLANA_DEVNET_RPC?.trim();
  if (customRpc) {
    urls.push(customRpc);
  }
  urls.push("https://api.devnet.solana.com");
  return urls;
}

export async function getDevnetLatestBlockhash(): Promise<{
  blockhash: string;
  lastValidBlockHeight: number;
  via: string;
}> {
  const urls = getSolanaDevnetRpcUrls();
  let lastError: unknown = null;

  for (const url of urls) {
    try {
      const connection = new Connection(url, "confirmed");
      const res = await connection.getLatestBlockhash("confirmed");
      return {
        blockhash: String(res.blockhash),
        lastValidBlockHeight: Number(res.lastValidBlockHeight),
        via: url.includes("helius") ? "helius-devnet" : "solana-devnet",
      };
    } catch (err) {
      lastError = err;
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error("Unable to fetch Solana Devnet blockhash.");
}

export interface VerifyTxResult {
  verified: boolean;
  lamportsTransferred: number;
  solTransferred: number;
  explorerUrl: string;
  via?: string;
  error?: string;
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchConfirmedParsedTx(sig: string) {
  const urls = getSolanaDevnetRpcUrls();
  for (let attempt = 0; attempt < 8; attempt++) {
    for (const url of urls) {
      try {
        const connection = new Connection(url, "confirmed");
        const parsed = await connection.getParsedTransaction(sig, {
          commitment: "confirmed",
          maxSupportedTransactionVersion: 0,
        });
        if (parsed) {
          return {
            tx: parsed,
            via: url.includes("helius") ? "helius-devnet" : "solana-devnet",
          };
        }
      } catch {
        // try next RPC url
      }
    }
    if (attempt < 7) await sleep(1500);
  }
  return null;
}

/**
 * Verifies that a Solana Devnet transaction invoked our deployed Liwi Anchor Program
 * and succeeded on-chain (used for create_goal_jar, create_split_campaign, withdraw_goal_jar, etc.).
 */
export async function verifyProgramTransaction(params: {
  txSignature: string;
  expectedAccount?: string;
}): Promise<{ verified: boolean; explorerUrl: string; error?: string }> {
  const sig = params.txSignature.trim();
  const explorerUrl = `https://explorer.solana.com/tx/${encodeURIComponent(sig)}?cluster=devnet`;

  if (sig.length < 64 || sig.length > 100) {
    return { verified: false, explorerUrl, error: "Invalid Solana transaction signature." };
  }

  const found = await fetchConfirmedParsedTx(sig);
  if (!found || !found.tx.meta) {
    return {
      verified: false,
      explorerUrl,
      error: "Transaction not yet confirmed on Solana Devnet.",
    };
  }

  if (found.tx.meta.err !== null) {
    return {
      verified: false,
      explorerUrl,
      error: "On-chain program transaction failed on Solana Devnet.",
    };
  }

  const programId = process.env.NEXT_PUBLIC_LIWI_PROGRAM_ID?.trim();
  const accountKeys: string[] = found.tx.transaction.message.accountKeys.map((k) =>
    String(k.pubkey.toBase58())
  );

  if (programId && !programId.startsWith("Liwi111") && !accountKeys.includes(programId)) {
    return {
      verified: false,
      explorerUrl,
      error: "Transaction did not invoke the deployed Liwi smart contract.",
    };
  }

  if (params.expectedAccount && !accountKeys.includes(params.expectedAccount)) {
    return {
      verified: false,
      explorerUrl,
      error: "Transaction does not reference the expected on-chain PDA.",
    };
  }

  return { verified: true, explorerUrl };
}

/**
 * Verifies a Solana Devnet payment (both direct transfers AND CPI inner transfers
 * inside our deployed Liwi Anchor escrow smart contract!).
 */
export async function verifySolanaDevnetPayment(params: {
  txSignature: string;
  expectedRecipient: string;
  minExpectedSol: number;
}): Promise<VerifyTxResult> {
  const sig = params.txSignature.trim();
  const explorerUrl = `https://explorer.solana.com/tx/${encodeURIComponent(sig)}?cluster=devnet`;

  if (sig.length < 64 || sig.length > 100) {
    return {
      verified: false,
      lamportsTransferred: 0,
      solTransferred: 0,
      explorerUrl,
      error: "Invalid Solana transaction signature format.",
    };
  }

  if (isTxSignatureUsed(sig)) {
    return {
      verified: false,
      lamportsTransferred: 0,
      solTransferred: 0,
      explorerUrl,
      error: "This transaction signature has already been verified and credited.",
    };
  }

  let recipientKey: PublicKey;
  try {
    recipientKey = new PublicKey(params.expectedRecipient);
  } catch {
    return {
      verified: false,
      lamportsTransferred: 0,
      solTransferred: 0,
      explorerUrl,
      error: "Invalid recipient Solana address.",
    };
  }

  const found = await fetchConfirmedParsedTx(sig);
  if (!found || !found.tx.meta) {
    return {
      verified: false,
      lamportsTransferred: 0,
      solTransferred: 0,
      explorerUrl,
      error: "Transaction not yet confirmed on Solana Devnet. Wait a moment and retry.",
    };
  }

  const { tx, via: usedVia } = found;
  const meta = tx.meta;
  if (!meta) {
    return {
      verified: false,
      lamportsTransferred: 0,
      solTransferred: 0,
      explorerUrl,
      via: usedVia,
      error: "Transaction metadata missing on Solana Devnet.",
    };
  }
  if (meta.err !== null) {
    return {
      verified: false,
      lamportsTransferred: 0,
      solTransferred: 0,
      explorerUrl,
      via: usedVia,
      error: "Transaction failed on-chain on Solana Devnet.",
    };
  }

  const accountKeys: string[] = tx.transaction.message.accountKeys.map((k) =>
    String(k.pubkey.toBase58())
  );
  const recipientStr = String(recipientKey.toBase58());
  const recipientIdx = accountKeys.indexOf(recipientStr);

  if (recipientIdx === -1) {
    return {
      verified: false,
      lamportsTransferred: 0,
      solTransferred: 0,
      explorerUrl,
      via: usedVia,
      error: "Transaction does not involve the expected escrow PDA or recipient wallet.",
    };
  }

  let transferredLamports = 0;

  // 1. Check top-level SystemProgram transfer instructions
  for (const ix of tx.transaction.message.instructions) {
    if (
      "parsed" in ix &&
      ix.program === "system" &&
      ix.parsed?.type === "transfer" &&
      ix.parsed?.info?.destination === recipientStr
    ) {
      transferredLamports += Number(ix.parsed.info.lamports || 0);
    }
  }

  // 2. Check CPI innerInstructions (for Anchor smart contract deposit_goal_jar & contribute_split!)
  if (transferredLamports === 0 && meta.innerInstructions) {
    for (const inner of meta.innerInstructions) {
      for (const ix of inner.instructions) {
        if (
          "parsed" in ix &&
          ix.program === "system" &&
          ix.parsed?.type === "transfer" &&
          ix.parsed?.info?.destination === recipientStr
        ) {
          transferredLamports += Number(ix.parsed.info.lamports || 0);
        }
      }
    }
  }

  // 3. Fallback to postBalances - preBalances delta
  if (transferredLamports === 0) {
    const pre = Number(meta.preBalances[recipientIdx] ?? 0);
    const post = Number(meta.postBalances[recipientIdx] ?? 0);
    transferredLamports = Math.max(0, post - pre);
  }

  const minLamports = Math.floor(params.minExpectedSol * LAMPORTS_PER_SOL * 0.9);
  if (transferredLamports <= 0 || transferredLamports < minLamports) {
    return {
      verified: false,
      lamportsTransferred: transferredLamports,
      solTransferred: transferredLamports / LAMPORTS_PER_SOL,
      explorerUrl,
      via: usedVia,
      error: `Verified transfer (${(transferredLamports / LAMPORTS_PER_SOL).toFixed(5)} SOL) is less than requested ${params.minExpectedSol.toFixed(5)} SOL.`,
    };
  }

  return {
    verified: true,
    lamportsTransferred: transferredLamports,
    solTransferred: transferredLamports / LAMPORTS_PER_SOL,
    explorerUrl,
    via: usedVia,
  };
}

export async function findConfirmedTxByReference(
  referencePubkey: string
): Promise<{ signature: string; payer?: string } | null> {
  let refKey: PublicKey;
  try {
    refKey = new PublicKey(referencePubkey);
  } catch {
    return null;
  }

  const urls = getSolanaDevnetRpcUrls();
  for (const url of urls) {
    try {
      const connection = new Connection(url, "confirmed");
      const sigs = await connection.getSignaturesForAddress(refKey, { limit: 5 }, "confirmed");
      const valid = sigs.find((s) => s.err === null);
      if (valid?.signature) {
        return { signature: valid.signature };
      }
    } catch {
      // try next RPC url
    }
  }
  return null;
}

export interface OnchainSplitState {
  pda: string;
  totalLamports: number;
  collectedLamports: number;
  remainingLamports: number;
  totalSol: number;
  collectedSol: number;
  remainingSol: number;
  settled: boolean;
  expiresAtUnix: number;
}

/**
 * Decodes the Anchor SplitCampaign account directly from Solana Devnet RPC.
 * Layout: 8 (disc) + 32 (creator) + 32 (payout_wallet) + 4+N (split_seed)
 *       + 8 (total_lamports) + 8 (collected_lamports) + 8 (expires_at) + 1 (settled) + 1 (bump)
 */
export async function getOnchainSplitState(pdaAddress: string): Promise<OnchainSplitState | null> {
  let key: PublicKey;
  try {
    key = new PublicKey(pdaAddress);
  } catch {
    return null;
  }

  const urls = getSolanaDevnetRpcUrls();
  for (const url of urls) {
    try {
      const connection = new Connection(url, "confirmed");
      const info = await connection.getAccountInfo(key, "confirmed");
      if (!info?.data || info.data.length < 100) continue;
      const buf = Buffer.from(info.data);
      let offset = 8 + 32 + 32;
      const seedLen = buf.readUInt32LE(offset);
      offset += 4 + seedLen;
      const totalLamports = Number(buf.readBigUInt64LE(offset));
      offset += 8;
      const collectedLamports = Number(buf.readBigUInt64LE(offset));
      offset += 8;
      const expiresAtUnix = Number(buf.readBigInt64LE(offset));
      offset += 8;
      const settled = buf[offset] === 1;
      const remainingLamports = settled ? 0 : Math.max(0, totalLamports - collectedLamports);

      return {
        pda: pdaAddress,
        totalLamports,
        collectedLamports,
        remainingLamports,
        totalSol: totalLamports / LAMPORTS_PER_SOL,
        collectedSol: collectedLamports / LAMPORTS_PER_SOL,
        remainingSol: remainingLamports / LAMPORTS_PER_SOL,
        settled,
        expiresAtUnix,
      };
    } catch {
      // try next RPC url
    }
  }
  return null;
}

export interface OnchainGoalJarState {
  pda: string;
  owner: string;
  targetLamports: number;
  collectedLamports: number;
  remainingLamports: number;
  targetSol: number;
  collectedSol: number;
  remainingSol: number;
  expiresAtUnix: number;
  completed: boolean;
  withdrawn: boolean;
  isExpired: boolean;
  canWithdraw: boolean;
}

/**
 * Decodes the Anchor GoalJarVault account directly from Solana Devnet RPC.
 * Layout: 8 (disc) + 32 (owner) + 4+N (jar_seed) + 8 (target_lamports)
 *       + 8 (collected_lamports) + 8 (expires_at) + 1 (completed) + 1 (withdrawn) + 1 (bump)
 */
export async function getOnchainGoalJarState(
  pdaAddress: string
): Promise<OnchainGoalJarState | null> {
  let key: PublicKey;
  try {
    key = new PublicKey(pdaAddress);
  } catch {
    return null;
  }

  const urls = getSolanaDevnetRpcUrls();
  for (const url of urls) {
    try {
      const connection = new Connection(url, "confirmed");
      const info = await connection.getAccountInfo(key, "confirmed");
      if (!info?.data || info.data.length < 70) continue;
      const buf = Buffer.from(info.data);
      const owner = new PublicKey(buf.subarray(8, 40)).toBase58();
      let offset = 40;
      const seedLen = buf.readUInt32LE(offset);
      offset += 4 + seedLen;
      const targetLamports = Number(buf.readBigUInt64LE(offset));
      offset += 8;
      const collectedLamports = Number(buf.readBigUInt64LE(offset));
      offset += 8;
      const expiresAtUnix = Number(buf.readBigInt64LE(offset));
      offset += 8;
      const completed = buf[offset] === 1;
      const withdrawn = buf[offset + 1] === 1;
      const isExpired = Math.floor(Date.now() / 1000) > expiresAtUnix;
      const reached95Pct = collectedLamports * 100 >= targetLamports * 95;
      const remainingLamports = withdrawn ? 0 : Math.max(0, targetLamports - collectedLamports);

      return {
        pda: pdaAddress,
        owner,
        targetLamports,
        collectedLamports,
        remainingLamports,
        targetSol: targetLamports / LAMPORTS_PER_SOL,
        collectedSol: collectedLamports / LAMPORTS_PER_SOL,
        remainingSol: remainingLamports / LAMPORTS_PER_SOL,
        expiresAtUnix,
        completed,
        withdrawn,
        isExpired,
        canWithdraw: !withdrawn && collectedLamports > 0 && (completed || reached95Pct || isExpired),
      };
    } catch {
      // try next RPC url
    }
  }
  return null;
}
