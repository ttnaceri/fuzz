const FUZZ_VISION_SHORTCUTS = ['Control+F1', 'Control+Alt+F1'];

function registerFuzzVisionShortcuts(globalShortcut, onExit) {
  return FUZZ_VISION_SHORTCUTS.filter((shortcut) => globalShortcut.register(shortcut, onExit));
}

function unregisterFuzzVisionShortcuts(globalShortcut, shortcuts) {
  shortcuts.forEach((shortcut) => globalShortcut.unregister(shortcut));
}

module.exports = {
  registerFuzzVisionShortcuts,
  unregisterFuzzVisionShortcuts,
};
