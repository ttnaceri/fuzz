const TOP_UP_ACTION = /(?:to['’]?ldir|toldirish|top[\s-]*up|refill|add|fill)/;
const BALANCE_REFERENCE = /(?:balans|balance|wallet|hamyon)/;
const BALANCE_READ = /(?:ko['’]?r|ko‘rsat|qancha|necha|show|check|view|current|how much|what(?:'s| is))/;
const ACCOUNT_MUTATION = /(?:set|change|transfer|send|o['’]?zgartir|o‘tkaz|yubor|debit|deduct)/;
const SAFE_NAVIGATION = /(?:open|och(?:ib|ing)?|go to|navigate|show me|kir|o‘t|ot)/;
const AMOUNT = /\$\s*(\d+(?:[.,]\d{1,2})?)|(\d+(?:[.,]\d{1,2})?)\s*(?:usd|dollars?|dollari?)/i;
const MAX_PREPARED_TOP_UP_USD = 5000;

const PAGES = [
  { path: '/store', terms: ['store', 'shop', "do'kon", 'dokon'] },
  { path: '/library', terms: ['library', 'kutubxona'] },
  { path: '/purchases', terms: ['purchases', 'purchase history', 'xaridlar tarixi'] },
  { path: '/marketplace', terms: ['marketplace', 'bozor'] },
  { path: '/about', terms: ['about', 'haqida'] },
  { path: '/wallet/topup', terms: ['wallet', 'hamyon', 'top up', 'topup'] },
];

export function parseAssistantIntent(value) {
  const prompt = String(value || '').trim().toLowerCase().replace(/[‘’`]/g, "'");
  if (!prompt || prompt.length > 240) return { type: 'unsupported' };

  if (BALANCE_REFERENCE.test(prompt) && TOP_UP_ACTION.test(prompt)) {
    const match = prompt.match(AMOUNT);
    if (!match) return { type: 'clarify_top_up' };
    const amount = Number((match[1] || match[2]).replace(',', '.'));
    if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_PREPARED_TOP_UP_USD) {
      return { type: 'unsupported' };
    }
    return { type: 'prepare_top_up', amount: Math.round(amount * 100) / 100 };
  }

  if (BALANCE_REFERENCE.test(prompt)) {
    if (ACCOUNT_MUTATION.test(prompt)) return { type: 'unsupported' };
    if (BALANCE_READ.test(prompt)) return { type: 'read_balance' };
  }

  if (SAFE_NAVIGATION.test(prompt)) {
    const page = PAGES.find(({ terms }) => terms.some((term) => prompt.includes(term)));
    if (page) return { type: 'navigate', path: page.path };
  }

  return { type: 'unsupported' };
}
