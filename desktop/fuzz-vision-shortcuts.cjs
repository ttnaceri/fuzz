const FUZZ_VISION_SHORTCUTS = ['Control+F1', 'Control+Alt+F1'];

function isFuzzVisionExitInput(input) {
  if (input?.type !== 'keyDown') return false;
  if (input.key === 'Escape') return true;
  return Boolean(input.key === 'F1' && (input.control || input.meta) && !input.shift);
}

function registerFuzzVisionShortcuts(globalShortcut, onExit) {
  return FUZZ_VISION_SHORTCUTS.filter((shortcut) => globalShortcut.register(shortcut, onExit));
}

function unregisterFuzzVisionShortcuts(globalShortcut, shortcuts) {
  shortcuts.forEach((shortcut) => globalShortcut.unregister(shortcut));
}

module.exports = {
  isFuzzVisionExitInput,
  registerFuzzVisionShortcuts,
  unregisterFuzzVisionShortcuts,
};
