import { useCallback, useEffect, useState } from 'react';
import { api } from '../services/api.js';
import { useLanguage } from '../context/useLanguage.js';
import useAuth from '../hooks/useAuth.js';
import useToast from '../hooks/useToast.js';
import { realtimeClient } from '../services/realtimeClient.js';

const TABS = ['resellerDashboard', 'resellerServices', 'resellerOrders', 'resellerTransactions', 'resellerApi'];
const cardStyle = {
  marginBottom: '1rem',
  padding: '1rem',
  border: '1px solid #48201a',
  borderRadius: 8,
  background: '#241411',
  color: '#f5eeee',
};
const fieldStyle = {
  width: '100%',
  padding: '0.65rem',
  border: '1px solid #48201a',
  borderRadius: 5,
  color: '#f5eeee',
  background: '#100b0a',
};

function formatUsd(amount) {
  const value = Number(amount);
  return Number.isFinite(value) ? `$${value.toFixed(2)}` : '$0.00';
}

function Status({ value }) {
  const colors = {
    approved: '#64c784',
    completed: '#64c784',
    refunded: '#84a9ff',
    processing: '#f0b44d',
    pending: '#f0b44d',
    failed: '#ff7777',
    rejected: '#ff7777',
    suspended: '#ff7777',
  };
  return <span style={{ color: colors[value] || '#b9a6a2', textTransform: 'capitalize' }}>{value}</span>;
}

