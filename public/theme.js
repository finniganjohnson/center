// Run before CSS so the saved appearance is applied on the first painted frame.
(() => {
  const desktop = window.centerInitialTheme === 'light' || window.centerInitialTheme === 'dark';
  if (desktop) document.documentElement.dataset.desktop = 'true';
  let saved = window.centerInitialTheme;
  if (!desktop) {
    try { saved = localStorage.getItem('center-theme'); } catch { /* Storage may be disabled. */ }
  }
  window.centerSetTheme = theme => {
    const next = theme === 'light' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    const button = document.querySelector('#appearance');
    if (button) {
      const label = next === 'dark' ? 'Light mode' : 'Dark mode';
      button.querySelector('span').textContent = label;
      button.setAttribute('aria-label', `Switch to ${label.toLowerCase()}`);
    }
    if (!desktop) {
      try { localStorage.setItem('center-theme', next); } catch { /* The toggle still works. */ }
    }
  };
  window.centerToggleTheme = () => window.centerSetTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
  window.centerSetTheme(saved);
  document.addEventListener('DOMContentLoaded', () => window.centerSetTheme(document.documentElement.dataset.theme));
})();
