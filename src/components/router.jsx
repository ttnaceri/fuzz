import { createBrowserRouter, Navigate } from 'react-router-dom';
import MainLayout from './layouts/MainLayout.jsx';
import AdminLayout from './layouts/AdminLayout.jsx';
import AuthLayout from './layouts/AuthLayout.jsx';
import ProtectedRoute from './common/ProtectedRoute.jsx';

// --- PUBLIC PAGES ---
import HomePage from './pages/HomePage.jsx';
import AiPage from './pages/AiPage.jsx';
import StorePage from './pages/StorePage.jsx';
import CategoriesPage from './pages/CategoriesPage.jsx';
import NewReleasesPage from './pages/NewReleasesPage.jsx';
import SpecialOffersPage from './pages/SpecialOffersPage.jsx';
import FreeGamesPage from './pages/FreeGamesPage.jsx';
import TopSellersPage from './pages/TopSellersPage.jsx';
import SearchPage from './pages/SearchPage.jsx';
import GameDetailsPage from './pages/GameDetailsPage.jsx';
import LibraryPage from './pages/LibraryPage.jsx';
import GiftsPage from './pages/GiftsPage.jsx';
import DownloadsPage from './pages/DownloadsPage.jsx';
import WishlistPage from './pages/WishlistPage.jsx';
import RecommendationsPage from './pages/RecommendationsPage.jsx';
import AchievementsPage from './pages/AchievementsPage.jsx';
import LeaderboardPage from './pages/LeaderboardPage.jsx';
import CartPage from './pages/CartPage.jsx';
import PromocodePage from './pages/PromocodePage.jsx';
import PurchasesPage from './pages/PurchasesPage.jsx';
import ProfilePage from './pages/ProfilePage.jsx';
import AccountPage from './pages/AccountPage.jsx';
import SettingsPage from './pages/SettingsPage.jsx';
import SecurityPage from './pages/SecurityPage.jsx';
import CommunityPage from './pages/CommunityPage.jsx';
import DiscussionsPage from './pages/DiscussionsPage.jsx';
import ActivityPage from './pages/ActivityPage.jsx';
import FriendsPage from './pages/FriendsPage.jsx';
import AddFriendPage from './pages/AddFriendPage.jsx';
import FriendsChatPage from './pages/FriendsChatPage.jsx';
import GroupsPage from './pages/GroupsPage.jsx';
import ReviewsPage from './pages/ReviewsPage.jsx';
import NewsPage from './pages/NewsPage.jsx';
import EventsPage from './pages/EventsPage.jsx';
import SupportPage from './pages/SupportPage.jsx';
import AboutPage from './pages/AboutPage.jsx';
import NotificationsPage from './pages/NotificationsPage.jsx';
import NotFoundPage from './pages/NotFoundPage.jsx';
import BundleDetailsPage from './pages/BundleDetailsPage.jsx';
import MarketplacePage from './pages/MarketplacePage.jsx';
import CreatorPortalPage from './pages/CreatorPortalPage.jsx';
import CreatorAnalyticsPage from './pages/CreatorAnalyticsPage.jsx';
import AddonsPage from './pages/AddonsPage.jsx';
import CreatorLegalPage from './pages/CreatorLegalPage.jsx';

// --- WALLET PAGES ---
import WalletTopUpPage from './pages/WalletTopUpPage.jsx';
import WalletRefundPage from './pages/WalletRefundPage.jsx';
import ApiResalePage from './pages/ApiResalePage.jsx';
import ResellerDashboardPage from './pages/ResellerDashboardPage.jsx';
import ProStatusPage from './pages/ProStatusPage.jsx';

// --- AUTH PAGES ---
import LoginPage from './pages/LoginPage.jsx';
import QrScannerPage from './pages/QrScannerPage.jsx';
import QrAuthPage from './pages/QrAuthPage.jsx';
import RegisterTelegramPage from './pages/RegisterTelegramPage.jsx';
import RegisterConfirmPage from './pages/RegisterConfirmPage.jsx';
import ChangePasswordPage from './pages/ChangePasswordPage.jsx';
import ChooseFuzzLoginPage from './pages/ChooseFuzzLoginPage.jsx';
import LoginHelpPage from './pages/LoginHelpPage.jsx';
import SecureMobileApprovalPage from './pages/SecureMobileApprovalPage.jsx';

// --- COMPANY PAGES ---
import CompaniesPage from './pages/CompaniesPage.jsx';
import CompanyDetailsPage from './pages/CompanyDetailsPage.jsx';

// --- GAMEPLAY PAGE ---
import GamePlayerPage from './pages/GamePlayerPage.jsx';

