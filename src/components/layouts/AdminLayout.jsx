import { useState, useEffect } from 'react';
import { NavLink, Outlet, Link, useLocation } from 'react-router-dom';
import { useLanguage } from '../context/useLanguage.js';
import useAuth from '../hooks/useAuth.js';
import AdminConsole from '../admin/AdminConsole.jsx';

const ROUTE_PERMISSIONS = {
  '/admin': 'view_dashboard',
  '/admin/users': 'manage_users',
  '/admin/ignoreds': 'manage_users',
  '/admin/new-user': 'manage_users',
  '/admin/edit-user': 'manage_users',
  '/admin/games': 'manage_games',
  '/admin/all-games': 'manage_games',
  '/admin/new-game': 'manage_games',
  '/admin/creator-requests': 'manage_games',
  '/admin/addons': 'manage_games',
  '/admin/categories': 'manage_games',
  '/admin/reviews': 'manage_games',
  '/admin/companies': 'manage_companies',
  '/admin/new-company': 'manage_companies',
  '/admin/events': 'manage_events',
  '/admin/bundles': 'manage_bundles',
  '/admin/new-bundle': 'manage_bundles',
  '/admin/promocodes': 'manage_promocodes',
  '/admin/platform': 'manage_platform',
  '/admin/rate': 'manage_rates',
  '/admin/stars-rate': 'manage_rates',
  '/admin/payments': 'manage_payments',
  '/admin/payment-requests': 'manage_payments',
  '/admin/pro-status': 'manage_pro_status',
  '/admin/orders': 'manage_payments',
  '/admin/special-orders': 'super_admin_only',
  '/admin/server': 'manage_backend',
  '/admin/settings': 'manage_backend',
  '/admin/backend': 'manage_backend',
  '/admin/multiplayer': 'manage_backend',
  '/admin/telegram': 'manage_telegram',
  '/admin/telegram-subscriptions': 'super_admin_only',
  '/admin/api': 'manage_api',
  '/admin/api-plans': 'manage_api',
  '/admin/resellers': 'manage_api',
  '/admin/webhooks': 'manage_webhooks',
  '/admin/logs': 'manage_logs',
  '/admin/user-logs': 'manage_logs',
  '/admin/roles': 'manage_roles',
  '/admin/permissions': 'manage_permissions',
  '/admin/ai': 'use_ai',
  '/admin/reports': 'view_dashboard',
  '/admin/account-help': 'view_dashboard',
};

function getRoutePermission(pathname) {
  return ROUTE_PERMISSIONS[pathname] || 'view_dashboard';
}

