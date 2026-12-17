import { NavLink } from 'react-router-dom';
import { useLanguage } from '../context/useLanguage.js';

const LINKS = [
  { to: '/account', label: 'Account', icon: 'fa-user' },
  { to: '/profile', label: 'Profile', icon: 'fa-id-card' },
  { to: '/library', label: 'Library', icon: 'fa-book' },
  { to: '/gifts', labelKey: 'gifts.title', icon: 'fa-gift' },
  { to: '/downloads', label: 'Downloads', icon: 'fa-download' },
  { to: '/wishlist', label: 'Wishlist', icon: 'fa-heart' },
  { to: '/cart', label: 'Cart', icon: 'fa-cart-shopping' },
  { to: '/purchases', label: 'Purchases', icon: 'fa-receipt' },
  { to: '/api-resale', labelKey: 'wallet.apiResale', icon: 'fa-right-left' },
  { to: '/reseller', labelKey: 'wallet.reseller', icon: 'fa-store' },
  { to: '/pro-status', labelKey: 'proStatus.title', icon: 'fa-crown' },
  { to: '/settings', label: 'Settings', icon: 'fa-gear' },
  { to: '/security', label: 'Security', icon: 'fa-shield-halved' },
];

export default function Sidebar() {
  const { t } = useLanguage();
  return (
    <aside className="sidebar">
      {LINKS.map((l) => (
        <NavLink key={l.to} to={l.to}>
          <i className={`fa-solid ${l.icon}`} /> {l.labelKey ? t(l.labelKey) : l.label}
        </NavLink>
      ))}
    </aside>
  );
}