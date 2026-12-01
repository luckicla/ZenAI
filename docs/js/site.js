'use strict';
// ZenAI web: menú, modo Ciberseguridad, reveal, descargas (SO + arquitectura + releases), catálogo de modelos
// con calculadora de RAM, tienda de skills y plugins, carrusel, medidor y terminal animada.
// Vanilla y tolerante: si falta un elemento, se ignora.

const REPO = 'luckicla/ZenAI';
const API = `https://api.github.com/repos/${REPO}/releases/tags/app-latest`;
const RELEASES = `https://github.com/${REPO}/releases/tag/app-latest`;   // respaldo si no hay enlace directo

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
const store = (kind => ({
  get(k) { try { return JSON.parse(window[kind].getItem(k)); } catch { return null; } },
  set(k, v) { try { window[kind].setItem(k, JSON.stringify(v)); } catch {} },
}));
const session = store('sessionStorage'), local = store('localStorage');
const mb = b => b >= 1073741824 ? (b / 1073741824).toFixed(1).replace('.', ',') + ' GB'
  : b >= 1048576 ? (b / 1048576).toFixed(b < 10485760 ? 1 : 0).replace('.', ',') + ' MB'
  : Math.max(1, Math.round(b / 1024)) + ' KB';
const num = (n, d = 1) => { let s = Number(n).toFixed(d); if (s.includes('.')) s = s.replace(/\.?0+$/, ''); const [i, f] = s.split('.'); return i.replace(/\B(?=(\d{3})+(?!\d))/g, '.') + (f ? ',' + f : ''); };
// pequeño constructor de nodos (todo con textContent: nada de innerHTML con datos)
// icono de línea de una skill o plugin (img/iconos/<id>.svg), pintado con el color del tema mediante una máscara
const glifo = id => h('span', { class: 'emo', 'aria-hidden': 'true' }, h('i', { class: 'gl', style: '--u:url("' + new URL('img/iconos/' + String(id).replace(/[^a-z0-9-]/g, '') + '.svg', document.baseURI).href + '")' }));   // URL absoluta: dentro de var() se resolvería desde la hoja de estilos
function h(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === false || v == null) continue;
    if (k === 'class') e.className = v; else e.setAttribute(k, v === true ? '' : v);
  }
  kids.flat().forEach(c => { if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(c)); });
  return e;
}
const icon = id => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('class', 'i'); s.setAttribute('aria-hidden', 'true');
  const u = document.createElementNS('http://www.w3.org/2000/svg', 'use'); u.setAttribute('href', '#i-' + id); s.append(u); return s; };

