function shouldBlockGameRestartShortcut(input, gamePlayerActive) {
  return Boolean(
    gamePlayerActive
    && input?.type === 'keyDown'
    && input.key === 'F1'
    && input.shift
    && !input.control
    && !input.alt
    && !input.meta,
  );
}

module.exports = { shouldBlockGameRestartShortcut };
