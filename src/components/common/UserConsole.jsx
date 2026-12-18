import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import useAuth from '../hooks/useAuth.js';
import { useTheme } from '../context/useTheme.js';
import { useLanguage } from '../context/useLanguage.js';
import { api } from '../services/api.js';
import { isMobileOrTabletDevice } from '../utils/device.js';
import { isConsoleButtonEnabled, updatePreferences } from '../utils/preferences.js';

const HELP = {
  status: 'Shows your account status and the next scheduled payment (if any).',
  whoami: 'Shows your username, Fuzz Login, role, Telegram ID, and email.',
  profile: 'Shows your local account profile summary.',
  balance: 'Shows your current Fuzz wallet balance.',
  mybalance: 'Shows your current Fuzz wallet balance.',
  library: 'Lists games in your library.',
  wishlist: 'Lists games in your wishlist.',
  theme: 'Use "theme dark", "theme light", or "theme toggle".',
  language: 'Use "language uz", "language ru", or "language en".',
  logout: 'Signs you out of this account.',
  '/logout': 'Signs you out of this account.',
  help: 'Shows all commands, or details for one command.',
  login: 'Use "/login <fuzz_login>" to sign into another saved account. Password and Fuzz Secure code are entered in private fields.',
  changeaccount: 'Run "/changeaccount" to list saved accounts. Use "/changeaccount <number> true" to switch; false cancels.',
  fuzzvision: 'Use "fuzzvision true" to enter Fuzz Vision or "fuzzvision false" to exit.',
  'set console button': 'Use "/set console button true" to show the floating button or "false" to hide it. The keyboard shortcut remains available.',
  purchases: 'Shows your five most recent payments.',
  notifications: 'Reports whether notification history is available.',
  'download status': 'Shows whether Fuzz is currently tracking downloads.',
  downloads: 'Shows whether Fuzz is currently tracking downloads.',
  'gift game': 'Transfer a game you own: gift game <Fuzz Login> "<game title>".',
  'gift card': 'Send $5, $10, $20, $30, $50, $70, $80, or $100: gift card <Fuzz Login> <amount>.',
  refill: 'Use "refill stars <amount>" for a Telegram Stars invoice, or "refill card" to see cards and request a card top-up.',
  cancel: 'Cancels your latest pending card top-up request.',
  clear: 'Clears the console output.',
  cls: 'Clears the console output.',
  open: 'Opens a Fuzz page. Examples: open store, open library, open wallet/topup.',
  darkmode: 'Use "darkmode true" to enable dark mode or "darkmode false" to disable it.',
};

const OPENABLE_PAGES = {
  home: '/',
  store: '/store',
  categories: '/categories',
  'new-releases': '/new-releases',
  'special-offers': '/special-offers',
  'free-games': '/free-games',
  'top-sellers': '/top-sellers',
  search: '/search',
  companies: '/companies',
  library: '/library',
  gifts: '/gifts',
  downloads: '/downloads',
  wishlist: '/wishlist',
  cart: '/cart',
  'wallet/history': '/purchases',
  'wallet/topup': '/wallet/topup',
  'wallet/refund': '/wallet/refund',
  marketplace: '/marketplace',
  merchants: '/merchants',
  addons: '/addons',
  developer: '/developer',
  'creator/analytics': '/creator/analytics',
  promocodes: '/promocodes',
  purchases: '/purchases',
  profile: '/profile',
  account: '/account',
  settings: '/settings',
  security: '/security',
  'qr-scan': '/qr-scanner',
  community: '/community',
  discussions: '/discussions',
  activity: '/activity',
  friends: '/friends',
  groups: '/groups',
  reviews: '/reviews',
  news: '/news',
  events: '/events',
  support: '/support',
  about: '/about',
  notifications: '/notifications',
};

const COMMAND_COMPLETIONS = [
  { match: 'help', value: 'help ', label: 'help <command>' },
  { match: 'status', value: 'status', label: 'status' },
  { match: 'whoami', value: 'whoami', label: 'whoami' },
  { match: 'profile', value: 'profile', label: 'profile' },
  { match: 'balance', value: 'balance', label: 'balance' },
  { match: '/mybalance', value: '/mybalance', label: '/mybalance' },
  { match: 'library', value: 'library', label: 'library' },
  { match: 'wishlist', value: 'wishlist', label: 'wishlist' },
  { match: 'theme', value: 'theme ', label: 'theme <dark|light|toggle>' },
  { match: 'language', value: 'language ', label: 'language <uz|ru|en>' },
  { match: 'lang', value: 'lang ', label: 'lang <uz|ru|en>' },
  { match: 'logout', value: 'logout', label: 'logout' },
  { match: '/logout', value: '/logout', label: '/logout' },
  { match: 'login', value: 'login ', label: 'login <fuzz_login>' },
  { match: '/changeaccount', value: '/changeaccount ', label: '/changeaccount <number> <true|false>' },
  { match: 'fuzzvision', value: 'fuzzvision ', label: 'fuzzvision <true|false>' },
  { match: 'set console button', value: 'set console button ', label: '/set console button <true|false>' },
  { match: 'purchases', value: 'purchases', label: 'purchases' },
  { match: 'notifications', value: 'notifications', label: 'notifications' },
  { match: 'download status', value: 'download status', label: 'download status' },
  { match: 'downloads', value: 'downloads', label: 'downloads' },
  { match: 'gift game', value: 'gift game ', label: 'gift game <Fuzz Login> "<game title>"' },
  { match: 'gift card', value: 'gift card ', label: 'gift card <Fuzz Login> <amount>' },
  { match: 'refill', value: 'refill ', label: 'refill <stars|card>' },
  { match: 'cancel', value: 'cancel', label: 'cancel' },
  { match: 'clear', value: 'clear', label: 'clear' },
  { match: 'cls', value: 'cls', label: 'cls' },
  { match: 'open', value: 'open ', label: 'open <page>' },
  { match: '/open', value: '/open ', label: '/open <page>' },
  { match: 'darkmode', value: 'darkmode ', label: 'darkmode <true|false>' },
];

