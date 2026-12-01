'use strict';
// Temas de ZenAI: mismos nombres que la web (zen, sakura, bosque, noche, papel).
(function () {
  const P = (bg, s1, s2, s3, s4, tx, mut) => ({ bg, s1, s2, s3, s4, tx, mut });
  const THEMES = {
    zen:    { name: 'Zen',    desc: 'oscuro, menta',  acc: '#7cffc4', acc2: '#8b5cff', accL: '#0b7d59',
      dark: P('#0a0a0d', '#121218', '#1b1b24', '#262631', '#33333f', '#ece6d6', '#a8a293'),
      light: P('#f3efe3', '#ffffff', '#ebe6d6', '#ddd7c4', '#cfc8b2', '#17171c', '#5e594c') },
    sakura: { name: 'Sakura', desc: 'rosa suave',     acc: '#ff9ec4', acc2: '#c77dff', accL: '#d6366f',
      dark: P('#140c11', '#1e1218', '#2a1a22', '#38232d', '#47303b', '#f5e6ec', '#b79aa7'),
      light: P('#fdf0f4', '#ffffff', '#f8dde6', '#efc9d7', '#e4b4c6', '#2a1520', '#7a5465') },
    bosque: { name: 'Bosque', desc: 'verde calmado',  acc: '#8fe388', acc2: '#3fb68b', accL: '#25762f',
      dark: P('#0a110d', '#101a14', '#17251c', '#213329', '#2d4338', '#e4efe3', '#9bb2a2'),
      light: P('#eef5ec', '#ffffff', '#dcebd9', '#c9dfc6', '#b5d1b2', '#14221a', '#4c6655') },
    noche:  { name: 'Noche',  desc: 'azul profundo',  acc: '#6cb2ff', acc2: '#8b7bff', accL: '#1d6fe0',
      dark: P('#070b16', '#0d1424', '#141d33', '#1d2943', '#2a3857', '#e3e9fb', '#8d9bc2'),
      light: P('#eef2fb', '#ffffff', '#dde5f6', '#c9d5ee', '#b4c4e4', '#121a30', '#4a5878') },
    papel:  { name: 'Papel',  desc: 'claro, cálido',  acc: '#e8a13d', acc2: '#b0bf6a', accL: '#a8481b', light0: true,
      dark: P('#17140d', '#201c12', '#2b2618', '#3a3322', '#4a422d', '#efe6cf', '#b3a785'),
      light: P('#f1e9d5', '#fbf6e8', '#e9dfc6', '#dccfb0', '#cdbf9a', '#2b2417', '#6e6246') },
  };
  // Estilo «Ciberseguridad»: paleta propia (consola de operaciones en oscuro, «papel de informe» en claro). No es un tema elegible.
  const CYBER = { name: 'Ciberseguridad', desc: 'fósforo y ámbar', acc: '#3df5a2', acc2: '#ffb547', accL: '#0a7a4d', acc2L: '#9a5a00',
    dark: P('#040706', '#080d0b', '#0e1612', '#15201a', '#1d2b24', '#d3e8dc', '#7f978a'),
    light: P('#ecefe6', '#f7f8f2', '#e3e7dc', '#d3d9ca', '#c2cab9', '#0f1f18', '#51655a') };
  // Cristal líquido solo en detalles (como MixUp 2.5): gk = barra de abajo (compositor, paleta y avisos), gt = barra de arriba (búsqueda y franja superior)
  const DEFAULT_UI = { theme: 'zen', scheme: 'dark', accent: '', ga: 88, gb: 20, gk: 52, gt: 55, glass: true, refr: true, corners: 'round', pixel: false, style: 'normal', logo: 'loto', anim: 'soft' };
  const GLASS_KEYS = ['gk', 'gt'];
  // Tipografías: pilas del sistema (sin descargar nada) más CompassPixel, que ya viene en la app. Sin elección, manda el estilo.
  const FONTS = {
    sistema:    { name: 'Sistema',    stack: '-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif' },
    redondeada: { name: 'Redondeada', stack: 'ui-rounded,"SF Pro Rounded","Hiragino Maru Gothic ProN",Nunito,"Segoe UI",system-ui,sans-serif' },
    serif:      { name: 'Serif',      stack: 'ui-serif,"New York",Georgia,"Times New Roman",serif' },
    mono:       { name: 'Mono',       stack: 'ui-monospace,"SF Mono",Consolas,Menlo,monospace' },
    legible:    { name: 'Legible',    stack: '"Atkinson Hyperlegible","Atkinson Hyperlegible Next",Verdana,Geneva,sans-serif' },
    pixel:      { name: 'Pixel',      stack: '"ZenPixel",ui-monospace,Menlo,monospace' },
    inter:      { name: 'Inter',          stack: '"Inter",system-ui,sans-serif' },
    nunito:     { name: 'Nunito',         stack: '"Nunito",ui-rounded,system-ui,sans-serif' },
    lexend:     { name: 'Lexend',         stack: '"Lexend",system-ui,sans-serif' },
    grotesk:    { name: 'Space Grotesk',  stack: '"Space Grotesk",system-ui,sans-serif' },
    lora:       { name: 'Lora',           stack: '"Lora",Georgia,serif' },
    fraunces:   { name: 'Fraunces',       stack: '"Fraunces",Georgia,serif' },
    jetbrains:  { name: 'JetBrains Mono', stack: '"JetBrains Mono",ui-monospace,monospace' },
  };

  // ---------- contraste (WCAG AA): el acento como texto y el texto sobre el acento se calculan, no se fijan ----------
  const rgb = h => { const n = parseInt(h.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
  const hexOf = a => '#' + a.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
  const mixHex = (a, b, t) => { const x = rgb(a), y = rgb(b); return hexOf(x.map((v, i) => v * (1 - t) + y[i] * t)); };
  const relL = h => { const c = rgb(h).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  const ratio = (a, b) => { const x = relL(a), y = relL(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const inkFor = acc => (ratio('#ffffff', acc) >= ratio('#0a0a0d', acc) ? '#ffffff' : '#0a0a0d');
  function textAcc(acc, p) {                      // acento legible como texto pequeño sobre las superficies del tema (≥ 4,5:1)
    const bgs = [p.s1, mixHex(p.s1, p.tx, 0.12), p.bg];
    for (let t = 0; t <= 1.0001; t += 0.05) { const c = mixHex(acc, p.tx, t); if (bgs.every(b => ratio(c, b) >= 4.5)) return c; }
    return p.tx;
  }
  const mq = q => (window.matchMedia ? matchMedia(q).matches : false);
  const lum = h => { const n = parseInt(h.slice(1), 16); return (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255; };
  function scheme(ui, t) {
    if (ui.scheme === 'light' || ui.scheme === 'dark') return ui.scheme;
    if (t.light0) return 'light';
    return matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  }
  const NONE_CSS = 'html[data-anim=none] *,html[data-anim=none] *::before,html[data-anim=none] *::after{animation:none!important;transition-property:color,background-color,border-color,opacity,fill,stroke!important;transition-duration:80ms!important;transition-delay:0s!important;scroll-behavior:auto!important}\nhtml[data-anim=none] .zk *{animation:none!important}';
let noneEl = null;
function noneStyle(on) {
  if (on) { if (!noneEl) { noneEl = document.createElement('style'); noneEl.textContent = NONE_CSS; document.head.appendChild(noneEl); } }
  else if (noneEl) { noneEl.remove(); noneEl = null; }
}
function apply(ui, eco) {
    ui = { ...DEFAULT_UI, ...ui };
    const cy = ui.style === 'cyber', t = cy ? CYBER : (THEMES[ui.theme] || THEMES.zen), sc = scheme(ui, t), p = t[sc];
    const r = document.documentElement, st = r.style;
    r.dataset.theme = ui.theme; r.dataset.scheme = sc; r.dataset.corners = ui.corners;
    r.dataset.font = ui.pixel ? 'titles' : 'none';
    r.dataset.style = ui.style === 'pixel' || cy ? ui.style : 'normal';
    r.classList.toggle('eco', !!eco);
    // tipografía: --sans la usa toda la interfaz; --zf (si hay elección) también manda sobre las reglas propias de cada estilo
    const fo = FONTS[ui.font];
    if (fo) { st.setProperty('--sans', fo.stack); st.setProperty('--zf', fo.stack); r.dataset.tipo = ui.font; }
    else { st.removeProperty('--sans'); st.removeProperty('--zf'); delete r.dataset.tipo; }
    const fs = Math.round(+ui.fsize);
    if (fs >= 13 && fs <= 19) st.setProperty('--chat-fs', fs + 'px'); else st.removeProperty('--chat-fs');
    const acc = /^#[0-9a-f]{6}$/i.test(ui.accent) ? ui.accent : (sc === 'light' ? t.accL : t.acc);
    const set = (k, v) => st.setProperty(k, v);
    set('--ink', p.bg); set('--s1', p.s1); set('--s2', p.s2); set('--s3', p.s3); set('--s4', p.s4);
    set('--tx', p.tx); set('--mut', p.mut);
    set('--acc', acc); set('--acc2', sc === 'light' && t.acc2L ? t.acc2L : t.acc2);
    // cursor «›» del compositor en el estilo Ciberseguridad (del color del acento)
    set('--cy-prompt', 'url("data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><path d="M5 2.5L10.5 8L5 13.5" fill="none" stroke="' + acc + '" stroke-width="2.2" stroke-linecap="square"/></svg>') + '")'); set('--accInk', inkFor(acc)); set('--acct', textAcc(acc, p));
    set('--ga', ui.ga + '%'); set('--gb', ui.gb + 'px');
    // Cristal líquido: valores efectivos. Con prefers-reduced-transparency todo es opaco; en Ahorro el cristal flotante
    // sube a un mínimo para leerse sin desenfoque.
    const rt = mq('(prefers-reduced-transparency: reduce)'), rm = mq('(prefers-reduced-motion: reduce)');
    const cl = (v, d) => Math.min(100, Math.max(0, Number.isFinite(+v) ? +v : d)), D = DEFAULT_UI;
    const eff = { gk: cl(ui.gk, D.gk), gt: cl(ui.gt, D.gt) };
    if (eco) { eff.gk = Math.max(eff.gk, 96); eff.gt = Math.max(eff.gt, 90); }
    if (rt) { eff.gk = eff.gt = 100; set('--ga', '100%'); }
    GLASS_KEYS.forEach(k => { set('--z' + k, eff[k] + '%'); set('--z' + k + 'n', (eff[k] / 100).toFixed(3)); });
    const glass = ui.glass !== false;
    r.classList.toggle('glass', glass);
    // Animaciones (Completas / Suaves / Ninguna) son independientes del modo Ahorro. Con prefers-reduced-motion manda «Ninguna».
    const an = ['full', 'soft', 'none'].includes(ui.anim) ? ui.anim : 'soft', ef = rm ? 'none' : an;
    r.dataset.anim = ef; r.dataset.animPref = an; noneStyle(ef === 'none');
    r.classList.toggle('glass-live', glass && !eco && ef === 'full' && !rt);                        // reflejos que siguen al puntero y destello de la paleta
    r.classList.toggle('glass-refr', glass && ui.refr !== false && !eco && ef !== 'none' && !rt && ui.corners !== 'pixel');   // desplazamiento sutil (SVG)
    r.classList.toggle('no-blur', rt || eco);
    document.dispatchEvent(new CustomEvent('ztheme', { detail: { s1: p.s1, tx: p.tx, ga: +ui.ga } }));   // la barra de título de Windows toma estos colores
    return sc;
  }
  // si el sistema cambia sus preferencias de movimiento o transparencia, se vuelve a aplicar
  let last = null; const _apply = apply;
  const wrapped = (ui, eco) => { last = [ui, eco]; return _apply(ui, eco); };
  ['(prefers-reduced-motion: reduce)', '(prefers-reduced-transparency: reduce)'].forEach(q => { try { matchMedia(q).addEventListener('change', () => last && _apply(last[0], last[1])); } catch (e) {} });
  window.ZTheme = { THEMES, CYBER, DEFAULT_UI, FONTS, apply: wrapped, ratio, textAcc, inkFor };

  // ---------- cristal: reflejo que sigue al puntero, pulgar de lente, «peek» y altura del compositor ----------
  const doc = document, root = doc.documentElement;

  // reflejo especular que sigue al puntero en el compositor, la paleta y las hojas (solo cristal vivo)
  let raf = 0, mx = 0, my = 0, mt = null;
  doc.addEventListener('pointermove', e => {
    if (!root.classList.contains('glass-live') || e.pointerType === 'touch') return;
    const t = e.target instanceof Element ? e.target.closest('.cbox,.pbox') : null;
    if (!t) return;
    mt = t; mx = e.clientX; my = e.clientY;
    if (!raf) raf = requestAnimationFrame(() => { raf = 0; const b = mt.getBoundingClientRect(); mt.style.setProperty('--mx', (mx - b.left) + 'px'); mt.style.setProperty('--my', (my - b.top) + 'px'); });
  }, { passive: true });

  // pulgar «como MixUp» (volthumb): al sujetar un slider crece hasta ser una lente de cristal
  const SL = 'input[type=range]';
  let held = null;
  const release = () => { if (held) { held.classList.remove('vt-held'); held = null; } };
  doc.addEventListener('pointerdown', e => {
    if (e.button > 0) return;
    const r = e.target instanceof Element && e.target.closest(SL);
    if (!r || r.disabled) return;
    release(); held = r; r.classList.add('vt-held');
  }, true);
  for (const ev of ['pointerup', 'pointercancel']) addEventListener(ev, release, true);
  addEventListener('blur', e => { if (e.target === window) release(); });
  doc.addEventListener('lostpointercapture', e => { if (e.target === held) release(); }, true);
  doc.addEventListener('visibilitychange', () => { if (doc.hidden) release(); });

  // «peek»: mientras mueves un slider de aspecto, la hoja de ajustes se aparta y solo queda su fila; así se ve el cambio en vivo
  let peekEnd = 0, demo = null;
  const peekClear = () => {
    root.classList.remove('peek'); delete root.dataset.pz;
    doc.querySelectorAll('.peeking').forEach(x => x.classList.remove('peeking'));
    doc.querySelectorAll('.pkv').forEach(x => x.remove());
    if (demo) { demo.remove(); demo = null; }
  };
  doc.addEventListener('pointerdown', e => {
    const r = e.target instanceof Element && e.target.closest('#set-body input[type=range][data-peek]');
    if (!r || r.disabled) return;
    clearTimeout(peekEnd); peekClear();
    const row = r.closest('.srow') || r.parentElement, zone = r.dataset.peek;
    row.classList.add('peeking'); root.dataset.pz = zone; root.classList.add('peek');
    const out = doc.createElement('output'); out.className = 'pkv mono';
    const unit = r.dataset.unit || '%', fmt = () => { out.textContent = r.value + unit; };
    fmt(); row.appendChild(out); r.addEventListener('input', fmt);
    // el compositor y los menús no se ven en Ajustes: se enseñan dos muestras con las mismas clases
    if (zone === 'gk' || zone === 'gb') {
      const k = zone === 'gk';
      demo = doc.createElement('div'); demo.className = 'peek-demo ' + (k ? 'pd-k' : 'pd-m'); demo.setAttribute('aria-hidden', 'true');
      demo.innerHTML = '<div class="pd-art"></div>' + (k
        ? '<div class="cbox pd-comp"><p>Pregunta lo que quieras…</p><div class="crow"><span class="chip">llama3.2:3b</span><span class="grow"></span><span class="sendbtn"></span></div></div>'
        : '<div class="pbox pd-menu"><div class="pin">Cambiar modelo…</div><div class="plist"><div class="pi" aria-selected="true">llama3.2:3b</div><div class="pi">qwen2.5:7b</div></div></div>');
      doc.body.appendChild(demo);
    }
    const end = () => {
      r.removeEventListener('input', fmt); removeEventListener('pointerup', end); removeEventListener('pointercancel', end);
      peekEnd = setTimeout(peekClear, 350);
    };
    addEventListener('pointerup', end); addEventListener('pointercancel', end);
  }, true);

  // el compositor flota sobre el chat: el hilo reserva su altura
  const pc = doc.getElementById('composer'), pchat = doc.getElementById('p-chat');
  if (pc && pchat && window.ResizeObserver) new ResizeObserver(() => pchat.style.setProperty('--comp-h', pc.offsetHeight + 'px')).observe(pc);
})();