// --- SETUP PAGE ---
import SetupPage from './pages/SetupPage.jsx';

// --- ADMIN PAGES ---
import AdminDashboard from './admin/AdminDashboard.jsx';
import AdminGames from './admin/AdminGames.jsx';
import AdminNewUser from './admin/AdminNewUser.jsx'; // ✅ YANGI IMPORT
import AdminUsers from './admin/AdminUsers.jsx';
import AdminEditUser from './admin/AdminEditUser.jsx';
import AdminOrders from './admin/AdminOrders.jsx';
import AdminSpecialOrders from './admin/AdminSpecialOrders.jsx';
import AdminReports from './admin/AdminReports.jsx';
import AdminReviews from './admin/AdminReviews.jsx';
import AdminCategories from './admin/AdminCategories.jsx';
import AdminSettings from './admin/AdminSettings.jsx';
import AdminLogs from './admin/AdminLogs.jsx';
import AdminRate from './admin/AdminRate.jsx';
import AdminPlatform from './admin/AdminPlatform.jsx';
import AdminServer from './admin/AdminServer.jsx';
import AdminTelegram from './admin/AdminTelegram.jsx';
import AdminTelegramSubscriptions from './admin/AdminTelegramSubscriptions.jsx';
import AdminApi from './admin/AdminApi.jsx';
import AdminWebhooks from './admin/AdminWebhooks.jsx';
import AdminBackend from './admin/AdminBackend.jsx';
import AdminMultiplayerBackends from './admin/AdminMultiplayerBackends.jsx';
import AdminResellers from './admin/AdminResellers.jsx';
import AdminUserLogs from './admin/AdminUserLogs.jsx';
import AdminRoles from './admin/AdminRoles.jsx';
import AdminPermissions from './admin/AdminPermissions.jsx';
import AdminNewGame from './admin/AdminNewGame.jsx';
import AdminPromocodes from './admin/AdminPromocodes.jsx';
import AdminAllGames from './admin/AdminAllGames.jsx';
import AdminBundles from './admin/AdminBundles.jsx';
import AdminNewBundle from './admin/AdminNewBundle.jsx';
import AdminEvents from './admin/AdminEvents.jsx';
import AdminCompanies from './admin/AdminCompanies.jsx';
import AdminNewCompany from './admin/AdminNewCompany.jsx';
import AdminStarsRate from './admin/AdminStarsRate.jsx';
import AdminPayments from './admin/AdminPayments.jsx';
import AdminPaymentRequests from './admin/AdminPaymentRequests.jsx';
import AdminRecoveryReports from './admin/AdminRecoveryReports.jsx';
import AdminIgnoreds from './admin/AdminIgnoreds.jsx';
import AdminApiPlans from './admin/AdminApiPlans.jsx';
import AdminCreatorRequests from './admin/AdminCreatorRequests.jsx';
import AdminAddons from './admin/AdminAddons.jsx';
import AdminProStatus from './admin/AdminProStatus.jsx';

// --- FOOTER PAGES ---
import FooterAboutPage from '../footer/AboutPage.jsx';
import FooterJobsPage from '../footer/JobsPage.jsx';
import FooterSteamworksPage from '../footer/SteamworksPage.jsx';
import FooterDistributionPage from '../footer/DistributionPage.jsx';
import FooterSupportPage from '../footer/SupportPage.jsx';
import FooterPrivacyPolicyPage from '../footer/PrivacyPolicyPage.jsx';
import FooterLegalPage from '../footer/LegalPage.jsx';
import FooterSubscriberAgreementPage from '../footer/SubscriberAgreementPage.jsx';
import FooterRefundsPage from '../footer/RefundsPage.jsx';
import FooterTermsOfServicePage from '../footer/TermsOfServicePage.jsx';
import FooterCookiePreferencesPage from '../footer/CookiePreferencesPage.jsx';

