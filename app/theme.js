'use strict';
// Temas de ZenAI: mismos nombres que la web (zen, sakura, bosque, noche, papel).
(function () {
  const P = (bg, s1, s2, s3, s4, tx, mut) => ({ bg, s1, s2, s3, s4, tx, mut });
  const THEMES = {
    zen:    { name: 'Zen',    desc: 'oscuro, menta',  acc: '#7cffc4', acc2: '#8b5cff', accL: '#0f9f72',
      dark: P('#0a0a0d', '#121218', '#1b1b24', '#262631', '#33333f', '#ece6d6', '#a8a293'),
      light: P('#f3efe3', '#ffffff', '#ebe6d6', '#ddd7c4', '#cfc8b2', '#17171c', '#5e594c') },
    sakura: { name: 'Sakura', desc: 'rosa suave',     acc: '#ff9ec4', acc2: '#c77dff', accL: '#d6366f',
      dark: P('#140c11', '#1e1218', '#2a1a22', '#38232d', '#47303b', '#f5e6ec', '#b79aa7'),
      light: P('#fdf0f4', '#ffffff', '#f8dde6', '#efc9d7', '#e4b4c6', '#2a1520', '#7a5465') },
    bosque: { name: 'Bosque', desc: 'verde calmado',  acc: '#8fe388', acc2: '#3fb68b', accL: '#2e8b3d',
      dark: P('#0a110d', '#101a14', '#17251c', '#213329', '#2d4338', '#e4efe3', '#9bb2a2'),
      light: P('#eef5ec', '#ffffff', '#dcebd9', '#c9dfc6', '#b5d1b2', '#14221a', '#4c6655') },
    noche:  { name: 'Noche',  desc: 'azul profundo',  acc: '#6cb2ff', acc2: '#8b7bff', accL: '#1d6fe0',
      dark: P('#070b16', '#0d1424', '#141d33', '#1d2943', '#2a3857', '#e3e9fb', '#8d9bc2'),
      light: P('#eef2fb', '#ffffff', '#dde5f6', '#c9d5ee', '#b4c4e4', '#121a30', '#4a5878') },
    papel:  { name: 'Papel',  desc: 'claro, cálido',  acc: '#e8a13d', acc2: '#b0bf6a', accL: '#a8481b', light0: true,
      dark: P('#17140d', '#201c12', '#2b2618', '#3a3322', '#4a422d', '#efe6cf', '#b3a785'),
      light: P('#f1e9d5', '#fbf6e8', '#e9dfc6', '#dccfb0', '#cdbf9a', '#2b2417', '#6e6246') },
  };
  const DEFAULT_UI = { theme: 'zen', scheme: 'dark', accent: '', ga: 88, gb: 20, corners: 'round', pixel: false, style: 'normal', logo: 'loto' };
  const lum = h => { const n = parseInt(h.slice(1), 16); return (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255; };
  function scheme(ui, t) {
    if (ui.scheme === 'light' || ui.scheme === 'dark') return ui.scheme;
    if (t.light0) return 'light';
    return matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  }
  function apply(ui, eco) {
    ui = { ...DEFAULT_UI, ...ui };
    const t = THEMES[ui.theme] || THEMES.zen, sc = scheme(ui, t), p = t[sc];
    const r = document.documentElement, st = r.style;
    r.dataset.theme = ui.theme; r.dataset.scheme = sc; r.dataset.corners = ui.corners;
    r.dataset.font = ui.pixel ? 'titles' : 'none';
    r.classList.toggle('eco', !!eco);
    const acc = /^#[0-9a-f]{6}$/i.test(ui.accent) ? ui.accent : (sc === 'light' ? t.accL : t.acc);
    const set = (k, v) => st.setProperty(k, v);
    set('--ink', p.bg); set('--s1', p.s1); set('--s2', p.s2); set('--s3', p.s3); set('--s4', p.s4);
    set('--tx', p.tx); set('--mut', p.mut);
    set('--acc', acc); set('--acc2', t.acc2); set('--accInk', lum(acc) > 0.55 ? '#0a0a0d' : '#ffffff');
    set('--ga', ui.ga + '%'); set('--gb', ui.gb + 'px');
    document.dispatchEvent(new CustomEvent('ztheme', { detail: { s1: p.s1, tx: p.tx, ga: +ui.ga } }));   // la barra de título de Windows toma estos colores
    return sc;
  }
  window.ZTheme = { THEMES, DEFAULT_UI, apply };
})();
