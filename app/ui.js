'use strict';
// Infraestructura de interfaz que no depende de app.js: avisos (toasts) apilados, menús contextuales navegables,
// hojas modales y utilidades de movimiento. Se carga antes que app.js; todo lo demás cuelga de window.ZUI.
const ZUI = (() => {
  const root = document.documentElement;
  const q = (s, r) => (r || document).querySelector(s);
  const escH = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const ico = (n, c) => '<svg class="i' + (c ? ' ' + c : '') + '" aria-hidden="true"><use href="#i-' + n + '"/></svg>';
  const level = () => root.dataset.anim || 'soft';            // full | soft | none (ya con prefers-reduced-motion aplicado)
  const IS_MAC = (navigator.platform || '').toLowerCase().includes('mac');

  // ---------- avisos: abajo a la derecha, máximo 3, sin repetir, con acción opcional ----------
  const MAXT = 3, GAP = 8;
  let toasts = [];
  function layoutToasts() {
    let off = 0;
    for (let i = toasts.length - 1; i >= 0; i--) { const t = toasts[i]; t.el.style.translate = '0 ' + (-off) + 'px'; off += t.el.offsetHeight + GAP; }
  }
  function dismiss(t, quick) {
    if (!t || t.gone) return; t.gone = true; clearTimeout(t.timer);
    toasts = toasts.filter(x => x !== t);
    t.el.classList.add('out'); layoutToasts();
    setTimeout(() => t.el.remove(), quick || level() === 'none' ? 60 : 170);
    if (t.onEnd) t.onEnd(t.acted);
  }
  // toast('texto', ms) o toast('texto', { ms, action:{label, run}, key, kind:'ok'|'err', onEnd })
  function toast(text, o) {
    o = typeof o === 'number' ? { ms: o } : (o || {});
    const ms = o.ms || (o.action ? 6000 : 3600), key = o.key || text, host = q('#toasts');
    if (!host) return null;
    const dup = toasts.find(t => t.key === key);
    if (dup) {                                                // el mismo aviso: se renueva el tiempo y se sacude un poco, no se apila
      clearTimeout(dup.timer); dup.timer = setTimeout(() => dismiss(dup), ms);
      dup.el.classList.remove('bump'); void dup.el.offsetWidth; dup.el.classList.add('bump'); return dup;
    }
    while (toasts.length >= MAXT) dismiss(toasts[0], true);
    const el = document.createElement('div'); el.className = 'toast' + (o.kind ? ' k-' + o.kind : '');
    el.innerHTML = '<span class="tt"></span>' + (o.action ? '<button class="ta" type="button"></button>' : '') + '<button class="tx" type="button" aria-label="Cerrar aviso">' + ico('x') + '</button>';
    el.querySelector('.tt').textContent = text;
    const t = { el, key, timer: 0, onEnd: o.onEnd, acted: false };
    if (o.action) {
      const b = el.querySelector('.ta'); b.textContent = o.action.label;
      b.onclick = () => { t.acted = true; dismiss(t); o.action.run && o.action.run(); };
    }
    el.querySelector('.tx').onclick = () => dismiss(t);
    el.onmouseenter = () => clearTimeout(t.timer);
    el.onmouseleave = () => { if (!t.gone) t.timer = setTimeout(() => dismiss(t), 1800); };
    host.appendChild(el); toasts.push(t); layoutToasts();
    t.timer = setTimeout(() => dismiss(t), ms);
    return t;
  }
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    const f = document.activeElement && document.activeElement.closest && document.activeElement.closest('.toast');
    if (!f) return;
    const t = toasts.find(x => x.el === f); if (t) { e.preventDefault(); e.stopPropagation(); dismiss(t); }
  }, true);
  // el aviso queda siempre encima del compositor: su altura se sigue con un ResizeObserver
  function trackComposer() {
    const c = q('#composer'), set = () => {
      const chat = q('#p-chat.on #composer');
      const b = chat ? Math.max(16, innerHeight - c.getBoundingClientRect().top + 12) : 20;
      root.style.setProperty('--toast-b', b + 'px');
    };
    if (c && window.ResizeObserver) { new ResizeObserver(set).observe(c); addEventListener('resize', set); set(); document.addEventListener('zview', set); }
  }

  // ---------- menús contextuales ----------
  // items: { t, i (icono), img (data URL de icono propio), k (atajo), run, off, danger, check, sub:[…], sep:true, head:'texto', d:'subtítulo', tags:[…], cls }
  let stack = [], mOpener = null, mOnClose = null, typeBuf = '', typeT = 0, subT = 0;
  const closeOne = (m, quick) => {
    if (!m || m.gone) return; m.gone = true;
    m.el.classList.add('out'); m.el.setAttribute('aria-hidden', 'true');
    setTimeout(() => m.el.remove(), quick || level() === 'none' ? 0 : 90);
  };
  function closeMenus(restore, quick) {
    if (!stack.length) return false;
    const s = stack; stack = []; s.forEach(m => closeOne(m, quick));
    document.removeEventListener('mousedown', outside, true); document.removeEventListener('keydown', mKey, true);
    removeEventListener('blur', onBlur); removeEventListener('resize', onBlur); document.removeEventListener('wheel', onWheel, true);
    const op = mOpener, cb = mOnClose; mOpener = null; mOnClose = null;
    if (restore && op && document.contains(op) && !op.disabled) { try { op.focus({ preventScroll: true }); } catch {} }
    if (cb) cb();
    return true;
  }
  const outside = e => { if (!e.target.closest || !e.target.closest('.ctxm')) closeMenus(false); };
  const onBlur = () => closeMenus(false, true);
  const onWheel = e => { if (!e.target.closest || !e.target.closest('.ctxm')) closeMenus(false); };
  const itemsOf = m => [...m.el.querySelectorAll(':scope > [role=menuitem]:not([disabled])')];
  function place(m, x, y) {
    const el = m.el, w = el.offsetWidth, h = el.offsetHeight, pad = 8;
    let left = x, top = y;
    if (left + w > innerWidth - pad) left = m.parent ? m.parent.el.getBoundingClientRect().left - w + 4 : Math.max(pad, innerWidth - w - pad);
    if (top + h > innerHeight - pad) top = Math.max(pad, innerHeight - h - pad);
    left = Math.max(pad, left); top = Math.max(pad, top);
    el.style.left = left + 'px'; el.style.top = top + 'px';
    el.style.transformOrigin = Math.max(0, Math.min(w, x - left)) + 'px ' + Math.max(0, Math.min(h, y - top)) + 'px';   // la escala nace en el punto del clic
  }
  function build(items) {
    const el = document.createElement('div'); el.className = 'ctxm'; el.setAttribute('role', 'menu'); el.tabIndex = -1;
    el.innerHTML = items.map((it, n) => {
      if (it.sep) return '<div class="sep" role="separator"></div>';
      if (it.head) return '<div class="mh" role="presentation">' + escH(it.head) + '</div>';
      const tags = (it.tags || []).map(t => '<span class="mtg' + (t.cls ? ' ' + t.cls : '') + '">' + escH(t.t || t) + '</span>').join('');
      return '<button type="button" role="menuitem" class="mi' + (it.danger ? ' danger' : '') + (it.cls ? ' ' + it.cls : '') + '" data-n="' + n + '"' + (it.off ? ' disabled' : '') + (it.sub ? ' aria-haspopup="menu"' : '') + (it.check != null ? ' role="menuitemcheckbox" aria-checked="' + !!it.check + '"' : '') + '>' +
        '<span class="mic' + (it.img ? ' img' : '') + '">' + (it.img ? '<img class="zic" alt="" draggable="false" src="' + escH(it.img) + '">' : it.check ? ico('check') : it.i ? ico(it.i) : '') + '</span><span class="mt"><span class="ml">' + escH(it.t) + '</span>' + (it.d ? '<small>' + escH(it.d) + '</small>' : '') + '</span>' + tags +
        (it.k ? '<kbd>' + escH(it.k) + '</kbd>' : '') + (it.sub ? '<span class="msub">' + ico('chev') + '</span>' : '') + '</button>';
    }).join('');
    return el;
  }
  function openMenu(items, x, y, parent, keyboard) {
    const el = build(items), m = { el, items, parent, gone: false };
    document.body.appendChild(el); el.style.visibility = 'hidden'; place(m, x, y); el.style.visibility = '';
    stack.push(m);
    el.onmousemove = e => {                                                // el puntero también mueve el foco: el teclado sigue desde ahí
      const b = e.target.closest('[role=menuitem]'); if (!b || b.disabled) return;
      if (document.activeElement !== b) b.focus({ preventScroll: true });
      const it = items[+b.dataset.n]; clearTimeout(subT);
      if (it && it.sub) subT = setTimeout(() => openSub(m, b), 160); else subT = setTimeout(() => closeAfter(m), 220);
    };
    el.onclick = e => {
      const b = e.target.closest('[role=menuitem]'); if (!b || b.disabled) return;
      activate(m, b);
    };
    return m;
  }
  function closeAfter(m) { while (stack.length && stack[stack.length - 1] !== m) closeOne(stack.pop()); }
  function openSub(m, b) {
    const it = m.items[+b.dataset.n]; if (!it || !it.sub) return;
    closeAfter(m); const r = b.getBoundingClientRect();
    const sm = openMenu(it.sub, r.right - 4, r.top - 5, m); sm.el.classList.add('subm');
    return sm;
  }
  function activate(m, b) {
    const it = m.items[+b.dataset.n]; if (!it || it.off) return;
    if (it.sub) { const sm = openSub(m, b); if (sm) { const f = itemsOf(sm)[0]; f && f.focus({ preventScroll: true }); } return; }
    const run = it.run; closeMenus(true, true);
    if (run) setTimeout(run, 0);                                           // tras devolver el foco, para que cortar/pegar actúen sobre el campo
  }
  function mKey(e) {
    const m = stack[stack.length - 1]; if (!m) return;
    const its = itemsOf(m), cur = its.indexOf(document.activeElement), k = e.key;
    const stop = () => { e.preventDefault(); e.stopPropagation(); };
    if (k === 'Escape') { stop(); if (stack.length > 1) { const s = stack.pop(); closeOne(s); const par = m.parent; if (par) { const b = par.el.querySelector('[aria-haspopup]:focus, [aria-haspopup]'); b && b.focus(); } } else closeMenus(true); }
    else if (k === 'ArrowDown') { stop(); its[(cur + 1) % its.length] && its[(cur + 1) % its.length].focus(); }
    else if (k === 'ArrowUp') { stop(); const n = cur < 0 ? its.length - 1 : (cur - 1 + its.length) % its.length; its[n] && its[n].focus(); }
    else if (k === 'Home') { stop(); its[0] && its[0].focus(); }
    else if (k === 'End') { stop(); its[its.length - 1] && its[its.length - 1].focus(); }
    else if (k === 'ArrowRight') { const b = document.activeElement; if (b && b.hasAttribute && b.hasAttribute('aria-haspopup')) { stop(); activate(m, b); } }
    else if (k === 'ArrowLeft') { if (stack.length > 1) { stop(); const s = stack.pop(); closeOne(s); const par = stack[stack.length - 1]; const b = par && par.el.querySelector('[aria-haspopup]'); b && b.focus(); } }
    else if (k === 'Enter' || k === ' ') { const b = document.activeElement; if (b && b.closest && b.closest('.ctxm') === m.el && b.matches('[role^=menuitem]')) { stop(); activate(m, b); } else stop(); }
    else if (k === 'Tab') { stop(); closeMenus(true); }
    else if (k.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) {   // escritura rápida
      clearTimeout(typeT); typeBuf += k.toLowerCase(); typeT = setTimeout(() => { typeBuf = ''; }, 700);
      const hit = its.find(b => b.textContent.trim().toLowerCase().startsWith(typeBuf)); if (hit) { stop(); hit.focus(); }
    } else if (!e.metaKey && !e.ctrlKey) stop();
  }
  // abre un menú en (x, y). opts: { opener (se le devuelve el foco), onClose, kb (abierto con teclado: enfoca el primero) }
  function menu(items, x, y, opts) {
    opts = opts || {}; closeMenus(false, true);
    items = items.filter(Boolean);
    while (items.length && items[0].sep) items.shift(); while (items.length && items[items.length - 1].sep) items.pop();
    if (!items.length) return null;
    mOpener = opts.opener || document.activeElement; mOnClose = opts.onClose || null;
    const m = openMenu(items, x, y, null);
    m.el.classList.add('root'); if (opts.cls) m.el.classList.add(opts.cls);
    if (opts.label) m.el.setAttribute('aria-label', opts.label);
    document.addEventListener('mousedown', outside, true); document.addEventListener('keydown', mKey, true);
    addEventListener('blur', onBlur); addEventListener('resize', onBlur); document.addEventListener('wheel', onWheel, { capture: true, passive: true });
    const f = itemsOf(m)[0]; if (opts.kb && f) f.focus({ preventScroll: true }); else m.el.focus({ preventScroll: true });
    return m;
  }
  const menuOpen = () => stack.length > 0;
  // confirmación en línea (en lugar de confirm() del sistema): «Borrar · 2,0 GB» / Cancelar, anclada a un botón
  function confirmAt(anchor, o) {
    return new Promise(res => {
      const r = anchor.getBoundingClientRect(); let done = false; const fin = v => { if (!done) { done = true; res(v); } };
      menu([{ head: o.text }, { t: o.ok || 'Confirmar', i: o.icon || 'check', danger: !!o.danger, run: () => fin(true) }, { t: 'Cancelar', i: 'x', run: () => fin(false) }],
        r.left, r.bottom + 6, { opener: anchor, kb: true, onClose: () => setTimeout(() => fin(false), 40), cls: 'confirm' });
    });
  }

  // ---------- hojas modales (editor, permisos, visor): foco atrapado, Esc, velo y panel con muelle ----------
  // sheet({ title, html | node, actions:[{t, pri, danger, run(close)->false para no cerrar, id}], wide, cls, onClose, label })
  function sheet(o) {
    const ov = document.createElement('div'); ov.className = 'overlay center zsheet' + (o.cls ? ' ' + o.cls : '');
    const sid = 'sh-' + Math.random().toString(36).slice(2, 7);
    ov.innerHTML = '<div class="sheet2' + (o.wide ? ' wide' : '') + '" role="dialog" aria-modal="true" aria-labelledby="' + sid + '"><div class="sh-h"><h2 id="' + sid + '"></h2><div class="grow"></div><button class="ibtn sh-x" type="button" aria-label="Cerrar">' + ico('x') + '</button></div><div class="sh-b"></div><div class="sh-f"></div></div>';
    ov.querySelector('h2').textContent = o.title || '';
    const body = ov.querySelector('.sh-b'), foot = ov.querySelector('.sh-f');
    if (o.node) body.appendChild(o.node); else body.innerHTML = o.html || '';
    const prev = document.activeElement; let closed = false;
    const close = () => {
      if (closed) return; closed = true; document.removeEventListener('keydown', key, true);
      ov.classList.add('closing'); setTimeout(() => { ov.remove(); }, level() === 'none' ? 0 : 130);
      if (prev && document.contains(prev) && !prev.disabled) { try { prev.focus({ preventScroll: true }); } catch {} }
      if (o.onClose) o.onClose();
    };
    (o.actions || []).forEach(a => {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'btn' + (a.pri ? ' pri' : '') + (a.danger ? ' danger-b' : '') + (a.ghost ? ' ghost' : ''); b.textContent = a.t; if (a.id) b.id = a.id;
      if (a.left) b.style.marginRight = 'auto';
      b.onclick = async () => { const r = a.run ? await a.run(close, b) : undefined; if (r !== false && !a.keep) close(); };
      foot.appendChild(b);
    });
    if (!(o.actions || []).length) foot.hidden = true;
    ov.querySelector('.sh-x').onclick = close;
    ov.addEventListener('mousedown', e => { if (e.target === ov) close(); });
    const key = e => {
      if (!ov.isConnected) return;
      if (e.key === 'Escape' && !menuOpen()) { e.preventDefault(); e.stopPropagation(); close(); }
      else if (e.key === 'Tab') {
        const f = [...ov.querySelectorAll('button:not([disabled]),input:not([disabled]),select,textarea,[tabindex="0"]')].filter(x => x.offsetParent !== null);
        if (!f.length) return; const i = f.indexOf(document.activeElement);
        if (e.shiftKey && (i <= 0)) { e.preventDefault(); f[f.length - 1].focus(); } else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); }
      }
    };
    document.addEventListener('keydown', key, true);
    document.body.appendChild(ov);
    const first = o.focus ? ov.querySelector(o.focus) : (ov.querySelector('.sh-b input,.sh-b textarea') || foot.querySelector('.pri') || ov.querySelector('.sh-x'));
    if (first) first.focus({ preventScroll: true });
    return { el: ov, body, foot, close };
  }
  // oculta un overlay con salida animada (paleta, vistas previas)
  function hideAnim(el, then) {
    if (el.hidden) return;
    if (level() === 'none') { el.hidden = true; then && then(); return; }
    el.classList.add('closing'); setTimeout(() => { if (!el.classList.contains('closing')) return; el.hidden = true; el.classList.remove('closing'); then && then(); }, 120);
  }
  const pulse = (el, cls) => { if (!el) return; cls = cls || 'pulse'; el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls); setTimeout(() => el.classList.remove(cls), 700); };
  // anuncio para lectores de pantalla (aria-live aparte, sin reescribir el chat)
  function say(text) { const l = q('#sr-live'); if (!l) return; l.textContent = ''; setTimeout(() => { l.textContent = text; }, 30); }
  // hora relativa corta para listas
  const IC_BASE = ico;
  return { toast, dismiss: t => t && dismiss(t), dismissAll: () => toasts.slice().forEach(t => dismiss(t, true)), menu, closeMenus, menuOpen, confirmAt, sheet, hideAnim, pulse, say, level, esc: escH, ico: IC_BASE, trackComposer, IS_MAC };
})();
window.ZUI = ZUI;
