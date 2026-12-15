import { useEffect, useState } from 'react';
import { api } from '../services/api.js';
import useToast from '../hooks/useToast.js';
import { useLanguage } from '../context/useLanguage.js';
import ImageUploader from '../common/ImageUploader.jsx';
import CreatorAssetUploader from '../common/CreatorAssetUploader.jsx';

const EMPTY_FORM = { gameId: '', title: '', description: '', imageUrl: '', assetKey: '', modType: 'hud', weaponType: '' };

export default function AdminAddons() {
  const { t } = useLanguage();
  const { success, error: toastError } = useToast();
  const [games, setGames] = useState([]);
  const [addons, setAddons] = useState([]);
  const [form, setForm] = useState(EMPTY_FORM);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const loadData = async () => {
    try {
      const [gamesData, addonsData] = await Promise.all([
        api.get('/api/admin/all-games'),
        api.get('/api/admin/addons'),
      ]);
      setGames((gamesData.games || []).filter((game) => Number(game.supports_mods) === 1));
      setAddons(addonsData.addons || []);
    } catch (error) {
      toastError(error.message || t('common.error'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { loadData(); }, []);

  const handleSubmit = async (event) => {
    event.preventDefault();
    setBusy(true);
    try {
      await api.post('/api/admin/addons', form);
      setForm(EMPTY_FORM);
      success(t('discover.addonCreated'));
      await loadData();
    } catch (error) {
      toastError(error.message || t('common.error'));
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (addon) => {
    if (!window.confirm(t('discover.deleteAddonConfirm').replace('{title}', addon.title))) return;
    try {
      await api.delete(`/api/admin/addons/${addon.id}`);
      setAddons((current) => current.filter((item) => item.id !== addon.id));
      success(t('discover.addonDeleted'));
    } catch (error) {
      toastError(error.message || t('common.error'));
    }
  };

  return (
    <div>
      <h1 className="page-title">{t('discover.adminAddons')}</h1>
      <form className="creator-panel creator-form" onSubmit={handleSubmit}>
        <div className="form-group">
          <label className="form-label" htmlFor="admin-addon-game">{t('discover.filterGame')}</label>
          <select
            id="admin-addon-game"
            className="form-input"
            required
            value={form.gameId}
            onChange={(event) => setForm((current) => ({ ...current, gameId: event.target.value }))}
          >
            <option value="">{t('discover.selectGame')}</option>
            {games.map((game) => <option key={game.id} value={game.id}>{game.title}</option>)}
          </select>
          {games.length === 0 && <p className="text-muted">{t('discover.markGameModsFirst')}</p>}
        </div>
        <div className="form-group">
          <label className="form-label" htmlFor="admin-addon-mod-type">{t('discover.modType')}</label>
          <select id="admin-addon-mod-type" className="form-input" value={form.modType} onChange={(event) => setForm((current) => ({ ...current, modType: event.target.value }))}>
            <option value="hud">HUD</option>
            <option value="vehicle">{t('discover.vehicle')}</option>
            <option value="weapon">{t('discover.weapon')}</option>
            <option value="other">{t('discover.other')}</option>
          </select>
        </div>
        {form.modType === 'weapon' && (
          <div className="form-group">
            <label className="form-label" htmlFor="admin-addon-weapon">{t('discover.weaponType')}</label>
            <input id="admin-addon-weapon" className="form-input" required value={form.weaponType} onChange={(event) => setForm((current) => ({ ...current, weaponType: event.target.value }))} />
          </div>
        )}
        <div className="form-group">
          <label className="form-label" htmlFor="admin-addon-title">{t('discover.productTitle')}</label>
          <input
            id="admin-addon-title"
            className="form-input"
            required
            maxLength={160}
            value={form.title}
            onChange={(event) => setForm((current) => ({ ...current, title: event.target.value }))}
          />
        </div>
        <div className="form-group">
          <label className="form-label" htmlFor="admin-addon-description">{t('discover.description')}</label>
          <textarea
            id="admin-addon-description"
            className="form-input"
            maxLength={3000}
            rows={4}
            value={form.description}
            onChange={(event) => setForm((current) => ({ ...current, description: event.target.value }))}
          />
        </div>
        <div className="form-group">
          <ImageUploader
            label={t('discover.coverImage')}
            value={form.imageUrl}
            onChange={(imageUrl) => setForm((current) => ({ ...current, imageUrl }))}
          />
        </div>
        <CreatorAssetUploader
          label={t('discover.modFile')}
          value={form.assetKey}
          accept=".zip,.rar,.7z"
          onChange={(assetKey) => setForm((current) => ({ ...current, assetKey }))}
        />
        <button type="submit" className="btn btn-primary" disabled={busy || !form.assetKey || !games.length}>
          {busy ? t('common.loading') : t('discover.addAddon')}
        </button>
      </form>

      <section className="creator-review-list">
        <h2>{t('discover.currentAddons')}</h2>
        {loading ? <p>{t('common.loading')}</p> : addons.length === 0 ? (
          <p className="text-muted">{t('discover.addonsEmpty')}</p>
        ) : addons.map((addon) => (
          <article className="creator-review-card" key={addon.id}>
            <div>
              <strong>{addon.title}</strong>
              <p>{addon.game_title}</p>
              <small>{addon.description}</small>
            </div>
            <button type="button" className="btn btn-danger" onClick={() => handleDelete(addon)}>
              {t('common.delete')}
            </button>
          </article>
        ))}
      </section>
    </div>
  );
}
