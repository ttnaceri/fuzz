import { Outlet, useLocation } from 'react-router-dom';
import Header from '../common/Header.jsx';
import UserConsole from '../common/UserConsole.jsx';
import { isMobileDevice } from '../utils/device.js';

export default function AuthLayout() {
  const location = useLocation();
  const hideMobileScannerHeader = location.pathname === '/qr-scanner' && isMobileDevice();

  return (
    <div className="layout">
      {!hideMobileScannerHeader && <Header />}
      
      <main className="auth-page">
        <Outlet />
      </main>
      <UserConsole />
    </div>
  );
}