/* ---------- menú del móvil ---------- */
(() => {
  const burger = $('.burger'), menu = $('.menu');
  if (!burger || !menu) return;
  const set = open => {
    burger.setAttribute('aria-expanded', String(open));
    burger.classList.toggle('open', open);
    menu.classList.toggle('open', open);
    menu.hidden = !open;
  };
  burger.addEventListener('click', () => set(burger.getAttribute('aria-expanded') !== 'true'));
  menu.addEventListener('click', e => { if (e.target.closest('a')) set(false); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') set(false); });
})();

/* ---------- modo Ciberseguridad ---------- */
(() => {
  const root = document.documentElement, sw = $('#mode'), toast = $('#toast'), demo = $('#mode-demo'), demoT = $('#mode-demo-t');
  const cy = $$('[data-cy]');
  cy.forEach(e => { const t = e.querySelector('span:last-child') && e.matches('.eyebrow') ? e.querySelector('span:last-child') : e; e._t = t; e._o = t.textContent; });
  let tt;
  const say = msg => { if (!toast) return; toast.textContent = msg; toast.classList.add('on'); clearTimeout(tt); tt = setTimeout(() => toast.classList.remove('on'), 2200); };
  const apply = (on, announce) => {
    if (on) root.dataset.mode = 'cyber'; else delete root.dataset.mode;
    if (sw) sw.setAttribute('aria-checked', String(on));
    cy.forEach(e => { e._t.textContent = on ? e.getAttribute('data-cy') : e._o; });
    if (demoT) demoT.textContent = on ? 'Volver al estilo Normal' : 'Probar el estilo en esta web';
    const tc = document.querySelector('meta[name=theme-color]'); if (tc) tc.content = on ? '#020805' : '#07060d';
    if (announce) say(on ? '> estilo ciberseguridad: activado' : 'Estilo Normal');
  };
  const toggle = () => { const on = root.dataset.mode !== 'cyber'; apply(on, true); local.set('zenai:mode', on ? 'cyber' : 'normal'); };
  apply(root.dataset.mode === 'cyber', false);
  if (sw) sw.addEventListener('click', toggle);
  if (demo) demo.addEventListener('click', toggle);
})();

/* ---------- reveal al hacer scroll ---------- */
(() => {
  const els = $$('.reveal');
  if (!els.length) return;
  if (REDUCED || !('IntersectionObserver' in window)) { els.forEach(e => e.classList.add('on')); return; }
  const io = new IntersectionObserver(es => es.forEach(e => {
    if (e.isIntersecting) { e.target.classList.add('on'); io.unobserve(e.target); }
  }), { threshold: .1, rootMargin: '0px 0px -40px 0px' });
  els.forEach(e => io.observe(e));
})();

/* ---------- luciérnagas del hero + pausa fuera de pantalla ---------- */
(() => {
  const box = $('#flies'), hero = $('#inicio');
  if (box && !REDUCED) {
    const n = innerWidth < 700 ? 9 : 16;
    for (let i = 0; i < n; i++) {
      const f = h('i', { class: 'fly' + (i % 4 === 0 ? ' v' : '') });
      f.style.cssText = `--x:${(Math.random() * 96 + 2).toFixed(1)}%;--y:${(Math.random() * 90 + 4).toFixed(1)}%;--dx:${Math.round(Math.random() * 90 - 45)}px;--dy:${Math.round(Math.random() * -90 - 20)}px;--s:${(Math.random() * 3 + 2.5).toFixed(1)}px;--d:${(Math.random() * 10 + 11).toFixed(1)}s;--dl:${(-Math.random() * 14).toFixed(1)}s`;
      box.append(f);
    }
  }
  if (hero && 'IntersectionObserver' in window) {
    new IntersectionObserver(es => es.forEach(e => hero.classList.toggle('paused', !e.isIntersecting)), { threshold: 0 }).observe(hero);
  }
})();

/* ---------- copiar (delegado: sirve también para botones creados por JS) ---------- */
document.addEventListener('click', async e => {
  const btn = e.target.closest('[data-copy]');
  if (!btn) return;
  const text = btn.getAttribute('data-copy');
  let ok = false;
  try { await navigator.clipboard.writeText(text); ok = true; } catch {
    try {
      const t = document.createElement('textarea');
      t.value = text; t.style.cssText = 'position:fixed;opacity:0';
      document.body.appendChild(t); t.select();
      ok = document.execCommand('copy'); t.remove();
    } catch {}
  }
  const label = $('[data-copy-label]', btn);
  btn.classList.toggle('ok', ok);
  if (label) { if (label._o === undefined) label._o = label.textContent; label.textContent = ok ? '¡Copiado!' : 'Cópialo a mano'; }
  const toast = $('#toast');
  if (toast && !label) { toast.textContent = ok ? 'Copiado: ' + text : 'No se pudo copiar; hazlo a mano'; toast.classList.add('on'); clearTimeout(toast._t); toast._t = setTimeout(() => toast.classList.remove('on'), 1800); }
  clearTimeout(btn._t);
  btn._t = setTimeout(() => { btn.classList.remove('ok'); if (label) label.textContent = label._o; }, 1600);
});

/* ---------- pestañas accesibles ---------- */
function tabs(list, onSelect) {
  const tabsEls = $$('[role=tab]', list);
  const panels = tabsEls.map(t => document.getElementById(t.getAttribute('aria-controls')));
  const select = (i, focus) => {
    tabsEls.forEach((t, j) => { t.setAttribute('aria-selected', String(i === j)); t.tabIndex = i === j ? 0 : -1; });
    panels.forEach((p, j) => { if (p) p.hidden = i !== j; });
    if (focus) tabsEls[i].focus();
    if (onSelect) onSelect(i);
  };
  tabsEls.forEach((t, i) => {
    t.addEventListener('click', () => select(i));
    t.addEventListener('keydown', e => {
      const k = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
      if (k) { e.preventDefault(); select((i + k + tabsEls.length) % tabsEls.length, true); }
      else if (e.key === 'Home') { e.preventDefault(); select(0, true); }
      else if (e.key === 'End') { e.preventDefault(); select(tabsEls.length - 1, true); }
    });
  });
  return select;
}
const osSelect = $('#os-tabs') ? tabs($('#os-tabs')) : null;
document.addEventListener('zenai:os', e => {
  const i = { mac: 0, win: 1, linux: 2 }[e.detail.os];
  if (osSelect && i !== undefined) osSelect(i);
});

/* ---------- descargas ---------- */
// Los enlaces apuntan a la release fija «app-latest» (nombres de archivo que no cambian nunca), así que funcionan
// aunque falle la API. La versión se lee de la API de GitHub (las URLs de descarga no permiten CORS).
function glRenderer() {
  try {
    const gl = document.createElement('canvas').getContext('webgl');
    const x = gl && gl.getExtension('WEBGL_debug_renderer_info');
    return x ? String(gl.getParameter(x.UNMASKED_RENDERER_WEBGL)) : '';
  } catch { return ''; }
}

// devuelve {os:'mac'|'win'|'linux'|'other', arch:'arm64'|'x64', sure:bool}
async function detect() {
  const ua = navigator.userAgent || '';
  const plat = (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || '';
  const mobile = /iPhone|iPad|iPod|Android/i.test(ua) || (navigator.userAgentData && navigator.userAgentData.mobile);
  let os = 'other';
  if (!mobile) {
    if (/mac/i.test(plat) || /Macintosh|Mac OS X/i.test(ua)) os = 'mac';
    else if (/win/i.test(plat) || /Windows/i.test(ua)) os = 'win';
    else if (/linux|x11/i.test(plat) || /Linux|X11/i.test(ua)) os = 'linux';
  }
  let arch = 'x64', sure = true;
  if (os === 'win' || os === 'linux') return { os, arch, sure };
  if (os === 'mac') {
    let a = '';
    try {
      if (navigator.userAgentData && navigator.userAgentData.getHighEntropyValues) {
        a = (await navigator.userAgentData.getHighEntropyValues(['architecture'])).architecture || '';
      }
    } catch {}
    if (/arm/i.test(a)) arch = 'arm64';
    else if (/x86/i.test(a)) arch = 'x64';
    else { // Safari/Firefox ocultan la arquitectura: se pregunta a la GPU
      sure = false;
      arch = /intel/i.test(glRenderer()) ? 'x64' : 'arm64';
    }
  }
  return { os, arch, sure };
}

const DL_BASE = `https://github.com/${REPO}/releases/download/app-latest/`;
const dl = name => DL_BASE + name;
const FILES = {   // nombres fijos de la release «app-latest»
  'mac-arm64': 'ZenAI-mac-arm64.dmg',
  'mac-x64': 'ZenAI-mac-x64.dmg',
  'win': 'ZenAI-win-x64.exe',
  'linux-appimage': 'ZenAI-linux-x86_64.AppImage',
  'linux-deb': 'ZenAI-linux-amd64.deb',
  'installer-mac': 'ZenAI-Instalador-Mac.zip',
  'installer-win': 'ZenAI-Instalador-Windows.zip',
  'installer-linux': 'ZenAI-Instalador-Linux.zip',
  'cli': 'zenai-cli.zip',
  'sums': 'SHA256SUMS.txt',
};
const LABELS = {
  'mac-arm64': 'Descargar para Mac (Apple Silicon)',
  'mac-x64': 'Descargar para Mac (Intel)',
  'win': 'Descargar para Windows',
  'linux-appimage': 'Descargar para Linux (AppImage)',
  'linux-deb': 'Descargar para Linux (.deb)',
  'installer-mac': 'Instalador para Mac',
  'installer-win': 'Instalador para Windows',
  'installer-linux': 'Instalador para Linux',
  'cli': 'Descargar el comando zenai',
  'releases': 'Ver todas las descargas',
};
// etiquetas cortas para las pestañas de la sección Descargas (dentro de cada pestaña ya se sabe el sistema)
const SHORT = {
  'mac-arm64': 'Mac (Apple Silicon)', 'mac-x64': 'Mac (Intel)', 'win': 'Descargar para Windows',
  'linux-appimage': 'AppImage', 'linux-deb': '.deb',
};

// versión y tamaños desde la API: name «ZenAI 1.1.12 (última)»; si no, el body («**1.1.12**»)
async function getRelease() {
  const c = session.get('zenai:release2');
  if (c && Date.now() - c.t < 600000) return c.data;
  try {
    const r = await fetch(API, { headers: { Accept: 'application/vnd.github+json' } });
    if (!r.ok) return null;
    const j = await r.json();
    const m = /(\d+\.\d+\.\d+)/.exec(j.name || '') || /\*\*v?(\d+\.\d+\.\d+)\*\*/.exec(j.body || '');
    const data = { version: m ? m[1] : null, sizes: {} };
    (j.assets || []).forEach(a => { data.sizes[a.name] = a.size; });
    if (!data.version && !(j.assets || []).length) return null;
    session.set('zenai:release2', { t: Date.now(), data });
    return data;
  } catch { return null; }
}

function setBtn(el, href, label) {
  if (href) el.setAttribute('href', href);
  const l = el.matches('[data-download-label]') ? el : $('[data-download-label]', el);
  if (l && label) l.textContent = label;
}

async function downloads() {
  const btns = $$('[data-download]'), list = $('#dl-list'), vers = $$('.dl-version');
  if (!btns.length && !list && !vers.length) return;
  const d = await detect();
  document.documentElement.dataset.os = d.os;
  document.dispatchEvent(new CustomEvent('zenai:os', { detail: d }));
  const primary = d.os === 'mac' ? 'mac-' + d.arch : d.os === 'win' ? 'win' : d.os === 'linux' ? 'linux-appimage' : 'releases';
  const other = d.os === 'mac' ? (d.arch === 'arm64' ? 'mac-x64' : 'mac-arm64') : null;
  const target = k => FILES[k] ? dl(FILES[k]) : RELEASES;

  const paint = rel => {
    btns.forEach(b => {
      const v = (b.getAttribute('data-download') || 'auto').trim();
      const auto = v === 'auto' || v === '';
      const k = auto ? primary : v;
      setBtn(b, target(k), auto ? (LABELS[k] || LABELS.releases) : (SHORT[k] || LABELS[k] || LABELS.releases));
    });
    // enlace alternativo (Mac sin dato claro de arquitectura): lo muestra si existe
    $$('[data-download-alt]').forEach(a => {
      if (other && !d.sure) {
        a.hidden = false;
        setBtn(a, target(other), other === 'mac-x64' ? '¿Mac con Intel? Descarga esta' : '¿Mac con chip Apple? Descarga esta');
      } else a.hidden = true;
    });
    vers.forEach(v => { v.textContent = rel && rel.version ? 'v' + rel.version : 'última'; });
    if (list) {
      list.innerHTML = '';
      Object.keys(FILES).forEach(k => {
        const a = h('a', { href: dl(FILES[k]), rel: 'noopener' }, FILES[k]);
        const sz = rel && rel.sizes[FILES[k]];
        list.append(h('li', {}, a, sz ? h('span', { class: 'size' }, mb(sz)) : null));
      });
      if (!rel) list.append(h('li', {}, h('a', { href: RELEASES, rel: 'noopener' }, 'Ver la versión en GitHub')));
    }
  };
  paint(null); // ya con SO detectado y enlaces fijos
  paint(await getRelease());
}
downloads();

/* ---------- datos ---------- */
async function loadJSON(path) {
  try { const r = await fetch(path); if (!r.ok) throw new Error(r.status); return await r.json(); } catch { return null; }
}

/* ---------- catálogo de modelos + calculadora de RAM ---------- */
(async () => {
  const grid = $('#mx-grid'); if (!grid) return;
  const sum = $('#mx-sum'), more = $('#mx-more'), ramIn = $('#ram'), ramOut = $('#ram-out'), q = $('#f-q'), ts = $('#f-t'), unc = $('#f-unc'), fit = $('#f-fit');
  const data = await loadJSON('data/modelos.json');
  if (!data || !Array.isArray(data.modelos)) {
    sum.textContent = 'No se pudo cargar el catálogo. Míralo en GitHub: catalog/modelos.json';
    return;
  }
  const TIPOS = { chat: 'Chat', codigo: 'Código', vision: 'Visión', razonamiento: 'Razonamiento', herramientas: 'Herramientas', seguridad: 'Seguridad', embeddings: 'Embeddings' };
  const ESP = { bueno: 'Español bueno', regular: 'Español regular', flojo: 'Español flojo' };
  const models = data.modelos.slice().sort((a, b) => (b.prioridad || 0) - (a.prioridad || 0));
  const total = models.length, totalU = models.filter(m => m.sin_censura).length;
  [...new Set(models.flatMap(m => m.tipos || []))].sort().forEach(t => ts.append(h('option', { value: t }, TIPOS[t] || t)));

  const saved = local.get('zenai:ram');
  const S = { ram: saved >= 4 && saved <= 64 ? saved : 16, q: '', t: '', unc: true, fit: false, shown: 9, sel: {} };
  ramIn.value = S.ram;
  const PAGE = innerWidth < 620 ? 6 : 9; S.shown = PAGE;

  // Cabe: necesita ≤ 55 % de la RAM; Justo: ≤ 80 %; Lento: más (swap o no arranca)
  const status = need => { const r = need / S.ram; return r <= .55 ? 'cabe' : r <= .8 ? 'justo' : 'lento'; };
  const SL = { cabe: 'Cabe', justo: 'Justo', lento: 'Lento' };
  const ctx = n => n >= 1024 ? Math.round(n / 1024) + 'K' : String(n);
  const best = m => { // la variante más grande que cabe; si no, la más pequeña
    const v = m.variantes || []; let b = -1;
    v.forEach((x, i) => { if (status(x.ram_gb) === 'cabe' && (b < 0 || x.ram_gb > v[b].ram_gb)) b = i; });
    if (b < 0) v.forEach((x, i) => { if (status(x.ram_gb) === 'justo' && (b < 0 || x.ram_gb > v[b].ram_gb)) b = i; });
    return b < 0 ? v.reduce((a, x, i) => (x.ram_gb < (v[a] || { ram_gb: 1e9 }).ram_gb ? i : a), 0) : b;
  };
  const filtered = () => {
    const t = S.q.trim().toLowerCase();
    return models.filter(m => {
      if (S.unc && !m.sin_censura) return false;
      if (S.t && !(m.tipos || []).includes(S.t)) return false;
      if (t && !(`${m.nombre} ${m.id} ${m.autor} ${m.desc}`).toLowerCase().includes(t)) return false;
      if (S.fit && !(m.variantes || []).some(v => status(v.ram_gb) !== 'lento')) return false;
      return true;
    });
  };

  function card(m) {
    const vs = m.variantes || [];
    const i = S.sel[m.id] !== undefined ? S.sel[m.id] : best(m), v = vs[i] || {};
    const det = h('p', { class: 'det' });
    const cmdCode = h('code', {}, 'zenai bajar ' + v.tag);
    const copyBtn = h('button', { class: 'copy', type: 'button', 'data-copy': 'zenai bajar ' + v.tag, 'aria-label': 'Copiar: zenai bajar ' + v.tag }, icon('copy'));
    const fill = (x) => { det.textContent = `RAM ≈ ${num(x.ram_gb)} GB · disco ${num(x.disco_gb)} GB · contexto máx. ${ctx(x.ctx_max)}`; cmdCode.textContent = 'zenai bajar ' + x.tag; copyBtn.setAttribute('data-copy', 'zenai bajar ' + x.tag); copyBtn.setAttribute('aria-label', 'Copiar: zenai bajar ' + x.tag); };
    fill(v);
    const chips = h('div', { class: 'vars', role: 'group', 'aria-label': 'Tamaño de ' + m.nombre });
    vs.forEach((x, j) => {
      const st = status(x.ram_gb);
      const b = h('button', { type: 'button', 'aria-pressed': String(j === i), 'aria-label': `${x.params}, ${SL[st]}` }, x.params, ' ', h('span', { class: 'st st-' + st }, SL[st]));
      b.addEventListener('click', () => {
        S.sel[m.id] = j; $$('button', chips).forEach((o, k) => o.setAttribute('aria-pressed', String(k === j))); fill(x);
      });
      chips.append(b);
    });
    const tags = h('div', { class: 'tags' },
      m.sin_censura ? h('span', { class: 'tag u' }, 'Sin censura') : null,
      m.recomendado_portatil ? h('span', { class: 'tag lap' }, 'Portátil') : null,
      (m.tipos || []).filter(t => t !== 'chat').slice(0, 2).map(t => h('span', { class: 'tag' }, TIPOS[t] || t)),
      m.espanol ? h('span', { class: 'tag' }, ESP[m.espanol] || m.espanol) : null);
    return h('article', { class: 'mx' },
      h('div', {}, h('h4', {}, m.nombre), h('p', { class: 'au' }, m.autor)),
      tags, h('p', { class: 'ds' }, m.desc), chips, det,
      h('div', { class: 'cp' }, cmdCode, copyBtn));
  }

  function render() {
    const list = filtered();
    const nFit = list.filter(m => (m.variantes || []).some(v => status(v.ram_gb) === 'cabe')).length;
    sum.textContent = '';
    sum.append(`Catálogo: ${total} modelos, ${totalU} sin censura. `,
      list.length ? h('span', {}, 'Con ', h('b', {}, S.ram + ' GB'), `, en esta lista ${nFit} de ${list.length} tienen una versión que cabe.`) : 'Ningún modelo coincide con tu búsqueda.');
    grid.textContent = '';
    if (!list.length) grid.append(h('p', { class: 'mx-empty' }, 'Prueba a quitar el filtro «solo sin censura» o a borrar la búsqueda.'));
    list.slice(0, S.shown).forEach(m => grid.append(card(m)));
    more.hidden = list.length <= S.shown;
    if (!more.hidden) $('span', more).textContent = `Ver más modelos (${list.length - S.shown})`;
  }
  const reset = () => { S.shown = PAGE; render(); };
  const setRam = v => {
    S.ram = +v; S.sel = {}; ramIn.value = S.ram; ramOut.textContent = S.ram + ' GB'; local.set('zenai:ram', S.ram);
    $$('.presets button').forEach(b => b.setAttribute('aria-pressed', String(+b.dataset.ram === S.ram)));
    reset();
  };
  ramIn.addEventListener('input', () => setRam(ramIn.value));
  $$('.presets button').forEach(b => b.addEventListener('click', () => setRam(b.dataset.ram)));
  q.addEventListener('input', () => { S.q = q.value; reset(); });
  ts.addEventListener('change', () => { S.t = ts.value; reset(); });
  unc.addEventListener('change', () => { S.unc = unc.checked; reset(); });
  fit.addEventListener('change', () => { S.fit = fit.checked; reset(); });
  more.addEventListener('click', () => { S.shown += PAGE; render(); });
  ramOut.textContent = S.ram + ' GB';
  $$('.presets button').forEach(b => b.setAttribute('aria-pressed', String(+b.dataset.ram === S.ram)));
  render();
})();

/* ---------- ciberseguridad, skills y plugins (desde data/) ---------- */
(async () => {
  const cyGrid = $('#cy-grid'), skGrid = $('#sk-grid'), plGrid = $('#pl-grid');
  if (!cyGrid && !skGrid && !plGrid) return;
  const [sk, pl] = await Promise.all([loadJSON('data/skills.json'), loadJSON('data/plugins.json')]);
  const CATS = { escritura: 'Escritura', codigo: 'Código', estudio: 'Estudio', trabajo: 'Trabajo', negocio: 'Negocio', creatividad: 'Creatividad', vision: 'Visión', utilidades: 'Utilidades', 'sin-censura': 'Sin censura', ciberseguridad: 'Ciberseguridad' };
  const skills = sk && sk.skills || [], plugins = pl && pl.plugins || [];

  if (cyGrid) {
    const cy = skills.filter(s => s.categoria === 'ciberseguridad');
    cyGrid.textContent = '';
    if (!cy.length) cyGrid.append(h('p', { class: 'fine' }, 'No se pudo cargar la lista de skills.'));
    cy.forEach(s => cyGrid.append(h('article', { class: 'cy' }, glifo(s.id), h('h4', {}, s.nombre), h('p', {}, s.desc), h('span', { class: 'cod' }, s.sin_censura ? 'Sin censura, desde ' : 'Desde ', (s.min_params || '3B')))));
  }

  if (skGrid) {
    const cats = $('#sk-cats'), cnt = $('#cnt-sk'), cntP = $('#cnt-pl');
    if (cnt) cnt.textContent = skills.length; if (cntP) cntP.textContent = plugins.length;
    let cur = 'todas', shown = 12;
    const counts = {}; skills.forEach(s => { counts[s.categoria] = (counts[s.categoria] || 0) + 1; });
    const order = ['todas', ...(sk && sk.categorias || Object.keys(counts))].filter(c => c === 'todas' || counts[c]);
    const moreBtn = h('p', { class: 'center sk-more' }, h('button', { class: 'btn glass', type: 'button' }, h('span', {}, 'Ver más skills')));
    const draw = () => {
      skGrid.textContent = '';
      const list = skills.filter(s => cur === 'todas' || s.categoria === cur);
      list.slice(0, shown).forEach(s => skGrid.append(h('article', { class: 'sk' },
        h('div', { class: 'sk-h' }, glifo(s.id), h('div', {}, h('h4', {}, s.nombre), h('span', { class: 'au' }, 'de ' + (s.autor || 'la comunidad')))),
        h('p', {}, s.desc),
        h('div', { class: 'tags' }, h('span', { class: 'tag' }, CATS[s.categoria] || s.categoria), s.sin_censura ? h('span', { class: 'tag u' }, 'Sin censura') : null, h('span', { class: 'tag' }, 'desde ' + (s.min_params || '3B'))))));
      moreBtn.remove();
      if (list.length > shown) { skGrid.after(moreBtn); $('span', moreBtn).textContent = `Ver más skills (${list.length - shown})`; }
    };
    moreBtn.firstChild.addEventListener('click', () => { shown += 12; draw(); });
    cats.textContent = '';
    order.forEach(c => {
      const b = h('button', { type: 'button', 'aria-pressed': String(c === cur) }, c === 'todas' ? 'Todas' : (CATS[c] || c), h('span', { class: 'n' }, c === 'todas' ? skills.length : counts[c]));
      b.addEventListener('click', () => { cur = c; shown = 12; $$('button', cats).forEach(o => o.setAttribute('aria-pressed', String(o === b))); draw(); });
      cats.append(b);
    });
    draw();
    tabs($('#st-tabs'));
  }

  if (plGrid) {
    plGrid.textContent = '';
    plugins.forEach(p => {
      const perms = p.permisos || [];
      plGrid.append(h('article', { class: 'sk' },
        h('div', { class: 'sk-h' }, glifo('plugin-' + p.id), h('div', {}, h('h4', {}, p.nombre), h('span', { class: 'au' }, 'de ' + (p.autor || 'la comunidad')))),
        h('p', {}, p.desc),
        h('div', { class: 'tags' }, (p.herramientas || []).map(t => h('span', { class: 'tag' }, t))),
        h('p', { class: 'perm' }, perms.length ? 'Permisos: ' + perms.map(x => x.replace(/^red:/, 'red → ')).join(', ') : 'Sin permisos: solo cálculo local')));
    });
    if (!plugins.length) plGrid.append(h('p', { class: 'fine' }, 'No se pudo cargar la lista de plugins.'));
  }
})();

/* ---------- carrusel de capturas ---------- */
(() => {
  const track = $('#car-track'); if (!track) return;
  const slides = $$('.slide', track), dots = $('#car-dots'), prev = $('#car-prev'), next = $('#car-next');
  let idx = 0;
  const go = i => {
    i = Math.max(0, Math.min(slides.length - 1, i));
    const s = slides[i];
    track.scrollTo({ left: s.offsetLeft - (track.clientWidth - s.clientWidth) / 2, behavior: REDUCED ? 'auto' : 'smooth' });
  };
  slides.forEach((s, i) => {
    const b = h('button', { type: 'button', 'aria-label': `Captura ${i + 1} de ${slides.length}` });
    b.addEventListener('click', () => go(i)); dots.append(b);
  });
  const mark = () => {
    const c = track.scrollLeft + track.clientWidth / 2;
    let best = 0, bd = 1e9;
    slides.forEach((s, i) => { const d = Math.abs(s.offsetLeft + s.clientWidth / 2 - c); if (d < bd) { bd = d; best = i; } });
    idx = best;
    $$('button', dots).forEach((b, i) => { if (i === best) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current'); });
  };
  let raf; track.addEventListener('scroll', () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(mark); }, { passive: true });
  prev.addEventListener('click', () => go(idx - 1));
  next.addEventListener('click', () => go(idx + 1));
  addEventListener('resize', mark);
  mark();
})();

/* ---------- medidor de contexto (demo) ---------- */
(() => {
  const root = $('#meter'); if (!root) return;
  const MAX = 8192; let tok = 3214;
  const set = t => {
    tok = Math.max(0, Math.min(MAX, Math.round(t)));
    const p = Math.round(tok * 100 / MAX);
    $('#m-tok').textContent = num(tok, 0); $('#m-pct').textContent = p;
    $('#m-fill').style.width = Math.max(2, p) + '%';
    $('#m-barr').setAttribute('aria-valuenow', p);
    root.classList.toggle('amber', p >= 70 && p < 90); root.classList.toggle('red', p >= 90);
    $('#m-hint').textContent = p >= 90 ? 'Casi lleno: compacta o sigue en un chat nuevo con resumen.' : p >= 70 ? 'Se va llenando. Compactar resume lo antiguo y libera espacio.' : 'Va sobrado.';
  };
  $('#m-add').addEventListener('click', () => set(tok >= MAX ? 3214 : tok + 1400));
  $('#m-cmp').addEventListener('click', () => set(tok * .3 + 380));
  set(tok);
})();

/* ---------- puerta: solo anima lo visible y con la pestaña activa ---------- */
function gate(el) {
  let vis = !('IntersectionObserver' in window), waiters = [];
  const flush = () => { if (vis && !document.hidden) { const w = waiters; waiters = []; w.forEach(f => f()); } };
  if (!vis) new IntersectionObserver(es => { vis = es[es.length - 1].isIntersecting; flush(); }, { threshold: .15 }).observe(el);
  document.addEventListener('visibilitychange', flush);
  const ready = () => (vis && !document.hidden) ? Promise.resolve() : new Promise(r => waiters.push(r));
  return { sleep: async ms => { await new Promise(r => setTimeout(r, ms)); await ready(); }, ready };
}
async function typeInto(g, el, text, ms, step = 1) {
  for (let i = step; i < text.length + step; i += step) {
    el.textContent = text.slice(0, i);
    await g.sleep(ms);
  }
  el.textContent = text;
}

/* ---------- terminal de demo ---------- */
const TERM = [
  ['zenai bajar huihui_ai/llama3.2-abliterate:3b', [
    'Descargando huihui_ai/llama3.2-abliterate:3b ...',
    '██████████████████████ 100 %   2,2 GB',
    ['ok', 'listo. Pruébalo con: zenai']]],
  ['zenai ahorro on', [
    'Modo Ahorro activado: menos hilos y contexto corto,',
    'el modelo se descarga de memoria al rato.']],
  ['zenai -s analisis-phishing "revisa estas cabeceras"', [
    'Skill: Análisis de phishing (cabeceras de correo)',
    'SPF: softfail · DKIM: sin firma · Return-Path distinto.',
    'Veredicto: sospechoso. No abras el enlace.']],
  ['zenai entrenar --datos ejemplos.jsonl --base llama3.2:3b --nombre zen-tienda', [
    'Leídos 42 ejemplos de ejemplos.jsonl',
    'Creando zen-tienda sobre llama3.2:3b ...',
    ['ok', 'listo. Pruébalo con: zenai -m zen-tienda']]],
  ['zenai modelos', [
    'NOMBRE                                 TAMAÑO',
    'huihui_ai/llama3.2-abliterate:3b       2,2 GB',
    'llama3.2:3b                            2,0 GB',
    'zen-tienda                             2,0 GB']],
];
(() => {
  const root = $('#demo-term'), body = root && $('.term-body', root);
  if (!body) return;
  const line = (cls, txt = '') => {
    const d = document.createElement('div');
    d.className = cls; d.style.whiteSpace = 'pre-wrap'; d.textContent = txt;
    body.appendChild(d); body.scrollTop = body.scrollHeight; return d;
  };
  const prompt = () => {
    const d = line('t-line'), p = document.createElement('span'), c = document.createElement('span');
    p.className = 'p'; p.textContent = '$ '; c.className = 'c';
    d.append(p, c); return c;
  };
  const out = o => Array.isArray(o) ? line('o ' + o[0], o[1]) : line('o', o);
  if (REDUCED) {
    TERM.slice(0, 3).forEach(([cmd, outs]) => { prompt().textContent = cmd; outs.forEach(out); });
    return;
  }
  const g = gate(root);
  (async () => {
    for (;;) {
      await g.ready();
      body.textContent = '';
      for (const [cmd, outs] of TERM) {
        if (body.children.length + outs.length + 1 > 11) body.textContent = '';
        const c = prompt(), cur = document.createElement('span');
        cur.className = 'cur'; cur.textContent = '▋'; c.after(cur);
        await g.sleep(500);
        await typeInto(g, c, cmd, 34);
        await g.sleep(380); cur.remove();
        for (const o of outs) { out(o); await g.sleep(300); }
        await g.sleep(1400);
      }
      await g.sleep(3000);
    }
  })();
})();