export default function AdminLayout() {
  const { t } = useLanguage();
  const { user } = useAuth();
  const location = useLocation();
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [isMobile, setIsMobile] = useState(window.innerWidth <= 768);
  const hasFullAccess = user?.role === 'admin' || user?.role === 'super_admin';
  const userPermissions = Array.isArray(user?.permissions) ? user.permissions : [];
  const hasPermission = (permission) => permission === 'super_admin_only'
    ? user?.role === 'super_admin'
    : hasFullAccess || userPermissions.includes(permission);

  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth <= 768);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Admin linklar — tarjima kalitlari bilan
  const ADMIN_LINKS = [
    { to: '/admin', permission: 'view_dashboard', labelKey: 'admin.dashboard', icon: 'fa-gauge', end: true },
    { to: '/admin/users', permission: 'manage_users', labelKey: 'admin.users', icon: 'fa-users' },
    { to: '/admin/ignoreds', permission: 'manage_users', labelKey: 'admin.ignoredUsers', icon: 'fa-user-slash' },
    { to: '/admin/new-user', permission: 'manage_users', labelKey: 'admin.addUser', icon: 'fa-user-plus' },
    { to: '/admin/edit-user', permission: 'manage_users', labelKey: 'admin.editUser', icon: 'fa-user-pen' },
    { to: '/admin/new-game', permission: 'manage_games', labelKey: 'admin.addGame', icon: 'fa-plus' },
    { to: '/admin/creator-requests', permission: 'manage_games', labelKey: 'discover.adminRequests', icon: 'fa-file-circle-check' },
    { to: '/admin/addons', permission: 'manage_games', labelKey: 'discover.adminAddons', icon: 'fa-puzzle-piece' },
    { to: '/admin/all-games', permission: 'manage_games', labelKey: 'admin.allGames', icon: 'fa-gamepad' },
    { to: '/admin/companies', permission: 'manage_companies', labelKey: 'admin.companies', icon: 'fa-building' },
    { to: '/admin/new-company', permission: 'manage_companies', labelKey: 'admin.addCompany', icon: 'fa-plus-square' },
    { to: '/admin/events', permission: 'manage_events', labelKey: 'admin.events', icon: 'fa-calendar' },
    { to: '/admin/bundles', permission: 'manage_bundles', labelKey: 'admin.bundles', icon: 'fa-box-open' },
    { to: '/admin/promocodes', permission: 'manage_promocodes', labelKey: 'admin.promocodes', icon: 'fa-ticket' },
    { to: '/admin/platform', permission: 'manage_platform', labelKey: 'admin.platformFinance', icon: 'fa-chart-line' },
    { to: '/admin/rate', permission: 'manage_rates', labelKey: 'admin.rates', icon: 'fa-money-bill-transfer' },
    { to: '/admin/stars-rate', permission: 'manage_rates', labelKey: 'admin.starsRate', icon: 'fa-star' },
    { to: '/admin/payments', permission: 'manage_payments', labelKey: 'admin.paymentMethods', icon: 'fa-credit-card' },
    { to: '/admin/payment-requests', permission: 'manage_payments', labelKey: 'admin.paymentRequests', icon: 'fa-money-check' },
    { to: '/admin/pro-status', permission: 'manage_pro_status', labelKey: 'admin.proStatus', icon: 'fa-crown' },
    { to: '/admin/special-orders', permission: 'super_admin_only', superAdminOnly: true, labelKey: 'admin.specialOrders', icon: 'fa-cart-shopping' },
    { to: '/admin/server', permission: 'manage_backend', labelKey: 'admin.serverStatus', icon: 'fa-server' },
    { to: '/admin/telegram', permission: 'manage_telegram', labelKey: 'admin.telegramSupport', icon: 'fa-paper-plane' },
    { to: '/admin/telegram-subscriptions', permission: 'super_admin_only', superAdminOnly: true, labelKey: 'telegramSubscriptions.title', icon: 'fa-bell' },
    { to: '/admin/api', permission: 'manage_api', labelKey: 'admin.apiKeys', icon: 'fa-key' },
    { to: '/admin/api-plans', permission: 'manage_api', labelKey: 'admin.apiPlans', icon: 'fa-clock' },
    { to: '/admin/resellers', permission: 'manage_api', labelKey: 'admin.resellers', icon: 'fa-store' },
    { to: '/admin/webhooks', permission: 'manage_webhooks', labelKey: 'admin.webhooks', icon: 'fa-link' },
    { to: '/admin/backend', permission: 'manage_backend', labelKey: 'admin.backendServices', icon: 'fa-database' },
    { to: '/admin/multiplayer', permission: 'manage_backend', labelKey: 'admin.multiplayerBackends', icon: 'fa-users' },
    { to: '/admin/logs', permission: 'manage_logs', labelKey: 'admin.logs', icon: 'fa-list' },
    { to: '/admin/user-logs', permission: 'manage_logs', labelKey: 'admin.userLogs', icon: 'fa-history' },
    { to: '/admin/roles', permission: 'manage_roles', labelKey: 'admin.roles', icon: 'fa-user-shield' },
    { to: '/admin/permissions', permission: 'manage_permissions', labelKey: 'admin.permissions', icon: 'fa-lock' },
    { to: '/admin/ai', permission: 'use_ai', labelKey: 'header.aiTitle', icon: 'fa-wand-magic-sparkles' },
    { to: '/admin/account-help', permission: 'view_dashboard', labelKey: 'admin.accountHelpReports', icon: 'fa-life-ring', superAdminOnly: true },
  ];
  const canAccessCurrentRoute = hasPermission(getRoutePermission(location.pathname));

  return (
    <div className="admin-layout" style={{ display: 'flex', minHeight: '100vh', backgroundColor: '#100b0a', flexDirection: isMobile ? 'column' : 'row' }}>
      
      {/* Mobil burger tugmasi */}
      {isMobile && (
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '1rem', backgroundColor: '#19100e', borderBottom: '1px solid #48201a' }}>
          <Link to="/" style={{ color: '#8a1200', fontSize: '1.2rem', fontWeight: 'bold', textDecoration: 'none' }}>
            Fuzz Admin
          </Link>
          <button
            onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
            style={{ background: 'none', border: 'none', color: '#f5eeee', fontSize: '1.5rem' }}
          >
            <i className={`fa-solid ${isMobileMenuOpen ? 'fa-xmark' : 'fa-bars'}`}></i>
          </button>
        </div>
      )}

      {/* Sidebar */}
      {(!isMobile || isMobileMenuOpen) && (
        <aside style={{ width: isMobile ? '100%' : '260px', backgroundColor: '#19100e', borderRight: isMobile ? 'none' : '1px solid #48201a', padding: '1rem', display: 'flex', flexDirection: 'column', overflowY: 'auto', maxHeight: isMobile ? '50vh' : '100vh' }}>
          {!isMobile && (
            <Link to="/" style={{ color: '#8a1200', fontSize: '1.4rem', fontWeight: 'bold', marginBottom: '2rem', textDecoration: 'none' }}>
              Fuzz Admin
            </Link>
          )}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
            {ADMIN_LINKS.filter((link) => hasPermission(link.permission) && (!link.superAdminOnly || user?.role === 'super_admin')).map((link) => (
              <NavLink
                key={link.to}
                to={link.to}
                end={link.end}
                onClick={() => isMobile && setIsMobileMenuOpen(false)}
                style={({ isActive }) => ({
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.75rem',
                  padding: '0.6rem 0.8rem',
                  borderRadius: '6px',
                  color: isActive ? '#f5eeee' : '#b9a6a2',
                  backgroundColor: isActive ? '#241411' : 'transparent',
                  textDecoration: 'none',
                  fontSize: '0.9rem',
                  fontWeight: '500',
                })}
              >
                <i className={`fa-solid ${link.icon}`} style={{ width: '20px' }}></i>
                {t(link.labelKey)}
              </NavLink>
            ))}
          </div>
        </aside>
      )}

      <main style={{ flex: 1, padding: '2rem', overflowY: 'auto' }}>
        {canAccessCurrentRoute
          ? <Outlet />
          : <div role="alert" style={{ color: '#f5eeee', textAlign: 'center', padding: '3rem 1rem' }}>
              <i className="fa-solid fa-lock" style={{ fontSize: '2.5rem', color: '#ed5555' }} />
              <h2>403 — Ruxsat berilmagan</h2>
              <p style={{ color: '#b9a6a2' }}>Sizga bu sahifa uchun ruxsat berilmagan.</p>
            </div>}
      </main>
      {hasPermission('manage_console') && <AdminConsole />}
    </div>
  );
}