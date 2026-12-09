// Apply theme/density before first paint to avoid a flash (non-sensitive UI preferences only).
// Kept as a same-origin file: the production CSP (`script-src 'self'`) blocks inline scripts.
(function () {
  try {
    var p = JSON.parse(localStorage.getItem('pm.ui-preferences.v1') || '{}');
    var t = p.theme === 'light' || p.theme === 'dark' ? p.theme : matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    document.documentElement.dataset.theme = t;
    document.documentElement.dataset.density = p.density === 'compact' ? 'compact' : 'comfortable';
  } catch (e) {}
})();
