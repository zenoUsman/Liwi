# Liwi

**Everyday personal finance on Solana — powered by live CoinGecko & GeckoTerminal data and non-custodial Anchor escrow vaults.**

Built for the **Long Tail: CoinGecko API Hackathon on Solana**.

---

## Deployed Smart Contract (Solana Devnet)

- **Program ID:** `6MErnwPaJahQjcg1zrkcTPQF8SetfyxwfAzR6usjkyaH`
- **Network:** Solana Devnet (`Anchor 1.2.2`, supports native **SOL**, **SPL Token**, and **SPL Token-2022** via `anchor_spl::token_interface`)
- **Explorer:** [View on Solscan (Devnet)](https://solscan.io/account/6MErnwPaJahQjcg1zrkcTPQF8SetfyxwfAzR6usjkyaH?cluster=devnet)
- **Source:** [`solana/programs/liwi_escrow/src/lib.rs`](solana/programs/liwi_escrow/src/lib.rs)

---

## What Liwi Does

Liwi brings three weekly personal-finance workflows into one workspace:

### 1. Payday Compass
- Enter your monthly savings target in **USD, PKR, EUR, GBP, INR, or AED**.
- Compare 30-day purchasing power across cash, PAX Gold, Bitcoin, and Solana tokens using live CoinGecko v3 prices and 30-day history.
- Switch between **Steady**, **Balanced**, and **Growth** portfolio allocations with live recalculation.
- Search any CoinGecko asset or live Solana DEX liquidity pool (GeckoTerminal v2) and add it directly to Payday Compass, GoalJar, or SplitPay.
- Batch-allocate payday savings straight into open, non-expired GoalJar escrow PDAs in one signed Solana transaction.

### 2. GoalJar (On-Chain Savings Escrow)
- Create dedicated Solana PDA savings vaults for real-life goals (laptop, trip, emergency reserve) with a target amount and expiration deadline.
- Automatically funds each created vault with a `0.002 SOL` reserve buffer above rent.
- Strict on-chain overpayment protection (`ExceedsTargetAmount`) and live lamport clamping prevent depositing past the target.
- Live on-chain state syncing (`POST /api/solana/sync` + `read_goal_jar`) keeps balances and withdrawal eligibility in sync with Solana Devnet.
- Withdraw funds cleanly once your goal unlocks or reaches its deadline; email dip alerts turn off automatically once a goal is complete or expired.

### 3. SplitPay (Group Bill Escrow + No-Login Friend Payments)
- Split shared dinners, rent, or trips in local currency and live SOL/token rates.
- Generate **30-minute expiring payment links & animated QR codes** (`/pay`) tagged to specific friends (e.g., `tony`, `luffy`) or shared in a group chat.
- **Zero login required for friends:** Friends open `/pay`, confirm their name, and pay directly into the smart contract escrow PDA using Phantom or Solflare. Payments verify automatically via Helius Devnet RPC.
- **Auto-payout:** When `collected_lamports >= total_lamports`, the smart contract releases 100% of funds straight to the organizer's `payout_wallet` in that same transaction.
- **Creator withdrawal (`withdraw_split_payout`):** Releases collected funds once ≥ 95% is collected (handling SOL/USD price drift without creating any extra PDA).
- **Sender-only cashback (`claim_split_cashback`):** If a campaign expires before reaching its goal, only the original wallet that sent each contribution can sign and claim its refund.
- Send tagged 30-minute payment links directly to friends' inboxes via **Resend**.

---

## Architecture & Security

- **Framework:** Next.js 16 (App Router, Turbopack), React 19, TypeScript, Tailwind CSS v4, Recharts, Lucide Icons.
- **Authentication:** Non-custodial Solana Devnet wallet login using `tweetnacl` Ed25519 signature verification and `HttpOnly` HMAC-SHA256 session cookies (`liwi_solana_session`).
- **API & Server Action Security:**
  - All `/api/*` routes require `x-api-key: INTERNAL_API_KEY` (blocking direct external callers).
  - Client components communicate exclusively through `"use server"` actions (`src/app/actions.ts`) validated with **Zod** (`src/lib/schemas.ts`) and scoped to the authenticated wallet session.
- **Market Data Resilience:** Multi-tier CoinGecko v3 + GeckoTerminal v2 fallback (`Demo → Pro → Public → Cached/Fallback`) with 60-second server caching.
- **On-Chain Verification & Sync:** Helius Devnet RPC (`src/lib/solana-verify.ts`) verifies every payment (including CPI `innerInstructions`) before updating local SQLite (`node:sqlite`), and syncs live PDA states directly from chain.
- **Anti-Spam Payment Sessions & Worker:** Every QR/link expires after 30 minutes. A race-free background worker endpoint (`POST /api/worker/validate`, protected by `x-api-key`) purges expired sessions and atomically confirms pending Solana Pay reference transactions.

---

## Smart Contract Instructions (`liwi_escrow`)

| Instruction | Description |
| --- | --- |
| `create_goal_jar` / `create_token_goal_jar` | Initializes a SOL or SPL/Token-2022 GoalJar PDA with `0.002 SOL` reserve buffer. |
| `deposit_goal_jar` / `deposit_token_goal_jar` | Deposits funds into the GoalJar PDA; rejects overpayments (`ExceedsTargetAmount`). |
| `withdraw_goal_jar` / `withdraw_token_goal_jar` | Owner withdraws full balance once completed (≥ 95%) or expired. |
| `create_split_campaign` / `create_token_split_campaign` | Initializes a SplitPay escrow PDA with `payout_wallet` and deadline. |
| `contribute_split` / `contribute_token_split` | Records a payee's contribution; rejects overpayment and auto-releases at 100%. |
| `withdraw_split_payout` / `withdraw_token_split_payout` | Creator claims payout once ≥ 95% funded without creating an extra PDA. |
| `claim_split_cashback` / `claim_token_split_cashback` | Sender-only refund if the campaign expires before settling. |
| `read_goal_jar` / `read_split_campaign` / `read_token_*` | Zero-gas view functions returning live on-chain escrow state. |

---

## Environment Variables

Create `.env.local` in the project root:

```env
# CoinGecko API (Demo or Pro key; falls back cleanly to public/cached if unset)
COINGECKO_API=your_coingecko_api_key

# Resend Email Alerts
RESEND_API_KEY=re_your_resend_key
RESEND_FROM_EMAIL="Liwi <alerts@yourdomain.com>"

# Internal API Guard (generate with: node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")
INTERNAL_API_KEY=your_64_char_hex_key

# Helius Solana Devnet RPC (either bare API key or full Devnet RPC URL)
HELIUS_API_KEY=https://devnet.helius-rpc.com/?api-key=your_helius_key

# Deployed Liwi Anchor Escrow Program ID (Solana Devnet)
NEXT_PUBLIC_LIWI_PROGRAM_ID=6MErnwPaJahQjcg1zrkcTPQF8SetfyxwfAzR6usjkyaH
```

---

## Running Locally

### 1. Start the Web App
Requires **Node.js 22.5+** (uses built-in `node:sqlite`).

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) (product overview at [http://localhost:3000/info](http://localhost:3000/info)).

### 2. Production Build
```bash
npm run build
npm run start
```

### 3. Build & Deploy the Anchor Program (WSL2 / Linux)
```bash
cd solana
anchor build
anchor deploy --provider.cluster devnet --no-idl
```

### 4. Background Payment Validator Worker (Optional Cron)
```bash
curl -X POST http://localhost:3000/api/worker/validate \
  -H "x-api-key: YOUR_INTERNAL_API_KEY"
```
