import { useEffect, useState } from 'react';
import { api } from '../services/api.js';
import useToast from '../hooks/useToast.js';
import { useLanguage } from '../context/useLanguage.js';
import { saveBlobAsFile } from '../utils/downloadFile.js';

export default function AdminCreatorRequests() {
  const { t } = useLanguage();
  const { success, error: toastError } = useToast();
  const [applications, setApplications] = useState([]);
  const [filter, setFilter] = useState('all');
  const [notes, setNotes] = useState({});
  const [busyId, setBusyId] = useState('');
  const [loading, setLoading] = useState(true);

  const loadApplications = async () => {
    try {
      const data = await api.get('/api/admin/creator-applications', {
        params: filter === 'all' ? undefined : { type: filter },
      });
      setApplications(data.applications || []);
    } catch (error) {
      toastError(error.message || t('common.error'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { loadApplications(); }, [filter]);

  const handleDecision = async (application, decision) => {
    const approved = decision === 'approve';
    const confirmText = t(approved ? 'discover.approveConfirm' : 'discover.rejectConfirm')
      .replace('{title}', application.title);
    if (!window.confirm(confirmText)) return;
    setBusyId(application.id);
    try {
      await api.post(`/api/admin/creator-applications/${application.id}/decision`, {
        decision,
        note: notes[application.id] || '',
      });
      setApplications((current) => current.filter((item) => item.id !== application.id));
      success(t(approved ? 'discover.approved' : 'discover.rejected'));
    } catch (error) {
      toastError(error.message || t('common.error'));
      await loadApplications();
    } finally {
      setBusyId('');
    }
  };

  const handleDownload = async (application, assetKey = application.asset_key) => {
    setBusyId(application.id);
    try {
      const file = await api.download(`/api/marketplace/assets/${assetKey}`);
      saveBlobAsFile(file.blob, file.fileName || `${application.title}.zip`);
    } catch (error) {
      toastError(error.message || t('common.error'));
    } finally {
      setBusyId('');
    }
  };

  return (
    <div>
      <h1 className="page-title">{t('discover.adminRequests')}</h1>
      <div className="creator-tabs" role="group" aria-label={t('discover.filterRequests')}>
        {[
          ['all', 'discover.allRequests'],
          ['merchant', 'discover.merchantRequests'],
          ['developer', 'discover.developerRequests'],
        ].map(([value, key]) => (
          <button
            type="button"
            className={`btn ${filter === value ? 'btn-primary' : 'btn-secondary'}`}
            key={value}
            onClick={() => setFilter(value)}
          >
            {t(key)}
          </button>
        ))}
      </div>

      {loading ? <p>{t('common.loading')}</p> : applications.length === 0 ? (
        <p className="text-muted">{t('discover.noRequests')}</p>
      ) : (
        <div className="creator-review-list">
          {applications.map((application) => {
            const data = application.request_data;
            const isMerchant = application.application_type === 'merchant';
            return (
              <article className="creator-review-card creator-review-card--stacked" key={application.id}>
                <div className="creator-review-card__heading">
                  <div>
                    <span className="badge badge-warning">{t(isMerchant ? 'discover.merchants' : 'discover.developer')}</span>
                    <h2>{application.title}</h2>
                    <p>{application.username} · {application.email} · {application.created_at}</p>
                  </div>
                  <strong>{t('discover.price')}: ${Number(data.price).toFixed(2)}</strong>
                </div>

                {data.imageUrl && <img className="creator-review-card__image" src={data.imageUrl} alt="" />}
                <p>{data.description || data.genre || t('discover.noDescription')}</p>
                <dl className="creator-review-details">
                  {isMerchant ? (
                    <>
                      <div><dt>{t('discover.productType')}</dt><dd>{t(
                        data.itemType === 'skin' ? 'discover.skin'
                          : data.itemType === 'case' ? 'discover.case'
                            : 'discover.otherItem',
                      )}</dd></div>
                      <div><dt>{t('discover.gameOptional')}</dt><dd>{data.gameId || t('discover.noGame')}</dd></div>
                      {data.itemType === 'skin' && (
                        <div><dt>{t('discover.skinFolderId')}</dt><dd><code>{data.skinId}</code></dd></div>
                      )}
                      {data.itemType === 'case' && (
                        <div>
                          <dt>{t('discover.caseContents')}</dt>
                          <dd>{(data.caseContents || []).map((content) => {
                            const skin = application.case_skins?.find(
                              (item) => item.id === content.skinItemId,
                            );
                            return `${skin?.title || content.skinItemId} (${Number(content.probability).toFixed(2)}% · $${Number(skin?.price || 0).toFixed(2)})`;
                          }).join(', ') || '—'}</dd>
                        </div>
                      )}
                    </>
                  ) : (
                    <>
                      <div><dt>{t('discover.company')}</dt><dd>{data.companyId}</dd></div>
                      <div><dt>{t('discover.webGameUrl')}</dt><dd>{data.gameUrl || '—'}</dd></div>
                      <div><dt>{t('discover.archiveUrl')}</dt><dd>{data.archiveUrl || '—'}</dd></div>
                      <div><dt>{t('discover.supportsMods')}</dt><dd>{data.supportsMods ? t('common.yes') : t('common.no')}</dd></div>
                    </>
                  )}
                </dl>

                {application.asset_key && (
                  isMerchant && data.itemType === 'skin' ? (
                    <div className="creator-review-card__actions">
                      <button
                        type="button"
                        className="btn btn-secondary"
                        disabled={busyId === application.id}
                        onClick={() => handleDownload(application, application.asset_key)}
                      >
                        {t('discover.downloadSkinModel')}
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        disabled={busyId === application.id || !data.skinJsonAssetKey}
                        onClick={() => handleDownload(application, data.skinJsonAssetKey)}
                      >
                        {t('discover.downloadSkinJson')}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-secondary"
                      disabled={busyId === application.id}
                      onClick={() => handleDownload(application)}
                    >
                      {t('discover.reviewAsset')}
                    </button>
                  )
                )}
                <label className="form-group">
                  <span className="form-label">{t('discover.adminNote')}</span>
                  <textarea
                    className="form-input"
                    rows={2}
                    maxLength={500}
                    value={notes[application.id] || ''}
                    onChange={(event) => setNotes((current) => ({ ...current, [application.id]: event.target.value }))}
                  />
                </label>
                <div className="creator-review-card__actions">
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={busyId === application.id}
                    onClick={() => handleDecision(application, 'approve')}
                  >
                    {t('discover.approve')}
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger"
                    disabled={busyId === application.id}
                    onClick={() => handleDecision(application, 'reject')}
                  >
                    {t('discover.reject')}
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