export const router = createBrowserRouter([
  {
    element: <AuthLayout />,
    children: [
      { path: '/login', element: <LoginPage /> },
      { path: '/login-help', element: <LoginHelpPage /> },
      { path: '/choose-fuzz-login', element: <ProtectedRoute><ChooseFuzzLoginPage /></ProtectedRoute> },
      { path: '/qr-scanner', element: <QrScannerPage /> },
      { path: '/secure-approval/:requestId', element: <ProtectedRoute><SecureMobileApprovalPage /></ProtectedRoute> },
      { path: '/register', element: <RegisterTelegramPage /> },
      { path: '/register/form', element: <Navigate to="/register" replace /> },
      { path: '/register/confirm', element: <RegisterConfirmPage /> },
      { path: '/reset-password', element: <Navigate to="/login-help" replace /> },
      { path: '/recover-username', element: <Navigate to="/login-help" replace /> },
      { path: '/reset-password/verify', element: <Navigate to="/reset-password" replace /> },
      { path: '/reset-password/new', element: <ChangePasswordPage /> },
    ],
  },
  {
    path: '/',
    element: <MainLayout />,
    children: [
      { index: true, element: <HomePage /> },
      { path: 'ai', element: <Navigate to="/admin/ai" replace /> },
      { path: 'setup', element: <SetupPage /> },
      { path: 'store', element: <StorePage /> },
      { path: 'marketplace', element: <MarketplacePage /> },
      { path: 'merchants', element: <ProtectedRoute><CreatorPortalPage type="merchant" /></ProtectedRoute> },
      { path: 'addons', element: <AddonsPage /> },
      { path: 'developer', element: <ProtectedRoute><CreatorPortalPage type="developer" /></ProtectedRoute> },
      { path: 'creator/analytics', element: <ProtectedRoute><CreatorAnalyticsPage /></ProtectedRoute> },
      { path: 'creator-terms/:type', element: <CreatorLegalPage /> },
      { path: 'creator-privacy/:type', element: <CreatorLegalPage privacy /> },
      { path: 'categories', element: <CategoriesPage /> },
      { path: 'new-releases', element: <NewReleasesPage /> },
      { path: 'special-offers', element: <SpecialOffersPage /> },
      { path: 'free-games', element: <FreeGamesPage /> },
      { path: 'top-sellers', element: <TopSellersPage /> },
      { path: 'search', element: <SearchPage /> },
      { path: 'game/:id', element: <GameDetailsPage /> },
      { path: 'bundle/:id', element: <BundleDetailsPage /> },
      { path: 'companies', element: <CompaniesPage /> },
      { path: 'company/:id', element: <CompanyDetailsPage /> },
      
      { path: 'library', element: <ProtectedRoute><LibraryPage /></ProtectedRoute> },
      { path: 'gifts', element: <ProtectedRoute><GiftsPage /></ProtectedRoute> },
      { path: 'downloads', element: <ProtectedRoute><DownloadsPage /></ProtectedRoute> },
      { path: 'wishlist', element: <ProtectedRoute><WishlistPage /></ProtectedRoute> },
      { path: 'recommendations', element: <ProtectedRoute><RecommendationsPage /></ProtectedRoute> },
      { path: 'achievements', element: <ProtectedRoute><AchievementsPage /></ProtectedRoute> },
      { path: 'leaderboard', element: <LeaderboardPage /> },
      { path: 'cart', element: <CartPage /> },
      { path: 'promocodes', element: <ProtectedRoute><PromocodePage /></ProtectedRoute> },
      { path: 'purchases', element: <ProtectedRoute><PurchasesPage /></ProtectedRoute> },
      { path: 'profile', element: <ProtectedRoute><ProfilePage /></ProtectedRoute> },
      { path: 'account', element: <ProtectedRoute><AccountPage /></ProtectedRoute> },
      { path: 'settings', element: <ProtectedRoute><SettingsPage /></ProtectedRoute> },
      { path: 'security', element: <ProtectedRoute><SecurityPage /></ProtectedRoute> },
      
      { path: 'qr-scan', element: <Navigate to="/qr-scanner" replace /> },
      { path: 'qr-auth', element: <QrAuthPage /> },
      { path: 'wallet/history', element: <ProtectedRoute><Navigate to="/purchases" replace /></ProtectedRoute> },
      { path: 'wallet/topup', element: <ProtectedRoute><WalletTopUpPage /></ProtectedRoute> },
      { path: 'wallet/refund', element: <ProtectedRoute><WalletRefundPage /></ProtectedRoute> },
      { path: 'api-resale', element: <ProtectedRoute><ApiResalePage /></ProtectedRoute> },
      { path: 'reseller', element: <ProtectedRoute><ResellerDashboardPage /></ProtectedRoute> },
      { path: 'pro-status', element: <ProtectedRoute><ProStatusPage /></ProtectedRoute> },

      { path: 'community', element: <CommunityPage /> },
      { path: 'discussions', element: <DiscussionsPage /> },
      { path: 'activity', element: <ActivityPage /> },
      { path: 'friends', element: <ProtectedRoute><FriendsPage /></ProtectedRoute> },
      { path: 'friends/add', element: <ProtectedRoute><AddFriendPage /></ProtectedRoute> },
      { path: 'friends/chat/:friendId', element: <ProtectedRoute><FriendsChatPage /></ProtectedRoute> },
      { path: 'friends/new-chat', element: <ProtectedRoute><FriendsChatPage /></ProtectedRoute> },
      { path: 'groups', element: <GroupsPage /> },
      { path: 'reviews', element: <ReviewsPage /> },
      { path: 'news', element: <NewsPage /> },
      { path: 'events', element: <EventsPage /> },
      { path: 'support', element: <SupportPage /> },
      { path: 'about', element: <AboutPage /> },
      { path: 'notifications', element: <ProtectedRoute><NotificationsPage /></ProtectedRoute> },
      
      { path: 'footer/about', element: <FooterAboutPage /> },
      { path: 'footer/jobs', element: <FooterJobsPage /> },
      { path: 'footer/steamworks', element: <FooterSteamworksPage /> },
      { path: 'footer/distribution', element: <FooterDistributionPage /> },
      { path: 'footer/support', element: <FooterSupportPage /> },
      { path: 'footer/privacy', element: <FooterPrivacyPolicyPage /> },
      { path: 'footer/legal', element: <FooterLegalPage /> },
      { path: 'footer/subscriber-agreement', element: <FooterSubscriberAgreementPage /> },
      { path: 'footer/refunds', element: <FooterRefundsPage /> },
      { path: 'footer/terms', element: <FooterTermsOfServicePage /> },
      { path: 'footer/cookies', element: <FooterCookiePreferencesPage /> },

      { path: '*', element: <NotFoundPage /> },
    ],
  },
  {
    path: '/game/:id/play',
    element: (
      <ProtectedRoute>
        <>
          <GamePlayerPage />
        </>
      </ProtectedRoute>
    ),
  },
  {
    path: '/admin',
    element: (
      <ProtectedRoute adminOnly>
        <AdminLayout />
      </ProtectedRoute>
    ),
    children: [
      { index: true, element: <AdminDashboard /> },
      { path: 'ai', element: <AiPage /> },
      { path: 'games', element: <AdminGames /> },
      { path: 'creator-requests', element: <AdminCreatorRequests /> },
      { path: 'addons', element: <AdminAddons /> },
      { path: 'users', element: <AdminUsers /> },
      { path: 'ignoreds', element: <AdminIgnoreds /> },
      // ✅ YANGI ROUTE: Yangi foydalanuvchi qo'shish
      { path: 'new-user', element: <AdminNewUser /> },
      { path: 'edit-user', element: <AdminEditUser /> },
      { path: 'orders', element: <AdminOrders /> },
      { path: 'special-orders', element: <AdminSpecialOrders /> },
      { path: 'reports', element: <AdminReports /> },
      { path: 'reviews', element: <AdminReviews /> },
      { path: 'categories', element: <AdminCategories /> },
      { path: 'settings', element: <AdminSettings /> },
      { path: 'logs', element: <AdminLogs /> },
      { path: 'rate', element: <AdminRate /> },
      { path: 'platform', element: <AdminPlatform /> },
      { path: 'server', element: <AdminServer /> },
      { path: 'telegram', element: <AdminTelegram /> },
      { path: 'telegram-subscriptions', element: <AdminTelegramSubscriptions /> },
      { path: 'api', element: <AdminApi /> },
      { path: 'api-plans', element: <AdminApiPlans /> },
      { path: 'resellers', element: <AdminResellers /> },
      { path: 'webhooks', element: <AdminWebhooks /> },
      { path: 'backend', element: <AdminBackend /> },
      { path: 'multiplayer', element: <AdminMultiplayerBackends /> },
      { path: 'user-logs', element: <AdminUserLogs /> },
      { path: 'roles', element: <AdminRoles /> },
      { path: 'permissions', element: <AdminPermissions /> },
      { path: 'new-game', element: <AdminNewGame /> },
      { path: 'all-games', element: <AdminAllGames /> },
      { path: 'promocodes', element: <AdminPromocodes /> },
      { path: 'bundles', element: <AdminBundles /> },
      { path: 'new-bundle', element: <AdminNewBundle /> },
      { path: 'events', element: <AdminEvents /> },
      { path: 'companies', element: <AdminCompanies /> },
      { path: 'new-company', element: <AdminNewCompany /> },
      { path: 'stars-rate', element: <AdminStarsRate /> },
      { path: 'payments', element: <AdminPayments /> },
      { path: 'payment-requests', element: <AdminPaymentRequests /> },
      { path: 'pro-status', element: <AdminProStatus /> },
      { path: 'account-help', element: <AdminRecoveryReports /> },
    ],
  },
]);