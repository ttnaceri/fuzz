import { useState, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../services/api.js';
import useToast from '../hooks/useToast.js';
import ImageUploader from '../common/ImageUploader.jsx';

export default function AdminAllGames() {
  const [games, setGames] = useState([]);
  const [bundles, setBundles] = useState([]);
  const [editGame, setEditGame] = useState(null);

  // Har bir o'yin uchun: qaysi bundle'da ekanligi (gameId -> bundleId)
  // va agar tanlangan bo'lsa, hali saqlanmagan tanlov (gameId -> bundleId)
  const [existingBundleMap, setExistingBundleMap] = useState({});
  const [pendingSelection, setPendingSelection] = useState({});

  // O'ng tugma menyusi
  const [contextMenu, setContextMenu] = useState(null);
  const contextMenuRef = useRef(null);

  const { success, error: toastError } = useToast();

  const loadGames = () => {
    api.get('/api/admin/all-games')
      .then(data => setGames(data.games || []))
      .catch((requestError) => toastError(requestError.message));
  };

  const loadBundles = () => {
    api.get('/api/admin/bundles')
      .then(data => setBundles(data.bundles || []))
      .catch((requestError) => toastError(requestError.message));
  };

  // Har bir bundle ichidagi o'yinlarni yuklab, "qaysi o'yin qaysi bundle'da" xaritasini tuzamiz
  const loadExistingBundleGames = async () => {
    try {
      const bundleList = await api.get('/api/admin/bundles');
      const map = {};
      for (const b of bundleList.bundles || []) {
        try {
          const res = await api.get(`/api/bundles/${encodeURIComponent(b.id)}/games`);
          for (const g of res.games || []) {
            map[g.id] = b.id; // Agar bir nechta bundle'da bo'lsa, oxirgisi yoziladi (bizda 1 ta deb hisoblaymiz)
          }
        } catch (requestError) {
          toastError(requestError.message);
        }
      }
      setExistingBundleMap(map);
    } catch (requestError) {
      toastError(requestError.message);
    }
  };

  useEffect(() => {
    loadGames();
    loadBundles();
    loadExistingBundleGames();
  }, []);

  useEffect(() => {
    const handleClick = () => setContextMenu(null);
    document.addEventListener('click', handleClick);
    return () => document.removeEventListener('click', handleClick);
  }, []);

  const handleDelete = async (id) => {
    if (!window.confirm("O'yinni o'chirishni tasdiqlaysizmi?")) return;
    try {
      await api.delete(`/api/admin/games/${id}`);
      success("O'chirildi");
      loadGames();
    } catch (err) {
      toastError("O'chirishda xato: " + err.message);
    }
  };

  const handleEdit = (game) => setEditGame({ ...game });

  const handleSave = async () => {
    if (!editGame) return;
    try {
      await api.put(`/api/admin/games/${editGame.id}`, {
        title: editGame.title,
        price: editGame.price,
        genre: editGame.genre,
        image: editGame.image,
        game_url: editGame.game_url,
        archive_url: editGame.archive_url,
        discount: editGame.discount,
        release_date: editGame.release_date || '',
        supports_mods: Boolean(editGame.supports_mods),
      });
      success("O'yin ma'lumotlari saqlandi");
      setEditGame(null);
      loadGames();
    } catch (err) {
      toastError(err.message || "Saqlashda xato");
    }
  };

  const handleBundleSelect = (gameId, bundleId) => {
    setPendingSelection(prev => ({ ...prev, [gameId]: bundleId }));
  };

  const handleSaveBundle = async (gameId) => {
    const bundleId = pendingSelection[gameId];
    if (!bundleId) {
      toastError("Iltimos, bundle'ni tanlang!");
      return;
    }

    try {
      await api.post(`/api/admin/bundles/${bundleId}/games`, { gameId });
      success("O'yin bundlega muvaffaqiyatli qo'shildi!");
      // Yangilash
      setPendingSelection(prev => {
        const copy = { ...prev };
        delete copy[gameId];
        return copy;
      });
      setExistingBundleMap(prev => ({ ...prev, [gameId]: bundleId }));
    } catch (err) {
      toastError(err.message || "Xato yuz berdi");
    }
  };

  const handleRemoveFromBundle = async (gameId, bundleId) => {
    if (!window.confirm("O'yinni bundle'dan olib tashlashni tasdiqlaysizmi?")) return;
    try {
      await api.delete(
        `/api/admin/bundles/${encodeURIComponent(bundleId)}/games/${encodeURIComponent(gameId)}`,
      );
      success("O'yin bundle'dan olib tashlandi");
      setExistingBundleMap(prev => {
        const copy = { ...prev };
        delete copy[gameId];
        return copy;
      });
    } catch (err) {
      toastError(err.message || "O'chirishda xato");
    }
  };

  const handleContextMenu = (e, game) => {
    e.preventDefault();
    setContextMenu({ x: e.clientX, y: e.clientY, game });
  };

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '1.5rem' }}>
        <h1 style={{ color: '#f5eeee', margin: 0 }}>Barcha O'yinlar</h1>
        <Link to="/admin/new-game" style={{ backgroundColor: '#8a1200', color: '#fff', padding: '0.6rem 1.2rem', borderRadius: '6px', textDecoration: 'none', fontWeight: 'bold' }}>+ Yangi Qo'shish</Link>
      </div>

      <table style={{ width: '100%', borderCollapse: 'collapse', backgroundColor: '#241411', borderRadius: '8px', border: '1px solid #48201a' }}>
        <thead>
          <tr style={{ backgroundColor: '#19100e', color: '#b9a6a2', textAlign: 'left' }}>
            <th style={{ padding: '1rem' }}>Rasm</th>
            <th style={{ padding: '1rem' }}>Nomi</th>
            <th style={{ padding: '1rem' }}>Game ID</th>
            <th style={{ padding: '1rem' }}>Narxi</th>
            <th style={{ padding: '1rem' }}>Chegirma</th>
            <th style={{ padding: '1rem' }}>Bundle</th>
            <th style={{ padding: '1rem' }}>Amallar</th>
          </tr>
        </thead>
        <tbody>
          {games.map(g => {
            const existingBundleId = existingBundleMap[g.id];
            const pendingBundleId = pendingSelection[g.id];
            const currentValue = pendingBundleId || existingBundleId || '';
            const isAlreadyInBundle = Boolean(existingBundleId) && !pendingBundleId;

            return (
              <tr key={g.id} style={{ borderBottom: '1px solid #48201a', color: '#f5eeee' }} onContextMenu={(e) => handleContextMenu(e, g)}>
                <td style={{ padding: '1rem' }}>{g.image ? <img src={g.image} style={{ width: 50, height: 30, objectFit: 'cover', borderRadius: 4 }} alt="" /> : 'Yo\'q'}</td>
                <td style={{ padding: '1rem', fontWeight: 'bold' }}>{g.title}</td>
                <td style={{ padding: '1rem', fontVariantNumeric: 'tabular-nums' }}>{g.id}</td>
                <td style={{ padding: '1rem', color: '#43b581' }}>${g.price}</td>
                <td style={{ padding: '1rem', color: '#f0b44d' }}>{g.discount > 0 ? `${g.discount}%` : '—'}</td>

                <td style={{ padding: '1rem' }}>
                  <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                    <select
                      value={currentValue}
                      onChange={(e) => handleBundleSelect(g.id, e.target.value)}
                      style={{ padding: '0.4rem', backgroundColor: '#100b0a', border: '1px solid #48201a', color: '#fff', borderRadius: '4px', flex: 1, minWidth: '120px' }}
                    >
                      <option value="">Tanlang...</option>
                      {bundles.map(b => (
                        <option key={b.id} value={b.id}>{b.name}</option>
                      ))}
                    </select>

                    {isAlreadyInBundle ? (
                      <button
                        type="button"
                        onClick={() => handleRemoveFromBundle(g.id, existingBundleId)}
                        style={{ backgroundColor: '#43b581', border: 'none', color: '#fff', padding: '0.4rem 0.6rem', borderRadius: '4px', cursor: 'pointer', fontWeight: 'bold', whiteSpace: 'nowrap', fontSize: '0.75rem' }}
                        title="Bundle'dan olib tashlash"
                      >
                        <i className="fa-solid fa-check"></i> Qo'shilgan
                      </button>
                    ) : pendingBundleId ? (
                      <button
                        onClick={() => handleSaveBundle(g.id)}
                        style={{ backgroundColor: '#f0b44d', border: 'none', color: '#000', padding: '0.4rem 0.6rem', borderRadius: '4px', cursor: 'pointer', fontWeight: 'bold', whiteSpace: 'nowrap' }}
                      >
                        Saqlash
                      </button>
                    ) : null}
                  </div>
                </td>

                <td style={{ padding: '1rem' }}>
                  <button onClick={() => handleEdit(g)} style={{ background: 'none', border: 'none', color: '#f0b44d', cursor: 'pointer', marginRight: '0.5rem' }} title="Tahrirlash"><i className="fa-solid fa-pen"></i></button>
                  <button onClick={() => handleDelete(g.id)} style={{ background: 'none', border: 'none', color: '#ed5555', cursor: 'pointer' }} title="O'chirish"><i className="fa-solid fa-trash"></i></button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      {/* Tahrirlash modali */}
      {editGame && (
        <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.8)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }}>
          <div style={{ backgroundColor: '#241411', padding: '2rem', borderRadius: '8px', border: '1px solid #48201a', width: '500px', maxHeight: '90vh', overflowY: 'auto' }}>
            <h3 style={{ color: '#f5eeee', marginBottom: '1rem' }}>O'yinni Tahrirlash</h3>
            <div style={{ marginBottom: '1rem' }}>
              <label style={{ color: '#b9a6a2', fontSize: '0.8rem', marginBottom: '0.3rem', display: 'block' }}>Nomi</label>
              <input type="text" value={editGame.title} onChange={e => setEditGame({ ...editGame, title: e.target.value })} style={{ width: '100%', padding: '0.8rem', backgroundColor: '#100b0a', border: '1px solid #48201a', color: '#fff', borderRadius: '4px' }} />
            </div>
            <div style={{ display: 'flex', gap: '1rem', marginBottom: '1rem' }}>
              <div style={{ flex: 1 }}>
                <label style={{ color: '#b9a6a2', fontSize: '0.8rem', marginBottom: '0.3rem', display: 'block' }}>Narxi ($)</label>
                <input type="number" value={editGame.price} onChange={e => setEditGame({ ...editGame, price: e.target.value })} style={{ width: '100%', padding: '0.8rem', backgroundColor: '#100b0a', border: '1px solid #48201a', color: '#fff', borderRadius: '4px' }} />
              </div>
              <div style={{ flex: 1 }}>
                <label style={{ color: '#b9a6a2', fontSize: '0.8rem', marginBottom: '0.3rem', display: 'block' }}>Chegirma (%)</label>
                <input type="number" value={editGame.discount} onChange={e => setEditGame({ ...editGame, discount: e.target.value })} style={{ width: '100%', padding: '0.8rem', backgroundColor: '#100b0a', border: '1px solid #48201a', color: '#fff', borderRadius: '4px' }} />
              </div>
            </div>
            <div style={{ marginBottom: '1rem' }}>
              <label style={{ color: '#b9a6a2', fontSize: '0.8rem', marginBottom: '0.3rem', display: 'block' }}>Web o'yin URL</label>
              <input type="url" value={editGame.game_url || ''} onChange={e => setEditGame({ ...editGame, game_url: e.target.value })} style={{ width: '100%', padding: '0.8rem', backgroundColor: '#100b0a', border: '1px solid #48201a', color: '#fff', borderRadius: '4px' }} />
            </div>
            <div style={{ marginBottom: '1rem' }}>
              <label style={{ color: '#b9a6a2', fontSize: '0.8rem', marginBottom: '0.3rem', display: 'block' }}>Local arxiv URL (.zip, .rar, .7z)</label>
              <input type="url" value={editGame.archive_url || ''} onChange={e => setEditGame({ ...editGame, archive_url: e.target.value })} style={{ width: '100%', padding: '0.8rem', backgroundColor: '#100b0a', border: '1px solid #48201a', color: '#fff', borderRadius: '4px' }} />
            </div>
            <div style={{ marginBottom: '1rem' }}>
              <label style={{ color: '#b9a6a2', fontSize: '0.8rem', marginBottom: '0.3rem', display: 'block' }}>Chiqarilgan sana</label>
              <input type="date" value={editGame.release_date || ''} onChange={e => setEditGame({ ...editGame, release_date: e.target.value })} style={{ width: '100%', padding: '0.8rem', backgroundColor: '#100b0a', border: '1px solid #48201a', color: '#fff', borderRadius: '4px' }} />
            </div>
            <label style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', marginBottom: '1rem', color: '#b9a6a2' }}>
              <input
                type="checkbox"
                checked={Boolean(editGame.supports_mods)}
                onChange={(event) => setEditGame({ ...editGame, supports_mods: event.target.checked })}
              />
              O‘yin modlarni qo‘llab-quvvatlaydi
            </label>
            <div style={{ marginBottom: '1.5rem', backgroundColor: '#19100e', padding: '1rem', borderRadius: '4px', border: '1px dashed #48201a' }}>
              <ImageUploader label="O'yin Rasmi" value={editGame.image} onChange={(url) => setEditGame({ ...editGame, image: url })} />
            </div>
            <div style={{ display: 'flex', gap: '1rem' }}>
              <button onClick={handleSave} style={{ flex: 1, padding: '0.8rem', backgroundColor: '#43b581', color: '#fff', border: 'none', borderRadius: '4px', cursor: 'pointer', fontWeight: 'bold' }}>Saqlash</button>
              <button onClick={() => setEditGame(null)} style={{ flex: 1, padding: '0.8rem', backgroundColor: '#48201a', color: '#fff', border: 'none', borderRadius: '4px', cursor: 'pointer', fontWeight: 'bold' }}>Bekor qilish</button>
            </div>
          </div>
        </div>
      )}

      {/* O'ng tugma menyusi */}
      {contextMenu && (
        <div
          ref={contextMenuRef}
          style={{
            position: 'fixed',
            top: contextMenu.y,
            left: contextMenu.x,
            backgroundColor: '#241411',
            border: '1px solid #48201a',
            borderRadius: '6px',
            zIndex: 99999,
            padding: '0.5rem 0',
            width: '200px',
            boxShadow: '0 10px 30px rgba(0,0,0,0.8)'
          }}
        >
          <div onClick={() => { setEditGame({ ...contextMenu.game }); setContextMenu(null); }} style={{ padding: '0.5rem 1rem', color: '#f5eeee', cursor: 'pointer', fontSize: '0.9rem' }}>
            <i className="fa-solid fa-pen" style={{ width: '20px' }}></i> Tahrirlash
          </div>
          <div onClick={() => { handleDelete(contextMenu.game.id); setContextMenu(null); }} style={{ padding: '0.5rem 1rem', color: '#ed5555', cursor: 'pointer', fontSize: '0.9rem' }}>
            <i className="fa-solid fa-trash" style={{ width: '20px' }}></i> O'chirish
          </div>
          <div style={{ height: '1px', backgroundColor: '#48201a', margin: '0.5rem 0' }}></div>
          <div style={{ padding: '0.3rem 1rem', color: '#b9a6a2', fontSize: '0.75rem' }}>Bundlega qo'shish:</div>
          {bundles.map(b => (
            <div key={b.id} onClick={() => { handleBundleSelect(contextMenu.game.id, b.id); setContextMenu(null); }} style={{ padding: '0.4rem 1rem', color: '#f5eeee', cursor: 'pointer', fontSize: '0.85rem' }}>
              <i className="fa-solid fa-box-open" style={{ width: '20px' }}></i> {b.name}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}