import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import useAuth from '../hooks/useAuth.js';
import useToast from '../hooks/useToast.js';
import { useLanguage } from '../context/useLanguage.js';
import { api } from '../services/api.js';
import ImageUploader from '../common/ImageUploader.jsx';
import CreatorAssetUploader from '../common/CreatorAssetUploader.jsx';

const EMPTY_STATUS = { consents: [], applications: [], termsVersion: '', privacyVersion: '' };

export default function CreatorPortalPage({ type }) {
  const { user } = useAuth();
  const { t } = useLanguage();
  const { success, error: toastError } = useToast();
  const isMerchant = type === 'merchant';
  const titleKey = isMerchant ? 'discover.merchants' : 'discover.developer';
  const [status, setStatus] = useState(EMPTY_STATUS);
  const [games, setGames] = useState([]);
  const [companies, setCompanies] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [privacyAccepted, setPrivacyAccepted] = useState(false);
  const [form, setForm] = useState({
    title: '',
    description: '',
    price: '',
    itemType: 'skin',
    gameId: '',
    imageUrl: '',
    assetKey: '',
    genre: '',
    companyId: '',
    gameUrl: '',
    archiveUrl: '',
    releaseDate: '',
    supportsMods: false,
  });
  const [loadError, setLoadError] = useState('');

  useEffect(() => {
    let active = true;
    Promise.all([
      api.get('/api/creator/status'),
      api.get('/api/games'),
      isMerchant ? Promise.resolve({ companies: [] }) : api.get('/api/companies'),
    ])
      .then(([creatorStatus, gameData, companyData]) => {
        if (!active) return;
        setStatus(creatorStatus);
        setGames(gameData.games || []);
        setCompanies(companyData.companies || []);
        setLoadError('');
      })
      .catch((error) => {
        if (active) setLoadError(error.message || t('common.error'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [isMerchant, t]);

  const hasConsent = useMemo(() => (
    status.consents.some((consent) => (
      consent.creator_type === type
      && consent.terms_version === status.termsVersion
      && consent.privacy_version === status.privacyVersion
    ))
  ), [status, type]);
  const pendingApplication = status.applications.find((application) => application.application_type === type);
  const eligibility = status.eligibility;
  const eligibilityRequirements = [
    { key: 'accountAgeRequirement', met: eligibility?.accountAge?.met },
    { key: 'firstPaymentRequirement', met: eligibility?.firstPaymentAge?.met },
    { key: 'topUpRequirement', met: eligibility?.minimumTopUp?.met },
    { key: 'banCooldownRequirement', met: eligibility?.banCooldown?.met },
  ];

  const saveConsent = async () => {
    setBusy(true);
    try {
      await api.post('/api/creator/consent', {
        type,
        termsAccepted,
        privacyAccepted,
      });
      const updated = await api.get('/api/creator/status');
      setStatus(updated);
      success(t('discover.consentSaved'));
    } catch (error) {
      toastError(error.message || t('common.error'));
    } finally {
      setBusy(false);
    }
  };

  const updateForm = (field) => (event) => {
    const value = event.target.type === 'checkbox' ? event.target.checked : event.target.value;
    setForm((current) => ({ ...current, [field]: value }));
  };

  const submitApplication = async (event) => {
    event.preventDefault();
    setBusy(true);
    try {
      if (isMerchant) {
        await api.post('/api/creator/merchant-applications', {
          title: form.title,
          description: form.description,
          price: Number(form.price),
          itemType: form.itemType,
          gameId: form.gameId || null,
          imageUrl: form.imageUrl,
          assetKey: form.assetKey,
        });
      } else {
        await api.post('/api/creator/developer-applications', {
          title: form.title,
          price: Number(form.price),
          genre: form.genre,
          companyId: form.companyId,
          imageUrl: form.imageUrl,
          gameUrl: form.gameUrl,
          archiveUrl: form.archiveUrl,
          releaseDate: form.releaseDate,
          supportsMods: form.supportsMods,
        });
      }
      setStatus(await api.get('/api/creator/status'));
      success(t('discover.applicationSent'));
    } catch (error) {
      toastError(error.message || t('common.error'));
    } finally {
      setBusy(false);
    }
  };

  if (loading) return <div className="page">{t('common.loading')}</div>;
  if (loadError) {
    return <div className="page" role="alert"><p className="form-error">{loadError}</p></div>;
  }

  return (
    <div className="page discover-page">
      <h1 className="page-title">{t(titleKey)}</h1>
      <p className="discover-page__intro">{t(isMerchant ? 'discover.merchantIntro' : 'discover.developerIntro')}</p>
      <p><Link to="/creator/analytics">{t('discover.creatorAnalytics')}</Link></p>

      {!eligibility?.eligible ? (
        <section className="creator-panel" role="status">
          <h2>{t('discover.eligibilityTitle')}</h2>
          <p>{t('discover.eligibilityDescription')}</p>
          {eligibilityRequirements.map(({ key, met }) => (
            <p className="creator-check" key={key}>
              <span aria-hidden="true">{met ? '✓' : '•'}</span>
              <span>{t(key)} — {t(met ? 'discover.eligibilityMet' : 'discover.eligibilityPending')}</span>
              {key === 'banCooldownRequirement' && !met && eligibility?.banCooldown?.availableAt != null && (
                <span>{t('discover.eligibleAfter', {
                  date: new Date(eligibility.banCooldown.availableAt).toLocaleDateString(),
                })}</span>
              )}
            </p>
          ))}
        </section>
      ) : !hasConsent ? (
        <section className="creator-panel">
          <h2>{t('discover.termsRequired')}</h2>
          <p>{t('discover.legalDraftNotice')}</p>
          <div className="creator-panel__links">
            <Link to={`/creator-terms/${type}`}>{t('discover.viewTerms')}</Link>
            <Link to={`/creator-privacy/${type}`}>{t('discover.viewPrivacy')}</Link>
          </div>
          <label className="creator-check">
            <input type="checkbox" checked={termsAccepted} onChange={(event) => setTermsAccepted(event.target.checked)} />
            <span>{t('discover.acceptTerms')}</span>
          </label>
          <label className="creator-check">
            <input type="checkbox" checked={privacyAccepted} onChange={(event) => setPrivacyAccepted(event.target.checked)} />
            <span>{t('discover.acceptPrivacy')}</span>
          </label>
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy || !termsAccepted || !privacyAccepted}
            onClick={saveConsent}
          >
            {busy ? t('common.loading') : t('discover.continue')}
          </button>
        </section>
      ) : pendingApplication ? (
        <section className="creator-panel" role="status">
          <h2>{t('discover.pendingTitle')}</h2>
          <p>{t('discover.pendingDescription')}</p>
          <strong>{pendingApplication.title}</strong>
          <p><Link to="/notifications">{t('discover.checkNotices')}</Link></p>
        </section>
      ) : (
        <form className="creator-panel creator-form" onSubmit={submitApplication}>
          <h2>{t('discover.applicationForm')}</h2>
          <div className="form-group">
            <label className="form-label" htmlFor="creator-title">{t('discover.productTitle')}</label>
            <input id="creator-title" className="form-input" required maxLength={160} value={form.title} onChange={updateForm('title')} />
          </div>

          {isMerchant ? (
            <>
              <div className="form-group">
                <label className="form-label" htmlFor="creator-type">{t('discover.productType')}</label>
                <select id="creator-type" className="form-input" value={form.itemType} onChange={updateForm('itemType')}>
                  <option value="skin">{t('discover.skin')}</option>
                  <option value="other">{t('discover.otherItem')}</option>
                </select>
              </div>
              <div className="form-group">
                <label className="form-label" htmlFor="creator-game">{t('discover.gameOptional')}</label>
                <select id="creator-game" className="form-input" value={form.gameId} onChange={updateForm('gameId')}>
                  <option value="">{t('discover.noGame')}</option>
                  {games.map((game) => <option key={game.id} value={game.id}>{game.title}</option>)}
                </select>
              </div>
              <div className="form-group">
                <label className="form-label" htmlFor="creator-description">{t('discover.description')}</label>
                <textarea id="creator-description" className="form-input" required maxLength={3000} rows={4} value={form.description} onChange={updateForm('description')} />
              </div>
            </>
          ) : (
            <>
              <div className="form-group">
                <label className="form-label" htmlFor="creator-genre">{t('discover.genre')}</label>
                <input id="creator-genre" className="form-input" maxLength={180} value={form.genre} onChange={updateForm('genre')} />
              </div>
              <div className="form-group">
                <label className="form-label" htmlFor="creator-company">{t('discover.company')}</label>
                <select id="creator-company" className="form-input" required value={form.companyId} onChange={updateForm('companyId')}>
                  <option value="">{t('discover.selectCompany')}</option>
                  {companies.map((company) => <option key={company.id} value={company.id}>{company.name}</option>)}
                </select>
              </div>
              <div className="form-group">
                <label className="form-label" htmlFor="creator-web-url">{t('discover.webGameUrl')}</label>
                <input id="creator-web-url" className="form-input" type="url" maxLength={2048} value={form.gameUrl} onChange={updateForm('gameUrl')} />
              </div>
              <div className="form-group">
                <label className="form-label" htmlFor="creator-archive-url">{t('discover.archiveUrl')}</label>
                <input id="creator-archive-url" className="form-input" type="url" maxLength={2048} value={form.archiveUrl} onChange={updateForm('archiveUrl')} />
              </div>
              <div className="form-group">
                <label className="form-label" htmlFor="creator-release-date">{t('discover.releaseDate')}</label>
                <input id="creator-release-date" className="form-input" type="date" value={form.releaseDate} onChange={updateForm('releaseDate')} />
              </div>
              <label className="creator-check">
                <input type="checkbox" checked={form.supportsMods} onChange={updateForm('supportsMods')} />
                <span>{t('discover.supportsMods')}</span>
              </label>
            </>
          )}

          <div className="form-group">
            <label className="form-label" htmlFor="creator-price">{t('discover.price')}</label>
            <input id="creator-price" className="form-input" type="number" min={isMerchant ? '0.01' : '0'} max="100000" step="0.01" required value={form.price} onChange={updateForm('price')} />
          </div>
          <div className="form-group">
            <ImageUploader label={t('discover.coverImage')} value={form.imageUrl} onChange={(imageUrl) => setForm((current) => ({ ...current, imageUrl }))} />
          </div>
          {isMerchant && (
            <CreatorAssetUploader
              label={t('discover.productFile')}
              value={form.assetKey}
              onChange={(assetKey) => setForm((current) => ({ ...current, assetKey }))}
            />
          )}
          <p className="discover-page__note">{t(isMerchant ? 'discover.sellerPaymentNote' : 'discover.developerReviewNote')}</p>
          <button
            type="submit"
            className="btn btn-primary"
            disabled={busy || (isMerchant && !form.assetKey)}
          >
            {busy ? t('common.loading') : t('discover.submitApplication')}
          </button>
        </form>
      )}
    </div>
  );
}
