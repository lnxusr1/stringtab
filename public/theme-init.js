// FR-7.3 (P3.6): pre-paint theme. The device choice (the same
// localStorage key themeStore owns) lands BEFORE first paint —
// no flash of the wrong theme. The signed-in account theme
// (Account.settings) refines it once the session probe answers.
//
// This script lives in its own file (loaded synchronously, before
// first paint) so index.html carries NO inline script — the app's
// Content-Security-Policy can then be strict `script-src 'self'`
// with no 'unsafe-inline' (2026-12-27 security review, SEC-002).
//
// The literal key duplicates themeStore.THEME_STORAGE_KEY on
// purpose (this script cannot import the bundle); the store's
// test pins the pair.
(function () {
  var theme = 'dark';
  try {
    theme =
      localStorage.getItem('stringtab.theme') === 'light' ? 'light' : 'dark';
  } catch {
    /* storage blocked: the default stands */
  }
  document.documentElement.dataset.theme = theme;
})();
