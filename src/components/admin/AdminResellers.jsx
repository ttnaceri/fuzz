import { useCallback, useEffect, useState } from 'react';
import { api } from '../services/api.js';
import { useLanguage } from '../context/useLanguage.js';
import useToast from '../hooks/useToast.js';

const TABS = ['resellerAccounts', 'resellerServices', 'resellerOrders', 'resellerKeys', 'resellerAudit'];
const inputStyle = {
  width: '100%',
  padding: '0.55rem',
  border: '1px solid #48201a',
  borderRadius: 5,
  color: '#f5eeee',
  background: '#100b0a',
};
const cellStyle = { padding: '0.6rem', borderBottom: '1px solid #48201a', textAlign: 'left', verticalAlign: 'top' };
const buttonStyle = { padding: '0.45rem 0.65rem', border: '1px solid #6b3024', borderRadius: 5, color: '#f5eeee', background: '#3a1c16', cursor: 'pointer' };

function formatUsd(value) {
  return `$${Number(value || 0).toFixed(2)}`;
}

export default function AdminResellers() {
  const { t } = useLanguage();
  const { success, error: toastError } = useToast();
  const [accounts, setAccounts] = useState([]);
  const [services, setServices] = useState([]);
  const [keys, setKeys] = useState([]);
  const [orders, setOrders] = useState([]);
  const [logs, setLogs] = useState([]);
  const [activeTab, setActiveTab] = useState(TABS[0]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [serviceId, setServiceId] = useState('');
  const [serviceForm, setServiceForm] = useState({
    name: '',
    description: '',
    min_amount: '1',
    max_amount: '100',
    wholesale_price_usd: '',
    suggested_retail_price_usd: '',
    status: 'disabled',
  });
  const [balanceForms, setBalanceForms] = useState({});
  const [refundReasons, setRefundReasons] = useState({});

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [accountData, serviceData, keyData, orderData, auditData] = await Promise.all([
        api.get('/api/admin/resellers/accounts'),
        api.get('/api/admin/resellers/services'),
        api.get('/api/admin/resellers/keys'),
        api.get('/api/admin/resellers/orders'),
        api.get('/api/admin/resellers/audit'),
      ]);
      setAccounts(accountData.accounts || []);
      setServices(serviceData.services || []);
      setKeys(keyData.keys || []);
      setOrders(orderData.orders || []);
      setLogs(auditData.logs || []);
    } catch (error) {
      toastError(error.message || t('admin.resellerLoadError'));
    } finally {
      setLoading(false);
    }
  }, [t, toastError]);

  useEffect(() => { load(); }, [load]);

  const perform = async (name, action, message) => {
    setBusy(name);
    try {
      await action();
      success(message);
      await load();
      return true;
    } catch (error) {
      toastError(error.message || t('admin.resellerLoadError'));
      return false;
    } finally {
      setBusy('');
    }
  };

  const changeStatus = (account, status) => perform(
    `status:${account.id}`,
    () => api.patch(`/api/admin/resellers/accounts/${encodeURIComponent(account.id)}/status`, { status }),
    t({
      approved: 'admin.resellerApprove',
      rejected: 'admin.resellerReject',
      suspended: 'admin.resellerSuspend',
    }[status]),
  );

  const changeBalance = (account, direction) => {
    const form = balanceForms[account.id] || {};
    perform(
      `balance:${account.id}`,
      () => api.post(`/api/admin/resellers/accounts/${encodeURIComponent(account.id)}/balance`, {
        amount: Number(form.amount),
        direction,
        reason: form.reason,
      }),
      t('admin.resellerAdjust'),
    );
  };

  const resetServiceForm = () => {
    setServiceId('');
    setServiceForm({
      name: '',
      description: '',
      min_amount: '1',
      max_amount: '100',
      wholesale_price_usd: '',
      suggested_retail_price_usd: '',
      status: 'disabled',
    });
  };

  const editService = (service) => {
    setServiceId(service.id);
    setServiceForm({
      name: service.name,
      description: service.description,
      min_amount: String(service.minAmount),
      max_amount: String(service.maxAmount),
      wholesale_price_usd: String(service.wholesalePrice),
      suggested_retail_price_usd: String(service.suggestedRetailPrice),
      status: service.status,
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const saveService = (event) => {
    event.preventDefault();
    const request = serviceId
      ? api.put(`/api/admin/resellers/services/${encodeURIComponent(serviceId)}`, serviceForm)
      : api.post('/api/admin/resellers/services', serviceForm);
    perform('service', () => request, t(serviceId ? 'admin.resellerSaveService' : 'admin.resellerCreateService'))
      .then((saved) => { if (saved) resetServiceForm(); });
  };

  const revokeKey = (key) => perform(
    `key:${key.id}`,
    () => api.delete(`/api/admin/resellers/keys/${encodeURIComponent(key.id)}`),
    t('wallet.resellerRevokeKey'),
  );

  const refundOrder = (order) => perform(
    `refund:${order.id}`,
    () => api.post(`/api/admin/resellers/orders/${encodeURIComponent(order.id)}/refund`, {
      reason: refundReasons[order.id],
    }),
    t('admin.resellerRefund'),
  );

  const table = (heads, rows) => (
    <div style={{ overflowX: 'auto', border: '1px solid #48201a', borderRadius: 7 }}>
      <table style={{ width: '100%', minWidth: 760, borderCollapse: 'collapse', color: '#f5eeee' }}>
        <thead><tr>{heads.map((head) => <th key={head} style={cellStyle}>{head}</th>)}</tr></thead>
        <tbody>{rows.length ? rows : (
          <tr><td colSpan={heads.length} style={{ ...cellStyle, color: '#b9a6a2' }}>{t('admin.resellerNoData')}</td></tr>
        )}</tbody>
      </table>
    </div>
  );

  return (
    <div style={{ color: '#f5eeee' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '1rem', flexWrap: 'wrap' }}>
        <div>
          <h1 style={{ marginBottom: '0.5rem' }}>{t('admin.resellers')}</h1>
          <p style={{ color: '#b9a6a2', marginTop: 0 }}>{t('admin.resellerIntro')}</p>
        </div>
        <button type="button" style={buttonStyle} onClick={load}>{t('wallet.resellerReload')}</button>
      </div>

      <nav aria-label={t('admin.resellers')} style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap', margin: '1rem 0' }}>
        {TABS.map((tab) => (
          <button key={tab} type="button" style={{ ...buttonStyle, background: activeTab === tab ? '#7d2c20' : '#241411' }} onClick={() => setActiveTab(tab)}>
            {t(`admin.${tab}`)}
          </button>
        ))}
      </nav>

      {loading ? <p>{t('common.loading')}</p> : (
        <>
          {activeTab === 'resellerAccounts' && table(
            ['User', 'Fuzz Login', t('admin.resellerStatus'), t('wallet.resellerWallet'), t('wallet.resellerOrderCount'), 'Actions'],
            accounts.map((account) => (
              <tr key={account.id}>
                <td style={cellStyle}>{account.username}<br /><small style={{ color: '#b9a6a2' }}>{account.email}</small></td>
                <td style={cellStyle}>{account.fuzzLogin || '—'}</td>
                <td style={cellStyle}>{account.status}</td>
                <td style={cellStyle}>{formatUsd(account.balance)}<br /><small style={{ color: '#b9a6a2' }}>{t('wallet.resellerCost')}: {formatUsd(account.totalSpent)}</small></td>
                <td style={cellStyle}>{account.orderCount} · {account.activeKeys} API</td>
                <td style={{ ...cellStyle, minWidth: 270 }}>
                  <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap' }}>
                    {['approved', 'rejected', 'suspended'].map((status) => (
                      <button key={status} type="button" style={buttonStyle} disabled={Boolean(busy) || account.status === status} onClick={() => changeStatus(account, status)}>
                        {t({
                          approved: 'admin.resellerApprove',
                          rejected: 'admin.resellerReject',
                          suspended: 'admin.resellerSuspend',
                        }[status])}
                      </button>
                    ))}
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '80px 1fr', gap: '0.35rem', marginTop: '0.5rem' }}>
                    <input
                      type="number"
                      min="0.01"
                      step="0.01"
                      placeholder="USD"
                      value={balanceForms[account.id]?.amount || ''}
                      onChange={(event) => setBalanceForms((current) => ({ ...current, [account.id]: { ...current[account.id], amount: event.target.value } }))}
                      style={inputStyle}
                    />
                    <input
                      maxLength="300"
                      placeholder={t('admin.resellerReason')}
                      value={balanceForms[account.id]?.reason || ''}
                      onChange={(event) => setBalanceForms((current) => ({ ...current, [account.id]: { ...current[account.id], reason: event.target.value } }))}
                      style={inputStyle}
                    />
                  </div>
                  <div style={{ display: 'flex', gap: '0.35rem', marginTop: '0.35rem' }}>
                    <button type="button" style={buttonStyle} disabled={Boolean(busy)} onClick={() => changeBalance(account, 'credit')}>{t('admin.resellerCredit')}</button>
                    <button type="button" style={buttonStyle} disabled={Boolean(busy)} onClick={() => changeBalance(account, 'debit')}>{t('admin.resellerDebit')}</button>
                  </div>
                </td>
              </tr>
            )),
          )}

          {activeTab === 'resellerServices' && (
            <>
              <form onSubmit={saveService} style={{ marginBottom: '1rem', padding: '1rem', border: '1px solid #48201a', borderRadius: 7, background: '#241411' }}>
                <h2 style={{ marginTop: 0 }}>{t(serviceId ? 'admin.resellerSaveService' : 'admin.resellerCreateService')}</h2>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '0.6rem' }}>
                  <label>{t('admin.resellerName')}<input required maxLength="120" value={serviceForm.name} onChange={(event) => setServiceForm({ ...serviceForm, name: event.target.value })} style={inputStyle} /></label>
                  <label>{t('admin.resellerMin')}<input required type="number" min="1" step="1" value={serviceForm.min_amount} onChange={(event) => setServiceForm({ ...serviceForm, min_amount: event.target.value })} style={inputStyle} /></label>
                  <label>{t('admin.resellerMax')}<input required type="number" min="1" step="1" value={serviceForm.max_amount} onChange={(event) => setServiceForm({ ...serviceForm, max_amount: event.target.value })} style={inputStyle} /></label>
                  <label>{t('admin.resellerWholesale')}<input required type="number" min="0.01" step="0.01" value={serviceForm.wholesale_price_usd} onChange={(event) => setServiceForm({ ...serviceForm, wholesale_price_usd: event.target.value })} style={inputStyle} /></label>
                  <label>{t('admin.resellerSuggested')}<input required type="number" min="0.01" step="0.01" value={serviceForm.suggested_retail_price_usd} onChange={(event) => setServiceForm({ ...serviceForm, suggested_retail_price_usd: event.target.value })} style={inputStyle} /></label>
                  <label>{t('admin.resellerStatus')}
                    <select value={serviceForm.status} onChange={(event) => setServiceForm({ ...serviceForm, status: event.target.value })} style={inputStyle}>
                      <option value="disabled">Disabled</option><option value="active">Active</option>
                    </select>
                  </label>
                </div>
                <label style={{ display: 'block', marginTop: '0.6rem' }}>{t('admin.resellerDescription')}<textarea maxLength="1500" value={serviceForm.description} onChange={(event) => setServiceForm({ ...serviceForm, description: event.target.value })} style={{ ...inputStyle, minHeight: 75 }} /></label>
                <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.75rem' }}>
                  <button type="submit" style={buttonStyle} disabled={Boolean(busy)}>{t(serviceId ? 'admin.resellerSaveService' : 'admin.resellerCreateService')}</button>
                  {serviceId && <button type="button" style={buttonStyle} onClick={resetServiceForm}>{t('admin.resellerEdit')} ×</button>}
                </div>
              </form>
              {table(
                [t('admin.resellerName'), t('admin.resellerMin'), t('admin.resellerMax'), t('admin.resellerWholesale'), t('admin.resellerSuggested'), t('admin.resellerStatus'), ''],
                services.map((service) => (
                  <tr key={service.id}>
                    <td style={cellStyle}>{service.name}<br /><small style={{ color: '#b9a6a2' }}>{service.description}</small></td>
                    <td style={cellStyle}>{service.minAmount}</td>
                    <td style={cellStyle}>{service.maxAmount}</td>
                    <td style={cellStyle}>{formatUsd(service.wholesalePrice)}</td>
                    <td style={cellStyle}>{formatUsd(service.suggestedRetailPrice)}</td>
                    <td style={cellStyle}>{service.status}</td>
                    <td style={cellStyle}><button type="button" style={buttonStyle} onClick={() => editService(service)}>{t('admin.resellerEdit')}</button></td>
                  </tr>
                )),
              )}
            </>
          )}

          {activeTab === 'resellerOrders' && table(
            ['ID', 'Reseller', t('admin.resellerName'), 'Target', t('wallet.resellerQuantity'), t('wallet.resellerCost'), t('wallet.resellerRevenue'), t('wallet.resellerProfit'), t('admin.resellerStatus'), ''],
            orders.map((order) => (
              <tr key={order.id}>
                <td style={cellStyle}><code>{order.id.slice(0, 8)}</code></td>
                <td style={cellStyle}>{order.fuzz_login}</td>
                <td style={cellStyle}>{order.service_name}</td>
                <td style={cellStyle}>{order.target}</td>
                <td style={cellStyle}>{order.quantity}</td>
                <td style={cellStyle}>{formatUsd(order.cost)}</td>
                <td style={cellStyle}>{formatUsd(order.revenue)}</td>
                <td style={cellStyle}>{formatUsd(order.profit)}</td>
                <td style={cellStyle}>{order.status}</td>
                <td style={{ ...cellStyle, minWidth: 180 }}>
                  {order.status !== 'refunded' && (
                    <>
                      <input
                        maxLength="300"
                        placeholder={t('admin.resellerReason')}
                        value={refundReasons[order.id] || ''}
                        onChange={(event) => setRefundReasons((current) => ({ ...current, [order.id]: event.target.value }))}
                        style={inputStyle}
                      />
                      <button type="button" style={{ ...buttonStyle, marginTop: '0.3rem' }} disabled={Boolean(busy) || (refundReasons[order.id] || '').trim().length < 3} onClick={() => refundOrder(order)}>
                        {t('admin.resellerRefund')}
                      </button>
                    </>
                  )}
                </td>
              </tr>
            )),
          )}

          {activeTab === 'resellerKeys' && table(
            ['Key prefix', 'Reseller', t('admin.resellerStatus'), 'Created', 'Last used', ''],
            keys.map((key) => (
              <tr key={key.id}>
                <td style={cellStyle}><code>{key.key_prefix}••••</code></td>
                <td style={cellStyle}>{key.fuzz_login}</td>
                <td style={cellStyle}>{key.status}</td>
                <td style={cellStyle}>{key.created_at}</td>
                <td style={cellStyle}>{key.last_used_at || '—'}</td>
                <td style={cellStyle}>{key.status === 'active' && <button type="button" style={buttonStyle} disabled={Boolean(busy)} onClick={() => revokeKey(key)}>{t('wallet.resellerRevokeKey')}</button>}</td>
              </tr>
            )),
          )}

          {activeTab === 'resellerAudit' && table(
            ['Time', 'Actor', 'Reseller', 'Action', 'Resource', 'Details'],
            logs.map((log) => (
              <tr key={log.id}>
                <td style={cellStyle}>{log.created_at}</td>
                <td style={cellStyle}>{log.actor_login || log.actor_user_id}</td>
                <td style={cellStyle}>{log.reseller_login || '—'}</td>
                <td style={cellStyle}>{log.action}</td>
                <td style={cellStyle}>{log.resource_type} · {log.resource_id || '—'}</td>
                <td style={{ ...cellStyle, maxWidth: 300, overflowWrap: 'anywhere' }}><code>{log.details_json}</code></td>
              </tr>
            )),
          )}
        </>
      )}
    </div>
  );
}
