import { getConsoleMessages } from './consoleLocalization.js';

export function formatPurchaseHistory(payments, language = 'uz') {
  const text = getConsoleMessages(language);
  if (payments.length === 0) return text.purchasesEmpty;

  const recentPayments = payments.slice(0, 5);
  const paymentLines = recentPayments.map((payment) => {
    const timestamp = Date.parse(payment.created_at);
    const date = Number.isNaN(timestamp)
      ? String(payment.created_at || text.noDate)
      : new Date(timestamp).toISOString().slice(0, 10);
    const amount = Number(payment.amount_usd);
    const amountLabel = Number.isFinite(amount) ? `$${amount.toFixed(2)}` : text.noAmount;
    const stars = Number(payment.stars_paid) > 0 ? ` · ${payment.stars_paid} ⭐` : '';
    return `${date} — ${amountLabel}${stars}`;
  });

  return `${text.purchaseHeader(recentPayments.length)}\n${paymentLines.join('\n')}`;
}
