import { useEffect, useMemo, useState } from 'react';
import { api } from '../services/api.js';
import { config } from '../config/config.js';
import { useLanguage } from '../context/useLanguage.js';
import useAuth from '../hooks/useAuth.js';
import useToast from '../hooks/useToast.js';
import Sidebar from '../common/Sidebar.jsx';

const CONTRACTS = {
  en: [
    'You may only use this API with funds available in your Fuzz balance.',
    'A transfer is authorized by the account owner and cannot be reversed after it succeeds.',
    'You must provide the recipient’s correct Fuzz Login and protect your API key from disclosure.',
    'Do not use the API for fraud, unlawful activity, harassment, or to evade Fuzz security controls.',
    'A subscription is a one-time purchase, is not automatically renewed, and expires at the time shown.',
    'Fuzz may suspend API access for abuse, security risks, or violations of these terms.',
    'You are responsible for reviewing each transfer and keeping your API integration secure.',
  ],
  ru: [
    'Используйте API только в пределах средств, доступных на вашем балансе Fuzz.',
    'Перевод подтверждается владельцем аккаунта и не может быть отменён после выполнения.',
    'Указывайте верный Fuzz Login получателя и не раскрывайте свой API-ключ.',
    'Запрещено использовать API для мошенничества, незаконных действий, преследования или обхода мер безопасности Fuzz.',
    'Подписка оплачивается один раз, автоматически не продлевается и действует до указанного срока.',
    'Fuzz может приостановить доступ к API при злоупотреблении, угрозе безопасности или нарушении условий.',
    'Вы отвечаете за проверку каждого перевода и безопасность своей интеграции с API.',
  ],
  uz: [
    'API dan faqat Fuzz balansingizdagi mavjud mablag‘ doirasida foydalaning.',
    'Pul o‘tkazmasi akkaunt egasi tomonidan tasdiqlanadi va bajarilgach bekor qilinmaydi.',
    'Qabul qiluvchining to‘g‘ri Fuzz Loginini kiriting va API kalitingizni oshkor qilmang.',
    'API dan firibgarlik, noqonuniy faoliyat, ta’qib yoki Fuzz xavfsizlik choralarini chetlab o‘tish uchun foydalanmang.',
    'Obuna bir marta xarid qilinadi, avtomatik uzaytirilmaydi va ko‘rsatilgan vaqtda tugaydi.',
    'Fuzz suiiste’mol, xavfsizlik xatari yoki ushbu shartlar buzilganda API kirishini to‘xtatishi mumkin.',
    'Har bir o‘tkazmani tekshirish va API integratsiyangiz xavfsizligi uchun o‘zingiz javobgarsiz.',
  ],
};

const TEXT = {
  en: {
    title: 'API Resale Access',
    intro: 'Buy time-limited access with your Fuzz balance, then transfer funds to other users through the API.',
    balance: 'Available balance',
    contract: 'API resale agreement',
    accept: 'I have read and agree to the API resale agreement.',
    acceptButton: 'Accept agreement',
    plans: 'Access plans',
    purchase: 'Buy plan',
    buying: 'Processing…',
    until: 'Active until',
    keyTitle: 'Your API key',
    createKey: 'Create or replace API key',
    keyOneTime: 'Copy this key now. It is shown only once; replacing it invalidates the previous key.',
    copy: 'Copy key',
    copied: 'API key copied',
    guide: 'Transfer endpoint',
    guideText: 'Use the key as X-API-Key and provide a unique X-Idempotency-Key for every transfer.',
    noPlan: 'Purchase an access plan to create an API key.',
    loading: 'Loading…',
    error: 'Could not load API resale details.',
    daily: 'Daily',
    weekly: 'Weekly',
    monthly: 'Monthly',
    seasonal: 'Seasonal',
    yearly: 'Yearly',
  },
  ru: {
    title: 'Доступ к API перепродажи',
    intro: 'Оплатите доступ балансом Fuzz и переводите средства другим пользователям через API.',
    balance: 'Доступный баланс',
    contract: 'Соглашение об API перепродаже',
    accept: 'Я прочитал(а) и принимаю соглашение об API перепродаже.',
    acceptButton: 'Принять соглашение',
    plans: 'Тарифы доступа',
    purchase: 'Купить тариф',
    buying: 'Обработка…',
    until: 'Доступ до',
    keyTitle: 'Ваш API-ключ',
    createKey: 'Создать или заменить API-ключ',
    keyOneTime: 'Скопируйте ключ сейчас. Он показывается один раз; замена отключит предыдущий ключ.',
    copy: 'Копировать ключ',
    copied: 'API-ключ скопирован',
    guide: 'Endpoint переводов',
    guideText: 'Передавайте ключ в X-API-Key и уникальный X-Idempotency-Key для каждого перевода.',
    noPlan: 'Купите тариф доступа, чтобы создать API-ключ.',
    loading: 'Загрузка…',
    error: 'Не удалось загрузить данные API перепродажи.',
    daily: 'День',
    weekly: 'Неделя',
    monthly: 'Месяц',
    seasonal: 'Сезон',
    yearly: 'Год',
  },
  uz: {
    title: 'API orqali qayta sotish',
    intro: 'Fuzz balansingiz orqali muddatli kirish huquqini xarid qiling va API orqali boshqa foydalanuvchilarga mablag‘ o‘tkazing.',
    balance: 'Mavjud balans',
    contract: 'API orqali qayta sotish shartnomasi',
    accept: 'API orqali qayta sotish shartlarini o‘qidim va qabul qilaman.',
    acceptButton: 'Shartlarni qabul qilish',
    plans: 'Kirish rejalari',
    purchase: 'Rejani xarid qilish',
    buying: 'Bajarilmoqda…',
    until: 'Amal qilish muddati',
    keyTitle: 'API kalitingiz',
    createKey: 'API kalit yaratish yoki almashtirish',
    keyOneTime: 'Kalitni hozir nusxalang. U faqat bir marta ko‘rsatiladi; almashtirish eski kalitni bekor qiladi.',
    copy: 'Kalitni nusxalash',
    copied: 'API kaliti nusxalandi',
    guide: 'Pul o‘tkazish manzili',
    guideText: 'X-API-Key sarlavhasidan va har bir o‘tkazma uchun noyob X-Idempotency-Key dan foydalaning.',
    noPlan: 'API kalit yaratish uchun avval kirish rejasini xarid qiling.',
    loading: 'Yuklanmoqda…',
    error: 'API resale ma’lumotlarini yuklab bo‘lmadi.',
    daily: 'Kunlik',
    weekly: 'Haftalik',
    monthly: 'Oylik',
    seasonal: 'Mavsumiy',
    yearly: 'Yillik',
  },
};

