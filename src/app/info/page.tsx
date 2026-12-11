import Link from "next/link";
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  Clock,
  Compass,
  ExternalLink,
  Lock,
  Mail,
  PiggyBank,
  Receipt,
  RotateCcw,
  ShieldCheck,
  Users,
} from "lucide-react";

const PROGRAM_ID =
  process.env.NEXT_PUBLIC_LIWI_PROGRAM_ID?.trim() ||
  "6MErnwPaJahQjcg1zrkcTPQF8SetfyxwfAzR6usjkyaH";

const PROBLEMS_SOLVED = [
  {
    problem: "Paychecks sit idle while prices move",
    solution:
      "Payday Compass compares your local currency (USD, PKR, EUR, GBP, INR, AED) against gold, Bitcoin, and Solana over the last 30 days so you see what is actually on sale before allocating.",
  },
  {
    problem: "Savings goals lose momentum in plain bank accounts",
    solution:
      "GoalJar locks your target inside a dedicated Solana escrow vault with a real deadline, live market progress, and automatic dip alerts when your chosen asset drops below its 30-day average.",
  },
  {
    problem: "Splitting bills with friends is awkward and manual",
    solution:
      "SplitPay generates a 30-minute payment link and QR code tagged to each friend. Friends pay from Phantom or Solflare without creating a Liwi account, and the smart contract releases the total automatically once full.",
  },
  {
    problem: "Trusting a middleman with group funds",
    solution:
      "Liwi is completely non-custodial. Every GoalJar and SplitPay vault lives in an audited-pattern Anchor smart contract on Solana supporting SOL, SPL tokens, and Token-2022, with sender-only cashback if a campaign expires.",
  },
];

const ESCROW_STEPS = [
  {
    step: "1",
    title: "Create a vault on Solana",
    body: "Set your goal amount and deadline. Liwi deploys a dedicated Program Derived Address (PDA) vault funded with a small SOL reserve buffer so withdrawals never fail on rent.",
  },
  {
    step: "2",
    title: "Share a 30-minute link or QR",
    body: "Tag a friend like tony or luffy, or drop a group link. Every link carries a live 30-minute countdown and closes automatically when time runs out to prevent stale payments.",
  },
  {
    step: "3",
    title: "Verify on-chain and auto-release",
    body: "Each contribution is verified on Solana Devnet via Helius RPC and blocked from overpaying past the target. Once a SplitPay campaign hits 100%, the contract sends the full balance straight to your payout wallet.",
  },
  {
    step: "4",
    title: "Protected cashback on expiry",
    body: "If a group split expires before reaching its goal, only the original wallet that sent each contribution can sign and claim its exact refund back from the contract.",
  },
];

