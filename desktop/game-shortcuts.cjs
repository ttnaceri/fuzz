const GAME_PLAYER_SHORTCUTS = ['Shift+F1', 'Shift+Alt+F1'];

function shouldBlockGameRestartShortcut(input, gamePlayerActive) {
  return Boolean(
    gamePlayerActive
    && input?.type === 'keyDown'
    && input.key === 'F1'
    && input.shift
    && !input.control
    && !input.meta,
  );
}

function registerGamePlayerShortcuts(globalShortcut, onToggle) {
  return GAME_PLAYER_SHORTCUTS.filter((shortcut) => globalShortcut.register(shortcut, onToggle));
}

function unregisterGamePlayerShortcuts(globalShortcut, shortcuts) {
  shortcuts.forEach((shortcut) => globalShortcut.unregister(shortcut));
}

function shouldBlockDeveloperToolsShortcut(input) {
  if (input?.type !== 'keyDown') return false;
  if (input.key === 'F12') return true;

  const key = String(input.key || '').toLowerCase();
  const windowsShortcut = input.control && input.shift;
  const macShortcut = input.meta && input.alt;
  return Boolean((windowsShortcut || macShortcut) && ['i', 'j', 'c'].includes(key));
}

function shouldBlockReloadOrFullscreenShortcut(input) {
  if (input?.type !== 'keyDown') return false;
  if (input.key === 'F11') return true;

  const key = String(input.key || '').toLowerCase();
  return Boolean((input.control || input.meta) && key === 'r' && !input.alt);
}

function shouldBlockCloseShortcut(input) {
  if (input?.type !== 'keyDown') return false;
  const key = String(input.key || '').toLowerCase();
  return Boolean((input.control || input.meta) && key === 'w' && !input.alt);
}

function shouldPreventGameWindowClose(isGameWindow, closeAuthorized, applicationQuitting) {
  return Boolean(isGameWindow && !closeAuthorized && !applicationQuitting);
}

module.exports = {
  shouldBlockDeveloperToolsShortcut,
  shouldBlockGameRestartShortcut,
  shouldBlockReloadOrFullscreenShortcut,
  shouldBlockCloseShortcut,
  shouldPreventGameWindowClose,
  registerGamePlayerShortcuts,
  unregisterGamePlayerShortcuts,
};