const ARGUMENT_COMPLETIONS = {
  help: Object.keys(HELP),
  open: Object.keys(OPENABLE_PAGES),
  theme: ['dark', 'light', 'toggle'],
  language: ['uz', 'ru', 'en'],
  lang: ['uz', 'ru', 'en'],
  fuzzvision: ['true', 'false'],
  darkmode: ['true', 'false'],
  refill: ['stars', 'card'],
  'set console button': ['true', 'false'],
};

function getRecipientQuery(input) {
  return input.match(/^gift\s+(?:game|card)\s+([a-z0-9_]{3,24})$/i)?.[1] || '';
}

function getAutocompleteSuggestions(input, userSuggestions) {
  const recipientMatch = input.match(/^(gift\s+(?:game|card)\s+)([a-z0-9_]{3,24})$/i);
  if (recipientMatch) {
    return userSuggestions.map((fuzzLogin) => ({
      value: `${recipientMatch[1]}${fuzzLogin}`,
      label: fuzzLogin,
      kind: 'user',
    }));
  }

  const argumentMatch = input.match(/^(\/?)(help|open|theme|language|lang|fuzzvision|darkmode|refill|set\s+console\s+button)\s+(.*)$/i);
  if (argumentMatch) {
    const [prefix, command, partial] = [
      argumentMatch[1],
      argumentMatch[2].toLowerCase().replace(/\s+/g, ' '),
      argumentMatch[3].toLowerCase(),
    ];
    return (ARGUMENT_COMPLETIONS[command] || [])
      .filter((completion) => completion.toLowerCase().startsWith(partial))
      .map((completion) => ({
        value: `${prefix}${argumentMatch[2]} ${completion}`,
        label: completion,
        kind: 'argument',
      }));
  }

  const query = input.toLowerCase();
  if (!query) return [];
  return COMMAND_COMPLETIONS
    .filter((completion) => completion.match.startsWith(query))
    .map((completion) => ({ ...completion, kind: 'command' }));
}

function isEditableTarget(target) {
  return target instanceof HTMLElement && (
    target.isContentEditable ||
    ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)
  );
}

function getInitialBounds() {
  const width = Math.min(620, Math.max(1, window.innerWidth - 24));
  const height = Math.min(440, Math.max(1, window.innerHeight - 24));
  return {
    left: Math.max(12, window.innerWidth - width - 32),
    top: Math.max(12, window.innerHeight - height - 32),
    width,
    height,
  };
}

function clampBounds(bounds) {
  const maxWidth = Math.max(1, window.innerWidth - 24);
  const maxHeight = Math.max(1, window.innerHeight - 24);
  const minWidth = Math.min(320, maxWidth);
  const minHeight = Math.min(240, maxHeight);
  const width = Math.min(Math.max(bounds.width, minWidth), maxWidth);
  const height = Math.min(Math.max(bounds.height, minHeight), maxHeight);

  return {
    width,
    height,
    left: Math.min(Math.max(bounds.left, 0), Math.max(0, window.innerWidth - width)),
    top: Math.min(Math.max(bounds.top, 0), Math.max(0, window.innerHeight - height)),
  };
}

