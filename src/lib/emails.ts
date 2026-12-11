import { Resend } from "resend";
import { FiatCode, MarketAsset } from "./types";
import { formatFiat, formatPct } from "./currencies";

export interface EmailDispatchResult {
  sent: boolean;
  mode: "resend-live" | "preview-simulated";
  id?: string;
  previewHtml: string;
  subject: string;
  to: string;
  error?: string;
}

function getResendClient(): Resend | null {
  const key = process.env.RESEND_API_KEY?.trim();
  if (!key || key === "re_...") return null;
  return new Resend(key);
}

function wrapHtml(title: string, badge: string, bodyHtml: string): string {
  return `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:24px;background:#F7F8F6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#141816;">
  <div style="max-width:560px;margin:0 auto;background:#FFFFFF;border:1px solid #E5E7E2;border-radius:14px;overflow:hidden;">
    <div style="padding:20px 24px;border-bottom:1px solid #E5E7E2;display:flex;justify-content:space-between;align-items:center;">
      <span style="font-weight:700;font-size:18px;letter-spacing:-0.02em;color:#0E7C5B;">Liwi</span>
      <span style="font-size:12px;background:#E6F4EF;color:#0E7C5B;padding:4px 10px;border-radius:999px;font-weight:600;">${badge}</span>
    </div>
    <div style="padding:24px;">
      <h1 style="margin:0 0 12px 0;font-size:20px;line-height:1.3;color:#141816;">${title}</h1>
      ${bodyHtml}
    </div>
    <div style="padding:16px 24px;background:#F7F8F6;border-top:1px solid #E5E7E2;font-size:12px;color:#5A635E;">
      Live market prices powered by CoinGecko API &amp; GeckoTerminal v2. Sent via Liwi Alerts.
    </div>
  </div>
</body>
</html>`;
}

export async function sendEmailWithFallback(params: {
  to: string;
  subject: string;
  badge: string;
  title: string;
  bodyHtml: string;
}): Promise<EmailDispatchResult> {
  const html = wrapHtml(params.title, params.badge, params.bodyHtml);
  const resend = getResendClient();
  const from = process.env.RESEND_FROM_EMAIL?.trim() || "Liwi <onboarding@resend.dev>";

  if (!resend) {
    return {
      sent: false,
      mode: "preview-simulated",
      previewHtml: html,
      subject: params.subject,
      to: params.to,
      error: "Add RESEND_API_KEY in .env.local to deliver real emails (preview generated below).",
    };
  }

  try {
    const { data, error } = await resend.emails.send({
      from,
      to: [params.to],
      subject: params.subject,
      html,
    });
    if (error) {
      return {
        sent: false,
        mode: "preview-simulated",
        previewHtml: html,
        subject: params.subject,
        to: params.to,
        error: error.message,
      };
    }
    return {
      sent: true,
      mode: "resend-live",
      id: data?.id,
      previewHtml: html,
      subject: params.subject,
      to: params.to,
    };
  } catch (err) {
    return {
      sent: false,
      mode: "preview-simulated",
      previewHtml: html,
      subject: params.subject,
      to: params.to,
      error: err instanceof Error ? err.message : "Failed to dispatch",
    };
  }
}

export function buildPaydayDigestBody(params: {
  monthlySavingsUsd: number;
  currency: FiatCode;
  fxRates: Record<FiatCode, number>;
  assets: MarketAsset[];
}): string {
  const onSale = params.assets.filter((a) => a.valueZone === "on-sale").slice(0, 3);
  const rows = (onSale.length > 0 ? onSale : params.assets.slice(0, 3))
    .map(
      (a) => `
      <tr>
        <td style="padding:10px 0;border-bottom:1px solid #ECEEE9;font-weight:600;">${a.name} (${a.symbol})</td>
        <td style="padding:10px 0;border-bottom:1px solid #ECEEE9;text-align:right;">${formatFiat(a.priceUsd, params.currency, params.fxRates)}</td>
        <td style="padding:10px 0;border-bottom:1px solid #ECEEE9;text-align:right;color:${a.discountVs30dPct <= 0 ? "#0E7C5B" : "#C2591A"};font-weight:600;">
          ${formatPct(a.discountVs30dPct)} vs 30d avg
        </td>
      </tr>`
    )
    .join("");

  return `
    <p style="margin:0 0 16px 0;color:#5A635E;font-size:14px;line-height:1.5;">
      Your payday budget of <strong style="color:#141816;">${formatFiat(params.monthlySavingsUsd, params.currency, params.fxRates)}</strong> is ready to allocate. Here is where your purchasing power stretches furthest today:
    </p>
    <table style="width:100%;border-collapse:collapse;font-size:14px;margin-bottom:16px;">
      <thead>
        <tr style="color:#5A635E;font-size:12px;text-align:left;">
          <th style="padding-bottom:8px;border-bottom:1px solid #E5E7E2;">Asset</th>
          <th style="padding-bottom:8px;border-bottom:1px solid #E5E7E2;text-align:right;">Price</th>
          <th style="padding-bottom:8px;border-bottom:1px solid #E5E7E2;text-align:right;">Value Zone</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>
    <p style="margin:0;font-size:13px;color:#5A635E;">
      Open Liwi to move this month's savings straight into your GoalJars in one click.
    </p>
  `;
}