export default function InfoPage() {
  return (
    <div className="min-h-screen flex flex-col bg-[#FAFAFA] text-[#09090B]">
      {/* Minimal Header */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-[#E4E4E7]">
        <div className="max-w-5xl mx-auto px-4 sm:px-8 h-16 flex items-center justify-between">
          <Link href="/" className="flex items-center gap-2.5">
            <img
              src="/liwi-cloud.jpg"
              alt="Liwi"
              className="w-9 h-9 rounded-xl object-cover shadow-xs"
            />
            <span className="font-bold text-lg tracking-tight text-[#09090B]">Liwi</span>
          </Link>

          <Link
            href="/"
            className="fun-btn inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#09090B] hover:bg-[#059669] text-white text-xs font-medium"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to dashboard
          </Link>
        </div>
      </header>

      <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-8 py-12 sm:py-16 space-y-20">
        {/* Hero — Asymmetric Editorial Dossier */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-start pb-14 border-b border-[#E4E4E7]">
          <div className="lg:col-span-7 space-y-6">
            <h1 className="text-4xl sm:text-5xl font-bold tracking-tight text-[#09090B] leading-[1.08]">
              Everyday personal finance backed by live market data and non-custodial Solana escrow.
            </h1>
            <p className="text-base text-[#52525B] leading-relaxed max-w-[62ch]">
              Liwi brings three weekly money habits into one workspace: deciding where your payday stretches furthest, locking savings inside GoalJar vaults, and splitting group bills with friends who do not even need an account to pay.
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-2">
              <Link
                href="/"
                className="fun-btn inline-flex items-center gap-2 px-6 py-3 rounded-full bg-[#059669] hover:bg-[#047857] text-white text-sm font-medium"
              >
                Open Liwi
                <ArrowUpRight className="w-4 h-4" />
              </Link>
              <a
                href={`https://solscan.io/account/${encodeURIComponent(PROGRAM_ID)}?cluster=devnet`}
                target="_blank"
                rel="noreferrer"
                className="fun-btn inline-flex items-center gap-2 px-5 py-3 rounded-full border border-[#E4E4E7] bg-white hover:border-[#09090B] text-sm font-medium text-[#09090B]"
              >
                Inspect escrow contract
                <ExternalLink className="w-3.5 h-3.5 text-[#71717A]" />
              </a>
            </div>
          </div>

          {/* Focal Element: Obsidian On-Chain Architecture Spec */}
          <aside className="lg:col-span-5 bg-[#09090B] text-white rounded-3xl p-6 sm:p-7 space-y-5">
            <div className="flex items-center justify-between border-b border-white/10 pb-4">
              <span className="text-sm font-bold">On-chain escrow guarantees</span>
              <span className="inline-flex items-center gap-1.5 text-xs text-[#34D399] font-medium">
                <span className="w-2 h-2 rounded-full bg-[#34D399]" />
                Solana Devnet
              </span>
            </div>

            <ul className="space-y-3.5 text-sm text-white/85">
              <li className="flex items-start gap-3">
                <Lock className="w-4 h-4 text-[#34D399] shrink-0 mt-0.5" />
                <span>Non-custodial PDA vaults for SOL, SPL tokens, and Token-2022</span>
              </li>
              <li className="flex items-start gap-3">
                <ShieldCheck className="w-4 h-4 text-[#34D399] shrink-0 mt-0.5" />
                <span>On-chain overpayment protection rejects deposits above your target</span>
              </li>
              <li className="flex items-start gap-3">
                <Clock className="w-4 h-4 text-[#34D399] shrink-0 mt-0.5" />
                <span>30-minute expiring payment links and QR codes prevent stale transfers</span>
              </li>
              <li className="flex items-start gap-3">
                <RotateCcw className="w-4 h-4 text-[#34D399] shrink-0 mt-0.5" />
                <span>Sender-only cashback refunds if a split campaign expires before 100%</span>
              </li>
              <li className="flex items-start gap-3">
                <Users className="w-4 h-4 text-[#34D399] shrink-0 mt-0.5" />
                <span>Friends pay and get tagged automatically without logging in</span>
              </li>
            </ul>

            <div className="pt-3 border-t border-white/10 flex items-center justify-between gap-2 text-xs text-white/60">
              <span>Program ID</span>
              <a
                href={`https://solscan.io/account/${encodeURIComponent(PROGRAM_ID)}?cluster=devnet`}
                target="_blank"
                rel="noreferrer"
                className="font-mono text-white/90 hover:text-[#34D399] truncate"
              >
                {PROGRAM_ID.slice(0, 8)}...{PROGRAM_ID.slice(-8)}
              </a>
            </div>
          </aside>
        </section>

        {/* Why Use Liwi — Problem / Solution Comparison */}
        <section className="space-y-8">
          <div className="max-w-2xl space-y-2">
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#09090B]">
              Why use Liwi instead of juggling five apps
            </h2>
            <p className="text-sm text-[#52525B] leading-relaxed">
              Most people keep a spreadsheet for bills, a market tracker for crypto prices, and a messaging app to chase friends. Liwi connects live pricing directly to real on-chain settlement.
            </p>
          </div>

          <div className="bg-white border border-[#E4E4E7] rounded-3xl divide-y divide-[#E4E4E7] overflow-hidden">
            {PROBLEMS_SOLVED.map((item) => (
              <div
                key={item.problem}
                className="p-6 sm:p-7 grid grid-cols-1 md:grid-cols-12 gap-3 md:gap-8 items-start"
              >
                <div className="md:col-span-5 font-bold text-sm sm:text-base text-[#09090B]">
                  {item.problem}
                </div>
                <p className="md:col-span-7 text-sm text-[#52525B] leading-relaxed">
                  {item.solution}
                </p>
              </div>
            ))}
          </div>
        </section>

        {/* Three Core Workflows — Editorial Horizontal Rows */}
        <section className="space-y-8">
          <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#09090B]">
            Three tools that share one live price engine
          </h2>

          <div className="space-y-5">
            {/* Payday Compass */}
            <div className="bg-white border border-[#E4E4E7] rounded-3xl p-6 sm:p-8 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              <div className="lg:col-span-5 space-y-3">
                <div className="w-10 h-10 rounded-xl bg-[#ECFDF5] text-[#059669] flex items-center justify-center">
                  <Compass className="w-5 h-5" />
                </div>
                <h3 className="text-xl font-bold text-[#09090B]">Payday Compass</h3>
                <p className="text-sm text-[#52525B] leading-relaxed">
                  Enter what you plan to save this month in your own currency. Compare 30-day purchasing power across cash, gold, Bitcoin, and Solana tokens, then allocate straight into open GoalJars in one signed transaction.
                </p>
              </div>
              <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm text-[#52525B] lg:pt-2">
                <div className="flex items-start gap-2.5 p-3.5 rounded-2xl bg-[#FAFAFA] border border-[#E4E4E7]">
                  <Check className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" />
                  <span>Live CoinGecko v3 prices, 30-day averages, and FX rates across 6 currencies</span>
                </div>
                <div className="flex items-start gap-2.5 p-3.5 rounded-2xl bg-[#FAFAFA] border border-[#E4E4E7]">
                  <Check className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" />
                  <span>Search any CoinGecko coin or live Solana DEX pool via GeckoTerminal</span>
                </div>
                <div className="flex items-start gap-2.5 p-3.5 rounded-2xl bg-[#FAFAFA] border border-[#E4E4E7]">
                  <Check className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" />
                  <span>Steady, Balanced, and Growth portfolio splits that recalculate instantly</span>
                </div>
                <div className="flex items-start gap-2.5 p-3.5 rounded-2xl bg-[#FAFAFA] border border-[#E4E4E7]">
                  <Check className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" />
                  <span>One-click batch allocation deposits only into open, non-expired GoalJars</span>
                </div>
              </div>
            </div>

            {/* GoalJar */}
            <div className="bg-white border border-[#E4E4E7] rounded-3xl p-6 sm:p-8 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              <div className="lg:col-span-5 space-y-3">
                <div className="w-10 h-10 rounded-xl bg-[#FFFBEB] text-[#D97706] flex items-center justify-center">
                  <PiggyBank className="w-5 h-5" />
                </div>
                <h3 className="text-xl font-bold text-[#09090B]">GoalJar</h3>
                <p className="text-sm text-[#52525B] leading-relaxed">
                  Create dedicated on-chain savings vaults for real goals like a laptop, a trip, or an emergency reserve. Track live progress in your local currency and withdraw cleanly once your goal unlocks or reaches its deadline.
                </p>
              </div>
              <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm text-[#52525B] lg:pt-2">
                <div className="flex items-start gap-2.5 p-3.5 rounded-2xl bg-[#FAFAFA] border border-[#E4E4E7]">
                  <Check className="w-4 h-4 text-[#D97706] shrink-0 mt-0.5" />
                  <span>Dedicated Solana PDA escrow vault synced directly from on-chain state</span>
                </div>
                <div className="flex items-start gap-2.5 p-3.5 rounded-2xl bg-[#FAFAFA] border border-[#E4E4E7]">
                  <Check className="w-4 h-4 text-[#D97706] shrink-0 mt-0.5" />
                  <span>Strict overpayment clamping prevents depositing past your target</span>
                </div>
                <div className="flex items-start gap-2.5 p-3.5 rounded-2xl bg-[#FAFAFA] border border-[#E4E4E7]">
                  <Check className="w-4 h-4 text-[#D97706] shrink-0 mt-0.5" />
                  <span>Shareable 30-minute QR codes for topping up from mobile wallets</span>
                </div>
                <div className="flex items-start gap-2.5 p-3.5 rounded-2xl bg-[#FAFAFA] border border-[#E4E4E7]">
                  <Check className="w-4 h-4 text-[#D97706] shrink-0 mt-0.5" />
                  <span>Email dip alerts that automatically turn off once a goal is complete</span>
                </div>
              </div>
            </div>

            {/* SplitPay */}
            <div className="bg-white border border-[#E4E4E7] rounded-3xl p-6 sm:p-8 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              <div className="lg:col-span-5 space-y-3">
                <div className="w-10 h-10 rounded-xl bg-[#F0F9FF] text-[#0284C7] flex items-center justify-center">
                  <Receipt className="w-5 h-5" />
                </div>
                <h3 className="text-xl font-bold text-[#09090B]">SplitPay</h3>
                <p className="text-sm text-[#52525B] leading-relaxed">
                  Split a dinner, rent, or group trip in seconds. Every contributor pays into the shared escrow vault, sees real-time collection progress, and triggers automatic release to the organizer as soon as the final share lands.
                </p>
              </div>
              <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm text-[#52525B] lg:pt-2">
                <div className="flex items-start gap-2.5 p-3.5 rounded-2xl bg-[#FAFAFA] border border-[#E4E4E7]">
                  <Check className="w-4 h-4 text-[#0284C7] shrink-0 mt-0.5" />
                  <span>Auto-payout releases 100% of funds straight to the payout wallet when full</span>
                </div>
                <div className="flex items-start gap-2.5 p-3.5 rounded-2xl bg-[#FAFAFA] border border-[#E4E4E7]">
                  <Check className="w-4 h-4 text-[#0284C7] shrink-0 mt-0.5" />
                  <span>Tag each friend in links and Resend reminder emails with zero friend login</span>
                </div>
                <div className="flex items-start gap-2.5 p-3.5 rounded-2xl bg-[#FAFAFA] border border-[#E4E4E7]">
                  <Check className="w-4 h-4 text-[#0284C7] shrink-0 mt-0.5" />
                  <span>Dedicated creator withdrawal handles SOL price drift without extra PDAs</span>
                </div>
                <div className="flex items-start gap-2.5 p-3.5 rounded-2xl bg-[#FAFAFA] border border-[#E4E4E7]">
                  <Check className="w-4 h-4 text-[#0284C7] shrink-0 mt-0.5" />
                  <span>If a split expires unpaid, every sender can claim their exact SOL back</span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Real Sequence: How an Escrow Payment Flows */}
        <section className="space-y-8">
          <div className="max-w-2xl space-y-2">
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#09090B]">
              How your money moves on Solana
            </h2>
            <p className="text-sm text-[#52525B] leading-relaxed">
              Every payment is verified on-chain via Helius RPC before your dashboard updates.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
            {ESCROW_STEPS.map((item) => (
              <div
                key={item.step}
                className="bg-white border border-[#E4E4E7] rounded-2xl p-5 space-y-3"
              >
                <span className="inline-flex items-center justify-center w-7 h-7 rounded-full bg-[#09090B] text-white text-xs font-bold tabular-nums">
                  {item.step}
                </span>
                <h3 className="text-sm font-bold text-[#09090B]">{item.title}</h3>
                <p className="text-xs text-[#52525B] leading-relaxed">{item.body}</p>
              </div>
            ))}
          </div>
        </section>

        {/* Closing Action Strip */}
        <section className="bg-[#09090B] text-white rounded-3xl p-8 sm:p-10 flex flex-col sm:flex-row sm:items-center justify-between gap-6">
          <div className="space-y-2 max-w-lg">
            <h2 className="text-2xl font-bold tracking-tight">
              Ready for your next payday or group bill?
            </h2>
            <p className="text-sm text-white/75 leading-relaxed">
              Connect Phantom or Solflare on Solana Devnet with a free message signature. No gas fees to sign in, and you keep full control of your wallet.
            </p>
          </div>
          <Link
            href="/"
            className="fun-btn inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-full bg-[#059669] hover:bg-[#047857] text-white text-sm font-bold shrink-0"
          >
            Launch Liwi
            <ArrowUpRight className="w-4 h-4" />
          </Link>
        </section>
      </main>

      <footer className="border-t border-[#E4E4E7] bg-white">
        <div className="max-w-5xl mx-auto px-4 sm:px-8 py-5 flex flex-wrap items-center justify-between gap-3 text-xs text-[#71717A]">
          <span className="font-medium text-[#09090B]">Liwi</span>
          <span className="inline-flex items-center gap-1.5">
            <Mail className="w-3.5 h-3.5 text-[#059669]" />
            Powered by CoinGecko API, GeckoTerminal, Solana Devnet, Helius RPC, and Resend
          </span>
        </div>
      </footer>
    </div>
  );
}