export default function UserConsole() {
  const { user, isAuthenticated, logout, switchAccount, getSavedAccounts } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const isMobileOrTablet = isMobileOrTabletDevice();
  const { theme, setTheme } = useTheme();
  const { lang, setLang, t } = useLanguage();
  const [isOpen, setIsOpen] = useState(false);
  const [consoleButtonVisible, setConsoleButtonVisible] = useState(isConsoleButtonEnabled);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [loginFlow, setLoginFlow] = useState(null);
  const [loginCredential, setLoginCredential] = useState('');
  const [input, setInput] = useState('');
  const [history, setHistory] = useState([
    { type: 'output', text: 'Fuzz Console · Type "help" to see available commands.' },
  ]);
  const [busy, setBusy] = useState(false);
  const [paymentRequestId, setPaymentRequestId] = useState('');
  const [userSuggestions, setUserSuggestions] = useState([]);
  const [selectedSuggestionIndex, setSelectedSuggestionIndex] = useState(0);
  const panelRef = useRef(null);
  const inputRef = useRef(null);
  const outputRef = useRef(null);
  const interactionRef = useRef(null);
  const [bounds, setBounds] = useState(getInitialBounds);
  const recipientQuery = getRecipientQuery(input);
  const autocompleteSuggestions = getAutocompleteSuggestions(input, userSuggestions);

  useEffect(() => {
    setSelectedSuggestionIndex(0);
  }, [input]);

  useEffect(() => {
    if (!isOpen || recipientQuery.length < 2) {
      setUserSuggestions([]);
      return undefined;
    }

    let stale = false;
    const timeout = setTimeout(() => {
      api.get('/api/console/users/suggestions', { params: { q: recipientQuery } })
        .then((result) => {
          if (!stale) setUserSuggestions(Array.isArray(result?.users) ? result.users : []);
        })
        .catch((error) => {
          if (stale) return;
          setUserSuggestions([]);
          console.error('[console] Fuzz Login suggestions failed:', error);
        });
    }, 250);

    return () => {
      stale = true;
      clearTimeout(timeout);
    };
  }, [isOpen, recipientQuery]);

  const closeConsole = useCallback(async () => {
    if (busy) return;
    if (document.fullscreenElement === panelRef.current) {
      await document.exitFullscreen();
    }
    setLoginFlow(null);
    setLoginCredential('');
    setIsOpen(false);
  }, [busy]);

  const handlePointerMove = useCallback((event) => {
    const interaction = interactionRef.current;
    if (!interaction) return;

    const deltaX = event.clientX - interaction.startX;
    const deltaY = event.clientY - interaction.startY;

    setBounds(() => {
      const { startBounds } = interaction;
      if (interaction.mode === 'move') {
        return clampBounds({
          ...startBounds,
          left: startBounds.left + deltaX,
          top: startBounds.top + deltaY,
        });
      }

      const west = interaction.direction.includes('w');
      const east = interaction.direction.includes('e');
      const north = interaction.direction.includes('n');
      const south = interaction.direction.includes('s');
      const maxWidth = Math.max(1, west
        ? startBounds.left + startBounds.width
        : window.innerWidth - startBounds.left);
      const maxHeight = Math.max(1, north
        ? startBounds.top + startBounds.height
        : window.innerHeight - startBounds.top);
      const minWidth = Math.min(320, maxWidth);
      const minHeight = Math.min(240, maxHeight);
      const width = Math.min(
        Math.max(startBounds.width + (east ? deltaX : west ? -deltaX : 0), minWidth),
        maxWidth,
      );
      const height = Math.min(
        Math.max(startBounds.height + (south ? deltaY : north ? -deltaY : 0), minHeight),
        maxHeight,
      );

      return {
        left: west ? startBounds.left + startBounds.width - width : startBounds.left,
        top: north ? startBounds.top + startBounds.height - height : startBounds.top,
        width,
        height,
      };
    });
  }, []);

  const stopPointerInteraction = useCallback(() => {
    interactionRef.current = null;
    window.removeEventListener('pointermove', handlePointerMove);
    window.removeEventListener('pointerup', stopPointerInteraction);
    window.removeEventListener('pointercancel', stopPointerInteraction);
  }, [handlePointerMove]);

  const startPointerInteraction = useCallback((event, mode, direction = '') => {
    if (event.button !== 0 || isFullscreen) return;
    if (mode === 'move' && event.target instanceof Element && event.target.closest('button')) return;

    event.preventDefault();
    interactionRef.current = {
      mode,
      direction,
      startX: event.clientX,
      startY: event.clientY,
      startBounds: bounds,
    };
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', stopPointerInteraction);
    window.addEventListener('pointercancel', stopPointerInteraction);
  }, [bounds, handlePointerMove, isFullscreen, stopPointerInteraction]);

  useEffect(() => {
    if (isMobileOrTablet || location.pathname.startsWith('/admin')) return undefined;

    const handleKeyDown = (event) => {
      if (event.key !== '`' && event.key !== '~' && event.code !== 'Backquote') return;
      if (event.repeat) return;

      if (isOpen) {
        if (busy) return;
        event.preventDefault();
        closeConsole();
        return;
      }
      if (isEditableTarget(event.target)) return;
      event.preventDefault();
      setIsOpen(true);
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [busy, closeConsole, isMobileOrTablet, isOpen, location.pathname]);

  useEffect(() => {
    if (!isAuthenticated) setIsOpen(false);
  }, [isAuthenticated]);

  useEffect(() => {
    const handleResize = () => setBounds((current) => clampBounds(current));
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  useEffect(() => () => stopPointerInteraction(), [stopPointerInteraction]);

  useEffect(() => {
    if (isOpen) inputRef.current?.focus();
  }, [isOpen]);

  useEffect(() => {
    if (outputRef.current) outputRef.current.scrollTop = outputRef.current.scrollHeight;
  }, [history]);

  useEffect(() => {
    const handleFullscreenChange = () => {
      setIsFullscreen(document.fullscreenElement === panelRef.current);
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
  }, []);

  const appendOutput = useCallback((text, extra = {}) => {
    setHistory((items) => [...items, { type: 'output', text, ...extra }]);
  }, []);

  const handleInputKeyDown = (event) => {
    if (!autocompleteSuggestions.length) return;
    if (event.key === 'Tab') {
      event.preventDefault();
      const suggestion = autocompleteSuggestions[selectedSuggestionIndex] || autocompleteSuggestions[0];
      setInput(suggestion.value);
      setSelectedSuggestionIndex(0);
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      setSelectedSuggestionIndex((index) => (index + 1) % autocompleteSuggestions.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setSelectedSuggestionIndex((index) => (
        index - 1 + autocompleteSuggestions.length
      ) % autocompleteSuggestions.length);
    }
  };

  const submitLoginCredential = async (event) => {
    event.preventDefault();
    const credential = loginFlow?.step === 'password' ? loginCredential : loginCredential.trim();
    if (!loginFlow || !credential || busy) return;

    setBusy(true);
    setLoginCredential('');
    try {
      if (loginFlow.step === 'password') {
        const challenge = await api.post('/api/auth/login', {
          fuzzLogin: loginFlow.fuzzLogin,
          password: credential,
          mode: 'my_device',
        });

        if (challenge?.secureSetupRequired) {
          setLoginFlow(null);
          appendOutput('This account needs Fuzz Secure setup. Finish signing in from the Login page before using console account switching.');
          return;
        }
        if (challenge?.secureRequired && challenge.challengeToken) {
          setLoginFlow({
            ...loginFlow,
            step: 'secure',
            challengeToken: challenge.challengeToken,
          });
          appendOutput('Password accepted. Enter the Fuzz Secure authenticator or recovery code below.');
          return;
        }
        if (challenge?.token && challenge?.user) {
          switchAccount(challenge.user, challenge.token);
          setLoginFlow(null);
          appendOutput(`Signed in as ${challenge.user.fuzz_login || challenge.user.username}. This account is now available in the account menu.`);
          navigate('/account', { replace: true });
          return;
        }
        throw new Error('Login did not return a valid security challenge.');
      }

      const session = await api.post('/api/auth/secure/verify', {
        challengeToken: loginFlow.challengeToken,
        code: credential,
      });
      if (!session?.token || !session?.user) {
        throw new Error('Fuzz Secure verification did not return a valid session.');
      }

      switchAccount(session.user, session.token);
      setLoginFlow(null);
      appendOutput(`Signed in as ${session.user.fuzz_login || session.user.username}. This account is now available in the account menu.`);
      navigate('/account', { replace: true });
    } catch (error) {
      appendOutput(`Login failed: ${error.message || 'Check the credentials and try again.'}`);
      if (error?.status === 410 || error?.status === 429) setLoginFlow(null);
    } finally {
      setBusy(false);
      inputRef.current?.focus();
    }
  };

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement === panelRef.current) {
        await document.exitFullscreen();
      } else if (panelRef.current?.requestFullscreen) {
        await panelRef.current.requestFullscreen();
      } else {
        setIsFullscreen((current) => !current);
      }
    } catch (error) {
      appendOutput(`Fullscreen could not be changed: ${error.message}`);
    }
  };

  const executeCommand = async (rawCommand) => {
    const command = rawCommand.trim();
    if (!command || busy) return;
    setHistory((items) => [...items, { type: 'input', text: command }]);
    setInput('');

    const normalized = command.toLowerCase().replace(/^\/(?=[a-z])/, '');
    const helpMatch = command.match(/^\/?help(?:\s+["']?([^"']+)["']?)?$/i);
    if (helpMatch) {
      const topic = helpMatch[1]?.trim().toLowerCase();
      if (topic) {
        appendOutput(HELP[topic] || `No help is available for "${topic}".`);
      } else {
        appendOutput(`Commands:\n${Object.keys(HELP).join(', ')}\n\nAfter "refill card", enter: <last 4 digits> <amount in UZS>`);
      }
      return;
    }
    const loginMatch = normalized.match(/^login\s+([a-z0-9_]{3,24})$/);
    if (loginMatch) {
      setLoginFlow({ fuzzLogin: loginMatch[1], step: 'password' });
      setLoginCredential('');
      appendOutput('Enter the account password in the private field below. Passwords and security codes are not added to console history.');
      return;
    }
    if (normalized === 'login' || normalized.startsWith('login ')) {
      appendOutput('Usage: /login <fuzz_login>');
      return;
    }
    if (normalized === 'changeaccount' || normalized.startsWith('changeaccount ')) {
      const changeAccountMatch = normalized.match(/^changeaccount\s+(\d+)\s+(true|false)$/);
      const savedAccounts = (getSavedAccounts() || [])
        .filter((account) => account?.user?.id && account.token)
        .map((account, index) => ({
          account,
          index,
          order: Number.isSafeInteger(account.accountOrder) && account.accountOrder > 0
            ? account.accountOrder
            : index + 1,
        }))
        .sort((left, right) => left.order - right.order || left.index - right.index);
      if (normalized === 'changeaccount') {
        if (savedAccounts.length === 0) {
          appendOutput('No saved accounts are available.');
          return;
        }
        appendOutput(savedAccounts
          .map(({ account, order }) => `${order}. ${account.user.fuzz_login || account.user.username || 'Unknown account'}${String(account.user.id) === String(user?.id) ? ' (current)' : ''}`)
          .join('\n'));
        return;
      }

      if (!changeAccountMatch) {
        appendOutput('Usage: /changeaccount <number> <true|false>');
        return;
      }
      const accountNumber = Number(changeAccountMatch[1]);
      const selectedEntry = savedAccounts.find(({ order }) => order === accountNumber);
      if (!Number.isSafeInteger(accountNumber) || !selectedEntry) {
        const availableNumbers = savedAccounts.map(({ order }) => order).join(', ');
        appendOutput(`Account number must be one of: ${availableNumbers || 'none'}. Run "/changeaccount" to list saved accounts.`);
        return;
      }
      if (changeAccountMatch[2] === 'false') {
        appendOutput('Account switch cancelled. No account changed.');
        return;
      }

      const selectedAccount = selectedEntry.account;
      if (String(selectedAccount.user.id) === String(user?.id)) {
        appendOutput(`Account ${accountNumber} is already active.`);
        return;
      }
      switchAccount(selectedAccount.user, selectedAccount.token);
      appendOutput(`Switched to account ${accountNumber}: ${selectedAccount.user.fuzz_login || selectedAccount.user.username || 'Unknown account'}.`);
      const target = selectedAccount.user.role === 'admin' ||
        selectedAccount.user.role === 'super_admin' ||
        (Array.isArray(selectedAccount.user.permissions) && selectedAccount.user.permissions.length > 0)
        ? '/admin'
        : '/account';
      navigate(target, { replace: true });
      return;
    }
    const consoleButtonMatch = normalized.match(/^set\s+console\s+button\s+(true|false)$/);
    if (consoleButtonMatch) {
      const visible = consoleButtonMatch[1] === 'true';
      updatePreferences({ consoleButton: visible });
      setConsoleButtonVisible(visible);
      appendOutput(`Console button ${visible ? 'shown' : 'hidden'}. The \` key still opens or closes the console.`);
      return;
    }
    if (normalized === 'set console button' || normalized.startsWith('set console button ')) {
      appendOutput('Usage: /set console button <true|false>');
      return;
    }
    const fuzzVisionMatch = normalized.match(/^fuzzvision\s+(true|false)$/);
    if (fuzzVisionMatch) {
      const enabled = fuzzVisionMatch[1] === 'true';
      const result = await new Promise((resolve) => {
        window.dispatchEvent(new CustomEvent('fuzz:request-vision-mode', {
          detail: { enabled, resolve },
        }));
      });
      if (result?.success) {
        appendOutput(`Fuzz Vision ${result.enabled ? 'enabled' : 'disabled'}.`);
      } else {
        appendOutput(`Error: ${result?.error || 'Could not change Fuzz Vision mode.'}`);
      }
      return;
    }
    if (normalized === 'fuzzvision' || normalized.startsWith('fuzzvision ')) {
      appendOutput('Usage: fuzzvision <true|false>');
      return;
    }
    if (normalized === 'clear' || normalized === 'cls') {
      setHistory([]);
      return;
    }
    const darkModeMatch = normalized.match(/^darkmode\s+(true|false)$/);
    if (darkModeMatch) {
      const theme = darkModeMatch[1] === 'true' ? 'dark' : 'light';
      setTheme(theme);
      appendOutput(`${theme === 'dark' ? 'Dark mode' : 'Light mode'} enabled.`);
      return;
    }
    if (normalized === 'darkmode' || normalized.startsWith('darkmode ')) {
      appendOutput('Usage: darkmode <true|false>');
      return;
    }
    if (normalized === 'theme') {
      appendOutput(`Theme: ${theme}`);
      return;
    }
    const themeMatch = normalized.match(/^theme\s+(dark|light|toggle)$/);
    if (themeMatch) {
      const nextTheme = themeMatch[1] === 'toggle'
        ? theme === 'dark' ? 'light' : 'dark'
        : themeMatch[1];
      setTheme(nextTheme);
      appendOutput(`Theme set to ${nextTheme}.`);
      return;
    }
    if (normalized.startsWith('theme ')) {
      appendOutput('Usage: theme <dark|light|toggle>');
      return;
    }
    if (normalized === 'language' || normalized === 'lang') {
      appendOutput(`Language: ${lang}. Use "language uz|ru|en" to change it.`);
      return;
    }
    const languageMatch = normalized.match(/^(?:language|lang)\s+(uz|ru|en)$/);
    if (languageMatch) {
      setLang(languageMatch[1]);
      appendOutput(`Language set to ${languageMatch[1]}.`);
      return;
    }
    if (normalized.startsWith('language ') || normalized.startsWith('lang ')) {
      appendOutput('Usage: language <uz|ru|en>');
      return;
    }
    if (normalized === 'balance' || normalized === 'mybalance') {
      setBusy(true);
      try {
        const result = await api.get('/api/auth/me');
        const balance = Number(result?.user?.balance);
        if (!Number.isFinite(balance)) throw new Error('Balance response was invalid.');
        appendOutput(t('userConsole.balance').replace('{balance}', balance.toFixed(2)));
      } catch (error) {
        appendOutput(t('userConsole.balanceError'));
      } finally {
        setBusy(false);
        inputRef.current?.focus();
      }
      return;
    }
    if (normalized === 'profile') {
      appendOutput([
        `Username: ${user?.username || '—'}`,
        `Fuzz Login: ${user?.fuzz_login || '—'}`,
        `Role: ${user?.role || '—'}`,
        `Email: ${user?.email || '—'}`,
      ].join('\n'));
      return;
    }
    if (normalized === 'library' || normalized === 'wishlist') {
      setBusy(true);
      try {
        const { games = [] } = await api.get(
          `/api/users/${encodeURIComponent(user.id)}/${normalized}`,
        );
        if (!Array.isArray(games) || games.length === 0) {
          appendOutput(`Your ${normalized} is empty.`);
        } else {
          const listedGames = games.slice(0, 20).map((game) => `• ${game.title || game.id}`);
          const remaining = games.length - listedGames.length;
          appendOutput(
            `${normalized === 'library' ? 'Library' : 'Wishlist'} (${games.length}):\n${listedGames.join('\n')}${remaining ? `\n… and ${remaining} more` : ''}`,
          );
        }
      } catch (error) {
        appendOutput(`Error: ${error.message}`);
      } finally {
        setBusy(false);
        inputRef.current?.focus();
      }
      return;
    }
    const openMatch = normalized.match(/^open\s+([a-z0-9-]+(?:\/[a-z0-9-]+)*)$/);
    if (openMatch) {
      const page = OPENABLE_PAGES[openMatch[1]];
      if (!page) {
        appendOutput(t('userConsole.unknownPage').replace('{page}', openMatch[1]));
        return;
      }
      await closeConsole();
      navigate(page);
      return;
    }
    if (normalized === 'open' || normalized.startsWith('open ')) {
      appendOutput(t('userConsole.openUsage'));
      return;
    }
    if (normalized === '/logout' || normalized === 'logout') {
      appendOutput('Signing out…');
      await closeConsole();
      await logout();
      navigate('/login', { replace: true });
      return;
    }
    if (normalized === 'notifications') {
      appendOutput('Bildirishnomalar tarixi hozircha mavjud emas: bu versiyada bildirishnomalar saqlanmaydi.');
      return;
    }
    if (normalized === 'download status' || normalized === 'downloads') {
      appendOutput('Fuzz boshqarayotgan faol yuklab olish yo‘q. Yuklab olish menejeri hozircha mavjud emas, shuning uchun progress va tarix kuzatilmaydi.');
      return;
    }
    if (normalized === 'download' || normalized.startsWith('download ')) {
      appendOutput('Usage: download status');
      return;
    }
    setBusy(true);
    try {
      const result = await api.post('/api/console/command', {
        command,
        locale: lang,
        requestId: normalized === 'cancel' ? paymentRequestId : undefined,
      });

      if (result?.type === 'cards') {
        setPaymentRequestId('');
        const cardDetails = result.cards
          .map((card) => `${card.label}${card.holder ? ` · ${card.holder}` : ''}: ${card.number}`)
          .join('\n');
        appendOutput(`${result.message}\n\n${cardDetails}`);
      } else {
        const message = [result?.message || 'Command completed.', result?.deliveryWarning]
          .filter(Boolean)
          .join('\n');
        appendOutput(message, {
          url: result?.url,
        });
      }

      if (result?.type === 'payment_request') setPaymentRequestId(result.requestId);
      if (normalized === 'cancel') setPaymentRequestId('');
    } catch (error) {
      appendOutput(`Error: ${error.message}`);
    } finally {
      setBusy(false);
      inputRef.current?.focus();
    }
  };

  if (!isAuthenticated || isMobileOrTablet || location.pathname.startsWith('/admin')) return null;
  if (!isOpen) {
    if (!consoleButtonVisible) return null;
    return (
      <button
        type="button"
        onClick={() => setIsOpen(true)}
        aria-label="Open Fuzz Console"
        title="Open Fuzz Console"
        style={{
          position: 'fixed',
          right: '1rem',
          bottom: '1rem',
          zIndex: 11999,
          display: 'flex',
          alignItems: 'center',
          gap: '0.5rem',
          padding: '0.65rem 0.85rem',
          border: '1px solid #6a3428',
          borderRadius: 8,
          color: '#f5eeee',
          background: '#241411',
          boxShadow: '0 8px 24px rgba(0,0,0,0.4)',
          cursor: 'pointer',
        }}
      >
        <i className="fa-solid fa-terminal" aria-hidden="true" />
        <span>Console</span>
      </button>
    );
  }

  const panelStyle = {
    position: 'fixed',
    ...(isFullscreen
      ? { inset: 0, width: '100vw', height: '100vh', borderRadius: 0 }
      : { left: bounds.left, top: bounds.top, width: bounds.width, height: bounds.height, borderRadius: '12px' }),
    display: 'flex',
    flexDirection: 'column',
    overflow: 'hidden',
    zIndex: 12000,
    color: '#f5eeee',
    background: '#100b0a',
    border: '1px solid #6a3428',
    boxShadow: '0 24px 80px rgba(0,0,0,0.7)',
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
    boxSizing: 'border-box',
  };

  return (
    <section ref={panelRef} aria-label="Fuzz Console" style={panelStyle}>
      <header style={{
        minHeight: 54,
        boxSizing: 'border-box',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '1rem',
        padding: '0.65rem 1rem',
        background: 'linear-gradient(100deg, #32150f, #1d110e)',
        borderBottom: '1px solid #593026',
        cursor: isFullscreen ? 'default' : 'move',
        touchAction: 'none',
        userSelect: 'none',
      }} onPointerDown={(event) => startPointerInteraction(event, 'move')}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', fontFamily: 'inherit' }}>
          <span style={{ color: '#f0b44d', fontSize: '1.05rem', fontWeight: 800 }}>FUZZ</span>
          <span style={{ color: '#b9a6a2', fontSize: '0.85rem' }}>CONSOLE</span>
          <span aria-hidden="true" style={{ width: 7, height: 7, borderRadius: '50%', background: '#43b581', boxShadow: '0 0 10px #43b581' }} />
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <button
            type="button"
            onClick={toggleFullscreen}
            aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
            title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
            style={toolbarButtonStyle}
          >
            <i className={`fa-solid ${isFullscreen ? 'fa-compress' : 'fa-expand'}`} />
            <span style={{ marginLeft: '0.45rem' }}>Fullscreen</span>
          </button>
          <button
            type="button"
            onClick={closeConsole}
            aria-label="Close console"
            title="Close"
            style={{ ...toolbarButtonStyle, color: '#ed7770' }}
          >
            <i className="fa-solid fa-xmark" />
            <span style={{ marginLeft: '0.35rem' }}>Close</span>
          </button>
        </div>
      </header>

      <div ref={outputRef} role="log" aria-live="polite" style={{
        flex: 1,
        minHeight: 0,
        overflowY: 'auto',
        padding: '1rem',
        fontSize: '0.9rem',
        lineHeight: 1.55,
      }}>
        {history.map((item, index) => (
          <div key={`${index}-${item.text}`} style={{
            display: 'flex',
            alignItems: 'flex-start',
            gap: '0.6rem',
            marginBottom: '0.55rem',
            color: item.type === 'input' ? '#f0b44d' : '#cbbdb9',
            whiteSpace: 'pre-wrap',
            overflowWrap: 'anywhere',
          }}>
            <span aria-hidden="true" style={{ color: item.type === 'input' ? '#f0b44d' : '#43b581' }}>
              {item.type === 'input' ? '›' : '•'}
            </span>
            <span style={{ flex: 1 }}>
              {item.text}
              {item.url && (
                <a href={item.url} target="_blank" rel="noopener noreferrer" style={{ display: 'block', marginTop: '0.55rem', color: '#f0b44d', textDecoration: 'underline' }}>
                  Open Telegram payment
                </a>
              )}
            </span>
          </div>
        ))}
      </div>

      {autocompleteSuggestions.length > 0 && (
        <div
          id="user-console-suggestions"
          role="listbox"
          aria-label="Console suggestions"
          style={{
            maxHeight: 160,
            overflowY: 'auto',
            background: '#1b100d',
            borderTop: '1px solid #593026',
          }}
        >
          {autocompleteSuggestions.map((suggestion, index) => (
            <button
              key={`${suggestion.kind}:${suggestion.value}`}
              type="button"
              role="option"
              aria-selected={index === selectedSuggestionIndex}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                setInput(suggestion.value);
                setSelectedSuggestionIndex(0);
                inputRef.current?.focus();
              }}
              style={{
                display: 'flex',
                alignItems: 'center',
                width: '100%',
                gap: '0.65rem',
                padding: '0.5rem 1rem',
                color: index === selectedSuggestionIndex ? '#f5eeee' : '#cbbdb9',
                textAlign: 'left',
                background: index === selectedSuggestionIndex ? '#32150f' : 'transparent',
                border: 0,
                borderBottom: '1px solid #3c211a',
                font: 'inherit',
                cursor: 'pointer',
              }}
            >
              <span aria-hidden="true" style={{ color: suggestion.kind === 'user' ? '#f0b44d' : '#43b581' }}>
                {suggestion.kind === 'user' ? '@' : '›'}
              </span>
              <span>{suggestion.label}</span>
            </button>
          ))}
        </div>
      )}

      {loginFlow ? (
        <form onSubmit={submitLoginCredential} style={{
          display: 'flex',
          alignItems: 'center',
          gap: '0.7rem',
          padding: '0.85rem 1rem',
          background: '#1b100d',
          borderTop: '1px solid #593026',
        }}>
          <label htmlFor="user-console-login-credential" style={{ color: '#43b581', fontWeight: 800 }}>
            {loginFlow.step === 'password' ? 'Password' : 'Fuzz Secure code'}
          </label>
          <input
            id="user-console-login-credential"
            type={loginFlow.step === 'password' ? 'password' : 'text'}
            value={loginCredential}
            autoFocus
            onChange={(event) => setLoginCredential(event.target.value)}
            disabled={busy}
            autoComplete={loginFlow.step === 'password' ? 'current-password' : 'one-time-code'}
            inputMode={loginFlow.step === 'password' ? 'text' : 'numeric'}
            aria-label={loginFlow.step === 'password' ? 'Account password' : 'Fuzz Secure code'}
            placeholder={loginFlow.step === 'password' ? 'Enter password…' : 'Enter authenticator or recovery code…'}
            style={{
              flex: 1,
              minWidth: 0,
              padding: '0.55rem 0.65rem',
              border: '1px solid #593026',
              borderRadius: 6,
              outline: 0,
              color: '#f5eeee',
              background: '#100b0a',
              font: 'inherit',
            }}
          />
          <button type="submit" disabled={busy || !loginCredential.trim()} style={{
            padding: '0.5rem 0.75rem',
            border: 0,
            borderRadius: 6,
            color: '#fff',
            background: busy || !loginCredential.trim() ? '#48201a' : 'linear-gradient(90deg, #9e1b06, #560a02)',
            cursor: busy || !loginCredential.trim() ? 'not-allowed' : 'pointer',
          }}>
            {busy ? 'Checking…' : 'Continue'}
          </button>
          <button
            type="button"
            onClick={() => {
              setLoginFlow(null);
              setLoginCredential('');
            }}
            disabled={busy}
            style={{ ...toolbarButtonStyle, minWidth: 34 }}
          >
            Cancel
          </button>
        </form>
      ) : (
      <form onSubmit={(event) => { event.preventDefault(); executeCommand(input); }} style={{
        display: 'flex',
        alignItems: 'center',
        gap: '0.7rem',
        padding: '0.85rem 1rem',
        background: '#1b100d',
        borderTop: '1px solid #593026',
      }}>
        <span aria-hidden="true" style={{ color: '#43b581', fontWeight: 800 }}>$</span>
        <input
          ref={inputRef}
          value={input}
          onChange={(event) => {
            setInput(event.target.value);
            setSelectedSuggestionIndex(0);
          }}
          onKeyDown={handleInputKeyDown}
          disabled={busy}
          autoComplete="off"
          spellCheck="false"
          aria-autocomplete="list"
          aria-controls="user-console-suggestions"
          aria-label="Console command"
          placeholder={busy ? 'Working…' : 'Enter a command…'}
          style={{
            flex: 1,
            minWidth: 0,
            padding: '0.55rem 0',
            border: 0,
            outline: 0,
            color: '#f5eeee',
            background: 'transparent',
            font: 'inherit',
          }}
        />
        <button type="submit" disabled={busy || !input.trim()} style={{
          padding: '0.5rem 0.75rem',
          border: 0,
          borderRadius: 6,
          color: '#fff',
          background: busy || !input.trim() ? '#48201a' : 'linear-gradient(90deg, #9e1b06, #560a02)',
          cursor: busy || !input.trim() ? 'not-allowed' : 'pointer',
        }}>
          <i className="fa-solid fa-arrow-up" aria-hidden="true" />
          <span style={{ marginLeft: '0.45rem' }}>Enter</span>
        </button>
      </form>
      )}

      {!isFullscreen && RESIZE_DIRECTIONS.map(({ direction, style }) => (
        <div
          key={direction}
          role="separator"
          aria-label={`Resize console ${direction}`}
          onPointerDown={(event) => startPointerInteraction(event, 'resize', direction)}
          style={{
            position: 'absolute',
            zIndex: 2,
            background: 'transparent',
            touchAction: 'none',
            ...style,
          }}
        />
      ))}
    </section>
  );
}

const RESIZE_DIRECTIONS = [
  { direction: 'n', style: { top: 0, left: 10, right: 10, height: 7, cursor: 'ns-resize' } },
  { direction: 's', style: { bottom: 0, left: 10, right: 10, height: 7, cursor: 'ns-resize' } },
  { direction: 'e', style: { top: 10, right: 0, bottom: 10, width: 7, cursor: 'ew-resize' } },
  { direction: 'w', style: { top: 10, left: 0, bottom: 10, width: 7, cursor: 'ew-resize' } },
  { direction: 'ne', style: { top: 0, right: 0, width: 12, height: 12, cursor: 'nesw-resize' } },
  { direction: 'nw', style: { top: 0, left: 0, width: 12, height: 12, cursor: 'nwse-resize' } },
  { direction: 'se', style: { right: 0, bottom: 0, width: 12, height: 12, cursor: 'nwse-resize' } },
  { direction: 'sw', style: { left: 0, bottom: 0, width: 12, height: 12, cursor: 'nesw-resize' } },
];

const toolbarButtonStyle = {
  minWidth: 34,
  height: 34,
  padding: '0 0.6rem',
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  border: '1px solid #593026',
  borderRadius: 6,
  color: '#f5eeee',
  background: '#241411',
  cursor: 'pointer',
};
