(() => {
  'use strict';
  const key = 'unbenannter-theme';
  let theme = 'light';
  try { if (localStorage.getItem(key) === 'dark') theme = 'dark'; } catch {}
  const root = document.documentElement;
  root.dataset.theme = theme;
  document.addEventListener('DOMContentLoaded', () => {
    const button = document.getElementById('theme-toggle');
    if (!button) return;
    const update = () => {
      const dark = theme === 'dark';
      const label = dark ? 'Switch to light mode' : 'Switch to dark mode';
      root.dataset.theme = theme;
      button.setAttribute('aria-label', label);
      button.title = label;
      button.querySelector('.theme-icon').textContent = dark ? '☀' : '☾';
      button.querySelector('.theme-label').textContent = dark ? 'Light' : 'Dark';
    };
    update();
    button.addEventListener('click', () => {
      theme = theme === 'dark' ? 'light' : 'dark';
      try { localStorage.setItem(key, theme); } catch {}
      update();
    });
  }, { once: true });
})();
