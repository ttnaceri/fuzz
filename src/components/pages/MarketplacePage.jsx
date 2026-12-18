import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import useAuth from '../hooks/useAuth.js';
import useToast from '../hooks/useToast.js';
import { useLanguage } from '../context/useLanguage.js';
import { api } from '../services/api.js';
import { formatPrice } from '../utils/formatters.js';
import { saveBlobAsFile } from '../utils/downloadFile.js';

export default function MarketplacePage() {
  const { user, refreshUser } = useAuth();
  const { t } = useLanguage();
  const { success, error: toastError } = useToast();
  const navigate = useNavigate();
  const [items, setItems] = useState([]);
  const [purchases, setPurchases] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    Promise.all([
      api.get('/api/marketplace'),
      user ? api.get('/api/marketplace/purchases') : Promise.resolve({ purchases: [] }),
    ])
      .then(([listingData, purchaseData]) => {
        if (!active) return;
        setItems(listingData.items || []);
        setPurchases(purchaseData.purchases || []);
        setError('');
      })
      .catch((loadError) => {
        if (active) setError(loadError.message || t('common.error'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [user, t]);

  const handlePurchase = async (item) => {
    if (!user) {
      navigate('/login', { state: { from: '/marketplace' } });
      return;
    }
    const confirmation = t('discover.purchaseConfirm')
      .replace('{title}', item.title)
      .replace('{price}', formatPrice(item.price));
    if (!window.confirm(confirmation)) return;
    setBusyId(item.id);
    try {
      await api.post(`/api/marketplace/${item.id}/purchase`, {});
      await refreshUser();
      const data = await api.get('/api/marketplace/purchases');
      setPurchases(data.purchases || []);
      success(t('discover.purchaseSuccess'));
    } catch (purchaseError) {
      toastError(purchaseError.message || t('common.error'));
    } finally {
      setBusyId('');
    }
  };

  const handleCasePurchase = async (item) => {
    if (!user) {
      navigate('/login', { state: { from: '/marketplace' } });
      return;
    }
    const confirmation = t('discover.casePurchaseConfirm')
      .replace('{title}', item.title)
      .replace('{price}', formatPrice(item.price));
    if (!window.confirm(confirmation)) return;
    setBusyId(item.id);
    try {
      await api.post(`/api/marketplace/${item.id}/case-purchase`, {
        idempotencyKey: crypto.randomUUID(),
      });
      await refreshUser();
      const data = await api.get('/api/marketplace/purchases');
      setPurchases(data.purchases || []);
      success(t('discover.casePurchaseSuccess'));
    } catch (purchaseError) {
      toastError(purchaseError.message || t('common.error'));
    } finally {
      setBusyId('');
    }
  };

  const handleOpenCase = async (purchase) => {
    setBusyId(purchase.purchase_id);
    try {
      const result = await api.post(
        `/api/marketplace/case-purchases/${purchase.purchase_id}/open`,
        {},
      );
      await refreshUser();
      const data = await api.get('/api/marketplace/purchases');
      setPurchases(data.purchases || []);
      success(t('discover.caseOpenSuccess').replace('{reward}', result.rewardTitle));
    } catch (openError) {
      toastError(openError.message || t('common.error'));
    } finally {
      setBusyId('');
    }
  };

  const handleDownload = async (purchase, assetKey = purchase.asset_key) => {
    const downloadId = `${purchase.purchase_id}:${assetKey}`;
    setBusyId(downloadId);
    try {
      const file = await api.download(`/api/marketplace/assets/${assetKey}`);
      saveBlobAsFile(file.blob, file.fileName || `${purchase.title}.zip`);
    } catch (downloadError) {
      toastError(downloadError.message || t('common.error'));
    } finally {
      setBusyId('');
    }
  };

  const ownedIds = new Set(purchases
    .filter((purchase) => purchase.item_type !== 'case')
    .map((purchase) => String(purchase.item_id)));

  return (
    <div className="page discover-page">
      <h1 className="page-title">{t('discover.marketplace')}</h1>
      <p className="discover-page__intro">{t('discover.marketplaceIntro')}</p>

      <section>
        <h2>{t('discover.listings')}</h2>
        {loading ? <p>{t('common.loading')}</p> : error ? (
          <p className="form-error" role="alert">{error}</p>
        ) : items.length === 0 ? (
          <p className="text-muted">{t('discover.marketplaceEmpty')}</p>
        ) : (
          <div className="discover-grid">
            {items.map((item) => {
              const isOwned = ownedIds.has(String(item.id));
              const isSeller = user?.id === item.seller_id;
              return (
                <article className="discover-card" key={item.id}>
                  {item.image_url ? (
                    <img src={item.image_url} alt="" className="discover-card__image" loading="lazy" />
                  ) : (
                    <div className="discover-card__placeholder">
                      <i className={`fa-solid ${item.item_type === 'case' ? 'fa-box-open' : 'fa-shirt'}`} aria-hidden="true" />
                    </div>
                  )}
                  <div className="discover-card__body">
                    <div className="discover-card__meta">
                      <span>{t(
                        item.item_type === 'skin' ? 'discover.skin'
                          : item.item_type === 'case' ? 'discover.case'
                            : 'discover.otherItem',
                      )}</span>
                      {item.game_title && <span>{item.game_title}</span>}
                    </div>
                    <h3>{item.title}</h3>
                    <p>{item.description}</p>
                    {item.weapon_type && <small>{t('discover.weaponType')}: {item.weapon_type}</small>}
                    {item.item_type === 'case' && (
                      <div className="discover-case-contents">
                        <strong>{t('discover.caseContents')}</strong>
                        {(item.case_contents || []).map((content) => (
                          <small key={content.skin_item_id}>
                            {content.skin_title} · {Number(content.probability).toFixed(2)}%
                            {' · '}{formatPrice(content.skin_price)}
                          </small>
                        ))}
                      </div>
                    )}
                    <small>{t('discover.seller')}: {item.seller_name}</small>
                    <small>{t('discover.itemId')}: <code>{item.id}</code></small>
                    <div className="discover-card__footer">
                      <strong>{formatPrice(item.price)}</strong>
                      {item.item_type === 'case' ? (
                        isSeller ? (
                          <span className="text-muted">{t('discover.yourListing')}</span>
                        ) : (
                          <button
                            className="btn btn-primary"
                            type="button"
                            disabled={busyId === item.id}
                            onClick={() => handleCasePurchase(item)}
                          >
                            {busyId === item.id ? t('common.loading') : t('discover.buyCase')}
                          </button>
                        )
                      ) : isOwned ? (
                        item.item_type === 'skin' ? (
                          <div className="creator-review-card__actions">
                            <button
                              className="btn btn-primary"
                              type="button"
                              disabled={Boolean(busyId)}
                              onClick={() => handleDownload(
                                purchases.find((purchase) => String(purchase.item_id) === String(item.id)),
                              )}
                            >
                              {t('discover.downloadSkinModel')}
                            </button>
                            <button
                              className="btn btn-secondary"
                              type="button"
                              disabled={Boolean(busyId) || !purchases.find((purchase) => String(purchase.item_id) === String(item.id))?.skin_json_asset_key}
                              onClick={() => {
                                const purchase = purchases.find((entry) => String(entry.item_id) === String(item.id));
                                if (purchase) handleDownload(purchase, purchase.skin_json_asset_key);
                              }}
                            >
                              {t('discover.downloadSkinJson')}
                            </button>
                          </div>
                        ) : (
                          <button
                            className="btn btn-primary"
                            type="button"
                            disabled={Boolean(busyId)}
                            onClick={() => handleDownload(purchases.find((purchase) => String(purchase.item_id) === String(item.id)))}
                          >
                            {t('discover.download')}
                          </button>
                        )
                      ) : isSeller ? (
                        <span className="text-muted">{t('discover.yourListing')}</span>
                      ) : (
                        <button
                          className="btn btn-primary"
                          type="button"
                          disabled={busyId === item.id}
                          onClick={() => handlePurchase(item)}
                        >
                          {busyId === item.id ? t('common.loading') : t('discover.buy')}
                        </button>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {user && purchases.length > 0 && (
        <section className="discover-purchases">
          <h2>{t('discover.myPurchases')}</h2>
          <div className="discover-purchase-list">
            {purchases.map((purchase) => (
              <div className="discover-purchase" key={purchase.purchase_id}>
                <span>
                  {purchase.title}
                  {purchase.item_type === 'case' && purchase.opened
                    ? ` · ${t('discover.caseReward')}: ${purchase.reward_title}`
                    : ''}
                </span>
                {purchase.item_type === 'case' ? (
                  purchase.opened ? (
                    <span className="text-muted">{t('discover.caseOpened')}</span>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={Boolean(busyId)}
                      onClick={() => handleOpenCase(purchase)}
                    >
                      {busyId === purchase.purchase_id ? t('common.loading') : t('discover.openCase')}
                    </button>
                  )
                ) : (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={Boolean(busyId)}
                    onClick={() => handleDownload(purchase)}
                  >
                    {busyId ? t('common.loading') : t(
                      purchase.item_type === 'skin' ? 'discover.downloadSkinModel' : 'discover.download',
                    )}
                  </button>
                )}
                {purchase.item_type === 'skin' && (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={Boolean(busyId) || !purchase.skin_json_asset_key}
                    onClick={() => handleDownload(purchase, purchase.skin_json_asset_key)}
                  >
                    {busyId ? t('common.loading') : t('discover.downloadSkinJson')}
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