export function buildGoalJarAlertBody(params: {
  jarName: string;
  assetSymbol: string;
  progressPct: number;
  currentValueFormatted: string;
  targetFormatted: string;
  discountVs30dPct: number;
}): string {
  return `
    <p style="margin:0 0 14px 0;color:#5A635E;font-size:14px;line-height:1.5;">
      Your <strong style="color:#141816;">${params.jarName}</strong> jar is currently at
      <strong style="color:#0E7C5B;">${params.progressPct.toFixed(1)}%</strong>
      (${params.currentValueFormatted} of ${params.targetFormatted}).
    </p>
    <div style="background:#F7F8F6;border:1px solid #E5E7E2;border-radius:10px;padding:14px 16px;margin-bottom:14px;">
      <div style="font-size:13px;color:#5A635E;">Market check for ${params.assetSymbol}</div>
      <div style="font-size:18px;font-weight:700;color:${params.discountVs30dPct <= 0 ? "#0E7C5B" : "#141816"};margin-top:4px;">
        ${formatPct(params.discountVs30dPct)} vs 30-day average
      </div>
      <div style="font-size:13px;color:#5A635E;margin-top:4px;">
        ${params.discountVs30dPct <= -2 ? `Good moment to top up your ${params.jarName} jar at a discount.` : `Steady momentum — stay consistent with your monthly top-up.`}
      </div>
    </div>
  `;
}

export function buildSplitPayBody(params: {
  expenseTitle: string;
  paidBy: string;
  shareFiatFormatted: string;
  shareCryptoFormatted: string;
  walletAddress?: string;
  friendName?: string;
  payUrl?: string;
}): string {
  const greeting = params.friendName
    ? `Hi <strong style="color:#141816;">${params.friendName}</strong>, `
    : "";
  return `
    <p style="margin:0 0 14px 0;color:#5A635E;font-size:14px;line-height:1.5;">
      ${greeting}<strong style="color:#141816;">${params.paidBy}</strong> requested your share for
      <strong style="color:#141816;">${params.expenseTitle}</strong>.
    </p>
    <div style="background:#FDF1E8;border:1px solid #F3D5BD;border-radius:10px;padding:16px;margin-bottom:14px;">
      <div style="font-size:12px;color:#9A4312;font-weight:600;">Your share (locked at live CoinGecko rate)</div>
      <div style="font-size:22px;font-weight:700;color:#141816;margin-top:4px;">${params.shareCryptoFormatted}</div>
      <div style="font-size:14px;color:#5A635E;margin-top:2px;">Equivalent to ${params.shareFiatFormatted}</div>
      ${params.walletAddress
      ? `<div style="margin-top:10px;font-size:12px;color:#5A635E;word-break:break-all;">Escrow / Solana vault: <code style="background:#FFFFFF;padding:2px 6px;border-radius:4px;">${params.walletAddress}</code></div>`
      : ""
    }
    </div>
    ${params.payUrl
      ? `<div style="margin:16px 0;">
            <a href="${params.payUrl}" style="display:inline-block;background:#059669;color:#FFFFFF;text-decoration:none;font-weight:700;font-size:14px;padding:12px 22px;border-radius:999px;">
              Pay ${params.shareFiatFormatted} on Solana Devnet
            </a>
            <div style="margin-top:8px;font-size:12px;color:#7F1D1D;">
              This payment link expires in 30 minutes. Please do not send funds after it expires.
            </div>
          </div>`
      : ""
    }
  `;
}
