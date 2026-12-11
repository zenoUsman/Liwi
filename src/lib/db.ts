import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  FiatCode,
  GoalJar,
  MarketAsset,
  PaydayCard,
  PaymentSessionRecord,
  SplitContributionRecord,
  SplitExpense,
  UserProfile,
} from "./types";

function resolveDbPath(): { dataDir: string; dbPath: string } {
  const customDir = process.env.LIWI_DB_DIR?.trim();
  if (customDir) {
    return { dataDir: customDir, dbPath: path.join(customDir, "liwi.db") };
  }
  if (process.env.VERCEL === "1" || process.env.VERCEL_ENV) {
    const tmpDir = path.join(os.tmpdir(), "liwi-data");
    return { dataDir: tmpDir, dbPath: path.join(tmpDir, "liwi.db") };
  }
  const localDir = path.join(process.cwd(), "data");
  return { dataDir: localDir, dbPath: path.join(localDir, "liwi.db") };
}

declare global {
  var __liwiSqliteDb: DatabaseSync | undefined;
  var __liwiSqliteSchemaVersion: number | undefined;
}

const SCHEMA_VERSION = 6;

function getDb(): DatabaseSync {
  if (!globalThis.__liwiSqliteDb) {
    let { dataDir, dbPath } = resolveDbPath();
    try {
      fs.mkdirSync(dataDir, { recursive: true });
    } catch {
      // Fallback to writable /tmp on read-only serverless filesystems
      dataDir = path.join(os.tmpdir(), "liwi-data");
      dbPath = path.join(dataDir, "liwi.db");
      fs.mkdirSync(dataDir, { recursive: true });
    }
    const db = new DatabaseSync(dbPath);
    db.exec("PRAGMA journal_mode = WAL;");
    db.exec("PRAGMA foreign_keys = ON;");
    globalThis.__liwiSqliteDb = db;
  }

  if (globalThis.__liwiSqliteSchemaVersion !== SCHEMA_VERSION) {
    const db = globalThis.__liwiSqliteDb;

    db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        wallet_address TEXT PRIMARY KEY,
        username TEXT NOT NULL DEFAULT '',
        network TEXT NOT NULL DEFAULT 'devnet',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS auth_nonces (
        nonce TEXT PRIMARY KEY,
        wallet_address TEXT NOT NULL,
        expires_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS user_settings (
        user_id TEXT PRIMARY KEY,
        currency TEXT NOT NULL DEFAULT 'usd',
        monthly_savings_usd REAL NOT NULL DEFAULT 500,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS payday_cards (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        title TEXT NOT NULL,
        risk_style TEXT NOT NULL,
        monthly_savings_usd REAL NOT NULL,
        currency TEXT NOT NULL,
        highlight_asset_symbol TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_payday_cards_user ON payday_cards(user_id);

      CREATE TABLE IF NOT EXISTS custom_assets (
        id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        asset_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (id, user_id)
      );

      CREATE TABLE IF NOT EXISTS goal_jars (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        name TEXT NOT NULL,
        emoji TEXT NOT NULL,
        target_fiat_usd REAL NOT NULL,
        asset_id TEXT NOT NULL,
        asset_symbol TEXT NOT NULL,
        asset_units REAL NOT NULL,
        monthly_contribution_usd REAL NOT NULL,
        dip_alert_pct REAL NOT NULL DEFAULT -4,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_goal_jars_user ON goal_jars(user_id);

      CREATE TABLE IF NOT EXISTS split_expenses (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        title TEXT NOT NULL,
        category TEXT NOT NULL,
        amount_usd REAL NOT NULL,
        paid_by TEXT NOT NULL,
        participants_json TEXT NOT NULL,
        settle_asset_id TEXT NOT NULL,
        settle_asset_symbol TEXT NOT NULL,
        recipient_wallet TEXT,
        settled INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_split_expenses_user ON split_expenses(user_id);

      CREATE TABLE IF NOT EXISTS alert_logs (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        type TEXT NOT NULL,
        recipient_email TEXT NOT NULL,
        subject TEXT NOT NULL,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_alert_logs_user ON alert_logs(user_id);

      CREATE TABLE IF NOT EXISTS verified_transactions (
        tx_signature TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        purpose TEXT NOT NULL,
        target_id TEXT NOT NULL,
        lamports INTEGER NOT NULL,
        verified_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_verified_tx_user ON verified_transactions(user_id);

      CREATE TABLE IF NOT EXISTS split_contributions (
        id TEXT PRIMARY KEY,
        expense_id TEXT NOT NULL,
        payer_label TEXT NOT NULL,
        payer_wallet TEXT NOT NULL,
        amount_usd REAL NOT NULL,
        amount_sol REAL NOT NULL,
        tx_signature TEXT NOT NULL UNIQUE,
        refunded INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_split_contrib_exp ON split_contributions(expense_id);

      CREATE TABLE IF NOT EXISTS payment_sessions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        mode TEXT NOT NULL,
        target_id TEXT NOT NULL,
        reference_pubkey TEXT NOT NULL UNIQUE,
        recipient_wallet TEXT NOT NULL,
        expected_sol REAL NOT NULL,
        expected_usd REAL NOT NULL,
        added_units REAL NOT NULL DEFAULT 0,
        metadata_json TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        tx_signature TEXT,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        confirmed_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_payment_sessions_status ON payment_sessions(status, expires_at);
    `);

    // Safe additive column migrations for existing DBs
    const safeAlter = (sql: string) => {
      try {
        db.exec(sql);
      } catch {
        // column already exists
      }
    };
    safeAlter("ALTER TABLE goal_jars ADD COLUMN expires_at TEXT;");
    safeAlter("ALTER TABLE goal_jars ADD COLUMN withdrawn INTEGER NOT NULL DEFAULT 0;");
    safeAlter("ALTER TABLE goal_jars ADD COLUMN onchain_pda TEXT;");
    safeAlter("ALTER TABLE goal_jars ADD COLUMN onchain_seed TEXT;");
    safeAlter("ALTER TABLE goal_jars ADD COLUMN create_tx_signature TEXT;");
    safeAlter("ALTER TABLE split_expenses ADD COLUMN collected_usd REAL NOT NULL DEFAULT 0;");
    safeAlter("ALTER TABLE split_expenses ADD COLUMN expires_at TEXT;");
    safeAlter("ALTER TABLE split_expenses ADD COLUMN onchain_pda TEXT;");
    safeAlter("ALTER TABLE split_expenses ADD COLUMN onchain_seed TEXT;");
    safeAlter("ALTER TABLE split_expenses ADD COLUMN create_tx_signature TEXT;");

    globalThis.__liwiSqliteSchemaVersion = SCHEMA_VERSION;
  }

  return globalThis.__liwiSqliteDb;
}

/* ---------- Auth Nonces & User Profiles ---------- */

export function saveAuthNonce(nonce: string, walletAddress: string, ttlSeconds = 300): void {
  const db = getDb();
  const now = Math.floor(Date.now() / 1000);
  db.prepare("DELETE FROM auth_nonces WHERE expires_at < ?").run(now);
  db.prepare(
    "INSERT OR REPLACE INTO auth_nonces (nonce, wallet_address, expires_at) VALUES (?, ?, ?)"
  ).run(nonce, walletAddress, now + ttlSeconds);
}

export function consumeAuthNonce(nonce: string, walletAddress: string): boolean {
  const db = getDb();
  const now = Math.floor(Date.now() / 1000);
  const row = db
    .prepare("SELECT nonce FROM auth_nonces WHERE nonce = ? AND wallet_address = ? AND expires_at >= ?")
    .get(nonce, walletAddress, now) as { nonce: string } | undefined;

  if (!row) return false;
  db.prepare("DELETE FROM auth_nonces WHERE nonce = ?").run(nonce);
  return true;
}

export function getOrCreateUserProfile(walletAddress: string): UserProfile {
  const db = getDb();
  const row = db
    .prepare("SELECT wallet_address, username, network, created_at FROM users WHERE wallet_address = ?")
    .get(walletAddress) as Record<string, unknown> | undefined;

  if (row) {
    return {
      walletAddress: String(row.wallet_address),
      username: String(row.username),
      network: "devnet",
      createdAt: String(row.created_at),
    };
  }

  const now = new Date().toISOString();
  const defaultUsername = `sol_${walletAddress.slice(0, 4).toLowerCase()}`;
  db.prepare(
    "INSERT INTO users (wallet_address, username, network, created_at, updated_at) VALUES (?, ?, 'devnet', ?, ?)"
  ).run(walletAddress, defaultUsername, now, now);

  return {
    walletAddress,
    username: defaultUsername,
    network: "devnet",
    createdAt: now,
  };
}

export function updateUsername(walletAddress: string, username: string): UserProfile {
  const db = getDb();
  getOrCreateUserProfile(walletAddress);
  const cleaned = username.trim().replace(/[^a-zA-Z0-9_.-]/g, "").slice(0, 24);
  const finalName = cleaned || `sol_${walletAddress.slice(0, 4).toLowerCase()}`;
  const now = new Date().toISOString();
  db.prepare("UPDATE users SET username = ?, updated_at = ? WHERE wallet_address = ?").run(
    finalName,
    now,
    walletAddress
  );
  return getOrCreateUserProfile(walletAddress);
}

/* ---------- Settings ---------- */

export interface UserSettingsRow {
  currency: FiatCode;
  monthlySavingsUsd: number;
}

export function getUserSettings(userId: string): UserSettingsRow {
  const db = getDb();
  const row = db
    .prepare("SELECT currency, monthly_savings_usd FROM user_settings WHERE user_id = ?")
    .get(userId) as { currency: string; monthly_savings_usd: number } | undefined;

  if (!row) {
    return { currency: "usd", monthlySavingsUsd: 500 };
  }
  return {
    currency: row.currency as FiatCode,
    monthlySavingsUsd: Number(row.monthly_savings_usd),
  };
}

export function upsertUserSettings(
  userId: string,
  currency: FiatCode,
  monthlySavingsUsd: number
): UserSettingsRow {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO user_settings (user_id, currency, monthly_savings_usd, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       currency = excluded.currency,
       monthly_savings_usd = excluded.monthly_savings_usd,
       updated_at = excluded.updated_at`
  ).run(userId, currency, monthlySavingsUsd, now);

  return { currency, monthlySavingsUsd };
}

/* ---------- Payday Cards ---------- */

export function getLatestPaydayCard(userId: string): PaydayCard | null {
  const db = getDb();
  const r = db
    .prepare(
      `SELECT id, title, risk_style, monthly_savings_usd, currency, highlight_asset_symbol, created_at
       FROM payday_cards
       WHERE user_id = ?
       ORDER BY created_at DESC
       LIMIT 1`
    )
    .get(userId) as Record<string, unknown> | undefined;

  if (!r) return null;
  return {
    id: String(r.id),
    title: String(r.title),
    riskStyle: String(r.risk_style) as PaydayCard["riskStyle"],
    monthlySavingsUsd: Number(r.monthly_savings_usd),
    currency: String(r.currency) as FiatCode,
    highlightAssetSymbol: String(r.highlight_asset_symbol),
    createdAt: String(r.created_at),
  };
}

export function savePaydayCard(userId: string, card: PaydayCard): PaydayCard {
  const db = getDb();
  db.prepare(
    `INSERT INTO payday_cards (
      id, user_id, title, risk_style, monthly_savings_usd, currency, highlight_asset_symbol, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    card.id,
    userId,
    card.title,
    card.riskStyle,
    card.monthlySavingsUsd,
    card.currency,
    card.highlightAssetSymbol,
    card.createdAt
  );
  return card;
}

/* ---------- Custom Searched Assets ---------- */

export function listCustomAssets(userId: string): MarketAsset[] {
  const db = getDb();
  const rows = db
    .prepare("SELECT asset_json FROM custom_assets WHERE user_id = ? ORDER BY created_at DESC")
    .all(userId) as Array<{ asset_json: string }>;

  return rows
    .map((r) => {
      try {
        return JSON.parse(r.asset_json) as MarketAsset;
      } catch {
        return null;
      }
    })
    .filter((a): a is MarketAsset => Boolean(a));
}

export function saveCustomAsset(userId: string, asset: MarketAsset): MarketAsset {
  const db = getDb();
  db.prepare(
    `INSERT OR REPLACE INTO custom_assets (id, user_id, asset_json, created_at)
     VALUES (?, ?, ?, ?)`
  ).run(asset.id, userId, JSON.stringify(asset), new Date().toISOString());
  return asset;
}

/* ---------- GoalJars ---------- */

export function listGoalJars(userId: string): GoalJar[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT id, name, emoji, target_fiat_usd, asset_id, asset_symbol, asset_units,
              monthly_contribution_usd, dip_alert_pct, expires_at, withdrawn,
              onchain_pda, onchain_seed, create_tx_signature, created_at
       FROM goal_jars
       WHERE user_id = ?
       ORDER BY created_at DESC`
    )
    .all(userId) as Array<Record<string, unknown>>;

  return rows.map((r) => ({
    id: String(r.id),
    name: String(r.name),
    emoji: String(r.emoji),
    targetFiatUsd: Number(r.target_fiat_usd),
    assetId: String(r.asset_id),
    assetSymbol: String(r.asset_symbol),
    assetUnits: Number(r.asset_units),
    monthlyContributionUsd: Number(r.monthly_contribution_usd),
    dipAlertPct: Number(r.dip_alert_pct),
    expiresAt: r.expires_at ? String(r.expires_at) : undefined,
    withdrawn: Number(r.withdrawn || 0) === 1,
    onchainPda: r.onchain_pda ? String(r.onchain_pda) : undefined,
    onchainSeed: r.onchain_seed ? String(r.onchain_seed) : undefined,
    createTxSignature: r.create_tx_signature ? String(r.create_tx_signature) : undefined,
    createdAt: String(r.created_at),
  }));
}

export function createGoalJar(userId: string, jar: GoalJar): GoalJar {
  const db = getDb();
  db.prepare(
    `INSERT INTO goal_jars (
      id, user_id, name, emoji, target_fiat_usd, asset_id, asset_symbol,
      asset_units, monthly_contribution_usd, dip_alert_pct, expires_at, withdrawn,
      onchain_pda, onchain_seed, create_tx_signature, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    jar.id,
    userId,
    jar.name,
    jar.emoji,
    jar.targetFiatUsd,
    jar.assetId,
    jar.assetSymbol,
    jar.assetUnits,
    jar.monthlyContributionUsd,
    jar.dipAlertPct,
    jar.expiresAt ?? null,
    jar.withdrawn ? 1 : 0,
    jar.onchainPda ?? null,
    jar.onchainSeed ?? null,
    jar.createTxSignature ?? null,
    jar.createdAt
  );
  return jar;
}

export function withdrawGoalJar(userId: string, jarId: string): GoalJar | null {
  const db = getDb();
  const res = db
    .prepare("UPDATE goal_jars SET asset_units = 0, withdrawn = 1 WHERE id = ? AND user_id = ?")
    .run(jarId, userId);
  if (Number(res.changes) === 0) return null;
  return listGoalJars(userId).find((j) => j.id === jarId) ?? null;
}

export function topUpGoalJar(userId: string, jarId: string, addedUnits: number): GoalJar | null {
  const db = getDb();
  const existing = db
    .prepare("SELECT asset_units FROM goal_jars WHERE id = ? AND user_id = ?")
    .get(jarId, userId) as { asset_units: number } | undefined;

  if (!existing) return null;
  const nextUnits = Number((Number(existing.asset_units) + addedUnits).toFixed(6));
  db.prepare("UPDATE goal_jars SET asset_units = ? WHERE id = ? AND user_id = ?").run(
    nextUnits,
    jarId,
    userId
  );

  const list = listGoalJars(userId);
  return list.find((j) => j.id === jarId) ?? null;
}

export function deleteGoalJar(userId: string, jarId: string): boolean {
  const db = getDb();
  const res = db.prepare("DELETE FROM goal_jars WHERE id = ? AND user_id = ?").run(jarId, userId);
  return Number(res.changes) > 0;
}

/* ---------- SplitPay Expenses ---------- */

export function listSplitContributions(expenseId: string): SplitContributionRecord[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT id, expense_id, payer_label, payer_wallet, amount_usd, amount_sol, tx_signature, refunded, created_at
       FROM split_contributions
       WHERE expense_id = ?
       ORDER BY created_at DESC`
    )
    .all(expenseId) as Array<Record<string, unknown>>;

  return rows.map((r) => ({
    id: String(r.id),
    expenseId: String(r.expense_id),
    payerLabel: String(r.payer_label),
    payerWallet: String(r.payer_wallet),
    amountUsd: Number(r.amount_usd),
    amountSol: Number(r.amount_sol),
    txSignature: String(r.tx_signature),
    refunded: Number(r.refunded || 0) === 1,
    createdAt: String(r.created_at),
  }));
}

export function listSplitExpenses(userId: string): SplitExpense[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT id, title, category, amount_usd, collected_usd, paid_by, participants_json,
              settle_asset_id, settle_asset_symbol, recipient_wallet, settled, expires_at,
              onchain_pda, onchain_seed, create_tx_signature, created_at
       FROM split_expenses
       WHERE user_id = ?
       ORDER BY created_at DESC`
    )
    .all(userId) as Array<Record<string, unknown>>;

  return rows.map((r) => {
    const id = String(r.id);
    return {
      id,
      title: String(r.title),
      category: String(r.category) as SplitExpense["category"],
      amountUsd: Number(r.amount_usd),
      collectedUsd: Number(r.collected_usd || 0),
      paidBy: String(r.paid_by),
      participants: JSON.parse(String(r.participants_json)) as string[],
      settleAssetId: String(r.settle_asset_id),
      settleAssetSymbol: String(r.settle_asset_symbol),
      recipientWallet: r.recipient_wallet ? String(r.recipient_wallet) : undefined,
      settled: Number(r.settled) === 1,
      expiresAt: r.expires_at ? String(r.expires_at) : undefined,
      onchainPda: r.onchain_pda ? String(r.onchain_pda) : undefined,
      onchainSeed: r.onchain_seed ? String(r.onchain_seed) : undefined,
      createTxSignature: r.create_tx_signature ? String(r.create_tx_signature) : undefined,
      contributions: listSplitContributions(id),
      createdAt: String(r.created_at),
    };
  });
}

export function createSplitExpense(userId: string, exp: SplitExpense): SplitExpense {
  const db = getDb();
  db.prepare(
    `INSERT INTO split_expenses (
      id, user_id, title, category, amount_usd, collected_usd, paid_by, participants_json,
      settle_asset_id, settle_asset_symbol, recipient_wallet, settled, expires_at,
      onchain_pda, onchain_seed, create_tx_signature, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    exp.id,
    userId,
    exp.title,
    exp.category,
    exp.amountUsd,
    exp.collectedUsd || 0,
    exp.paidBy,
    JSON.stringify(exp.participants),
    exp.settleAssetId,
    exp.settleAssetSymbol,
    exp.recipientWallet ?? null,
    exp.settled ? 1 : 0,
    exp.expiresAt ?? null,
    exp.onchainPda ?? null,
    exp.onchainSeed ?? null,
    exp.createTxSignature ?? null,
    exp.createdAt
  );
  return exp;
}

export function recordSplitContribution(params: {
  userId: string;
  expenseId: string;
  payerLabel: string;
  payerWallet: string;
  amountUsd: number;
  amountSol: number;
  txSignature: string;
}): SplitExpense | null {
  const db = getDb();
  const row = db
    .prepare("SELECT amount_usd, collected_usd FROM split_expenses WHERE id = ? AND user_id = ?")
    .get(params.expenseId, params.userId) as { amount_usd: number; collected_usd: number } | undefined;

  if (!row) return null;

  db.prepare(
    `INSERT INTO split_contributions (
      id, expense_id, payer_label, payer_wallet, amount_usd, amount_sol, tx_signature, refunded, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)`
  ).run(
    `sc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    params.expenseId,
    params.payerLabel,
    params.payerWallet,
    params.amountUsd,
    params.amountSol,
    params.txSignature,
    new Date().toISOString()
  );

  const nextCollected = Number((Number(row.collected_usd || 0) + params.amountUsd).toFixed(2));
  const isFull = nextCollected + 0.01 >= Number(row.amount_usd);

  db.prepare(
    "UPDATE split_expenses SET collected_usd = ?, settled = ? WHERE id = ? AND user_id = ?"
  ).run(nextCollected, isFull ? 1 : 0, params.expenseId, params.userId);

  return listSplitExpenses(params.userId).find((e) => e.id === params.expenseId) ?? null;
}

export function refundExpiredSplitContributions(userId: string, expenseId: string): SplitExpense | null {
  const db = getDb();
  const row = db
    .prepare("SELECT settled, expires_at FROM split_expenses WHERE id = ? AND user_id = ?")
    .get(expenseId, userId) as { settled: number; expires_at: string | null } | undefined;

  if (!row || Number(row.settled) === 1) return null;
  db.prepare("UPDATE split_contributions SET refunded = 1 WHERE expense_id = ?").run(expenseId);
  db.prepare("UPDATE split_expenses SET collected_usd = 0 WHERE id = ? AND user_id = ?").run(
    expenseId,
    userId
  );
  return listSplitExpenses(userId).find((e) => e.id === expenseId) ?? null;
}

export function syncGoalJarFromOnchain(params: {
  userId: string;
  jarId: string;
  assetUnits: number;
  withdrawn: boolean;
  expiresAtIso?: string;
}): void {
  const db = getDb();
  if (params.expiresAtIso) {
    db.prepare(
      "UPDATE goal_jars SET asset_units = ?, withdrawn = ?, expires_at = ? WHERE id = ? AND user_id = ?"
    ).run(
      Number(params.assetUnits.toFixed(6)),
      params.withdrawn ? 1 : 0,
      params.expiresAtIso,
      params.jarId,
      params.userId
    );
  } else {
    db.prepare(
      "UPDATE goal_jars SET asset_units = ?, withdrawn = ? WHERE id = ? AND user_id = ?"
    ).run(
      Number(params.assetUnits.toFixed(6)),
      params.withdrawn ? 1 : 0,
      params.jarId,
      params.userId
    );
  }
}

export function syncSplitExpenseFromOnchain(params: {
  userId: string;
  expenseId: string;
  collectedUsd: number;
  settled: boolean;
  expiresAtIso?: string;
}): void {
  const db = getDb();
  if (params.expiresAtIso) {
    db.prepare(
      "UPDATE split_expenses SET collected_usd = ?, settled = ?, expires_at = ? WHERE id = ? AND user_id = ?"
    ).run(
      Number(params.collectedUsd.toFixed(2)),
      params.settled ? 1 : 0,
      params.expiresAtIso,
      params.expenseId,
      params.userId
    );
  } else {
    db.prepare(
      "UPDATE split_expenses SET collected_usd = ?, settled = ? WHERE id = ? AND user_id = ?"
    ).run(
      Number(params.collectedUsd.toFixed(2)),
      params.settled ? 1 : 0,
      params.expenseId,
      params.userId
    );
  }
}

/* ---------- 30-Minute Anti-Spam Payment Sessions (Atomic, Race-Free) ---------- */

export function createPaymentSession(session: PaymentSessionRecord): PaymentSessionRecord {
  const db = getDb();
  db.prepare(
    `INSERT INTO payment_sessions (
      id, user_id, mode, target_id, reference_pubkey, recipient_wallet,
      expected_sol, expected_usd, added_units, metadata_json, status, created_at, expires_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`
  ).run(
    session.id,
    session.userId,
    session.mode,
    session.targetId,
    session.referencePubkey,
    session.recipientWallet,
    session.expectedSol,
    session.expectedUsd,
    session.addedUnits,
    session.metadataJson ?? null,
    session.createdAt,
    session.expiresAt
  );
  return session;
}

export function getPaymentSessionById(id: string): PaymentSessionRecord | null {
  const db = getDb();
  const r = db
    .prepare(
      `SELECT id, user_id, mode, target_id, reference_pubkey, recipient_wallet,
              expected_sol, expected_usd, added_units, metadata_json, status,
              tx_signature, created_at, expires_at
       FROM payment_sessions
       WHERE id = ?`
    )
    .get(id) as Record<string, unknown> | undefined;

  if (!r) return null;
  const nowIso = new Date().toISOString();
  const isExpired = String(r.status) === "pending" && String(r.expires_at) <= nowIso;

  return {
    id: String(r.id),
    userId: String(r.user_id),
    mode: String(r.mode) as PaymentSessionRecord["mode"],
    targetId: String(r.target_id),
    referencePubkey: String(r.reference_pubkey),
    recipientWallet: String(r.recipient_wallet),
    expectedSol: Number(r.expected_sol),
    expectedUsd: Number(r.expected_usd),
    addedUnits: Number(r.added_units || 0),
    metadataJson: r.metadata_json ? String(r.metadata_json) : undefined,
    status: isExpired ? "expired" : (String(r.status) as PaymentSessionRecord["status"]),
    txSignature: r.tx_signature ? String(r.tx_signature) : undefined,
    createdAt: String(r.created_at),
    expiresAt: String(r.expires_at),
  };
}

export function listActivePendingSessions(): PaymentSessionRecord[] {
  const db = getDb();
  const nowIso = new Date().toISOString();
  const rows = db
    .prepare(
      `SELECT id, user_id, mode, target_id, reference_pubkey, recipient_wallet,
              expected_sol, expected_usd, added_units, metadata_json, status,
              tx_signature, created_at, expires_at
       FROM payment_sessions
       WHERE status = 'pending' AND expires_at > ?
       ORDER BY created_at ASC`
    )
    .all(nowIso) as Array<Record<string, unknown>>;

  return rows.map((r) => ({
    id: String(r.id),
    userId: String(r.user_id),
    mode: String(r.mode) as PaymentSessionRecord["mode"],
    targetId: String(r.target_id),
    referencePubkey: String(r.reference_pubkey),
    recipientWallet: String(r.recipient_wallet),
    expectedSol: Number(r.expected_sol),
    expectedUsd: Number(r.expected_usd),
    addedUnits: Number(r.added_units || 0),
    metadataJson: r.metadata_json ? String(r.metadata_json) : undefined,
    status: "pending",
    txSignature: r.tx_signature ? String(r.tx_signature) : undefined,
    createdAt: String(r.created_at),
    expiresAt: String(r.expires_at),
  }));
}

/**
 * Atomic, race-free claim: ONLY ONE caller (either the live user OR the background worker)
 * can transition a pending session to 'confirmed'. Prevents any double-credit clash.
 */
export function claimPaymentSessionAtomic(sessionId: string, txSignature: string): boolean {
  const db = getDb();
  const nowIso = new Date().toISOString();
  const res = db
    .prepare(
      `UPDATE payment_sessions
       SET status = 'confirmed', tx_signature = ?, confirmed_at = ?
       WHERE id = ? AND status = 'pending' AND expires_at > ?`
    )
    .run(txSignature, nowIso, sessionId, nowIso);
  return Number(res.changes) === 1;
}

/**
 * Deletes expired pending sessions after 30 minutes (anti-spam cleanup).
 */
export function purgeExpiredPaymentSessions(): number {
  const db = getDb();
  const nowIso = new Date().toISOString();
  const res = db
    .prepare("DELETE FROM payment_sessions WHERE status = 'pending' AND expires_at <= ?")
    .run(nowIso);
  return Number(res.changes || 0);
}

export function toggleSplitExpenseSettled(userId: string, id: string): SplitExpense | null {
  const db = getDb();
  const row = db
    .prepare("SELECT settled FROM split_expenses WHERE id = ? AND user_id = ?")
    .get(id, userId) as { settled: number } | undefined;

  if (!row) return null;
  const next = Number(row.settled) === 1 ? 0 : 1;
  db.prepare("UPDATE split_expenses SET settled = ? WHERE id = ? AND user_id = ?").run(
    next,
    id,
    userId
  );

  const list = listSplitExpenses(userId);
  return list.find((e) => e.id === id) ?? null;
}

export function deleteSplitExpense(userId: string, id: string): boolean {
  const db = getDb();
  const res = db
    .prepare("DELETE FROM split_expenses WHERE id = ? AND user_id = ?")
    .run(id, userId);
  return Number(res.changes) > 0;
}

/* ---------- Verified Solana Devnet Transactions ---------- */

export function isTxSignatureUsed(txSignature: string): boolean {
  const db = getDb();
  const row = db
    .prepare("SELECT tx_signature FROM verified_transactions WHERE tx_signature = ?")
    .get(txSignature) as { tx_signature: string } | undefined;
  return Boolean(row);
}

export function recordVerifiedTransaction(entry: {
  txSignature: string;
  userId: string;
  purpose: "jar-topup" | "split-payment";
  targetId: string;
  lamports: number;
}): void {
  const db = getDb();
  db.prepare(
    `INSERT INTO verified_transactions (tx_signature, user_id, purpose, target_id, lamports, verified_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(
    entry.txSignature,
    entry.userId,
    entry.purpose,
    entry.targetId,
    entry.lamports,
    new Date().toISOString()
  );
}

/* ---------- Alert Logs ---------- */

export function logAlertDispatch(
  userId: string,
  entry: { type: string; recipientEmail: string; subject: string; status: string }
): void {
  const db = getDb();
  db.prepare(
    `INSERT INTO alert_logs (id, user_id, type, recipient_email, subject, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    `al-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    userId,
    entry.type,
    entry.recipientEmail,
    entry.subject,
    entry.status,
    new Date().toISOString()
  );
}
