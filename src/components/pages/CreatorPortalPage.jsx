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
  const [mods, setMods] = useState([]);
  const [caseSkins, setCaseSkins] = useState([]);
  const [caseContents, setCaseContents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [privacyAccepted, setPrivacyAccepted] = useState(false);
  const [form, setForm] = useState({
    title: '',
    description: '',
    price: '',
    itemType: 'skin',
    skinId: '',
    weaponType: '',
    skinModelAssetKey: '',
    skinJsonAssetKey: '',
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
  const [modForm, setModForm] = useState({
    gameId: '',
    title: '',
    description: '',
    modType: 'hud',
    weaponType: '',
    imageUrl: '',
    assetKey: '',
  });
  const [loadError, setLoadError] = useState('');
  const [editingModId, setEditingModId] = useState(null);

  useEffect(() => {
    let active = true;
    Promise.all([
      api.get('/api/creator/status'),
      api.get('/api/games'),
      isMerchant ? Promise.resolve({ companies: [] }) : api.get('/api/companies'),
      isMerchant ? Promise.resolve({ mods: [] }) : api.get('/api/creator/mods'),
      isMerchant ? api.get('/api/marketplace') : Promise.resolve({ items: [] }),
    ])
      .then(([creatorStatus, gameData, companyData, modData, marketplaceData]) => {
        if (!active) return;
        setStatus(creatorStatus);
        setGames(gameData.games || []);
        setCompanies(companyData.companies || []);
        setMods(modData.mods || []);
        setCaseSkins((marketplaceData.items || []).filter((item) => item.item_type === 'skin'));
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
  const developerGames = useMemo(() => (
    isMerchant ? [] : games.filter((game) => (
      String(game.developer_id || '') === String(user?.id || '')
      && Number(game.supports_mods) === 1
    ))
  ), [games, isMerchant, user?.id]);
  const eligibility = status.eligibility;
  const eligibilityRequirements = [
    { key: 'accountAgeRequirement', met: eligibility?.accountAge?.met },
    { key: 'firstPaymentRequirement', met: eligibility?.firstPaymentAge?.met },
    { key: 'topUpRequirement', met: eligibility?.minimumTopUp?.met },
    { key: 'banCooldownRequirement', met: eligibility?.banCooldown?.met },
  ];
  const selectedCaseSkins = caseContents
    .map((content) => caseSkins.find((skin) => String(skin.id) === content.skinItemId))
    .filter(Boolean);
  const caseMinimumPrice = Math.max(0.01, ...selectedCaseSkins.map((skin) => Number(skin.price) || 0));
  const caseProbabilityTotal = Math.round(caseContents.reduce(
    (total, content) => total + (Number(content.probability) || 0),
    0,
  ) * 100) / 100;
  const caseContentsValid = caseContents.length > 0
    && caseContents.length <= 50
    && caseContents.every((content) => (
      content.skinItemId
      && Number(content.probability) > 0
      && Number(content.probability) <= 100
      && Math.round(Number(content.probability) * 100) === Number(content.probability) * 100
    ))
    && new Set(caseContents.map((content) => content.skinItemId)).size === caseContents.length
    && caseProbabilityTotal === 100
    && Number(form.price) >= caseMinimumPrice;
  const minPrice = isMerchant
    ? form.itemType === 'skin' ? '0.03' : form.itemType === 'case' ? caseMinimumPrice.toFixed(2) : '0.01'
    : '0';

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
          skinId: form.skinId,
          weaponType: form.weaponType,
          gameId: form.gameId || null,
          imageUrl: form.imageUrl,
          assetKey: form.itemType === 'skin' ? form.skinModelAssetKey : form.assetKey,
          skinJsonAssetKey: form.skinJsonAssetKey,
          caseContents: form.itemType === 'case'
            ? caseContents.map((content) => ({
              skinItemId: content.skinItemId,
              probability: Number(content.probability),
            }))
            : [],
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

  const submitMod = async (event) => {
    event.preventDefault();
    setBusy(true);
    try {
      if (editingModId) {
        await api.patch(`/api/creator/mods/${editingModId}`, modForm);
      } else {
        await api.post('/api/creator/mods', modForm);
      }
      setModForm({ gameId: '', title: '', description: '', modType: 'hud', weaponType: '', imageUrl: '', assetKey: '' });
      setEditingModId(null);
      success(t(editingModId ? 'discover.modUpdated' : 'discover.modCreated'));
      setMods((await api.get('/api/creator/mods')).mods || []);
    } catch (error) {
      toastError(error.message || t('common.error'));
    } finally {
      setBusy(false);
    }
  };

  const editMod = (mod) => {
    setEditingModId(mod.id);
    setModForm({
      gameId: mod.game_id,
      title: mod.title,
      description: mod.description || '',
      modType: mod.mod_type || 'other',
      weaponType: mod.weapon_type || '',
      imageUrl: mod.image_url || '',
      assetKey: mod.asset_key || '',
    });
  };

  const deleteMod = async (mod) => {
    if (!window.confirm(t('discover.deleteModConfirm').replace('{title}', mod.title))) return;
    setBusy(true);
    try {
      await api.delete(`/api/creator/mods/${mod.id}`);
      setMods((current) => current.filter((item) => item.id !== mod.id));
      success(t('discover.modDeleted'));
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
          {form.itemType === 'skin' && (
            <div className="form-group">
              <label className="form-label" htmlFor="creator-weapon">{t('discover.weaponType')}</label>
              <input id="creator-weapon" className="form-input" required value={form.weaponType} onChange={updateForm('weaponType')} />
            </div>
          )}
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
        <>
          {!isMerchant && developerGames.length > 0 && (
            <form className="creator-panel creator-form" onSubmit={submitMod}>
              <h2>{t('discover.addFreeMod')}</h2>
              <div className="form-group">
                <label className="form-label" htmlFor="mod-game">{t('discover.filterGame')}</label>
                <select id="mod-game" className="form-input" required value={modForm.gameId} onChange={(event) => setModForm((current) => ({ ...current, gameId: event.target.value }))}>
                  <option value="">{t('discover.selectGame')}</option>
                  {developerGames.map((game) => <option key={game.id} value={game.id}>{game.title}</option>)}
                </select>
              </div>
              <div className="form-group">
                <label className="form-label" htmlFor="mod-title">{t('discover.productTitle')}</label>
                <input id="mod-title" className="form-input" required value={modForm.title} onChange={(event) => setModForm((current) => ({ ...current, title: event.target.value }))} />
              </div>
              <div className="form-group">
                <label className="form-label" htmlFor="mod-type">{t('discover.modType')}</label>
                <select id="mod-type" className="form-input" value={modForm.modType} onChange={(event) => setModForm((current) => ({ ...current, modType: event.target.value }))}>
                  <option value="hud">HUD</option>
                  <option value="vehicle">{t('discover.vehicle')}</option>
                  <option value="weapon">{t('discover.weapon')}</option>
                  <option value="other">{t('discover.other')}</option>
                </select>
              </div>
              {modForm.modType === 'weapon' && (
                <div className="form-group">
                  <label className="form-label" htmlFor="weapon-type">{t('discover.weaponType')}</label>
                  <input id="weapon-type" className="form-input" required value={modForm.weaponType} onChange={(event) => setModForm((current) => ({ ...current, weaponType: event.target.value }))} />
                </div>
              )}
              <div className="form-group">
                <label className="form-label" htmlFor="mod-description">{t('discover.description')}</label>
                <textarea id="mod-description" className="form-input" rows={4} value={modForm.description} onChange={(event) => setModForm((current) => ({ ...current, description: event.target.value }))} />
              </div>
              <ImageUploader label={t('discover.coverImage')} value={modForm.imageUrl} onChange={(imageUrl) => setModForm((current) => ({ ...current, imageUrl }))} />
              {!editingModId && (
                <CreatorAssetUploader
                  label={t('discover.modFile')}
                  value={modForm.assetKey}
                  accept=".zip,.rar,.7z"
                  onChange={(assetKey) => setModForm((current) => ({ ...current, assetKey }))}
                />
              )}
              <button type="submit" className="btn btn-primary" disabled={busy || (!editingModId && !modForm.assetKey)}>
                {busy ? t('common.loading') : t(editingModId ? 'discover.modSave' : 'discover.addFreeMod')}
              </button>
              {editingModId && (
                <button type="button" className="btn btn-secondary" onClick={() => {
                  setEditingModId(null);
                  setModForm({ gameId: '', title: '', description: '', modType: 'hud', weaponType: '', imageUrl: '', assetKey: '' });
                }}>
                  {t('common.cancel')}
                </button>
              )}
            </form>
          )}
          {!isMerchant && mods.length > 0 && (
            <section className="creator-review-list">
              <h2>{t('discover.currentMods')}</h2>
              {mods.map((mod) => (
                <article className="creator-review-card" key={mod.id}>
                  <div>
                    <strong>{mod.title}</strong>
                    <p>{mod.game_title} · {mod.mod_type}{mod.weapon_type ? ` · ${mod.weapon_type}` : ''}</p>
                    <small>{mod.description}</small>
                  </div>
                  <div style={{ display: 'flex', gap: '0.5rem' }}>
                    <button type="button" className="btn btn-secondary" onClick={() => editMod(mod)}>{t('discover.modEdit')}</button>
                    <button type="button" className="btn btn-danger" onClick={() => deleteMod(mod)}>{t('discover.modDelete')}</button>
                  </div>
                </article>
              ))}
            </section>
          )}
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
                  <option value="case">{t('discover.case')}</option>
                  <option value="other">{t('discover.otherItem')}</option>
                </select>
              </div>
              {form.itemType === 'skin' && (
                <>
                  <div className="form-group">
                    <label className="form-label" htmlFor="creator-skin-id">{t('discover.skinFolderId')}</label>
                    <input
                      id="creator-skin-id"
                      className="form-input"
                      required
                      maxLength={64}
                      pattern="[A-Za-z0-9_-]+"
                      value={form.skinId}
                      onChange={updateForm('skinId')}
                    />
                  </div>
                  <div className="form-group">
                    <label className="form-label" htmlFor="creator-skin-weapon">{t('discover.weaponType')}</label>
                    <input
                      id="creator-skin-weapon"
                      className="form-input"
                      required
                      maxLength={160}
                      value={form.weaponType}
                      onChange={updateForm('weaponType')}
                    />
                  </div>
                </>
              )}
              {form.itemType !== 'case' && (
                <div className="form-group">
                  <label className="form-label" htmlFor="creator-game">{t('discover.gameOptional')}</label>
                  <select
                    id="creator-game"
                    className="form-input"
                    required={form.itemType === 'skin'}
                    value={form.gameId}
                    onChange={updateForm('gameId')}
                  >
                    <option value="">{t('discover.noGame')}</option>
                    {games.map((game) => <option key={game.id} value={game.id}>{game.title}</option>)}
                  </select>
                </div>
              )}
              {form.itemType === 'case' && (
                <section className="form-group" aria-labelledby="creator-case-contents-title">
                  <h3 id="creator-case-contents-title">{t('discover.caseContents')}</h3>
                  <p className="discover-page__note">{t('discover.caseContentsInfo')}</p>
                  {caseSkins.length === 0 ? (
                    <p className="form-error" role="status">{t('discover.caseNeedsSkins')}</p>
                  ) : (
                    <>
                      {caseContents.map((content, index) => {
                        const selectedIds = new Set(caseContents.map((entry) => entry.skinItemId));
                        return (
                          <div className="creator-review-card" key={`case-content-${index}`}>
                            <div className="form-group">
                              <label className="form-label" htmlFor={`case-skin-${index}`}>{t('discover.caseRewardSkin')}</label>
                              <select
                                id={`case-skin-${index}`}
                                className="form-input"
                                required
                                value={content.skinItemId}
                                onChange={(event) => setCaseContents((current) => current.map((entry, entryIndex) => (
                                  entryIndex === index ? { ...entry, skinItemId: event.target.value } : entry
                                )))}
                              >
                                <option value="">{t('discover.selectSkin')}</option>
                                {caseSkins
                                  .filter((skin) => !selectedIds.has(String(skin.id)) || String(skin.id) === content.skinItemId)
                                  .map((skin) => (
                                    <option key={skin.id} value={skin.id}>
                                      {skin.title}{skin.game_title ? ` · ${skin.game_title}` : ''} · ${Number(skin.price).toFixed(2)}
                                    </option>
                                  ))}
                              </select>
                            </div>
                            <div className="form-group">
                              <label className="form-label" htmlFor={`case-probability-${index}`}>{t('discover.caseProbability')}</label>
                              <input
                                id={`case-probability-${index}`}
                                className="form-input"
                                type="number"
                                min="0.01"
                                max="100"
                                step="0.01"
                                required
                                value={content.probability}
                                onChange={(event) => setCaseContents((current) => current.map((entry, entryIndex) => (
                                  entryIndex === index ? { ...entry, probability: event.target.value } : entry
                                )))}
                              />
                            </div>
                            <button
                              type="button"
                              className="btn btn-secondary"
                              onClick={() => setCaseContents((current) => current.filter((_, entryIndex) => entryIndex !== index))}
                            >
                              {t('discover.caseRemoveReward')}
                            </button>
                          </div>
                        );
                      })}
                      <button
                        type="button"
                        className="btn btn-secondary"
                        disabled={caseContents.length >= Math.min(50, caseSkins.length)}
                        onClick={() => setCaseContents((current) => [...current, { skinItemId: '', probability: '' }])}
                      >
                        {t('discover.caseAddReward')}
                      </button>
                      <p role="status" className={caseProbabilityTotal === 100 ? 'creator-check' : 'form-error'}>
                        {t('discover.caseProbabilityTotal')}: {caseProbabilityTotal.toFixed(2)}%
                      </p>
                    </>
                  )}
                </section>
              )}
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
            <input id="creator-price" className="form-input" type="number" min={minPrice} max="100000" step="0.01" required value={form.price} onChange={updateForm('price')} />
          </div>
          <div className="form-group">
            <ImageUploader label={t('discover.coverImage')} value={form.imageUrl} onChange={(imageUrl) => setForm((current) => ({ ...current, imageUrl }))} />
          </div>
          {isMerchant && form.itemType === 'skin' && (
            <>
              <CreatorAssetUploader
                label={t('discover.skinModelFile')}
                value={form.skinModelAssetKey}
                accept=".glb,.fbx"
                maxBytes={10_000_000}
                uploadParams={{ assetType: 'skin-model' }}
                onChange={(skinModelAssetKey) => setForm((current) => ({ ...current, skinModelAssetKey }))}
              />
              <CreatorAssetUploader
                label={t('discover.skinJsonFile')}
                value={form.skinJsonAssetKey}
                accept=".json,application/json"
                maxBytes={10_000_000}
                uploadParams={{ assetType: 'skin-json' }}
                onChange={(skinJsonAssetKey) => setForm((current) => ({ ...current, skinJsonAssetKey }))}
              />
            </>
          )}
          {isMerchant && form.itemType === 'other' && (
            <CreatorAssetUploader
              label={t('discover.productFile')}
              value={form.assetKey}
              accept=".zip,.rar,.7z"
              onChange={(assetKey) => setForm((current) => ({ ...current, assetKey }))}
            />
          )}
          <p className="discover-page__note">{t(
            isMerchant
              ? form.itemType === 'case' ? 'discover.caseSellerPaymentNote' : 'discover.sellerPaymentNote'
              : 'discover.developerReviewNote',
          )}</p>
          <button
            type="submit"
            className="btn btn-primary"
            disabled={busy || (isMerchant && (
              form.itemType === 'skin'
                ? !form.skinModelAssetKey || !form.skinJsonAssetKey
                : form.itemType === 'case'
                  ? !caseContentsValid
                  : !form.assetKey
            ))}
          >
            {busy ? t('common.loading') : t('discover.submitApplication')}
          </button>
          </form>
        </>
      )}
    </div>
  );
}