const PLAN_DAYS = { daily: 1, weekly: 7, monthly: 30, seasonal: 90, yearly: 365 };

export default function ApiResalePage() {
  const { lang } = useLanguage();
  const { user } = useAuth();
  const { success, error: toastError } = useToast();
  const language = ['en', 'ru', 'uz'].includes(lang) ? lang : 'en';
  const text = TEXT[language];
  const [data, setData] = useState(null);
  const [accepted, setAccepted] = useState(false);
  const [newKey, setNewKey] = useState('');
  const [busy, setBusy] = useState('');
  const [loadError, setLoadError] = useState('');
  const baseUrl = useMemo(() => `${config.apiBaseUrl.replace(/\/+$/, '')}/api/v1`, []);

  const load = async () => {
    try {
      setLoadError('');
      setData(await api.get('/api/account/api-resale'));
    } catch (error) {
      setLoadError(error.message || text.error);
    }
  };

  useEffect(() => { load(); }, []);

  const acceptContract = async () => {
    setBusy('contract');
    try {
      await api.post('/api/account/api-resale/contract', { accepted: true, language });
      setAccepted(false);
      await load();
      success(text.acceptButton);
    } catch (error) {
      toastError(error.message || text.error);
    } finally {
      setBusy('');
    }
  };

  const buyPlan = async (planId) => {
    setBusy(planId);
    try {
      await api.post('/api/account/api-resale/subscribe', { plan_id: planId });
      await load();
      success(text.purchase);
    } catch (error) {
      toastError(error.message || text.error);
    } finally {
      setBusy('');
    }
  };

  const createKey = async () => {
    setBusy('key');
    setNewKey('');
    try {
      const result = await api.post('/api/account/api-resale/keys', {});
      setNewKey(result.key);
      await load();
      success(text.createKey);
    } catch (error) {
      toastError(error.message || text.error);
    } finally {
      setBusy('');
    }
  };

  const copyKey = async () => {
    try {
      await navigator.clipboard.writeText(newKey);
      success(text.copied);
    } catch (error) {
      toastError(error.message || text.error);
    }
  };

  const formatUsd = (amount) => `$${Number(amount).toFixed(2)}`;
  const inputStyle = { width: '18px', height: '18px', accentColor: '#ed3c24' };

  if (!user) return null;

  return (
    <div className="with-sidebar">
      <Sidebar />
      <main style={{ flex: 1, minWidth: 0, padding: '1.5rem', color: '#f5eeee' }}>
        <h1 className="page-title">{text.title}</h1>
        <p style={{ color: '#b9a6a2', lineHeight: 1.6 }}>{text.intro}</p>
        {loadError ? (
          <div role="alert" style={{ color: '#ed5555' }}>{loadError}</div>
        ) : !data ? (
          <p style={{ color: '#b9a6a2' }}>{text.loading}</p>
        ) : (
          <>
            <section style={{ margin: '1.25rem 0', padding: '1rem', background: '#241411', border: '1px solid #48201a', borderRadius: 8 }}>
              <strong>{text.balance}: {formatUsd(data.balance)}</strong>
            </section>

            {!data.contract && (
              <section style={{ marginBottom: '1.25rem', padding: '1rem', background: '#241411', border: '1px solid #48201a', borderRadius: 8 }}>
                <h2 style={{ marginTop: 0 }}>{text.contract}</h2>
                <ul style={{ paddingLeft: '1.4rem', color: '#d8cbc8', lineHeight: 1.65 }}>
                  {CONTRACTS[language].map((term, index) => <li key={index}>{term}</li>)}
                </ul>
                <label style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', margin: '1rem 0', color: '#d8cbc8' }}>
                  <input type="checkbox" checked={accepted} onChange={(event) => setAccepted(event.target.checked)} style={inputStyle} />
                  {text.accept}
                </label>
                <button type="button" className="btn btn-primary" disabled={!accepted || busy === 'contract'} onClick={acceptContract}>
                  {text.acceptButton}
                </button>
              </section>
            )}

            <section style={{ marginBottom: '1.25rem' }}>
              <h2>{text.plans}</h2>
              {data.subscription && (
                <p style={{ color: '#43b581' }}>{text.until}: {new Date(data.subscription.expires_at).toLocaleString()}</p>
              )}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '0.85rem' }}>
                {data.plans.map((plan) => (
                  <article key={plan.id} style={{ padding: '1rem', background: '#241411', border: '1px solid #48201a', borderRadius: 8 }}>
                    <h3 style={{ margin: '0 0 0.5rem' }}>{text[plan.id] || plan.name}</h3>
                    <p style={{ color: '#f0b44d', fontSize: '1.2rem', margin: '0 0 0.8rem' }}>{formatUsd(plan.price_usd)}</p>
                    <p style={{ color: '#b9a6a2', margin: '0 0 1rem' }}>{PLAN_DAYS[plan.id] || plan.duration_days} {language === 'en' ? 'days' : language === 'ru' ? 'дн.' : 'kun'}</p>
                    <button type="button" className="btn btn-primary" disabled={!data.contract || Boolean(busy)} onClick={() => buyPlan(plan.id)}>
                      {busy === plan.id ? text.buying : text.purchase}
                    </button>
                  </article>
                ))}
              </div>
            </section>

            <section style={{ padding: '1rem', background: '#241411', border: '1px solid #48201a', borderRadius: 8 }}>
              <h2 style={{ marginTop: 0 }}>{text.keyTitle}</h2>
              {data.apiKey && <p style={{ color: '#b9a6a2' }}><code>{data.apiKey.key_prefix}••••</code> · {text.until}: {new Date(data.apiKey.expires_at).toLocaleString()}</p>}
              <button type="button" className="btn btn-primary" disabled={!data.contract || !data.subscription || Boolean(busy)} onClick={createKey}>
                {busy === 'key' ? text.buying : text.createKey}
              </button>
              {newKey && (
                <div role="status" style={{ marginTop: '1rem', padding: '1rem', border: '1px solid #43b581', borderRadius: 8 }}>
                  <code style={{ display: 'block', overflowWrap: 'anywhere' }}>{newKey}</code>
                  <p style={{ color: '#b9a6a2' }}>{text.keyOneTime}</p>
                  <button type="button" className="btn btn-secondary" onClick={copyKey}>{text.copy}</button>
                </div>
              )}
              {!data.subscription && <p style={{ color: '#b9a6a2' }}>{text.noPlan}</p>}
            </section>

            <section style={{ marginTop: '1.25rem', padding: '1rem', background: '#19100e', border: '1px solid #48201a', borderRadius: 8 }}>
              <h2 style={{ marginTop: 0 }}>{text.guide}</h2>
              <p style={{ color: '#b9a6a2' }}>{text.guideText}</p>
              <pre style={{ overflowX: 'auto', padding: '0.8rem', background: '#100b0a', color: '#f0b44d', borderRadius: 6 }}>
                {`curl -X POST "${baseUrl}/wallet/transfers" \\\n  -H "X-API-Key: YOUR_API_KEY" \\\n  -H "X-Idempotency-Key: UNIQUE_REQUEST_ID" \\\n  -H "Content-Type: application/json" \\\n  -d '{"recipient":"FUZZ_LOGIN","amount":5.00}'`}
              </pre>
            </section>
          </>
        )}
      </main>
    </div>
  );
}
