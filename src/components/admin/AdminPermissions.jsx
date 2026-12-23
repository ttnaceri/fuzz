import { useEffect, useState } from 'react';
import { api } from '../services/api.js';
import useToast from '../hooks/useToast.js';
import { useLanguage } from '../context/useLanguage.js';
import { ROLE_PERMISSIONS } from '../utils/rolePermissions.js';

export default function AdminPermissions() {
  const [roles, setRoles] = useState([]);
  const { error: toastError } = useToast();
  const { t } = useLanguage();

  useEffect(() => {
    api.get('/api/admin/roles')
      .then((data) => setRoles(data.roles || []))
      .catch((error) => toastError(error.message || 'Ruxsatlarni yuklab bo\'lmadi'));
  }, []);

  return (
    <div>
      <h1 style={{ color: '#f5eeee', marginBottom: '1.5rem' }}>Rollar va ruxsatlar</h1>
      <table style={{ width: '100%', borderCollapse: 'collapse', backgroundColor: '#241411', borderRadius: '8px', border: '1px solid #48201a' }}>
        <thead>
          <tr style={{ backgroundColor: '#19100e', color: '#b9a6a2', textAlign: 'left' }}>
            <th style={{ padding: '1rem' }}>Rol</th>
            <th style={{ padding: '1rem' }}>Biriktirilgan ruxsatlar</th>
          </tr>
        </thead>
        <tbody>
          <tr style={{ borderBottom: '1px solid #48201a', color: '#f5eeee' }}>
            <td style={{ padding: '1rem', fontWeight: 'bold' }}>Admin / Super Admin</td>
            <td style={{ padding: '1rem' }}>Barcha ruxsatlar</td>
          </tr>
          <tr style={{ borderBottom: '1px solid #48201a', color: '#f5eeee' }}>
            <td style={{ padding: '1rem', fontWeight: 'bold' }}>User</td>
            <td style={{ padding: '1rem' }}>Admin panel ruxsati yo'q</td>
          </tr>
          {roles.map((role) => (
            <tr key={role.id} style={{ borderBottom: '1px solid #48201a', color: '#f5eeee' }}>
              <td style={{ padding: '1rem', fontWeight: 'bold' }}>{role.name}</td>
              <td style={{ padding: '1rem' }}>
                {(role.permissions || []).length
                  ? ROLE_PERMISSIONS
                    .filter((permission) => role.permissions.includes(permission.key))
                    .map((permission) => (
                      permission.labelKey ? t(permission.labelKey) : permission.label
                    ))
                    .join(', ')
                  : 'Ruxsat berilmagan'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}