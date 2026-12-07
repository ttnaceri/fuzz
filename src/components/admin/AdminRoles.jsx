import { useState, useEffect } from 'react';
import { api } from '../services/api.js';
import useToast from '../hooks/useToast.js';
import useAuth from '../hooks/useAuth.js';
import { ROLE_PERMISSIONS } from '../utils/rolePermissions.js';

export default function AdminRoles() {
  const [roles, setRoles] = useState([]);
  const [form, setForm] = useState({ name: '', description: '', permissions: [] });
  const [editingRoleId, setEditingRoleId] = useState(null);
  const { success, error: toastError } = useToast();
  const { user } = useAuth();
  const canGrantAnyPermission = user?.role === 'admin' || user?.role === 'super_admin';
  const availablePermissions = ROLE_PERMISSIONS.filter((permission) => (
    canGrantAnyPermission || (user?.permissions || []).includes(permission.key)
  ));

  const load = async () => {
    try {
      const data = await api.get('/api/admin/roles');
      setRoles(data.roles || []);
    } catch (error) {
      toastError(error.message || 'Rollarni yuklab bo\'lmadi');
    }
  };

  useEffect(() => { load(); }, []);

  const togglePermission = (key) => {
    setForm(prev => ({
      ...prev,
      permissions: prev.permissions.includes(key)
        ? prev.permissions.filter(p => p !== key)
        : [...prev.permissions, key]
    }));
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    if (!form.name) return toastError("Rol nomini kiriting!");
    try {
      if (editingRoleId) {
        await api.put(`/api/admin/roles/${editingRoleId}`, form);
        success("Rol yangilandi!");
      } else {
        await api.post('/api/admin/roles', form);
        success("Rol yaratildi!");
      }
      await load();
      setEditingRoleId(null);
      setForm({ name: '', description: '', permissions: [] });
    } catch (error) {
      toastError(error.message || "Xato");
    }
  };

  const handleEdit = (role) => {
    setEditingRoleId(role.id);
    setForm({ name: role.name, description: role.description || '', permissions: role.permissions || [] });
  };

  const handleDelete = async (role) => {
    if (!window.confirm(`"${role.name}" rolini o'chirmoqchimisiz?`)) return;
    try {
      await api.delete(`/api/admin/roles/${role.id}`);
      success("Rol o'chirildi!");
      await load();
    } catch (error) {
      toastError(error.message || "Rolni o'chirib bo'lmadi");
    }
  };

  return (
    <div>
      <h1 style={{ color: '#f5eeee', marginBottom: '1.5rem' }}>Rollar</h1>
      
      <form onSubmit={handleCreate} style={{ backgroundColor: '#241411', padding: '1.5rem', borderRadius: '8px', border: '1px solid #48201a', marginBottom: '2rem' }}>
        <div style={{ display: 'flex', gap: '1rem', marginBottom: '1rem' }}>
          <div style={{ flex: 1 }}>
            <label style={{ color: '#b9a6a2', fontSize: '0.8rem', display: 'block', marginBottom: '0.3rem' }}>Rol Nomi</label>
            <input type="text" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} style={{ width: '100%', padding: '0.8rem', backgroundColor: '#100b0a', border: '1px solid #48201a', color: '#fff', borderRadius: '4px' }} />
          </div>
          <div style={{ flex: 2 }}>
            <label style={{ color: '#b9a6a2', fontSize: '0.8rem', display: 'block', marginBottom: '0.3rem' }}>Tavsif</label>
            <input type="text" value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} style={{ width: '100%', padding: '0.8rem', backgroundColor: '#100b0a', border: '1px solid #48201a', color: '#fff', borderRadius: '4px' }} />
          </div>
        </div>

        <div style={{ marginBottom: '1.5rem' }}>
          <label style={{ color: '#b9a6a2', fontSize: '0.8rem', display: 'block', marginBottom: '0.5rem' }}>Ruxsatlar (Toogle On/Off)</label>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(250px, 1fr))', gap: '0.5rem' }}>
            {availablePermissions.map(p => (
              <label key={p.key} style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', color: '#f5eeee', cursor: 'pointer', backgroundColor: '#100b0a', padding: '0.5rem', borderRadius: '4px' }}>
                <input 
                  type="checkbox" 
                  checked={form.permissions.includes(p.key)}
                  onChange={() => togglePermission(p.key)}
                  style={{ accentColor: '#8a1200' }}
                />
                {p.label}
              </label>
            ))}
          </div>
        </div>

        <button type="submit" style={{ padding: '0.8rem 1.5rem', backgroundColor: '#8a1200', color: '#fff', border: 'none', borderRadius: '4px', cursor: 'pointer', fontWeight: 'bold' }}>
          {editingRoleId ? 'Rolni Saqlash' : 'Rol Yaratish'}
        </button>
        {editingRoleId && (
          <button type="button" onClick={() => { setEditingRoleId(null); setForm({ name: '', description: '', permissions: [] }); }} style={{ marginLeft: '0.75rem', padding: '0.8rem 1.5rem', backgroundColor: '#48201a', color: '#fff', border: 'none', borderRadius: '4px', cursor: 'pointer' }}>
            Bekor qilish
          </button>
        )}
      </form>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: '1rem' }}>
        {roles.map(r => (
          <div key={r.id} style={{ backgroundColor: '#241411', padding: '1rem', borderRadius: '8px', border: '1px solid #48201a' }}>
            <h3 style={{ color: '#f5eeee', margin: '0 0 0.5rem 0' }}>{r.name}</h3>
            <p style={{ color: '#b9a6a2', fontSize: '0.8rem', marginBottom: '0.5rem' }}>{r.description}</p>
            <div style={{ color: '#f0b44d', fontSize: '0.75rem' }}>
              Ruxsatlar: {(r.permissions || []).length} ta
            </div>
            {(canGrantAnyPermission || (r.permissions || []).every((permission) => (user?.permissions || []).includes(permission))) && (
              <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.8rem' }}>
                <button type="button" onClick={() => handleEdit(r)} style={{ padding: '0.45rem 0.75rem', color: '#fff', background: '#48201a', border: 0, borderRadius: 4, cursor: 'pointer' }}>Tahrirlash</button>
                <button type="button" onClick={() => handleDelete(r)} style={{ padding: '0.45rem 0.75rem', color: '#fff', background: '#8a1200', border: 0, borderRadius: 4, cursor: 'pointer' }}>O'chirish</button>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}