export default function ResellerDashboardPage() {
  const { t, lang } = useLanguage();
  const { user } = useAuth();
  const { success, error: toastError } = useToast();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [loadError, setLoadError] = useState('');
  const [activeTab, setActiveTab] = useState('resellerDashboard');
  const [fundAmount, setFundAmount] = useState('');
  const [priceDrafts, setPriceDrafts] = useState({});
  const [selectedService, setSelectedService] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [target, setTarget] = useState('');
  const [newKey, setNewKey] = useState('');

  const load = useCallback(async () => {
    try {
      setLoadError('');
      setData(await api.get('/api/reseller/dashboard'));
    } catch (error) {
      setLoadError(error.message || t('wallet.resellerLoadError'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    load();
    return realtimeClient.subscribeWithFallback(['reseller.updated'], load, 60_000);
  }, [load]);

  useEffect(() => {
    if (!selectedService && data?.services?.length) {
      setSelectedService(data.services[0].id);
      setQuantity(String(data.services[0].minAmount));
    }
  }, [data?.services, selectedService]);

  const runAction = async (name, action, successText) => {
    setBusy(name);
    try {
      await action();
      if (successText) success(successText);
      await load();
    } catch (error) {
      toastError(error.message || t('wallet.resellerLoadError'));
    } finally {
      setBusy('');
    }
  };

  const apply = () => runAction('apply', () => api.post('/api/reseller/apply', {}), t('wallet.resellerApply'));

  const fund = (event) => {
    event.preventDefault();
    runAction('fund', () => api.post('/api/reseller/fund', {
      amount: Number(fundAmount),
    }, {
      headers: { 'X-Idempotency-Key': crypto.randomUUID() },
    }), t('wallet.resellerFund'));
    setFundAmount('');
  };

  const savePrice = (service) => runAction(`price:${service.id}`, () => api.put(
    `/api/reseller/services/${encodeURIComponent(service.id)}/price`,
    { retail_price: Number(priceDrafts[service.id] ?? service.retailPrice) },
  ), t('wallet.resellerSavePrice'));

  const createKey = () => {
    setNewKey('');
    runAction('key', async () => {
      const result = await api.post('/api/reseller/api-keys', {});
      setNewKey(result.key);
    }, t('wallet.resellerCreateKey'));
  };

  const revokeKey = (id) => runAction('revoke-key', () => api.delete(
    `/api/reseller/api-keys/${encodeURIComponent(id)}`,
  ), t('wallet.resellerRevokeKey'));

  const placeOrder = (event) => {
    event.preventDefault();
    if (!data?.providerAvailable) return;
    runAction('order', () => api.post('/api/reseller/orders', {
      service_id: selectedService,
      quantity: Number(quantity),
      target,
    }, {
      headers: { 'X-Idempotency-Key': crypto.randomUUID() },
    }), t('wallet.resellerPlaceOrder'));
    setTarget('');
  };

  const copyKey = async () => {
    try {
      await navigator.clipboard.writeText(newKey);
      success(t('wallet.resellerCopyKey'));
    } catch (error) {
      toastError(error.message || t('wallet.resellerCopyKey'));
    }
  };

  const account = data?.account;
  const approved = account?.status === 'approved';
  const textColor = '#b9a6a2';
  const tableStyle = { width: '100%', borderCollapse: 'collapse', minWidth: 650 };
  const cellStyle = { padding: '0.65rem', borderBottom: '1px solid #48201a', textAlign: 'left', verticalAlign: 'top' };

  if (loading) return <p style={{ color: textColor }}>{t('common.loading')}</p>;
  if (loadError && !data) return <div role="alert" style={{ color: '#ff7777' }}>{loadError}</div>;

  return (
    <div style={{ display: 'flex', gap: '1rem', alignItems: 'flex-start', flexWrap: 'wrap' }}>
      <main style={{ flex: '1 1 680px', minWidth: 0, padding: '1rem 0', color: '#f5eeee' }}>
        <div style={{ display: 'flex', gap: '1rem', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <div>
            <h1 className="page-title">{t('wallet.resellerTitle')}</h1>
            <p style={{ marginTop: 0, color: textColor }}>{t('wallet.resellerIntro')}</p>
          </div>
          <button type="button" className="btn btn-secondary" onClick={load}>{t('wallet.resellerReload')}</button>
        </div>
        {loadError && <p role="alert" style={{ color: '#ff7777' }}>{loadError}</p>}

        {!account ? (
          <section style={cardStyle}>
            <p style={{ color: textColor }}>{t('wallet.resellerIntro')}</p>
            <button type="button" className="btn btn-primary" disabled={Boolean(busy)} onClick={apply}>
              {busy === 'apply' ? t('common.loading') : t('wallet.resellerApply')}
            </button>
          </section>
        ) : (
          <>
            <section style={{ ...cardStyle, display: 'flex', gap: '1rem', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}>
              <div>
                <strong>{t('wallet.resellerWallet')}: {formatUsd(account.balance)}</strong>
                <p style={{ margin: '0.35rem 0 0', color: textColor }}>
                  {t('wallet.resellerFundsFromWallet')}: {formatUsd(user?.balance)}
                </p>
              </div>
              <Status value={account.status} />
            </section>

            {account.status === 'pending' && <p role="status" style={{ color: textColor }}>{t('wallet.resellerPending')}</p>}
            {account.status === 'rejected' && (
              <section style={cardStyle}>
                <p>{t('wallet.resellerRejected')}</p>
                <button type="button" className="btn btn-primary" disabled={Boolean(busy)} onClick={apply}>{t('wallet.resellerApply')}</button>
              </section>
            )}
            {account.status === 'suspended' && <p role="status" style={{ color: '#ff7777' }}>{t('wallet.resellerSuspended')}</p>}

            {approved && (
              <>
                <form onSubmit={fund} style={{ ...cardStyle, display: 'grid', gridTemplateColumns: 'minmax(150px, 1fr) auto', gap: '0.75rem', alignItems: 'end' }}>
                  <label style={{ color: textColor }}>
                    {t('wallet.amount')} (USD)
                    <input
                      type="number"
                      min="0.01"
                      max="10000"
                      step="0.01"
                      required
                      value={fundAmount}
                      onChange={(event) => setFundAmount(event.target.value)}
                      style={{ ...fieldStyle, display: 'block', marginTop: '0.4rem' }}
                    />
                  </label>
                  <button type="submit" className="btn btn-primary" disabled={Boolean(busy) || Number(fundAmount) > Number(user?.balance || 0)}>
                    {busy === 'fund' ? t('common.loading') : t('wallet.resellerFund')}
                  </button>
                </form>

                <nav aria-label={t('wallet.resellerTitle')} style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', margin: '1rem 0' }}>
                  {TABS.map((tab) => (
                    <button
                      key={tab}
                      type="button"
                      aria-pressed={activeTab === tab}
                      className={activeTab === tab ? 'btn btn-primary' : 'btn btn-secondary'}
                      onClick={() => setActiveTab(tab)}
                    >
                      {t(`wallet.${tab}`)}
                    </button>
                  ))}
                </nav>

                {activeTab === 'resellerDashboard' && (
                  <>
                    {!data.providerAvailable && (
                      <p role="status" style={{ ...cardStyle, color: '#f0b44d' }}>{t('wallet.resellerProviderUnavailable')}</p>
                    )}
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(145px, 1fr))', gap: '0.7rem' }}>
                      {[
                        [t('wallet.resellerRevenue'), formatUsd(data.stats?.revenue)],
                        [t('wallet.resellerCost'), formatUsd(data.stats?.cost)],
                        [t('wallet.resellerProfit'), formatUsd(data.stats?.profit)],
                        [t('wallet.resellerTodayProfit'), formatUsd(data.stats?.todayProfit)],
                        [t('wallet.resellerOrderCount'), data.stats?.orderCount || 0],
                      ].map(([label, value]) => (
                        <article key={label} style={{ ...cardStyle, margin: 0 }}>
                          <small style={{ color: textColor }}>{label}</small>
                          <strong style={{ display: 'block', marginTop: '0.4rem', fontSize: '1.1rem' }}>{value}</strong>
                        </article>
                      ))}
                    </div>
                  </>
                )}

                {activeTab === 'resellerServices' && (
                  <section style={cardStyle}>
                    <h2>{t('wallet.resellerServices')}</h2>
                    {!data.services?.length ? <p style={{ color: textColor }}>{t('wallet.resellerNoServices')}</p> : (
                      <div style={{ overflowX: 'auto' }}>
                        <table style={tableStyle}>
                          <thead><tr>{[t('admin.resellerName'), t('admin.resellerMin'), t('admin.resellerMax'), t('wallet.resellerCost'), t('wallet.resellerRetailPrice'), ''].map((head) => <th key={head} style={cellStyle}>{head}</th>)}</tr></thead>
                          <tbody>{data.services.map((service) => (
                            <tr key={service.id}>
                              <td style={cellStyle}><strong>{service.name}</strong><br /><small style={{ color: textColor }}>{service.description}</small></td>
                              <td style={cellStyle}>{service.minAmount}</td>
                              <td style={cellStyle}>{service.maxAmount}</td>
                              <td style={cellStyle}>{formatUsd(service.wholesalePrice)}</td>
                              <td style={cellStyle}>
                                <input
                                  type="number"
                                  min={service.wholesalePrice}
                                  step="0.01"
                                  value={priceDrafts[service.id] ?? service.retailPrice}
                                  onChange={(event) => setPriceDrafts((current) => ({ ...current, [service.id]: event.target.value }))}
                                  style={{ ...fieldStyle, minWidth: 120 }}
                                />
                              </td>
                              <td style={cellStyle}>
                                <button type="button" className="btn btn-secondary" disabled={Boolean(busy)} onClick={() => savePrice(service)}>
                                  {t('wallet.resellerSavePrice')}
                                </button>
                              </td>
                            </tr>
                          ))}</tbody>
                        </table>
                      </div>
                    )}
                  </section>
                )}

                {activeTab === 'resellerOrders' && (
                  <>
                    <form onSubmit={placeOrder} style={cardStyle}>
                      <h2>{t('wallet.resellerPlaceOrder')}</h2>
                      {!data.providerAvailable && <p style={{ color: '#f0b44d' }}>{t('wallet.resellerOrderUnavailable')}</p>}
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '0.7rem' }}>
                        <label style={{ color: textColor }}>
                          {t('wallet.resellerServices')}
                          <select value={selectedService} onChange={(event) => setSelectedService(event.target.value)} style={{ ...fieldStyle, display: 'block', marginTop: '0.4rem' }}>
                            {data.services?.map((service) => <option key={service.id} value={service.id}>{service.name}</option>)}
                          </select>
                        </label>
                        <label style={{ color: textColor }}>
                          {t('wallet.resellerQuantity')}
                          <input type="number" min="1" step="1" required value={quantity} onChange={(event) => setQuantity(event.target.value)} style={{ ...fieldStyle, display: 'block', marginTop: '0.4rem' }} />
                        </label>
                        <label style={{ color: textColor }}>
                          {t('wallet.resellerOrderTarget')}
                          <input maxLength="256" required value={target} onChange={(event) => setTarget(event.target.value)} style={{ ...fieldStyle, display: 'block', marginTop: '0.4rem' }} />
                        </label>
                      </div>
                      <button type="submit" className="btn btn-primary" disabled={!data.providerAvailable || !data.services?.length || Boolean(busy)} style={{ marginTop: '0.8rem' }}>
                        {t('wallet.resellerPlaceOrder')}
                      </button>
                    </form>
                    <section style={cardStyle}>
                      <h2>{t('wallet.resellerOrders')}</h2>
                      {!data.orders?.length ? <p style={{ color: textColor }}>{t('wallet.resellerEmpty')}</p> : (
                        <div style={{ overflowX: 'auto' }}>
                          <table style={tableStyle}>
                            <thead><tr>{['ID', t('admin.resellerName'), t('wallet.resellerQuantity'), t('wallet.resellerCost'), t('wallet.resellerProfit'), t('admin.resellerStatus')].map((head) => <th key={head} style={cellStyle}>{head}</th>)}</tr></thead>
                            <tbody>{data.orders.map((order) => (
                              <tr key={order.id}>
                                <td style={cellStyle}><code>{order.id.slice(0, 8)}</code><br /><small style={{ color: textColor }}>{new Date(order.createdAt).toLocaleString(lang)}</small></td>
                                <td style={cellStyle}>{order.serviceName}<br /><small style={{ color: textColor }}>{order.target}</small></td>
                                <td style={cellStyle}>{order.quantity}</td>
                                <td style={cellStyle}>{formatUsd(order.cost)}</td>
                                <td style={cellStyle}>{formatUsd(order.profit)}</td>
                                <td style={cellStyle}><Status value={order.status} /></td>
                              </tr>
                            ))}</tbody>
                          </table>
                        </div>
                      )}
                    </section>
                  </>
                )}

                {activeTab === 'resellerTransactions' && (
                  <section style={cardStyle}>
                    <h2>{t('wallet.resellerTransactions')}</h2>
                    {!data.transactions?.length ? <p style={{ color: textColor }}>{t('wallet.resellerEmpty')}</p> : (
                      <div style={{ overflowX: 'auto' }}>
                        <table style={tableStyle}>
                          <thead><tr>{['ID', t('admin.resellerStatus'), t('wallet.amount'), t('wallet.resellerWallet'), t('wallet.history')].map((head) => <th key={head} style={cellStyle}>{head}</th>)}</tr></thead>
                          <tbody>{data.transactions.map((transaction) => (
                            <tr key={transaction.id}>
                              <td style={cellStyle}><code>{transaction.id.slice(0, 8)}</code></td>
                              <td style={cellStyle}>{transaction.type}</td>
                              <td style={{ ...cellStyle, color: transaction.amount < 0 ? '#ff9c8b' : '#64c784' }}>{formatUsd(transaction.amount)}</td>
                              <td style={cellStyle}>{formatUsd(transaction.balanceAfter)}</td>
                              <td style={cellStyle}>{transaction.description}<br /><small style={{ color: textColor }}>{new Date(transaction.createdAt).toLocaleString(lang)}</small></td>
                            </tr>
                          ))}</tbody>
                        </table>
                      </div>
                    )}
                  </section>
                )}

                {activeTab === 'resellerApi' && (
                  <section style={cardStyle}>
                    <h2>{t('wallet.resellerApi')}</h2>
                    <p style={{ color: textColor }}>{t('wallet.resellerApiKey')}</p>
                    {data.apiKey ? (
                      <p><code>{data.apiKey.prefix}••••••</code> · {data.apiKey.lastUsedAt || data.apiKey.createdAt}</p>
                    ) : <p style={{ color: textColor }}>{t('wallet.resellerNoApiKey')}</p>}
                    <button type="button" className="btn btn-primary" disabled={Boolean(busy)} onClick={createKey}>
                      {t('wallet.resellerCreateKey')}
                    </button>
                    {data.apiKey && (
                      <button type="button" className="btn btn-secondary" disabled={Boolean(busy)} onClick={() => revokeKey(data.apiKey.id)} style={{ marginLeft: '0.5rem' }}>
                        {t('wallet.resellerRevokeKey')}
                      </button>
                    )}
                    {newKey && (
                      <div role="status" style={{ marginTop: '1rem', padding: '0.8rem', border: '1px solid #64c784', borderRadius: 6 }}>
                        <code style={{ display: 'block', overflowWrap: 'anywhere' }}>{newKey}</code>
                        <p style={{ color: textColor }}>{t('wallet.resellerKeyOneTime')}</p>
                        <button type="button" className="btn btn-secondary" onClick={copyKey}>{t('wallet.resellerCopyKey')}</button>
                      </div>
                    )}
                  </section>
                )}
              </>
            )}
          </>
        )}
      </main>
    </div>
  );
}
