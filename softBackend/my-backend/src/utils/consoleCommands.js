export function formatPurchaseHistory(payments) {
  if (payments.length === 0) return 'Xaridlar tarixi bo‘sh.';

  const recentPayments = payments.slice(0, 5);
  const paymentLines = recentPayments.map((payment) => {
    const timestamp = Date.parse(payment.created_at);
    const date = Number.isNaN(timestamp)
      ? String(payment.created_at || 'Sana yo‘q')
      : new Date(timestamp).toISOString().slice(0, 10);
    const amount = Number(payment.amount_usd);
    const amountLabel = Number.isFinite(amount) ? `$${amount.toFixed(2)}` : 'Summa yo‘q';
    const stars = Number(payment.stars_paid) > 0 ? ` · ${payment.stars_paid} ⭐` : '';
    return `${date} — ${amountLabel}${stars}`;
  });

  return `So‘nggi ${recentPayments.length} ta xarid:\n${paymentLines.join('\n')}`;
}
