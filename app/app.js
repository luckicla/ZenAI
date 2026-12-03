'use strict';
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
if (!window.api) {
  document.addEventListener('DOMContentLoaded', () => { document.body.insertAdjacentHTML('afterbegin', '<div style="position:fixed;inset:auto 16px 16px;z-index:9999;padding:14px 16px;border-radius:12px;background:#3b0d12;color:#ffd7db;font:14px system-ui">ZenAI no pudo conectar la interfaz con el motor (preload). Mira ~/.zenai/zenai.log o pulsa ⌥⌘I.</div>'); });
  throw new Error('window.api no existe: el preload no se cargó');
}
window.addEventListener('error', e => console.error('Error: ' + e.message + ' @ ' + e.filename + ':' + e.lineno));
window.addEventListener('unhandledrejection', e => console.error('Promesa rechazada: ' + (e.reason && e.reason.stack || e.reason)));
const ZAPI = window.api, call = ZAPI.call;
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const uid = () => Math.random().toString(36).slice(2, 10);
const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const ic = (n, c) => '<svg class="i' + (c ? ' ' + c : '') + '" aria-hidden="true"><use href="#i-' + n + '"/></svg>';
const SUGG = [
  ['llama3.2:3b', '2 GB · inicial, rápido'], ['qwen2.5:3b', '1.9 GB · ligero, bueno en español'], ['qwen2.5:7b', '4.7 GB · más listo'],
  ['llama3.1:8b', '4.9 GB · general'], ['qwen2.5-coder:7b', '4.7 GB · programación'],
  ['dolphin-mistral:7b', '4.1 GB · sin censura'], ['dolphin-llama3:8b', '4.7 GB · sin censura'],
];
const IDEAS = [
  ['Explicar', 'Explícame cómo funciona una red neuronal, paso a paso y sin jerga.'],
  ['Escribir', 'Redacta un correo amable y breve para avisar a un cliente de que su pedido se retrasa.'],
  ['Programar', 'Escribe una función en Python que lea un CSV y calcule la media de cada columna.'],
  ['Ideas', 'Dame 5 ideas originales para un fin de semana en casa sin pantallas.'],
];
let recetaTimer = null;                       // refresco del progreso de la receta (pestaña Entrenar)
const LOGOS = [['loto', 'Loto'], ['loto-pixel', 'Loto pixel'], ['enso', 'Ensō'], ['cairn', 'Cairn'], ['z-red', 'Z red'], ['recorte', 'Recorte']];
const COLAB = 'https://github.com/luckicla/ZenAI/tree/main/training';
const IS_MAC = ZAPI.platform === 'darwin';
const sc = k => (IS_MAC ? '⌘' : 'Ctrl ') + k;
let CFG = {}, UI = {}, chats = [], cur = null, models = [], engine = { state: 'starting' }, streaming = null, eco = true, view = 'chat', edit = null, PLAN = null, CAT = null;
let CITE = false;                                 // en respuestas con fuentes, [1] se pinta como botón
const handlers = new Map();
const NOTHINK = new Set();                        // modelos que rechazan `think`: se recuerda por modelo (UI.noThink)
let PULLS = [];                                   // descargas en curso; el estado real vive en el proceso principal

document.documentElement.dataset.os = IS_MAC ? 'mac' : ZAPI.platform === 'win32' ? 'win' : ZAPI.platform === 'linux' ? 'linux' : 'other';
if (!IS_MAC && ZAPI.platform !== 'win32') document.documentElement.classList.add('solid');
$$('[data-kbd]').forEach(e => { e.textContent = sc(e.dataset.kbd); });

// ---------- utilidades ----------
const logoId = () => (LOGOS.some(l => l[0] === (UI || {}).logo) ? UI.logo : 'loto');
const logoSrc = id => 'assets/logos/' + (id || logoId()) + '.svg';
function applyLogo() { $$('[data-logo]').forEach(i => { delete i.dataset.fb; i.src = logoSrc(); }); }
// si falta el SVG del logo elegido, se usa el logo base
document.addEventListener('error', e => { const i = e.target; if (i && i.tagName === 'IMG' && !i.dataset.fb) { i.dataset.fb = '1'; i.src = 'assets/logo.svg'; } }, true);
function setLogo(id) { if (!LOGOS.some(l => l[0] === id)) return; saveUI({ logo: id }); call('icon:set', id); applyLogo(); }
function setStyle(st) {
  saveUI(st === 'pixel' ? { style: 'pixel', corners: 'pixel', pixel: true, logo: 'loto-pixel' } : st === 'cyber' ? { style: 'cyber', corners: 'round', pixel: false, logo: 'loto-pixel' } : { style: 'normal', corners: 'round', pixel: false, logo: 'loto' });
  call('icon:set', logoId()); applyLogo();
}
const toast = (t, o) => ZUI.toast(t, o);            // avisos apilados abajo a la derecha (ui.js)
const bw = (i, pct) => i.style.setProperty('--p', String(Math.max(0, Math.min(100, +pct || 0)) / 100));
const mdl = n => String(n || '').replace(/:latest$/, '');
function startStream(path, body, cb) {
  const id = uid();
  const zc = body && body.zclaude, zo = body && body.zoc;   // chat con Claude Code u OpenCode: mismo formato de eventos, otro motor
  handlers.set(id, d => {
    if (zc) for (const it of d.items) if (it.claude_session) { zc.chat.claudeSession = it.claude_session; if (chats.includes(zc.chat)) persist(); }
    if (zo) for (const it of d.items) if (it.oc_session) { zo.chat.ocSession = it.oc_session; if (chats.includes(zo.chat)) persist(); }
    cb(d); if (d.done) handlers.delete(id);
  });
  const p = zc ? call('claude:stream', id, { messages: body.messages, sesion: zc.chat.claudeSession || '', carpetas: !!zc.chat.fs })
    : zo ? call('opencode:stream', id, { messages: body.messages, sesion: zo.chat.ocSession || '', carpetas: !!zo.chat.fs, carpeta: zo.chat.ocCarpeta || '' })
    : call('stream', id, path, body);
  return p.then(() => id, e => { handlers.delete(id); cb({ items: [], done: true, error: e.message }); return null; });
}
ZAPI.on('stream', d => { const h = handlers.get(d.id); if (h) h(d); });
const fmtGB = b => (b / 1e9).toFixed(b > 1e10 ? 0 : 1) + ' GB';
async function saveUI(patch) {
  UI = { ...UI, ...patch }; call('ui:set', UI);
  window.ZTheme.apply(UI, eco);
}
async function saveCfg(patch) { CFG = (await call('cfg:set', patch)) || { ...CFG, ...patch }; eco = !!CFG.ahorro; window.ZTheme.apply(UI, eco); return CFG; }
// num_ctx sale del plan de memoria (RAM del equipo y modelo); en Ahorro el tope es 8192 y 2 hilos
// num_ctx REAL de un chat = min(plan, tope del chat): el mismo en chat, resumen y precarga. num_thread/num_batch/keep_alive los fija main.js (tuneChat) para todos: si difirieran, Ollama recargaría el modelo.
const numOf = chat => Math.min((PLAN && PLAN.num_ctx) || (eco ? 2048 : 4096), (chat && chat.ctxCap) || 1e9);
const opts = num => ({ num_ctx: num || numOf(cur), temperature: +CFG.temp });
const keepAlive = () => (eco ? '10m' : '2h');      // recargar el modelo en cada mensaje es lo que hacía parecer colgada la app
const ctxLabel = n => (n >= 1024 ? Math.round(n / 1024) + 'k' : String(n));
let planTok = 0;
async function refreshPlan() {
  const tok = ++planTok, m = $('#model').value; let p = null;
  if (m) { try { p = await call('mem:plan', m); } catch {} }
  if (tok === planTok) { PLAN = p; syncCtxChip(); const o = $('#s-mem-o'); if (o) o.innerHTML = memNote(); }
  return p;
}
// ---------- precarga del modelo ----------
// Si el modelo no está cargado (/api/ps) se carga en segundo plano con las MISMAS options que el chat (main.js: model:warm), para que la primera respuesta no espere.
// Al abrir con el motor listo, al cambiar de modelo y al empezar a escribir (300 ms). Indicador discreto en el chip del modelo: «cargando… 12 s» / «listo».
const warmSt = { model: '', state: '', until: 0, t0: 0, last: 0, busy: false, tick: 0, timer: 0 };
function paintWarm() {
  const el = $('#warm-ind'); if (!el) return;
  const on = warmSt.state === 'cargando' || (warmSt.state === 'listo' && Date.now() < warmSt.until);
  el.hidden = !on; el.dataset.s = on ? warmSt.state : '';
  el.textContent = !on ? '' : warmSt.state === 'cargando' ? 'cargando… ' + Math.max(1, Math.round((Date.now() - warmSt.t0) / 1000)) + ' s' : 'listo';
}
function setWarm(state, until) {
  warmSt.state = state; warmSt.until = until || 0; clearInterval(warmSt.tick);
  clearTimeout(warmSt.exp); if (until) warmSt.exp = setTimeout(paintWarm, Math.min(Math.max(0, until - Date.now()) + 50, 2147483000));   // al caducar keep_alive, el «listo» se apaga solo
  if (state === 'cargando') warmSt.tick = setInterval(paintWarm, 1000);
  paintWarm();
}
async function warmCheck(force) {
  const m = $('#model').value, now = Date.now();
  if (!m || (engine.state !== 'ready' && engine.state !== 'remote') || compacting) return;
  if (m !== warmSt.model) { warmSt.model = m; setWarm(''); bg.descartar(); force = true; }
  if (warmSt.busy || streaming) return;
  if (!force && (now - warmSt.last < 3000 || (warmSt.state === 'listo' && now < warmSt.until - 30000))) return;   // ya cargado y con tiempo: no hace falta ni preguntar
  warmSt.last = now; warmSt.busy = true;
  const cap = (cur && cur.ctxCap) || 0;
  try {
    const st = await call('model:status', m, cap);
    if (m !== $('#model').value) return;
    if (st.cargado) { setWarm('listo', (Date.parse(st.expira) || now + 240000)); return; }
    warmSt.t0 = st.cargando ? now - st.desde : now; setWarm('cargando');
    const r = await call('model:warm', m, cap);
    if (m !== $('#model').value) return;
    setWarm(r && r.ok ? 'listo' : '', Date.now() + (eco ? 240000 : 540000));
  } catch { setWarm(''); } finally { warmSt.busy = false; }
}
function warmSched(ms, force) { clearTimeout(warmSt.timer); warmSt.timer = setTimeout(() => warmCheck(force), ms); }
// ---------- medidor de contexto ----------
// Cifras exactas: prompt_eval_count + eval_count del último trozo de Ollama, guardadas en el chat. Antes de la primera respuesta, caracteres / 3,5 (≈).
const fmtN = n => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
const ctxLimit = chat => (PLAN && PLAN.num_ctx) || (chat && chat.ctx && chat.ctx.num) || 0;
function ctxParts(chat) {                         // estimaciones por partes (caracteres / 3,5)
  const hist = chat ? chat.msgs.slice(chat.sumUpTo || 0) : [];
  const sys = estTok(sysChars(chat) + (chat && chat.summary ? chat.summary.length + 20 : 0));
  let h = 0, adj = 0, last = null;
  for (const m of hist) { h += estTok((m.content || '').length); if (m.adj && m.adj.length) last = m.adj; }
  if (last) adj = last.reduce((n, a) => n + (a.chars ? estTok(a.chars) : 600 * Math.max(1, a.frames ? a.frames.length || 1 : 1)), 0);
  return { sys, hist: h, adj };
}
function ctxState(chat) {
  const lim = ctxLimit(chat); if (!lim) return null;
  const lv = LIVE && streaming && LIVE.chat === chat ? LIVE : null;                 // generando: previsión en vivo (prompt estimado + ~1 token por trozo)
  const c = chat && chat.ctx, exact = !lv && !!c, parts = ctxParts(chat);
  const used = lv ? lv.p + lv.e : exact ? c.p + c.e : parts.sys + parts.hist + parts.adj, pct = used / lim * 100;
  return { lim, used, exact, live: lv, pct, pend: PEND, pendPct: PEND / lim * 100, lvl: pct >= 90 ? 'red' : pct >= 75 ? 'amber' : '', parts, c };
}
// Tiempo real: LIVE (generación, ≤ 1 actualización cada 150 ms) y PEND (≈ tokens del mensaje que se está escribiendo, con debounce de 150 ms)
let LIVE = null, PEND = 0, ctxT = 0, pendT = 0;
function ctxLive() {
  if (ctxT) return;
  ctxT = setTimeout(() => {
    ctxT = 0; if (!LIVE) return;
    if (LIVE.t0 && LIVE.e > 2) { LIVE.tps = LIVE.e / Math.max(.05, (Date.now() - LIVE.t0) / 1000); if (LIVE.chat === cur) $('#tps').textContent = LIVE.tps.toFixed(1) + ' tok/s'; }
    syncCtxChip();
  }, 150);
}
function ctxPendSched() {
  clearTimeout(pendT);
  pendT = setTimeout(() => {
    const inp = $('#inp'); if (!inp) return;
    PEND = (inp.value ? estTok(inp.value.length) : 0) + (typeof ATT !== 'undefined' && ATT.est ? ATT.est() : 0);
    syncCtxChip();
  }, 150);
}
const ctxPctOf = c => (c && c.ctx ? (c.ctx.p + c.ctx.e) / (c.ctx.num || ctxLimit(c) || 1) * 100 : 0);
function syncCtxChip() {
  const c = $('#ctx-chip'); if (!c) return;
  const st = ctxState(cur); c.hidden = !st || !$('#model').value; if (c.hidden) { ctxPopClose(); return; }
  c.dataset.lvl = st.lvl;
  c.querySelector('span').textContent = (st.exact ? '' : '≈ ') + fmtN(st.used) + ' / ' + fmtN(st.lim) + ' · ' + Math.round(st.pct) + ' %';
  const rg = c.querySelector('svg'); rg.style.setProperty('--v', String(Math.min(100, st.pct)));
  let pr = rg.querySelector('.p');                // parte «pendiente»: lo que ocuparía el mensaje que se está escribiendo
  if (!pr) { pr = document.createElementNS('http://www.w3.org/2000/svg', 'circle'); pr.setAttribute('class', 'p'); pr.setAttribute('cx', '10'); pr.setAttribute('cy', '10'); pr.setAttribute('r', '7.5'); pr.setAttribute('pathLength', '100'); rg.insertBefore(pr, rg.querySelector('.v')); }
  pr.style.strokeDashoffset = String(100 - Math.min(100, st.pct + st.pendPct)); pr.style.opacity = st.pend ? '' : '0';
  if (st.pend) c.querySelector('span').textContent += ' · ≈ +' + fmtN(st.pend);
  c.setAttribute('aria-label', 'Contexto: ' + fmtN(st.used) + ' de ' + fmtN(st.lim) + ' tokens (' + Math.round(st.pct) + ' %)' + (st.pend ? ', mensaje pendiente ≈ ' + fmtN(st.pend) : ''));
  if (!$('#ctx-pop').hidden) ctxPopFill();
}
const ctxNote = st => st.lvl ? 'A partir de aquí el modelo empieza a olvidar o inventar; se resumirá solo.' : '';
function ctxPopFill() {
  const st = ctxState(cur), p = PLAN, pop = $('#ctx-pop'); if (!st) return;
  const row = (l, v) => '<div class="cr"><span>' + l + '</span><b>' + v + '</b></div>';
  const t = n => '≈ ' + fmtN(n);
  const res = st.live ? st.live.e : st.exact ? st.c.e : 0, hist = st.exact ? Math.max(0, st.c.p - st.parts.sys - st.parts.adj) : st.parts.hist;
  const kb = p && p.kvBytesToken ? Math.round(p.kvBytesToken / 1024) + ' KB' : null;
  const ram = !p ? '' : p.remoto ? 'Equipo remoto: no conozco su RAM, uso un contexto prudente.' : 'RAM del equipo: ' + p.ramTotal + ' GB' + (p.modeloGB ? ' · modelo: ' + p.modeloGB + ' GB' : '') + (kb ? ' · caché de ' + kb + '/token (' + p.kv + ')' : '') +
    (p.ramLibre != null ? ' · libre ahora: ' + p.ramLibre + ' GB' : '') + (p.ahorro && p.ctx_ram && p.ctx_ram > 8192 ? '. El modo Ahorro lo limita a 8k; sin él cabrían ' + ctxLabel(p.ctx_ram) + '.' : '');
  const LIM = { modelo: 'lo que admite el modelo', ram: 'tu RAM libre', tope: 'el tope de seguridad', ahorro: 'el modo Ahorro' }, limTxt = p && p.limite && LIM[p.limite] ? 'Ahora lo limita ' + LIM[p.limite] + '.' : '';
  const busy = !!streaming || compacting;
  pop.innerHTML = '<div class="ch2"><b>Contexto de este chat</b><span class="lvl">' + (st.live ? 'en vivo' : st.exact ? 'exacto' : 'estimado ≈') + '</span></div>' +
    '<div class="cbig ' + st.lvl + '"><b>' + (st.exact ? '' : '≈ ') + fmtN(st.used) + '</b><span> / ' + fmtN(st.lim) + ' tokens · ' + Math.round(st.pct) + ' %</span></div>' +
    '<div class="bar ' + st.lvl + '"><i style="--p:' + (Math.min(100, st.pct) / 100) + '"></i>' + (st.pend ? '<em style="left:' + Math.min(100, st.pct) + '%;width:' + Math.max(0, Math.min(100 - st.pct, st.pendPct)) + '%"></em>' : '') + '</div>' +
    (ctxNote(st) ? '<p class="cwarn ' + st.lvl + '">' + ctxNote(st) + '</p>' : '') +
    '<div class="ctab">' + row('Instrucciones y resumen', t(st.parts.sys)) + row('Historial', t(hist)) + (st.parts.adj ? row('Adjuntos', t(st.parts.adj)) : '') +
    (st.pend ? row('Mensaje pendiente', t(st.pend)) : '') + row(st.live ? 'Respuesta (en curso)' : 'Última respuesta', st.exact || st.live ? fmtN(res) : '—') + row('Límite', fmtN(st.lim)) + row('Velocidad', st.live ? (st.live.tps ? st.live.tps.toFixed(1) + ' tokens/s' : '—') : st.exact && st.c.tps ? st.c.tps + ' tokens/s' : '—') + '</div>' +
    (ram || limTxt ? '<p class="cram">' + esc((limTxt ? limTxt + ' ' : '') + ram) + '</p>' : '') +
    '<div class="cact"><button class="btn sm" id="cx-compact" type="button"' + (busy || !cur || cur.msgs.length < 3 ? ' disabled' : '') + '>Compactar ahora</button><button class="btn sm" id="cx-new" type="button"' + (busy || !cur || !cur.msgs.length ? ' disabled' : '') + '>Nuevo chat con resumen</button></div>';
}
function ctxPopOpen() {
  const c = $('#ctx-chip'), pop = $('#ctx-pop'); if (c.hidden) return;
  ctxPopFill(); pop.hidden = false; c.setAttribute('aria-expanded', 'true');
  const r = c.getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight;
  pop.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left)) + 'px'; pop.style.top = Math.max(8, r.top - h - 8) + 'px';
}
function ctxPopClose() { const pop = $('#ctx-pop'); if (pop.hidden) return; pop.hidden = true; $('#ctx-chip').setAttribute('aria-expanded', 'false'); }
$('#ctx-pop').onclick = e => {
  if (e.target.closest('#cx-compact')) compactNow();
  else if (e.target.closest('#cx-new')) newWithSummary();
};
document.addEventListener('mousedown', e => { if (!$('#ctx-pop').hidden && !e.target.closest('#ctx-pop,#ctx-chip')) ctxPopClose(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#ctx-pop').hidden) { ctxPopClose(); e.stopPropagation(); $('#ctx-chip').focus(); } }, true);
async function compactNow() {
  if (streaming || compacting || !cur) return;
  const model = $('#model').value; if (!model) return toast('Elige un modelo primero.');
  const chat = cur, s = { cancelled: false, id: null }; compacting = true; ctxPopFill();
  const tt = ZUI.toast('Resumiendo la conversación…', { key: 'cmpnow', ms: 180000, action: { label: 'Cancelar', run: () => { s.cancelled = true; if (s.id) call('abort', s.id); } } });
  s.progress = (i, n) => { if (tt && tt.el) tt.el.querySelector('.tt').textContent = 'Resumiendo la conversación (' + i + '/' + n + ')…'; };
  try { await compactIfNeeded(chat, model, s, null, { force: true, all: true }); } catch {}
  compacting = false; ZUI.dismiss(tt);
  if (s.cancelled) toast('Resumen cancelado', { ms: 2000 });
  else if (s.compacted) { toast('Conversación compactada'); persist(); } else toast(s.failed ? 'No se pudo resumir ahora. Inténtalo de nuevo.' : 'Todavía es corta: no hay nada que compactar.', 4000);
  syncCtxChip(); renderList(); if (!$('#ctx-pop').hidden) ctxPopFill();
}
async function newWithSummary() {
  if (streaming || compacting || !cur || !cur.msgs.length) return;
  const model = $('#model').value; if (!model) return toast('Elige un modelo primero.');
  const src = cur, tmp = { msgs: src.msgs, summary: src.summary || '', sumUpTo: src.sumUpTo || 0 }, s = { cancelled: false, id: null };
  compacting = true; ctxPopFill();
  const tt = ZUI.toast('Resumiendo para el chat nuevo…', { key: 'cmpnew', ms: 180000, action: { label: 'Cancelar', run: () => { s.cancelled = true; if (s.id) call('abort', s.id); } } });
  s.progress = (i, n) => { if (tt && tt.el) tt.el.querySelector('.tt').textContent = 'Resumiendo para el chat nuevo (' + i + '/' + n + ')…'; };
  try { await compactIfNeeded(tmp, model, s, null, { force: true, all: true, keep: 0 }); } catch {}
  compacting = false; ZUI.dismiss(tt);
  if (s.cancelled) { toast('Resumen cancelado', { ms: 2000 }); ctxPopFill(); return; }
  if (!tmp.summary) { toast('No se pudo resumir ahora. Inténtalo de nuevo.', 4000); ctxPopFill(); return; }
  ctxPopClose(); cancelEdit(); newChat(); cur.summary = tmp.summary; cur.sumUpTo = 0;
  renderList(); renderChat(true); tab('chat'); $('#inp').focus(); persist(); toast('Chat nuevo con el resumen de «' + src.title + '»', 4000);
}

const pct = el => ((el.value - el.min) / (el.max - el.min) * 100) + '%';
const syncRanges = root => (root || document).querySelectorAll('input[type=range]').forEach(r => r.style.setProperty('--p', pct(r)));
document.addEventListener('input', e => { if (e.target.type === 'range') e.target.style.setProperty('--p', pct(e.target)); });

// ---------- markdown básico + resaltado ligero ----------
const KW = new Set(('def class return if elif else for while in not and or is import from as with try except finally raise lambda yield pass break continue None True False ' +
  'const let var function async await new this typeof export default switch case do throw catch null undefined true false static public private void int string bool float struct enum ' +
  'echo fi then done sudo cd git npm pip brew select where insert into update delete create table package use fn pub mut impl match').split(' '));
function hl(code, lang) {
  const l = (lang || '').toLowerCase();
  const hashy = /^(sh|bash|zsh|shell|console|python|py|yaml|yml|toml|ruby|rb|r|conf|ini|dockerfile|makefile)$/.test(l);
  const cm = l === 'css' ? String.raw`\/\*[\s\S]*?\*\/` : l === 'sql' ? String.raw`--[^\n]*` : hashy ? String.raw`#[^\n]*` : String.raw`^[ \t]*#[^\n]*|\/\/[^\n]*|\/\*[\s\S]*?\*\/`;
  const re = new RegExp(String.raw`(${cm})|("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|(\b\d+(?:\.\d+)?\b)|(\b[A-Za-z_]\w*\b)`, 'gm');
  let out = '', last = 0, m;
  while ((m = re.exec(code))) {
    if (m[0] === '') { re.lastIndex++; continue; }
    out += esc(code.slice(last, m.index)); last = m.index + m[0].length;
    const cls = m[1] != null ? 'c' : m[2] != null ? 's' : m[3] != null ? 'n' : KW.has(m[4]) ? 'k' : '';
    out += cls ? '<span class="tk-' + cls + '">' + esc(m[0]) + '</span>' : esc(m[0]);
  }
  return out + esc(code.slice(last));
}
function inline(s) {
  let h = esc(s).replace(/`([^`\n]+)`/g, '<code>$1</code>').replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>').replace(/(^|[\s(])\*([^*\n]+)\*/g, '$1<i>$2</i>');
  if (CITE) h = h.replace(/\[(\d{1,2})\](?!\()/g, '<button class="cite" type="button" data-n="$1" aria-label="Fuente $1">$1</button>');
  return h;
}
function block(t) {
  let out = '', list = null;
  const close = () => { if (list) { out += '</' + list + '>'; list = null; } };
  for (const ln of t.split('\n')) {
    let m;
    if ((m = ln.match(/^#{1,4}\s+(.*)/))) { close(); out += '<h4>' + inline(m[1]) + '</h4>'; }
    else if ((m = ln.match(/^\s*[-*]\s+(.*)/))) { if (list !== 'ul') { close(); out += '<ul>'; list = 'ul'; } out += '<li>' + inline(m[1]) + '</li>'; }
    else if ((m = ln.match(/^\s*\d+[.)]\s+(.*)/))) { if (list !== 'ol') { close(); out += '<ol>'; list = 'ol'; } out += '<li>' + inline(m[1]) + '</li>'; }
    else if (!ln.trim()) close();
    else { close(); out += '<p>' + inline(ln) + '</p>'; }
  }
  close(); return out;
}
function md(src, fast, cite) {                   // fast: sin resaltar el código (durante el streaming); cite: [1] se pinta como botón de fuente
  CITE = !!cite;
  return src.split('```').map((p, i) => {
    if (i % 2 === 0) return block(p);
    const nl = p.indexOf('\n'), lang = nl >= 0 ? p.slice(0, nl).trim() : '', code = nl >= 0 ? p.slice(nl + 1).replace(/\n$/, '') : '';
    return '<div class="code"><div class="ch"><span>' + (esc(lang) || 'código') + '</span><button class="cp" type="button">' + ic('copy') + 'Copiar</button></div><pre><code>' + (fast ? esc(code) : hl(code, lang)) + '</code></pre></div>';
  }).join('');
}

// ---------- vistas y barra lateral ----------
const TITLES = { models: 'Modelos', train: 'Entrenar', settings: 'Ajustes' };
function setTitle() {
  const t = view === 'chat' ? (cur && cur.msgs.length ? cur.title : 'Nuevo chat') : '';
  $('#ttl').textContent = t; $('#ttl').title = t;
}
function tab(t) {
  view = t;
  $$('.page').forEach(p => p.classList.toggle('on', p.id === 'p-' + t));
  $$('.nav').forEach(n => { const on = n.dataset.tab === t; n.classList.toggle('on', on); on ? n.setAttribute('aria-current', 'page') : n.removeAttribute('aria-current'); });
  setTitle();
  if (t === 'models') { refreshModels(); loadCatalog(); }
  if (t === 'settings') renderSettings();
  if (t === 'train') recetaRefrescar(); else clearTimeout(recetaTimer);
  if (t === 'skills' || t === 'plugins') window.ZSK && ZSK.show(t);
  document.dispatchEvent(new Event('zview'));
  syncBusy();
}
$('#nav').onclick = e => { const b = e.target.closest('.nav'); if (b) tab(b.dataset.tab); };
document.addEventListener('click', e => {
  const g = e.target.closest('[data-go]'); if (g) { tab(g.dataset.go); if (g.dataset.go === 'chat') $('#inp').focus(); }
});
function setSidebar(open, save = true) {
  $('#app').classList.toggle('nosb', !open); $('#side').inert = !open;
  $('#sb-hide').setAttribute('aria-expanded', open); $('#sb-show').setAttribute('aria-expanded', open);
  if (save) saveUI({ sb: open });
}
const sbOpen = () => !$('#app').classList.contains('nosb');
// ventana estrecha: la barra lateral se pliega sola (sin guardar la preferencia) y vuelve al ensanchar
{ let narrow = null; const mq = matchMedia('(max-width:860px)'), f = () => { if (narrow === mq.matches) return; const was = narrow; narrow = mq.matches; if (was === null && !narrow) return; setSidebar(!narrow && UI.sb !== false, false); }; mq.addEventListener('change', f); window.__narrowInit = f; }
const toggleSidebar = () => setSidebar(!sbOpen());
$('#sb-hide').onclick = () => { setSidebar(false); $('#sb-show').focus(); };
$('#sb-show').onclick = () => { setSidebar(true); $('#sb-hide').focus(); };

// ---------- motor ----------
function showEngine(e) {
  engine = e;
  const el = $('#engine'), map = { ready: ['ok', 'Ollama en marcha'], remote: ['ok', 'Ollama en otro equipo'], starting: ['wait', 'Arrancando Ollama…'], missing: ['bad', 'Falta Ollama'], error: ['bad', e.msg || 'Ollama no responde'] };
  const [c, t] = map[e.state] || ['wait', '…'];
  el.className = 'engine ' + c; el.querySelector('span').textContent = t;
  const was = !$('#welcome').hidden;
  $('#welcome').hidden = e.state !== 'missing' || !UI.onboarded;
  if (!was && !$('#welcome').hidden) $('#inst-go').focus();
  if (e.state === 'ready' || e.state === 'remote') { refreshModels(); if (!CAT) loadCatalog(); }
}
ZAPI.on('engine', showEngine);
$('#inst-go').onclick = async () => {
  $('#inst-go').disabled = true; $('#inst-bar').hidden = false;
  $('#inst-msg').textContent = '';
  let r;
  try { r = await call('install:ollama'); } catch (er) { r = { manual: true, msg: 'Error: ' + er.message }; }
  $('#inst-go').disabled = false;
  if (r.manual) $('#inst-msg').textContent = r.msg || 'Se abrió ollama.com/download. Instálalo y pulsa «reintentar».';
};
$('#inst-retry').onclick = () => call('engine:start');
ZAPI.on('install', d => {
  const b = $('#inst-bar'), i = b.querySelector('i'), s = b.querySelector('small');
  if (d.phase === 'start') { bw(i, 3); s.textContent = 'Conectando con ollama.com…'; }
  else if (d.phase === 'retry') { s.textContent = 'Probando otra descarga… (' + d.msg + ')'; }
  else if (d.phase === 'download') { const p = d.total ? d.got / d.total * 100 : Math.min(90, 5 + d.got / 2e7); bw(i, p); s.textContent = 'Descargando… ' + fmtGB(d.got) + (d.total ? ' de ' + fmtGB(d.total) : ''); }
  else if (d.phase === 'unzip') { bw(i, 100); s.textContent = 'Instalando…'; }
  else if (d.phase === 'done') s.textContent = 'Instalado en ' + d.dest;
  else if (d.phase === 'error') $('#inst-msg').textContent = 'Error: ' + d.msg;
});

// ---------- modelos ----------
async function refreshModels() {
  try { models = ((await call('ollama', '/api/tags')).models || []).sort((a, b) => a.name.localeCompare(b.name)); } catch { models = []; }
  renderModels(); fillSelects(); softChat();
}
function fillSelects() {
  const opt = models.map(m => '<option>' + esc(m.name) + '</option>').join('') || '<option value="">(sin modelos)</option>';
  for (const id of ['#model', '#t-base', '#l-base']) {
    const sel = $(id), prev = sel.value; sel.innerHTML = opt;
    const want = id === '#model' ? CFG.modelo : (prev || CFG.modelo);
    if (models.some(m => m.name === want)) sel.value = want;
  }
  syncModelChip();
}
function syncModelChip() {
  const m = $('#model').value, c = m && catOf(m);
  $('#model-name').textContent = m ? mdl(m) : 'Sin modelo'; refreshPlan(); ATT.sync(); warmSched(150);
  document.documentElement.dataset.unc = c && c.sin_censura ? '1' : '0';   // «Sin filtros» del estilo Ciberseguridad solo si el modelo es sin_censura en el catálogo
  syncCaps();
}
function useModel(name) {
  const sel = $('#model'); if (![...sel.options].some(o => o.value === name)) return;
  sel.value = name; saveCfg({ modelo: name }); syncModelChip(); renderModels();
}
// ---------- catálogo de modelos ----------
const TIPOS = { seguridad: 'Seguridad', chat: 'Chat', codigo: 'Código', vision: 'Visión', razonamiento: 'Razonamiento', herramientas: 'Herramientas', embeddings: 'Embeddings' };
const catF = { q: '', tipo: '', unc: false }, catSel = {};
const FIT_T = { cabe: 'Cabe', justo: 'Justo', nocabe: 'No cabe' }, FIT_R = { cabe: 0, justo: 1, nocabe: 2 };
const ORIGEN = { vivo: 'al día', 'caché': 'copia guardada', copia: 'copia incluida', ninguno: 'lista básica' };
const pullOf = tag => PULLS.find(p => p.tag === tag);
const pullText = p => p.state === 'retry' ? p.info : p.total ? p.fase + ' · ' + Math.round(p.pct) + '% · ' + fmtGB(p.completed) + ' de ' + fmtGB(p.total) : p.fase + ' ' + p.tag + '…';
const initialModel = () => (CAT && CAT.modelo_inicial) || 'llama3.2:3b';
const fallbackCat = () => ({ origen: 'ninguno', modelos: SUGG.map(([tag, d]) => ({ id: tag, nombre: tag, tipos: ['chat'], sin_censura: /sin censura/.test(d), desc: d, variantes: [{ tag, params: '', ram_gb: 0 }] })) });
async function loadCatalog(force) {
  let c = null; try { c = await call('catalog:get', !!force); } catch {}
  CAT = c && c.modelos && c.modelos.length ? c : { ...fallbackCat(), ram: c && c.ram, modelo_inicial: c && c.modelo_inicial };
  renderModels(); softChat();
}
const instName = tag => { const m = models.find(x => x.name === tag || x.name === tag + ':latest' || x.name.replace(/:latest$/, '') === tag); return m ? m.name : null; };
const catOf = name => CAT && CAT.modelos.find(m => m.variantes.some(v => v.tag === name || v.tag + ':latest' === name));
// ---------- hardware: ¿irá lento? (sin GPU y más de 4B → «Lento en tu equipo») ----------
const HW0 = (() => {
  let g = '';
  try { const c = document.createElement('canvas'), x = c.getContext('webgl'), e = x && x.getExtension('WEBGL_debug_renderer_info'); g = e ? String(x.getParameter(e.UNMASKED_RENDERER_WEBGL)) : ''; } catch {}
  return { cores: navigator.hardwareConcurrency || 4, gpuName: g };
})();
function hwInfo() {                               // el backend puede aportar núcleos y GPU (CAT.ram / PLAN); si no, se deduce aquí
  const r = (CAT && CAT.ram) || {}, p = PLAN || {}, soft = /swiftshader|llvmpipe|software|microsoft basic/i.test(HW0.gpuName), apple = /apple/i.test(HW0.gpuName);
  const cores = r.nucleos || r.cores || p.nucleos || p.cores || (HW0.cores >= 8 && !apple ? Math.round(HW0.cores / 2) : HW0.cores);
  let gpu = r.gpu != null ? r.gpu : p.gpu != null ? p.gpu : (/apple m|nvidia|geforce|rtx|radeon|amd|arc /i.test(HW0.gpuName) && !soft);
  if (typeof gpu === 'string') gpu = !/^(ninguna|no|none|false)$/i.test(gpu);
  return { cores, gpu: !!gpu };
}
const paramsB = v => { const m = /(\d+(?:[.,]\d+)?)\s*([bm])\b/i.exec(String((v && (v.params || v.tag)) || v || '').replace(/^.*:/, m => m)); return m ? (+m[1].replace(',', '.')) / (/m/i.test(m[2]) ? 1000 : 1) : 0; };
function slowInfo(v) {                            // → {tps} si va lento, o null
  const hw = hwInfo(); if (hw.gpu) return null;
  const b = paramsB(v) || paramsB(v && v.tag); if (!(b > 4)) return null;
  const gb = (v && (v.disco_gb || v.ram_gb)) || b * 0.62, tps = (6 + 3 * hw.cores) / gb * 0.8;
  return { tps: tps < 1.5 ? 1 : Math.round(tps) };
}
const slowTxt = sl => 'Lento en tu equipo (~' + sl.tps + ' tok/s)';
const slowTip = 'Sin tarjeta gráfica compatible, el modelo corre en la CPU: ' + 'las respuestas tardan bastante y el primer mensaje más aún.';
const variantOf = name => { const c = catOf(name); return c ? c.variantes.find(v => v.tag === name || v.tag + ':latest' === name) || { tag: name, params: '' } : { tag: name, params: '' }; };
const vsorted = m => m.variantes.slice().sort((a, b) => (a.ram_gb || a.disco_gb || 0) - (b.ram_gb || b.disco_gb || 0));
function ramUtil() { const r = CAT && CAT.ram; return r ? Math.max(r.total * 0.8, r.disp || 0) - 1.5 : 0; }   // GB útiles para un modelo
function fit(ramGb) {                             // Cabe / Justo / No cabe según la RAM del equipo
  if (!CAT || !CAT.ram || !(ramGb > 0)) return null;
  const u = ramUtil(); return ramGb <= u * 0.75 ? 'cabe' : ramGb <= u ? 'justo' : 'nocabe';
}
// con el equipo detectado: velocidad estimada (v.est, del proceso principal); si no, solo «cabe» por RAM
const NIVEL_FIT = { rapido: 'cabe', fluido: 'cabe', lento: 'justo', nocabe: 'nocabe' };
const fitV = v => (v && v.est ? NIVEL_FIT[v.est.nivel] : fit(v && v.ram_gb));
const tpsTxt = n => (n >= 10 ? Math.round(n) : String(n).replace('.', ','));
function velHtml(v) {
  const e = v && v.est; if (!e) return '';
  if (!e.cabe) return ' <span class="fit nocabe" title="No cabe entre la memoria de tu gráfica y tu RAM"><i class="fdot nocabe"></i>No cabe</span>';
  const t = { rapido: 'Rápido', fluido: 'Fluido', lento: 'Lento' }[e.nivel], tip = 'En tu equipo: ' + (e.gpu_pct >= 100 ? 'todo en la gráfica' : e.gpu_pct > 0 ? 'un ' + e.gpu_pct + ' % en la gráfica y el resto en la RAM' : 'en la CPU') + '. Unas ' + tpsTxt(e.tps) + ' palabras por segundo (estimación).';
  return ' <span class="fit vel ' + e.nivel + '" title="' + esc(tip) + '"><i class="fdot ' + NIVEL_FIT[e.nivel] + '"></i>' + t + ' · ~' + tpsTxt(e.tps) + ' tok/s</span>';
}
function selVar(m) {
  const vs = vsorted(m), v = vs.find(x => x.tag === catSel[m.id]); if (v) return v;
  const r = CAT && CAT.recomendados && CAT.recomendados.find(x => x.id === m.id), rv = r && vs.find(x => x.tag === r.tag); if (rv) return rv;
  const ok = vs.filter(x => (x.est ? x.est.cabe && x.est.tps >= 10 : fit(x.ram_gb) === 'cabe')); return ok.length ? ok[ok.length - 1] : vs[0];
}
function catSorted(list) {                        // «prioridad» (mayor primero) o, si no hay: sin censura y luego portátil; el ajuste lo desactiva
  const first = CFG.sinCensuraPrimero !== false, rec = m => (m.recomendado_portatil ? 1 : 0);
  const pri = m => (typeof m.prioridad === 'number' ? m.prioridad : (m.sin_censura ? 2 : 0) + rec(m));
  const fr = m => { const f = fitV(vsorted(m)[0]); return f ? FIT_R[f] : 1; };
  return list.slice().sort((a, b) => (first ? pri(b) - pri(a) : rec(b) - rec(a)) || fr(a) - fr(b) || a.nombre.localeCompare(b.nombre));
}
function catFiltered() {
  const toks = norm(catF.q).split(/\s+/).filter(Boolean);
  return catSorted(CAT.modelos.filter(m => (!catF.tipo || (m.tipos || []).includes(catF.tipo)) && (!catF.unc || m.sin_censura) &&
    toks.every(t => norm([m.nombre, m.id, m.autor, m.desc, (m.tipos || []).join(' '), m.sin_censura ? 'sin censura' : '', m.variantes.map(v => v.tag).join(' ')].join(' ')).includes(t))));
}
function catCard(m, rec) {
  const vs = vsorted(m), v = selVar(m), f = v.est ? null : fit(v.ram_gb), sl = v.est ? null : slowInfo(v), inst = instName(v.tag), active = inst && inst === ($('#model').value || CFG.modelo);
  const chips = vs.map(x => { const fx = fitV(x), on = x.tag === v.tag; return '<button class="vchip' + (on ? ' on' : '') + '" type="button" role="radio" aria-checked="' + on + '" data-mid="' + esc(m.id) + '" data-vt="' + esc(x.tag) + '" title="' + esc(x.tag + (x.est ? ' · ~' + tpsTxt(x.est.tps) + ' tok/s en tu equipo' : fx ? ' · ' + FIT_T[fx] : '')) + '">' + (fx ? '<i class="fdot ' + fx + '"></i>' : '') + esc(x.params || x.tag) + (instName(x.tag) ? ic('check', 'ok') : '') + '</button>'; }).join('');
  const info = [v.disco_gb ? v.disco_gb + ' GB en disco' : '', v.ram_gb ? '~' + v.ram_gb + ' GB de RAM' : '', v.ctx_max ? 'contexto hasta ' + ctxLabel(v.ctx_max) : ''].filter(Boolean).join(' · ');
  const mine = pullOf(v.tag);
  const act = inst ? '<span class="tag mutd">Instalado</span>' + (active ? '<span class="tag">En uso</span>' : '<button class="btn sm" data-use="' + esc(inst) + '" type="button">Usar</button>')
    : mine ? '<button class="btn sm" data-cstop="' + esc(v.tag) + '" type="button">Parar</button>'
    : '<button class="btn sm pri" data-cpull="' + esc(v.tag) + '" data-mid="' + esc(m.id) + '" type="button">' + ic('download') + 'Bajar</button>';
  const meta = [m.autor, m.espanol ? 'español ' + m.espanol : '', m.licencia].filter(Boolean).map(esc).join(' · ');
  return '<div class="mrow' + (rec ? ' rec' : '') + '" data-mid="' + esc(m.id) + '"><div class="mtop"><b>' + esc(m.nombre) + '</b>' + (m.sin_censura ? '<span class="tag unc">' + ic('alert') + 'Sin censura</span>' : '') +
    (m.recomendado_portatil ? '<span class="tag">Para portátil</span>' : '') + (m.tipos || []).map(t => '<span class="tag mutd">' + esc(TIPOS[t] || t) + '</span>').join('') + '</div>' +
    (m.desc ? '<p class="mdesc">' + esc(m.desc) + '</p>' : '') + (meta ? '<p class="mmeta">' + meta + '</p>' : '') +
    (m.sin_censura && m.nota_censura ? '<p class="mnote">' + esc(m.nota_censura) + '</p>' : '') +
    '<div class="vrow" role="radiogroup" aria-label="Variantes de ' + esc(m.nombre) + '">' + chips + '</div>' +
    '<div class="mact"><div class="minfo">' + esc(info) + (f ? ' <span class="fit ' + f + '" title="' + esc('Tu equipo: ' + CAT.ram.total + ' GB de RAM, unos ' + ramUtil().toFixed(1) + ' GB útiles para el modelo') + '"><i class="fdot ' + f + '"></i>' + FIT_T[f] + '</span>' : '') + (sl ? ' <span class="fit lento" title="' + esc(slowTip) + '">' + ic('alert') + slowTxt(sl) + '</span>' : '') + velHtml(v) + '</div><div class="sc">' + act + '</div></div>' +
    (mine ? '<div class="cprog" data-tag="' + esc(v.tag) + '"><div class="bar"><i style="--p:' + (mine.pct / 100) + '"></i></div><small>' + esc(pullText(mine)) + '</small></div>' : '') + '</div>';
}
function renderCatalog() {
  if (!CAT) { $('#cat-list').innerHTML = [0, 1, 2].map(() => '<div class="skrow" aria-hidden="true"><div class="skel"></div><div class="skel"></div><div class="skel"></div></div>').join('') + '<span class="sr">Cargando catálogo…</span>'; return; }
  const tipos = Object.keys(TIPOS).filter(t => CAT.modelos.some(m => (m.tipos || []).includes(t)));
  $('#cat-fil').innerHTML = [['', 'Todos']].concat(tipos.map(t => [t, TIPOS[t]])).map(([t, l]) => '<button class="chip" type="button" data-tipo="' + t + '" aria-pressed="' + (catF.tipo === t) + '"><span>' + l + '</span></button>').join('') +
    (CAT.modelos.some(m => m.sin_censura) ? '<button class="chip unc" id="cat-unc" type="button" aria-pressed="' + catF.unc + '">' + ic('alert') + '<span>Sin censura</span></button>' : '');
  $('#cat-meta').textContent = 'Catálogo' + (CAT.actualizado ? ' del ' + CAT.actualizado : '') + ' (' + (ORIGEN[CAT.origen] || CAT.origen) + ')';
  const eq = $('#cat-hw'); if (eq) { eq.hidden = !CAT.hwTexto; eq.innerHTML = CAT.hwTexto ? '<b>Tu equipo</b><span>' + esc(CAT.hwTexto) + '</span>' + (CAT.hwConsejos || []).map(c => '<small>' + ic('info') + esc(c) + '</small>').join('') : ''; }
  const l = catFiltered(), plain = !catF.q && !catF.tipo && !catF.unc;
  const recs = !plain ? [] : CAT.recomendados && CAT.recomendados.length ? CAT.recomendados.map(r => l.find(m => m.id === r.id)).filter(Boolean)
    : CAT.ram ? l.filter(m => m.recomendado_portatil && vsorted(m).some(v => fit(v.ram_gb) === 'cabe' && !slowInfo(v))).slice(0, 3) : [];
  $('#cat-list').innerHTML = l.length ? (recs.length ? '<div class="rechead">' + ic('sparkle') + 'Recomendado para tu equipo</div>' + recs.map(m => catCard(m, true)).join('') + '<div class="rechead mut">Más modelos</div>' : '') + l.filter(m => !recs.includes(m)).map(m => catCard(m)).join('')
    : '<div class="empty"><span class="eic">' + ic('search') + '</span><b>Ningún modelo coincide</b><span>Prueba con otra palabra o quita los filtros.</span><button class="btn sm" id="cat-reset" type="button">Quitar filtros</button></div>';
}
function renderModels() {
  const active = $('#model').value || CFG.modelo;
  $('#inst-list').innerHTML = models.length ? models.map(m => {
    const c = catOf(m.name), sl = slowInfo(variantOf(m.name));
    return '<div class="srow" data-model="' + esc(m.name) + '"><div class="sl"><b>' + esc(m.name) + (m.name === active ? '<span class="tag">En uso</span>' : '') + (c && c.sin_censura ? '<span class="tag unc">' + ic('alert') + 'Sin censura</span>' : '') + '</b><small>' + fmtGB(m.size) + (sl ? ' · <span class="fit lento" title="' + esc(slowTip) + '">' + ic('alert') + slowTxt(sl) + '</span>' : '') + '</small></div><div class="sc">' +
      (m.name === active ? '' : '<button class="btn sm" data-use="' + esc(m.name) + '" type="button">Usar</button>') +
      '<button class="btn sm ghost" data-exp="' + esc(m.name) + '" type="button" title="Guardar el modelo en una carpeta para copiarlo a otro equipo">Exportar</button>' +
      '<button class="btn sm ghost danger" data-del="' + esc(m.name) + '" type="button">Borrar</button></div></div>';
  }).join('') : '<div class="srow"><span class="mut">Aún no hay modelos. Baja uno del catálogo.</span></div>';
  if (models.length) call('equipo:estimar', models.map(m => ({ tag: m.name, disco_gb: m.size / 1e9, params: (variantOf(m.name) || {}).params || (m.details && m.details.parameter_size) || '' }))).then(est => {
    (est || []).forEach((e, i) => { const row = $$('#inst-list .srow').find(r => r.dataset.model === models[i].name), sm = row && row.querySelector('small'); if (sm && e && !sm.querySelector('.vel')) sm.insertAdjacentHTML('beforeend', velHtml({ est: e }).replace(/^ /, ' · ')); });
  }).catch(() => {});
  renderCatalog();
}
function refocus(match) { const el = $$('#p-models button').find(match); if (el) el.focus(); }
$('#p-models').onclick = async e => {
  const t = e.target, d = t.closest('[data-del]'), u = t.closest('[data-use]'), vt = t.closest('[data-vt]'), cp = t.closest('[data-cpull]'), tp = t.closest('[data-tipo]');
  if (u) useModel(u.dataset.use);
  const ex = t.closest('[data-exp]');
  if (ex) {
    ex.disabled = true; const off = ZAPI.on('modelo:prog', p => toast(p.txt, { key: 'exp', ms: 60000 }));
    try { const r = await call('modelo:exportar', ex.dataset.exp); if (r) toast('Exportado en ' + r.carpeta, { key: 'exp', ms: 7000 }); }
    catch (er) { toast(String(er.message || er).replace(/^Error invoking remote method '[^']*': (Error: )?/, ''), { key: 'exp', ms: 7000 }); }
    finally { off(); ex.disabled = false; }
  }
  if (d) {
    const mm = models.find(x => x.name === d.dataset.del);
    if (await ZUI.confirmAt(d, { text: '¿Borrar ' + d.dataset.del + '?' + (mm ? ' Libera ' + fmtGB(mm.size) + '.' : ''), ok: 'Borrar' + (mm ? ' · ' + fmtGB(mm.size) : ''), danger: true, icon: 'trash' })) {
      try { await call('ollama', '/api/delete', { model: d.dataset.del }, 'DELETE'); toast('«' + d.dataset.del + '» borrado'); } catch (er) { toast(er.message); }
      refreshModels();
    }
  }
  if (t.closest('#cat-reset')) { catF.q = ''; catF.tipo = ''; catF.unc = false; $('#cat-q').value = ''; renderCatalog(); }
  if (vt) { catSel[vt.dataset.mid] = vt.dataset.vt; renderCatalog(); refocus(b => b.dataset.vt === vt.dataset.vt && b.dataset.mid === vt.dataset.mid); }
  if (tp) { catF.tipo = tp.dataset.tipo; renderCatalog(); refocus(b => b.dataset.tipo === tp.dataset.tipo); }
  if (t.closest('#cat-unc')) { catF.unc = !catF.unc; renderCatalog(); $('#cat-unc').focus(); }
  const cs = t.closest('[data-cstop]'); if (cs) call('pull:cancel', cs.dataset.cstop);
  if (cp) {
    const m = CAT && CAT.modelos.find(x => x.id === cp.dataset.mid);
    if (m && m.sin_censura && !UI.uncAck) { saveUI({ uncAck: true }); toast('No rechaza peticiones: tú decides cómo usarlo.', 7000); }   // aviso informativo, solo la primera vez
    pull(cp.dataset.cpull, true);
  }
};
$('#cat-q').oninput = e => { catF.q = e.target.value; renderCatalog(); };
$('#reload-models').onclick = () => { refreshModels(); loadCatalog(true); };
let customPull = '';                               // la última descarga lanzada desde «Bajar por nombre»
function pull(name, viaCat) {
  name = (name || '').trim(); if (!name || pullOf(name)) return;
  const cm = catOf(name); if (cm && cm.variantes.some(v => v.tag === name)) catSel[cm.id] = name;
  if (!viaCat) customPull = name;
  PULLS = PULLS.concat([{ tag: name, state: 'run', pct: 0, completed: 0, total: 0, bps: 0, fase: 'Preparando', info: '' }]); paintPulls(true);
  call('pull:start', name).catch(e => { PULLS = PULLS.filter(p => p.tag !== name); paintPulls(true); toast('No se pudo bajar: ' + e.message, 5000); });
}
$('#pull-go').onclick = () => { pull($('#pull-name').value); };
$('#pull-name').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); pull(e.target.value); } };
$('#pull-stop').onclick = () => { if (customPull) call('pull:cancel', customPull); };
// indicador de la barra lateral, tarjetas del catálogo y «Bajar por nombre»; se actualiza en sitio para no romper clics ni foco
let pullKey = '';
const ringSet = (svg, pct) => { const v = svg.querySelector('.v'); if (v) { v.style.strokeDasharray = '100'; v.style.strokeDashoffset = String(100 - Math.max(0, Math.min(100, pct))); } };
function paintPulls(force) {
  const n = PULLS.length, tot = PULLS.reduce((a, p) => a + p.total, 0), done = PULLS.reduce((a, p) => a + p.completed, 0), pct = tot ? Math.round(done / tot * 100) : 0;
  const key = PULLS.map(p => p.tag).join('|');
  const ring = $('#dl-ring'); ring.hidden = !n; $('#dl-w').classList.toggle('has', n > 0);
  ring.classList.toggle('retry', n > 0 && PULLS.every(p => p.state === 'retry'));
  ring.title = n ? n + ' ' + (n > 1 ? 'descargas en curso' : 'descarga en curso') : '';
  ringSet(ring.querySelector('svg'), pct); $('#dl-txt').textContent = n > 1 ? n + ' descargando · ' + pct + ' %' : n ? pct + ' %' : '';
  const box = $('#dl-box');
  if (key !== pullKey || force) {
    box.innerHTML = PULLS.map(p => '<div class="dlrow" data-tag="' + esc(p.tag) + '"><div class="dlh"><b>' + esc(p.tag) + '</b><button class="ibtn" type="button" data-dlx="' + esc(p.tag) + '" title="Cancelar la descarga" aria-label="Cancelar la descarga de ' + esc(p.tag) + '">' + ic('x') + '</button></div><div class="bar"><i></i></div><small></small></div>').join('');
    if (key !== pullKey) { pullKey = key; if (view === 'models') { renderCatalog(); } }
  }
  for (const p of PULLS) {
    const r = box.querySelector('.dlrow[data-tag="' + CSS.escape(p.tag) + '"]'); if (!r) continue;
    bw(r.querySelector('i'), p.pct);
    r.querySelector('small').textContent = p.state === 'retry' ? p.info : p.total ? Math.round(p.pct) + ' % · ' + fmtGB(p.completed) + ' de ' + fmtGB(p.total) + (p.bps > 0 ? ' · ' + (p.bps / 1e6 >= 10 ? Math.round(p.bps / 1e6) : (p.bps / 1e6).toFixed(1)) + ' MB/s' : '') : p.fase + '…';
    $$('.cprog').forEach(e => { if (e.dataset.tag === p.tag) { bw(e.querySelector('i'), p.pct); e.querySelector('small').textContent = pullText(p); } });
  }
  const cp = pullOf(customPull), st = $('#pull-status');
  st.hidden = !cp; $('#pull-stop').hidden = !cp;
  if (cp) { bw(st.querySelector('i'), cp.pct); st.querySelector('small').textContent = pullText(cp); }
}
$('#dl-box').onclick = e => { const x = e.target.closest('[data-dlx]'); if (x) call('pull:cancel', x.dataset.dlx); };
ZAPI.on('pulls', l => { PULLS = Array.isArray(l) ? l : []; paintPulls(); });
ZAPI.on('pull:end', d => {
  PULLS = PULLS.filter(p => p.tag !== d.tag); paintPulls(true);
  if (d.ok) {
    toast(d.tag + ' descargado y listo');
    refreshModels().then(() => { if (!models.some(m => m.name === CFG.modelo)) { const n = instName(d.tag); if (n) useModel(n); } });
  } else if (d.error) toast('No se pudo bajar ' + d.tag + ': ' + d.error, 5500);
  else if (d.aborted) toast('Descarga de ' + d.tag + ' cancelada');
});
// clic en la notificación del sistema: se abre la app y se selecciona ese modelo
ZAPI.on('select-model', async d => {
  await refreshModels(); const n = d && instName(d.tag);
  if (n) { useModel(n); tab('chat'); $('#inp').focus(); }
});
ZAPI.on('focus-chat', d => { if (d && chats.some(c => c.id === d.id) && !streaming) openChat(d.id); else tab('chat'); });

// ---------- chats ----------
let saveT = null, renameId = null, renameVal = '', listBusy = false, lastNew = null, shown = null, heroSig = '';
const flushChats = () => {
  const ok = chats.filter(c => c.msgs.some(m => !m.error));
  const keep = ok.filter(c => c.pinned).concat(ok.filter(c => !c.pinned)).slice(0, 100);
  return call('chats:set', keep.map(c => (c.msgs.some(m => m.error) ? { ...c, msgs: c.msgs.filter(m => !m.error) } : c)));
};
const persist = () => { clearTimeout(saveT); saveT = setTimeout(flushChats, 700); };
// el chat nuevo es un borrador: no entra en `chats` hasta el primer mensaje, así no se acumulan chats vacíos
function newChat() { cur = { id: uid(), title: 'Chat nuevo', ts: Date.now(), msgs: [] }; renderList(); renderChat(true); syncCaps(); return cur; }
function dayGroup(ts) {
  if (!ts) return 'Anteriores';
  const s0 = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((s0(new Date()) - s0(new Date(ts))) / 864e5);
  return diff <= 0 ? 'Hoy' : diff === 1 ? 'Ayer' : 'Anteriores';
}
const sortedChats = () => chats.slice().sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || (b.ts || 0) - (a.ts || 0));
// título automático: la primera frase, cortada en una palabra entera y con «…»
function autoTitle(t) {
  t = String(t || '').replace(/\s+/g, ' ').trim();
  const m = t.match(/^(.{8,}?[.!?])(\s|$)/); let s = m ? m[1] : t;
  if (s.length > 48) { s = s.slice(0, 48); const k = s.lastIndexOf(' '); if (k > 20) s = s.slice(0, k); s = s.replace(/[\s,;:.¿¡]+$/, '') + '…'; }
  return s || 'Chat nuevo';
}
function hilite(text, q) {                        // resalta la primera coincidencia (la normalización conserva las posiciones)
  const k = norm(text).indexOf(q); if (k < 0 || !q) return esc(text);
  return esc(text.slice(0, k)) + '<mark>' + esc(text.slice(k, k + q.length)) + '</mark>' + esc(text.slice(k + q.length));
}
function snippetOf(c, q) {
  for (const m of c.msgs) {
    if (m.error || !m.content) continue; const k = norm(m.content).indexOf(q); if (k < 0) continue;
    const a = Math.max(0, k - 22), t = m.content.slice(a, k + q.length + 46).replace(/\s+/g, ' ');
    return (a > 0 ? '…' : '') + hilite(t, q);
  }
  return '';
}
function renderList() {
  const q = norm($('#chatsearch').value.trim()), fa = document.activeElement, fid = fa && fa.closest && fa.closest('#chatlist .chat') ? fa.closest('.chat').dataset.id : null;
  const list = sortedChats().filter(c => !q || norm(c.title).includes(q) || c.msgs.some(m => !m.error && norm(m.content).includes(q)));
  let h = '', g = null; const gen = streaming && streaming.chat, rov = list.find(c => c === cur) || list[0];
  for (const c of list) {
    const k = c.pinned ? 'Fijados' : dayGroup(c.ts);
    if (k !== g) { g = k; h += '<div class="gl" role="presentation">' + k + '</div>'; }
    const pc = ctxPctOf(c), on = c === cur, ren = renameId === c.id;
    const sn = q && !norm(c.title).includes(q) ? snippetOf(c, q) : '';
    h += '<div class="chat' + (on ? ' on' : '') + (c === gen ? ' gen' : '') + (lastNew === c.id ? ' new' : '') + '" role="option" data-id="' + c.id + '" id="ch-' + c.id + '" aria-selected="' + on + '" tabindex="' + (c === rov && !ren ? 0 : -1) + '" title="' + esc(c.title) + '">' +
      (c.pinned ? ic('pin', 'pinic') : '') +
      (ren ? '<input class="ren" value="' + esc(renameVal) + '" maxlength="120" aria-label="Nuevo nombre del chat" spellcheck="false">' : '<span class="ctw"><span class="ctt">' + (q ? hilite(c.title, q) : esc(c.title)) + '</span>' + (sn ? '<span class="csn">' + sn + '</span>' : '') + '</span>') +
      (pc >= 75 ? '<i class="cdot ' + (pc >= 90 ? 'red' : 'amber') + '" title="Contexto al ' + Math.round(pc) + ' %"></i>' : '') +
      (ren ? '' : '<button class="cmore" type="button" data-more tabindex="-1" aria-label="Más acciones de ' + esc(c.title) + '">' + ic('dots') + '</button>') + '</div>';
  }
  lastNew = null; listBusy = true;
  $('#chatlist').innerHTML = h || (q
    ? '<div class="empty"><span class="eic">' + ic('search') + '</span><b>Sin resultados para «' + esc($('#chatsearch').value.trim().slice(0, 30)) + '»</b><span>Ningún chat lo menciona.</span><button class="btn sm" type="button" data-ask>Preguntarlo en un chat nuevo</button></div>'
    : '<div class="empty"><span class="eic">' + ic('chat') + '</span><b>Aún no hay chats</b><span>Tus conversaciones aparecen aquí y no salen de tu equipo.</span><button class="btn sm" type="button" data-newc>Nuevo chat <kbd>' + sc('N') + '</kbd></button></div>');
  if (renameId) { const i = $('#chatlist .ren'); if (i) { i.focus(); i.select(); } }
  else if (fid) { const r = $('#ch-' + fid); if (r) r.focus({ preventScroll: true }); }
  listBusy = false; setTitle();
}
$('#chatsearch').oninput = renderList;
$('#chatsearch').onkeydown = e => {
  if (e.key === 'Escape' && e.target.value) { e.target.value = ''; renderList(); e.stopPropagation(); }
  else if (e.key === 'ArrowDown') { const r = $('#chatlist .chat'); if (r) { e.preventDefault(); r.focus(); } }
};
function openChat(id) {
  const c = chats.find(k => k.id === id); if (!c) return;
  if (c === cur && view === 'chat') { $('#inp').focus(); return; }
  cancelEdit(); cur = c; renderList(); renderChat(true); tab('chat'); syncCaps(); syncBusy();
}
// ----- acciones sobre un chat (también las usa el menú contextual) -----
function renameChat(id) {
  const c = chats.find(k => k.id === id); if (!c) return;
  if (!sbOpen()) setSidebar(true);
  renameId = id; renameVal = c.title; renderList();
}
function commitRename(save) {
  if (!renameId) return; const c = chats.find(k => k.id === renameId), v = renameVal.trim(), id = renameId; renameId = null;
  if (save && c && v && v !== c.title) { c.title = v.slice(0, 120); c.custom = true; persist(); }
  renderList(); const r = $('#ch-' + id); if (r && document.activeElement === document.body) r.focus({ preventScroll: true });
}
function deleteChat(id) {
  const c = chats.find(k => k.id === id); if (!c) return;
  if (streaming && streaming.chat === c) return toast('Este chat está generando. Páralo antes de borrarlo.', { key: 'nodel' });
  const idx = chats.indexOf(c), wasCur = cur === c, row = $('#ch-' + id);
  const doIt = () => {
    chats = chats.filter(k => k !== c);
    if (wasCur) { cur = null; cancelEdit(); renderChat(true); syncCaps(); }
    renderList(); persist();
  };
  if (row && ZUI.level() !== 'none') { row.classList.add('rm'); setTimeout(doIt, 190); } else doIt();
  ZUI.toast('Chat eliminado', { key: 'del-' + id, ms: 6000, action: { label: 'Deshacer', run: () => {
    if (!chats.includes(c)) chats.splice(Math.min(idx, chats.length), 0, c);
    if (wasCur && (!cur || !cur.msgs.length)) { cur = c; renderChat(true); syncCaps(); tab('chat'); }
    lastNew = c.id; renderList(); persist();
  } } });
}
function pinChat(id) { const c = chats.find(k => k.id === id); if (!c) return; c.pinned = !c.pinned; persist(); renderList(); toast(c.pinned ? 'Chat fijado arriba' : 'Chat desfijado', { ms: 1800, key: 'pin' }); }
function dupChat(id) {
  const c = chats.find(k => k.id === id); if (!c) return;
  const n = JSON.parse(JSON.stringify(c)); n.id = uid(); n.title = (c.title + ' (copia)').slice(0, 120); n.ts = Date.now(); n.pinned = false; n.custom = true; n.ctx = null;
  n.msgs = n.msgs.filter(m => !m.error); chats.unshift(n); lastNew = n.id; persist(); openChat(n.id); toast('Chat duplicado', { ms: 1800, key: 'dup' });
}
function download(name, text, type) {
  const a = document.createElement('a'), u = URL.createObjectURL(new Blob([text], { type: type || 'text/markdown' }));
  a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 4000);
}
const fileSlug = t => (String(t || 'chat').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'chat');
function chatMarkdown(c) {
  const out = ['# ' + c.title, '', '_Exportado de ZenAI · ' + new Date().toLocaleDateString('es-ES', { day: 'numeric', month: 'long', year: 'numeric' }) + '_', ''];
  for (const m of c.msgs) {
    if (m.error) continue;
    if (m.role === 'user') out.push('## Tú', '', m.content || '', ...(m.adj && m.adj.length ? ['', '_Adjuntos: ' + m.adj.map(a => a.name).join(', ') + '_'] : []), '');
    else out.push('## ZenAI' + (m.meta ? ' · ' + m.meta.split(' · ')[0] : ''), '', m.content || '', ...(m.sources && m.sources.length ? ['', '**Fuentes**', ...m.sources.map(x => x.n + '. [' + (x.titulo || x.dom) + '](' + x.url + ')')] : []), '');
  }
  return out.join('\n');
}
function exportChat(id) { const c = chats.find(k => k.id === id) || (cur && cur.id === id ? cur : null); if (!c || !c.msgs.length) return toast('No hay nada que exportar todavía.'); download(fileSlug(c.title) + '.md', chatMarkdown(c)); toast('Exportado como Markdown', { ms: 2200, key: 'exp' }); }
function clearEmptyChats() { const n = chats.length; chats = chats.filter(c => c.msgs.length || c === cur); renderList(); persist(); toast(n === chats.length ? 'No hay chats vacíos.' : 'Chats vacíos borrados.'); }

const chatRows = () => $$('#chatlist .chat');
$('#chatlist').onclick = e => {
  if (e.target.closest('.ren')) return;
  const mo = e.target.closest('[data-more]'); if (mo) { const r = mo.getBoundingClientRect(); window.ZMenus && ZMenus.chat(mo.closest('.chat').dataset.id, r.left, r.bottom + 4, mo); return; }
  if (e.target.closest('[data-newc]')) return startNew();
  if (e.target.closest('[data-ask]')) { const t = $('#chatsearch').value.trim(); $('#chatsearch').value = ''; startNew(); $('#inp').value = t; autosize(); renderList(); return; }
  const c = e.target.closest('.chat'); if (c) openChat(c.dataset.id);
};
$('#chatlist').ondblclick = e => { const c = e.target.closest('.chat'); if (c && !e.target.closest('.ren,[data-more]')) renameChat(c.dataset.id); };
$('#chatlist').oninput = e => { if (e.target.classList.contains('ren')) renameVal = e.target.value; };
$('#chatlist').addEventListener('focusout', e => { if (e.target.classList && e.target.classList.contains('ren') && !listBusy) commitRename(true); });
$('#chatlist').onkeydown = e => {
  const t = e.target;
  if (t.classList.contains('ren')) { if (e.key === 'Enter') { e.preventDefault(); commitRename(true); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); commitRename(false); } return; }
  const row = t.closest && t.closest('.chat'); if (!row) return;
  const rows = chatRows(), i = rows.indexOf(row);
  if (e.key === 'ArrowDown') { e.preventDefault(); rows[Math.min(rows.length - 1, i + 1)].focus(); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); if (i === 0) $('#chatsearch').focus(); else rows[i - 1].focus(); }
  else if (e.key === 'Home') { e.preventDefault(); rows[0].focus(); } else if (e.key === 'End') { e.preventDefault(); rows[rows.length - 1].focus(); }
  else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openChat(row.dataset.id); }
  else if (e.key === 'F2') { e.preventDefault(); renameChat(row.dataset.id); }
  else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); const nx = rows[i + 1] || rows[i - 1]; deleteChat(row.dataset.id); if (nx) setTimeout(() => { const r = $('#ch-' + nx.dataset.id); if (r) r.focus({ preventScroll: true }); }, 230); }
};
function startNew() {
  cancelEdit();
  if (cur && !cur.msgs.length && view === 'chat') {   // ya estás en uno vacío: no se crea otro, pero se avisa
    ZUI.pulse($('.cbox')); toast('Ya estás en un chat nuevo', { ms: 1800, key: 'nc' }); $('#inp').focus(); return;
  }
  if (!(cur && !cur.msgs.length)) newChat(); else renderChat(true);
  tab('chat'); renderList(); $('#inp').focus();
}
$('#newchat').onclick = startNew;

// ---------- mensajes ----------
const isCut = m => !!(m.cut || m.stopped);
const lastOf = (c, role) => { for (let i = c.msgs.length - 1; i >= 0; i--) if (c.msgs[i].role === role && !c.msgs[i].error) return i; return -1; };
function friendlyErr(raw, code) {
  const r = String(raw || ''), L = r.toLowerCase();
  let title = 'No se pudo completar la respuesta', hint = r && /[a-záéíóúñ]/i.test(r) && !/^[\x00-\x7f]*$/.test(r) ? r : 'Pulsa «Reintentar». Si se repite, reinicia el motor desde la barra lateral.', mem = false, kind = '';
  if (/unexpectedly stopped|runner|exit status|signal: killed|\boom\b/.test(L)) { title = 'El modelo se ha parado'; hint = 'Suele ser falta de memoria. Prueba con un contexto más corto o con un modelo más pequeño.'; mem = true; kind = 'mem'; }
  else if (/more system memory|requires more|out of memory|insufficient memory/.test(L)) { title = 'Este modelo no cabe ahora en memoria'; hint = 'Cierra otras aplicaciones, baja el contexto o elige un modelo más pequeño.'; mem = true; kind = 'mem'; }
  else if (/connection refused|econnrefused|fetch failed|no responde|socket|network|timeout|timed out/.test(L)) { title = 'No se puede hablar con el motor'; hint = 'Ollama no responde. Reinícialo desde el estado del motor (barra lateral) y vuelve a intentarlo.'; kind = 'conn'; }
  else if (/context canceled|aborted|cancel/.test(L)) { title = 'La respuesta se interrumpió'; hint = 'Se canceló antes de terminar. Puedes reintentarlo.'; }
  else if (/not found|try pulling|pull the model/.test(L)) { title = 'El modelo no está instalado'; hint = 'Bájalo desde Modelos y vuelve a intentarlo.'; kind = 'model'; }
  else if (/support tools|does not support/.test(L)) { title = 'Este modelo no admite herramientas'; hint = 'Quita Internet y los plugins, o cambia a un modelo con herramientas (qwen2.5, llama3.1…).'; kind = 'tools'; }
  return { title, hint, mem, kind, detail: r, code: code || '' };
}
function errHtml(er) {
  return ic('alert') + '<div class="eb"><b>' + esc(er.title) + '</b><p>' + esc(er.hint) + '</p>' + (er.detail && er.detail !== er.hint ? '<details><summary>Detalle técnico</summary><code>' + esc(er.detail) + '</code></details>' : '') +
    '<div class="ea"><button class="btn sm pri" type="button" data-retry>' + ic('refresh') + 'Reintentar</button>' +
    (er.mem ? '<button class="btn sm" type="button" data-lowctx>Bajar el contexto</button><button class="btn sm" type="button" data-smaller>Elegir un modelo más pequeño</button>' : '') +
    (er.kind === 'conn' ? '<button class="btn sm" type="button" data-restart>Reiniciar el motor</button>' : '') +
    (er.kind === 'model' ? '<button class="btn sm" type="button" data-gomodels>Abrir Modelos</button>' : '') +
    (er.kind === 'tools' ? '<button class="btn sm" type="button" data-notools>Quitar Internet y plugins</button>' : '') + '</div></div>';
}
function msgEl(m, isNew) {
  const d = document.createElement('div'); d._m = m;
  if (m.error) { d.className = 'msg errm'; d.innerHTML = '<div class="errc' + (isNew ? ' new' : '') + '" role="alert">' + errHtml(m.error) + '</div>'; return d; }
  d.className = 'msg ' + (m.role === 'user' ? 'user' : 'ai') + (isNew ? ' new' : '');
  if (m.role === 'user') {
    if (m.adj && m.adj.length) {                  // adjuntos: tarjetas encima de la burbuja
      d.classList.add('wadj'); d.innerHTML = ATT.row(m.adj) + (m.content ? '<div class="ub"></div>' : '');
      const u = d.querySelector('.ub'); if (u) u.textContent = m.content;
      ATT.hydrate(d);
    } else d.textContent = m.content;
    const f = document.createElement('div'); f.className = 'ufoot';
    f.innerHTML = '<button class="ibtn" data-ucopy type="button" title="Copiar" aria-label="Copiar mensaje">' + ic('copy') + '</button><button class="ibtn" data-uedit type="button" title="Editar y reenviar" aria-label="Editar y reenviar">' + ic('pen') + '</button>';
    d.appendChild(f);
  } else {
    const src = m.sources && m.sources.length;
    d.innerHTML = '<div class="body">' + md(m.content, false, !!src) + '</div>' + (window.ZWeb ? ZWeb.sourcesHtml(m) : '') + '<div class="mfoot">' + footHtml(m) + '</div>';
    if (m.tools && m.tools.length && window.ZWeb) d.insertBefore(ZWeb.toolsEl(m), d.querySelector('.body'));
    if (m.thinking) d.insertBefore(ZThink.capsule(m, false, logoId()), d.firstChild);
  }
  return d;
}
function footHtml(m) {
  return '<button class="ibtn" data-cpm type="button" title="Copiar respuesta" aria-label="Copiar respuesta">' + ic('copy') + '</button>' +
    '<button class="mbtn" data-regen type="button" title="Volver a generar">' + ic('refresh') + '<span>Regenerar</span></button>' +
    (isCut(m) ? '<button class="mbtn" data-cont type="button" title="Seguir donde se cortó">' + ic('next') + '<span>Continuar</span></button>' : '') +
    '<button class="ibtn" data-more type="button" title="Más acciones" aria-label="Más acciones">' + ic('dots') + '</button>' +
    '<span class="meta">' + esc(m.meta || '') + '</span>' + (m.stopped ? '<span class="stopd">' + (m.interrupted ? 'interrumpida' : 'Detenido') + '</span>' : '');
}
const greet = () => { const h = new Date().getHours(); return (h < 6 ? 'Buenas noches' : h < 13 ? 'Buenos días' : h < 21 ? 'Buenas tardes' : 'Buenas noches') + '. ¿En qué te ayudo?'; };
function heroHtml() {
  const none = !models.length && (engine.state === 'ready' || engine.state === 'remote'), sk = cur && cur.skill, full = sk && window.ZSK && ZSK.cached(sk.id);
  if (sk && !full && window.ZSK) ZSK.fetch(sk.id).then(x => { if (x && cur && cur.skill && cur.skill.id === sk.id && !cur.msgs.length) renderChat(true); });
  const ideas = (full && full.sugerencias && full.sugerencias.length ? full.sugerencias.slice(0, 4).map((t, i) => [window.ZSK ? ZSK.icoHtml(sk, 'skills') : esc(sk.icono || '✨'), t]) : IDEAS);
  const insk = !sk && window.ZSK ? ZSK.installedSync().filter(x => x.id).slice(0, 5) : [];
  return '<div class="hero cascade"><img src="' + logoSrc() + '" data-logo width="46" height="46" alt="" style="--i:0">' + (none
    ? '<h1 class="greet" style="--i:1">Aún no tienes ningún modelo</h1><p class="sub" style="--i:2">Baja uno para empezar. Todo se queda en tu equipo.</p><button class="btn pri" id="first-model" type="button" style="--i:3">Bajar ' + esc(initialModel()) + '</button>'
    : '<h1 class="greet" style="--i:1">' + (sk ? esc(sk.nombre) : greet()) + '</h1><p class="sub" style="--i:2">' + (sk ? 'Skill activa en este chat. Prueba con una de estas ideas o escribe lo tuyo.' : IS_MAC ? 'Tu IA. En tu Mac. Sin nube.' : 'Tu IA. En tu ordenador. Sin nube.') + '</p><div class="ideas">' +
      ideas.map(([l, t], i) => '<button class="idea' + (sk ? ' sk' : '') + '" type="button" data-p="' + esc(t) + '" style="--i:' + (3 + i) + '"><small>' + (sk ? l + ' Sugerencia' : l) + '</small><span>' + esc(t) + '</span></button>').join('') + '</div>' +
      (insk.length ? '<div class="skchips" style="--i:8"><span>Skills</span>' + insk.map(x => '<button class="skchip" type="button" data-skp="' + esc(x.id) + '"><b>' + ZSK.icoHtml(x, 'skills') + '</b>' + esc(x.nombre) + '</button>').join('') + '<button class="skchip more" type="button" data-skall>Ver todas</button></div>' : '')) + '</div>';
}
function renderChat(force) {
  const box = $('#thread'); syncCtxChip(); shown = cur;
  const empty = !cur || !cur.msgs.length;
  box.classList.toggle('isempty', empty); setTitle(); syncCaps();
  if (empty) {
    heroSig = heroKey(); box.innerHTML = heroHtml(); return;
  }
  box.innerHTML = '';
  const frag = document.createDocumentFragment();
  cur.msgs.forEach((m, i) => { const el = msgEl(m); if (i < cur.msgs.length - 6) el.classList.add('old'); if (edit && edit.chat === cur && i >= edit.i) el.classList.add('dim'); frag.appendChild(el); });
  box.appendChild(frag); paintCompact();
  const sc2 = $('#msgs'); sc2.scrollTop = sc2.scrollHeight; $('#jump').hidden = true;
}
const heroKey = () => [models.length ? 1 : 0, engine.state, cur && cur.skill ? cur.skill.id : '', window.ZSK ? ZSK.installedSync().map(x => x.id + (x.icono || '') + (x.icono_url ? '+' : '')).join(',') : ''].join('|');
// recargas por cambios de modelos / catálogo / motor: solo se repinta si lo que se ve (el estado vacío) cambiaría
function softChat() { if (streaming || (cur && cur.msgs.length)) return; if (heroKey() !== heroSig || shown !== cur) renderChat(true); }
const quoteOf = t => String(t || '').trim().split('\n').map(l => '> ' + l).join('\n') + '\n\n';
function insertInComposer(text, o) {
  const inp = $('#inp'); tab('chat'); inp.value = (o && o.replace ? '' : inp.value ? inp.value.replace(/\s*$/, '') + '\n\n' : '') + text; autosize(); inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length);
}
const openSource = (m, n) => { const x = m && m.sources && m.sources.find(s => s.n === n); if (x) ZWeb.open(x.url); };
function copyFlash(b, label) { const h = b.innerHTML; b.innerHTML = ic('check') + (label ? 'Copiado' : ''); b.style.color = 'var(--acct)'; setTimeout(() => { b.innerHTML = h; b.style.color = ''; }, 1200); }
function regenerate(i, anchor) {                  // vuelve a generar la respuesta i; si no es la última descarta lo posterior
  if (streaming || !cur) return;
  const chat = cur, m = chat.msgs[i]; if (!m) return;
  const go = () => { let k = i; while (k > 0 && chat.msgs[k].role !== 'user') k--; chat.msgs.length = chat.msgs[k].role === 'user' ? k + 1 : i; if (chat.sumUpTo > chat.msgs.length) { chat.summary = ''; chat.sumUpTo = 0; } chat.ctx = null; renderChat(true); send({ regen: true }); };
  if (i < chat.msgs.length - 1 && anchor) ZUI.confirmAt(anchor, { text: 'Regenerar desde aquí descarta los mensajes posteriores.', ok: 'Regenerar', icon: 'refresh' }).then(ok => ok && go()); else go();
}
function continueAt(i) { if (streaming || !cur || i !== cur.msgs.length - 1) return; send({ cont: true }); }
function retryError() { if (streaming || !cur) return; while (cur.msgs.length && cur.msgs[cur.msgs.length - 1].error) cur.msgs.pop(); const l = cur.msgs[cur.msgs.length - 1]; if (l && l.role === 'assistant') cur.msgs.pop(); if (!cur.msgs.length || cur.msgs[cur.msgs.length - 1].role !== 'user') { renderChat(true); return; } renderChat(true); send({ regen: true }); }
$('#msgs').onclick = e => {
  const idea = e.target.closest('.idea');
  if (idea) { const inp = $('#inp'); inp.value = idea.dataset.p; autosize(); send(); return; }
  if (e.target.closest('#first-model')) { tab('models'); pull(initialModel(), !!catOf(initialModel())); return; }
  const skp = e.target.closest('[data-skp]'); if (skp) { ZSK.use(skp.dataset.skp); return; }
  if (e.target.closest('[data-skall]')) return tab('skills');
  const tb = e.target.closest('.think-b');
  if (tb) { const d = tb.closest('.think'); ZThink.toggle(d, d.closest('.msg')._m); return; }
  const cb = e.target.closest('.cmp-b');
  if (cb) { const p = cb.nextElementSibling, o = p.hidden; p.hidden = !o; cb.setAttribute('aria-expanded', String(o)); return; }
  if (e.target.closest('[data-cmp-skip]')) { if (streaming) { streaming.skip = true; if (streaming.id) call('abort', streaming.id); } return; }
  const wt = e.target.closest('.wt-b'); if (wt) { window.ZWeb && ZWeb.toggleTool(wt); return; }
  const src = e.target.closest('.src'); if (src) { ZWeb.open(src.dataset.url); return; }
  const ct = e.target.closest('.cite'); if (ct) { const mm = ct.closest('.msg')._m, x = mm && mm.sources && mm.sources.find(s => s.n === +ct.dataset.n); if (x) { const sr = ct.closest('.msg').querySelector('.src[data-n="' + x.n + '"]'); if (sr) { sr.scrollIntoView({ block: 'nearest' }); sr.classList.remove('hl'); void sr.offsetWidth; sr.classList.add('hl'); } } return; }
  if (e.target.closest('[data-retry]')) return retryError();
  if (e.target.closest('[data-lowctx]')) { const n = Math.max(2048, Math.floor(((PLAN && PLAN.num_ctx) || 4096) / 2 / 1024) * 1024); cur.ctxCap = n; toast('Contexto limitado a ' + ctxLabel(n) + ' en este chat.', { key: 'cap' }); retryError(); return; }
  if (e.target.closest('[data-smaller]')) { palOpen('model'); return; }
  if (e.target.closest('[data-restart]')) { call('engine:start'); toast('Reiniciando el motor…', { key: 'rs' }); return; }
  if (e.target.closest('[data-gomodels]')) return tab('models');
  if (e.target.closest('[data-notools]')) { if (cur) cur.web = false; window.ZSK && ZSK.disableAllPlugins && ZSK.disableAllPlugins(); syncCaps(); retryError(); return; }
  const msgEl2 = e.target.closest('.msg'), mi = msgEl2 && cur ? cur.msgs.indexOf(msgEl2._m) : -1;
  const rg = e.target.closest('[data-regen]'); if (rg) { regenerate(mi, rg); return; }
  const co = e.target.closest('[data-cont]'); if (co) { continueAt(mi); return; }
  const mo = e.target.closest('[data-more]'); if (mo) { const r = mo.getBoundingClientRect(); window.ZMenus && ZMenus.message(msgEl2._m, msgEl2, r.left, r.bottom + 4, mo); return; }
  const uc = e.target.closest('[data-ucopy]'); if (uc) { call('copy', msgEl2._m.content); ZUI.toast('Copiado', { ms: 1200, key: 'copied' }); return; }
  const ue = e.target.closest('[data-uedit]'); if (ue) { editAt(mi); return; }
  const m = e.target.closest('[data-cpm]');
  if (m) { call('copy', m.closest('.msg')._m.content); m.innerHTML = ic('check'); m.style.color = 'var(--acct)'; setTimeout(() => { m.innerHTML = ic('copy'); m.style.color = ''; }, 1200); return; }
  const b = e.target.closest('.cp'); if (!b) return;
  call('copy', b.closest('.code').querySelector('code').textContent);
  b.classList.add('ok'); b.innerHTML = ic('check') + 'Copiado'; setTimeout(() => { b.classList.remove('ok'); b.innerHTML = ic('copy') + 'Copiar'; }, 1200);
};
const busyHere = () => !!(streaming && streaming.chat === cur);
function syncSend() { const b = $('#send'); b.disabled = streaming ? !busyHere() : (!$('#inp').value.trim() && !ATT.count()); }
function syncBusy() {
  const b = $('#send'), on = busyHere(), other = !!streaming && !on;
  const typed = on && !!($('#inp').value.trim() || ATT.count());   // generando y con texto escrito: el botón envía (corta y manda)
  b.innerHTML = ic(on && !typed ? 'stop' : 'arrow-up'); b.setAttribute('aria-label', on && !typed ? 'Parar' : 'Enviar');
  b.title = typed ? 'Cortar y enviar' : on ? 'Parar (Esc)' : other ? 'Otro chat está generando' : 'Enviar'; b.classList.toggle('busy', on && !typed); syncSend();
  $('#msgs').setAttribute('aria-busy', String(on)); if (!on) $('#jump').hidden = true; $('#composer').classList.toggle('waiting', on && !!streaming.waiting);
}
const setBusy = () => syncBusy();
function autosize() { const t = $('#inp'); t.style.height = 'auto'; t.style.height = Math.min(t.scrollHeight, 200) + 'px'; syncSend(); ctxPendSched(); }
function cancelEdit() {
  if (!edit) return;
  edit = null; $('#editbar').hidden = true; $('#inp').value = ''; ATT.clear(); autosize(); $$('#thread .msg.dim').forEach(e => e.classList.remove('dim'));
}
function editAt(i) {
  if (streaming || !cur) return false;
  const m = cur.msgs[i]; if (!m || m.role !== 'user') return false;
  edit = { chat: cur, i }; const inp = $('#inp'); inp.value = m.content; ATT.restore(m.adj); autosize();
  tab('chat'); inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length);
  const last = lastOf(cur, 'user') === i;
  $('#editbar').querySelector('span').textContent = last ? 'Editando tu último mensaje' : 'Editando desde aquí: se descartará lo que viene después';
  $('#editbar').hidden = false; $$('#thread .msg').forEach((el, k) => el.classList.toggle('dim', k >= i));
  return true;
}
function editLast() { if (!cur) return false; const i = lastOf(cur, 'user'); return i >= 0 && editAt(i); }
$('#edit-x').onclick = () => { cancelEdit(); $('#inp').focus(); };
// ---------- contexto largo: compactación automática ----------
const COMPACT_KEEP = 6;                           // mensajes recientes que se conservan completos
const estTok = n => Math.ceil(n / 3.5);           // tokens aproximados a partir de caracteres
let compacting = false;
function stopStream() { if (!streaming) return; streaming.cancelled = true; call('abort', streaming.id); }
// una respuesta corta y sin mostrar (para el resumen); mismas opciones de contexto que el chat para no recargar el modelo
function chatOnce(model, messages, s) {
  return new Promise(res => {
    let t = '';
    startStream('/api/chat', { model, messages, stream: true, keep_alive: keepAlive(), options: { ...opts(s.num), temperature: 0.2 } }, d => {
      for (const it of d.items) if (it.message && it.message.content) t += it.message.content;
      if (d.done) res(d.error || d.aborted ? null : t.trim());
    }).then(id => { if (id) { s.id = id; if (s.cancelled) call('abort', id); } });
  });
}
const clipMsg = c => (c.length > 3000 ? c.slice(0, 2000) + ' […] ' + c.slice(-800) : c);
const sysChars = chat => (CFG.sistema || '').length + ((chat && chat.skillChars) || 0);
const cmpCard = (i, n) => '<div class="cmpc" role="status"><div class="cb"><b>Resumiendo la conversación para que quepa</b> <span class="mut">(' + i + '/' + n + ')</span><div class="bar"><i style="--p:' + (n ? (i - 1) / n : 0) + '"></i></div></div><button class="btn sm" type="button" data-cmp-skip title="Seguir sin resumir: se envía solo lo reciente">Omitir</button></div>';
// Resumen en 2.º plano (rendimiento.js): tras una respuesta, si el contexto pasa del 60 %, se prepara con el mismo modelo y las mismas opciones mientras el usuario lee.
// No toca el chat hasta que hace falta (75 %, en compactIfNeeded): así el prefijo del prompt y su caché no cambian antes. Se cancela al enviar, al cambiar de modelo o al compactar a mano.
const bg = ZPerf.compactador({ resumir: (model, messages, signal, num) => {
  const sx = { cancelled: signal.aborted, id: null, num }; signal.addEventListener('abort', () => { sx.cancelled = true; if (sx.id) call('abort', sx.id); });
  return chatOnce(model, messages, sx);
} });
let bgTimer = 0;
function bgSched(chat, model) {
  clearTimeout(bgTimer);
  bgTimer = setTimeout(() => { if (streaming || compacting || !chats.includes(chat) || (engine.state !== 'ready' && engine.state !== 'remote')) return; bg.preparar(chat, { num: numOf(chat), pct: ctxPctOf(chat), model }); }, 2000);
}
// o.force: compactar aunque no haga falta (botones del medidor de contexto); o.all: incluye el último mensaje; o.keep: mensajes recientes que se conservan.
// Muestra progreso (tarjeta en el mensaje o s.progress) y se puede omitir (s.skip) o cancelar (s.cancelled).
// Al terminar, s.compacted indica si se resumió algo y s.failed si no se pudo resumir.
async function compactIfNeeded(chat, model, s, body, o) {
  o = o || {};
  const num = Math.min((PLAN && PLAN.num_ctx) || (eco ? 2048 : 4096), chat.ctxCap || 1e9), start = chat.sumUpTo || 0, hist = o.all ? chat.msgs.slice(start) : chat.msgs.slice(start, -1);
  const keep = o.keep != null ? o.keep : COMPACT_KEEP;
  const chars = hist.reduce((n, m) => n + (m.content || '').length, 0) + (chat.summary || '').length + sysChars(chat);
  s.num = num;                                    // chatOnce manda este num_ctx (el mismo del chat)
  if (o.force) bg.descartar();
  else {                                          // resumen en 2.º plano: si estorba (en curso) se cancela; si está listo y se pasó del 75 %, se aplica sin esperar
    bg.cancelar();
    if ((estTok(chars) > num * 0.75 || ctxPctOf(chat) >= ZPerf.UMBRAL) && hist.length > keep + 1 && bg.aplicar(chat)) { s.compacted = true; paintCompact(); persist(); return compactIfNeeded(chat, model, s, body, o); }
  }
  if (o.force ? hist.length - keep < 2 : (estTok(chars) <= num * 0.75 || hist.length <= keep + 1)) return null;
  const older = hist.slice(0, hist.length - keep);
  const lines = older.map(m => (m.role === 'user' ? 'Usuario: ' : 'Asistente: ') + clipMsg(m.content || ''));
  const budget = Math.floor(num * 0.5 * 3.5), chunks = []; let cur2 = [], n = 0;
  for (const l of lines) { if (n + l.length > budget && cur2.length) { chunks.push(cur2); cur2 = []; n = 0; } cur2.push(l); n += l.length; }
  if (cur2.length) chunks.push(cur2);
  const SYS = ZPerf.SYS_RESUMEN;
  let sum = chat.summary || ''; const parts = chunks.slice(0, 8);
  for (let i = 0; i < parts.length; i++) {
    if (s.cancelled) return null;
    if (body) body.innerHTML = cmpCard(i + 1, parts.length); if (s.progress) s.progress(i + 1, parts.length);
    s.t1 = Date.now();
    const r = await chatOnce(model, [{ role: 'system', content: SYS }, { role: 'user', content: (sum ? 'Resumen anterior:\n' + sum + '\n\n' : '') + 'Mensajes a incorporar:\n' + parts[i].join('\n\n') + '\n\nEscribe el resumen actualizado.' }], s);
    if (s.cancelled) return null;
    if (!r) { if (!s.skip) s.failed = true; return hist.slice(-10); }   // no se pudo resumir o se omitió: se envía solo lo reciente
    sum = r;
  }
  chat.summary = sum; chat.sumUpTo = start + older.length; chat.compactadas = (chat.compactadas || 0) + 1; chat.ctx = null; s.compacted = true;
  paintCompact(); persist();
  return null;
}
// marca discreta «conversación compactada» en el punto donde empieza lo que sigue vivo; al pulsarla se ve el resumen
function paintCompact() {
  $$('#thread .compact').forEach(e => e.remove());
  if (!cur || !cur.summary || !cur.msgs.length) return;
  const d = document.createElement('div'); d.className = 'compact';
  d.innerHTML = '<button class="cmp-b" type="button" aria-expanded="false">' + ic('layers') + '<span>conversación compactada</span></button><div class="cmp-s" hidden></div>';
  d.querySelector('.cmp-s').textContent = 'Resumen de lo hablado: ' + cur.summary;
  const ref = $$('#thread .msg')[cur.sumUpTo]; ref ? ref.before(d) : $('#thread').appendChild(d);
}
// pinta solo el mensaje en curso: los bloques ya cerrados se renderizan una vez y solo se rehace la cola; como mucho cada 100 ms
function findCut(c, from) {                       // último «\n\n» fuera de un bloque de código desde `from` (corte seguro para renderizar por trozos)
  let i = c.lastIndexOf('\n\n');
  for (let n = 0; i >= from && n < 40; n++, i = i > 0 ? c.lastIndexOf('\n\n', i - 1) : -1) {
    const seg = c.slice(from, i); let k = 0, p = -1; while ((p = seg.indexOf('```', p + 1)) >= 0) k++;
    if (k % 2 === 0) return i + 2;
  }
  return from;
}
const PLAIN_AT = 3500;                            // una cola más larga se muestra como texto plano hasta que cierre el bloque
const selHits = el => { const sl = getSelection(); return !!(sl && !sl.isCollapsed && sl.rangeCount && sl.containsNode(el, true)); };
function paintTail(s, body, text) {
  let tl = s.tl; if (!tl || !tl.isConnected || tl.parentNode !== body) { body.innerHTML = '<div class="tl"></div>'; tl = s.tl = body.firstChild; s.done = 0; s.plain = null; }
  if (selHits(tl)) return;                        // texto seleccionado en la cola: no se repinta, para no perder la selección (sigue llegando; se pinta al soltar)
  const cut = findCut(text, s.done);
  if (cut > s.done) { s.plain = null; tl.insertAdjacentHTML('beforebegin', md(text.slice(s.done, cut), false, s.cite)); s.done = cut; }
  const tail = text.slice(s.done);
  if (tail.length > PLAIN_AT) {
    if (!s.plain || !s.plain.isConnected) { tl.innerHTML = '<p class="plain"></p>'; s.plain = tl.firstChild; }
    s.plain.textContent = tail;
  } else { s.plain = null; tl.innerHTML = md(tail, true, s.cite); }
}
const TOOLRE = /^(qwen2\.5(?!-coder)|qwen3|llama3\.[123]|mistral-nemo|mistral-small|mixtral|command-r|firefunction|hermes3|granite3|nemotron|gpt-oss)/i;
function canTools(model) { const c = catOf(model); return c && Array.isArray(c.tipos) ? c.tipos.includes('herramientas') : TOOLRE.test(mdl(model)); }
const MAX_TURNS = 5;                              // vueltas de herramientas como máximo
// Escribir mientras la IA responde y enviar: corta la respuesta (lo ya dicho se guarda, marcado «interrumpida», y entra en el historial) y envía lo nuevo al momento. Mismas options: no recarga el modelo.
async function interruptSend() {
  const old = streaming; if (!old || old.interrupting) return;
  old.interrupting = old.interrupted = true; stopStream();
  for (let i = 0; i < 200 && streaming === old; i++) await new Promise(r => setTimeout(r, 25));   // send() guarda la respuesta parcial antes de soltar `streaming`
  if (!streaming) send();
}
async function send(o) {
  o = o || {};
  const regen = !!o.regen, cont = !!o.cont, auto = regen || cont;
  if (streaming) {
    if (auto) return;
    if (busyHere()) { if ($('#inp').value.trim() || ATT.count()) interruptSend(); else stopStream(); }   // con texto nuevo: corta y envía; sin texto: solo para
    else toast('«' + streaming.chat.title + '» sigue generando. Espera a que termine o páralo allí.', { key: 'busy' });
    return;
  }
  bg.cancelar(); clearTimeout(bgTimer);           // un resumen en 2.º plano no debe competir con la respuesta
  if (compacting) { toast('Resumiendo la conversación…', { key: 'cmpb' }); return; }
  const inp = $('#inp'), model = $('#model').value, t0 = Date.now(), text = auto ? '' : inp.value.trim();
  if (!auto && !text && !ATT.count()) return;
  if (!model) { toast('Elige o baja un modelo primero.', { key: 'nomodel' }); return; }
  if (engine.state !== 'ready' && engine.state !== 'remote') { toast('El motor aún no está listo.', { key: 'noeng' }); return; }
  if (!auto && !ATT.gate()) return;               // adjuntos preparándose, con error o sin visión en el modelo
  if (!cur) newChat();
  const chat = cur, box = $('#thread');
  while (chat.msgs.length && chat.msgs[chat.msgs.length - 1].error) chat.msgs.pop();
  let ai, prefix = '';
  if (cont) {
    ai = chat.msgs[chat.msgs.length - 1]; if (!ai || ai.role !== 'assistant') return;
    prefix = ai.content; ai.stopped = false; ai.cut = false; ai.interrupted = false;
  } else {
    if (regen) { if (!chat.msgs.length || chat.msgs[chat.msgs.length - 1].role !== 'user') return; }
    else {
      let full = false;
      if (edit && edit.chat === chat) { chat.msgs.length = Math.min(edit.i, chat.msgs.length); chat.ctx = null; full = true; if ((chat.sumUpTo || 0) > chat.msgs.length) { chat.summary = ''; chat.sumUpTo = 0; } }
      edit = null; $('#editbar').hidden = true;
      const adj = ATT.take();
      if (!chat.msgs.length && !chat.custom) chat.title = autoTitle(text || (adj[0] && adj[0].name) || 'Adjuntos');
      chat.ts = Date.now();
      const um = adj.length ? { role: 'user', content: text, adj } : { role: 'user', content: text };
      if (chat.web && window.ZWeb) um.hoy = ZWeb.today();   // la fecha va en el mensaje del usuario (fijada al crearlo), nunca en el system prompt: no rompe la caché
      chat.msgs.push(um); inp.value = ''; autosize();
      if (!full && shown === chat && chat.msgs.length > 1 && !box.classList.contains('isempty')) box.appendChild(msgEl(um, true));
      else { renderChat(true); const ue = [...box.children].find(x => x._m === um); if (ue) ue.classList.add('new'); }
      saveUI({ sent: (UI.sent || 0) + 1 }); syncHint();
    }
    ai = { role: 'assistant', content: '' }; chat.msgs.push(ai);
  }
  if (!chats.includes(chat)) { chats.unshift(chat); lastNew = chat.id; }
  renderList();
  const findEl = () => [...box.children].find(x => x._m === ai);
  let el;
  if (cont) { el = findEl(); if (!el) { renderChat(true); el = findEl(); } } else { el = msgEl(ai, true); box.appendChild(el); }
  el.classList.add('streaming'); let body = el.querySelector('.body');
  const s = streaming = { id: 'pending', chat, cancelled: false, skip: false, t0, t1: Date.now(), stick: true, timer: 0, last: 0, done: 0, tl: null, plain: null, tick: 0, cite: !!chat.web, waiting: true, phase: '', toolsDirty: false };
  document.documentElement.classList.add('gen');  // mientras genera: sin desenfoques ni sombras caras debajo del texto que cambia
  const waitHtml = () => '<div class="wait">' + ZThink.mark(logoId()) + '<span class="loadtxt" hidden></span></div>';
  if (!cont) body.innerHTML = waitHtml();
  $('#msgs').scrollTop = $('#msgs').scrollHeight; $('#jump').hidden = true;
  syncBusy(); $('#tps').textContent = ''; let tps = '';
  const th = { c: ZThink.splitter(), got: false };
  const live = () => {                            // si se cambió de chat y se volvió, el elemento se recrea: se vuelve a enganchar
    if (el.isConnected) return true;
    const f = findEl(); if (!f) return false;
    el = f; body = f.querySelector('.body'); el.classList.add('streaming'); s.tl = null; return true;
  };
  const dirty = () => { s.toolsDirty = true; kick(); };
  const paint = () => {
    s.timer = 0; s.last = performance.now();
    if (cur !== chat || !live()) return;
    if (ai.thinking) {
      let cap = el.querySelector('.think');
      if (!cap) { cap = ZThink.capsule(ai, true, logoId()); el.insertBefore(cap, el.querySelector('.wtools') || body); }
      ZThink.paint(cap, ai, !s.th1);
    }
    if (s.toolsDirty) { s.toolsDirty = false; window.ZWeb && ZWeb.paintTools(el, ai); }
    if (ai.content) paintTail(s, body, ai.content);
    else if (ai.thinking && body.querySelector('.wait')) body.innerHTML = '';
    if (s.stick) $('#msgs').scrollTop = 1e9;
  };
  const kick = () => { if (!s.timer) s.timer = setTimeout(paint, Math.max(0, 100 - (performance.now() - s.last))); };
  const addT = t => { if (!t) return; if (!s.th0) s.th0 = Date.now(); ai.thinking = (ai.thinking || '') + t; };
  const addC = c => { if (!c) return; if (s.th0 && !s.th1) { s.th1 = Date.now(); ai.thinkSecs = Math.max(1, Math.round((s.th1 - s.th0) / 1000)); } ai.content += c; };
  const finish = () => {
    clearTimeout(s.timer); clearInterval(s.tick); document.documentElement.classList.remove('gen');
    if (s.th0 && !s.th1) { s.th1 = Date.now(); ai.thinkSecs = Math.max(1, Math.round((s.th1 - s.th0) / 1000)); }
    if (cur === chat && live()) {
      el.classList.remove('streaming');
      if (ai.thinking) { let cap = el.querySelector('.think'); if (!cap) { cap = ZThink.capsule(ai, false, logoId()); el.insertBefore(cap, el.querySelector('.wtools') || body); } ZThink.paint(cap, ai, false); }
      if (window.ZWeb) { ZWeb.paintTools(el, ai); ZWeb.paintSources(el, ai); }
      const f = el.querySelector('.mfoot'); if (f) f.innerHTML = footHtml(ai);
      const tl = s.tl && s.tl.isConnected && s.tl.parentNode === body ? s.tl : null;
      const fin = () => { if (!el.isConnected) return; if (tl && tl.isConnected) tl.innerHTML = md(ai.content.slice(s.done), false, s.cite); else body.innerHTML = md(ai.content, false, s.cite); };
      if (tl && selHits(tl)) {                    // si estás seleccionando texto, el repintado final espera a que sueltes la selección
        const w = () => { if (!selHits(tl)) { document.removeEventListener('selectionchange', w); fin(); } }; document.addEventListener('selectionchange', w);
      } else fin();
      if (s.stick) $('#msgs').scrollTop = 1e9;
    }
  };
  const abortEarly = () => {                      // cancelado antes de empezar a generar (p. ej. durante el resumen)
    clearInterval(s.tick); document.documentElement.classList.remove('gen'); streaming = null; LIVE = null; syncBusy();
    if (!cont) { const k = chat.msgs.indexOf(ai); if (k >= 0) chat.msgs.splice(k, 1); el.remove(); } else { el.classList.remove('streaming'); }
    persist(); renderList();
  };
  await refreshPlan();                            // num_ctx según la RAM libre y el modelo
  let fallback = null;
  const conOC = !!(chat.opencode && window.ZOpenCode && ZOpenCode.ok());   // OpenCode lleva su propia sesión: aquí no se resume
  if (!s.cancelled && !conOC) { try { fallback = await compactIfNeeded(chat, model, s, cont ? null : body); } catch {} }
  if (s.cancelled) { abortEarly(); return; }
  if (!cont) { body.innerHTML = waitHtml(); } s.tl = null; s.skip = false;
  const start = chat.sumUpTo || 0;
  const histRaw = fallback || (cont ? chat.msgs.slice(start) : chat.msgs.slice(start, -1));
  const hist = histRaw.filter(m => !m.error && (m.role !== 'assistant' || m.content));   // sin respuestas vacías, errores ni `thinking`
  const num = Math.min((PLAN && PLAN.num_ctx) || (eco ? 2048 : 4096), chat.ctxCap || 1e9);
  const skill = window.ZSK ? await ZSK.resolve(chat, model) : null;   // sistema, ejemplos y parámetros de la skill activa (con por_modelo)
  if (skill) chat.skillChars = skill.chars; else chat.skillChars = 0;
  const wired = await ATT.wire(hist, { num, extra: sysChars(chat) + (chat.summary || '').length });   // adjuntos → images / texto, según num_ctx
  if (s.cancelled) { abortEarly(); return; }
  // herramientas: web (si el modelo las soporta) y plugins activos; sin herramientas, internet va en modo RAG
  const conClaude = !!(chat.claude && CLAUDE_OK) || conOC;   // Claude Code y OpenCode traen sus propias herramientas (y las de ZenAI por MCP)
  const toolsOK = !conClaude && canTools(model), plug = window.ZSK && !conClaude ? await ZSK.pluginTools() : { tools: [] };
  // los modelos pequeños casi nunca deciden buscar por su cuenta (y acaban diciendo que no tienen internet):
  // con menos de 14B se busca SIEMPRE antes de responder (RAG); los grandes deciden con las herramientas
  const grande = paramsB(model) >= 14 || CFG.webModo === 'herramientas';
  let tools = [], webMode = chat.web && !conClaude ? (toolsOK && grande && CFG.webModo !== 'siempre' ? 'tools' : 'rag') : '';
  const fsOn = !conClaude && !!(chat.fs && window.ZCarpetas && ZCarpetas.hay());
  if (toolsOK) { if (webMode === 'tools') tools = tools.concat(ZWeb.toolDefs()); if (fsOn) tools = tools.concat(ZCarpetas.toolDefs()); tools = tools.concat(plug.tools); if (window.ZPreguntas && CFG.preguntas !== false) tools = tools.concat(ZPreguntas.toolDefs()); }
  else if (fsOn) toast('Para trabajar con carpetas hace falta un modelo con herramientas (qwen2.5, qwen2.5-coder, llama3.1…).', { key: 'fsnt', ms: 6000 });
  else if (plug.tools.length && !window.__plnt) { window.__plnt = true; toast('Los plugins necesitan un modelo con herramientas (qwen2.5, llama3.1…). Esta respuesta va sin ellos.', { key: 'plnt', ms: 6000 }); }
  let ragCtx = '';
  if (webMode === 'rag') {
    const lastU = hist.slice().reverse().find(m => m.role === 'user');
    s.phase = 'Pensando qué buscar…';
    const query = await consultaBusqueda(model, hist, text || (lastU && lastU.content) || '', num);
    if (s.cancelled) { abortEarly(); return; }
    s.phase = 'Buscando en internet…'; ragCtx = await ZWeb.rag({ ai, query, num, s, dirty }) || ''; s.phase = '';
    if (s.cancelled) { abortEarly(); return; }
  }
  // orden estable (sistema · skill · herramientas · ejemplos · resumen · historial · RAG antes del último mensaje): el prefijo se repite byte a byte entre turnos y Ollama reutiliza la caché KV
  hist.forEach((h, k) => { const w = wired[k]; if (h.hoy && w && w.role === 'user') wired[k] = { ...w, content: (w.content ? w.content + '\n\n' : '') + '(Hoy es ' + h.hoy + '.)' }; });   // copia: el mensaje congelado de adjuntos no se toca
  const pr = ZPerf.armarPrompt({ sistemas: [CFG.sistema, skill && skill.sistema, webMode === 'tools' ? ZWeb.systemTools() : '', fsOn && toolsOK ? ZCarpetas.systemTools() : '', toolsOK && window.ZPreguntas && CFG.preguntas !== false ? ZPreguntas.systemTools() : ''], ejemplos: skill ? skill.ejemplos : [], resumen: chat.summary, hist: wired, rag: ragCtx, cont: cont ? 'Continúa exactamente donde te quedaste, sin repetir lo anterior ni saludar.' : '' });
  const messages = pr.messages;
  const sysTok = estTok(sysChars(chat) + (chat.summary ? chat.summary.length + 20 : 0));
  const lastAdj = (() => { for (let i = hist.length - 1; i >= 0; i--) if (hist[i].adj && hist[i].adj.length) return hist[i].adj; return null; })();
  const adjTok = lastAdj ? lastAdj.reduce((n, a) => n + (a.chars ? estTok(a.chars) : 600 * Math.max(1, a.frames ? a.frames.length || 1 : 1)), 0) : 0;
  const sopts = { ...opts(num), ...(skill ? skill.params : {}) }; sopts.num_ctx = num;
  const nk = ZPerf.numKeep(pr.headChars, num); if (nk) sopts.num_keep = nk;   // si Ollama desplaza el contexto, conserva las instrucciones (no recarga el modelo)
  s.id = 'pending'; s.t1 = Date.now();
  { const cp = ctxParts(chat); LIVE = { chat, p: cp.sys + cp.hist + cp.adj, e: 0, t0: 0, tps: 0 }; PEND = 0; }
  // fase visible mientras espera: la marca ya se mueve; el texto dice qué pasa (cargando el modelo, buscando…)
  s.tick = setInterval(() => {
    if (cur !== chat || !live()) return;
    const t = body.querySelector('.loadtxt'); if (!t) return;
    const sec = Math.floor((Date.now() - s.t1) / 1000), msg = s.phase || (!th.got && sec >= 4 ? 'Cargando el modelo en memoria… ' + sec + ' s' : !th.got && sec >= 1 ? 'Pensando…' : '');
    if (msg) { t.hidden = false; t.textContent = msg; } else t.hidden = true;
  }, 500);
  syncBusy();
  const turn = (msgs, tl, useThink) => new Promise(resolve => {
    const calls = []; let content = '', got = false, reason = '';
    s.t1 = Date.now(); th.got = false; th.c = ZThink.splitter(); s.waiting = true; syncBusy();
    startStream('/api/chat', { model, messages: msgs, stream: true, ...(conOC ? { zoc: { chat } } : conClaude ? { zclaude: { chat } } : {}), ...(useThink ? { think: true } : {}), ...(tl && tl.length ? { tools: tl } : {}), keep_alive: keepAlive(), options: sopts }, d => {
      // Ollama rechaza `think` en modelos que no razonan: se reintenta sin él y se recuerda por modelo
      if (d.done && d.error && useThink && !got && !d.items.length && /think/i.test(d.error) && !/tool/i.test(d.error)) {
        NOTHINK.add(model); saveUI({ noThink: [...NOTHINK] }); turn(msgs, tl, false).then(resolve); return;
      }
      if (d.items.length) { if (!s.ft) s.ft = Date.now(); got = true; th.got = true; if (s.waiting) { s.waiting = false; syncBusy(); } }
      for (const it of d.items) {
        const m = it.message;
        if (m) {
          if (LIVE && (m.content || m.thinking)) { if (!LIVE.t0) LIVE.t0 = Date.now(); LIVE.e++; }          // cada trozo ≈ 1 token
          if (m.thinking) addT(m.thinking);
          if (m.content) { const r = th.c.push(m.content); addT(r.t); addC(r.c); content += r.c; }
          if (m.tool_calls && m.tool_calls.length) calls.push(...m.tool_calls);
          if (m.ztool) {                          // herramienta que usó OpenCode: misma tarjeta que las de ZenAI (se actualiza por key)
            const tl = (ai.tools = ai.tools || []), x = tl.find(t => t.key && t.key === m.ztool.key);
            if (x) Object.assign(x, m.ztool); else tl.push({ id: tl.length + 1, results: [], ...m.ztool });
            dirty();
          }
        }
        if (it.done) {
          reason = it.done_reason || '';
          if (it.eval_count && it.eval_duration) { tps = (it.eval_count / it.eval_duration * 1e9).toFixed(1); $('#tps').textContent = tps + ' tok/s'; }
          if (it.prompt_eval_count != null || it.eval_count != null) { chat.ctx = { p: it.prompt_eval_count || 0, e: it.eval_count || 0, num, tps: +tps || 0, model, sys: sysTok, adj: adjTok }; if (LIVE) { LIVE.p = chat.ctx.p + chat.ctx.e; LIVE.e = 0; LIVE.t0 = 0; } }   // valores exactos
        }
      }
      if (d.done) { const r = th.c.end(); addT(r.t); addC(r.c); content += r.c; }
      if (d.items.length) { kick(); if (LIVE) ctxLive(); }
      if (d.done) resolve({ calls, content, error: d.error, code: d.code, aborted: d.aborted, reason });
    }).then(id => { if (id) { s.id = id; if (s.cancelled) call('abort', id); } });
  });
  const runCall = async tc => {
    const fn = (tc && tc.function) || {}; let args = fn.arguments;
    if (typeof args === 'string') { try { args = JSON.parse(args); } catch { args = {}; } }
    const ctx = { ai, s, num, dirty, chat };
    if (window.ZCarpetas && ZCarpetas.NOMBRES.has(fn.name)) return ZCarpetas.exec(fn.name, args || {}, ctx);
    if (window.ZPreguntas && fn.name === ZPreguntas.NOMBRE) return ZPreguntas.exec(args || {}, ctx);
    return (fn.name === 'buscar_web' || fn.name === 'leer_web') ? ZWeb.exec(fn.name, args || {}, ctx) : ZSK.runTool(fn.name, args || {}, ctx);
  };
  let res = null, turns = 0, noTools = false;
  for (;;) {
    turns++;
    const lastTurn = turns > MAX_TURNS || noTools, base = ai.content.length;
    res = await turn(messages, lastTurn ? null : tools, !NOTHINK.has(model));
    if (res.error && !res.aborted && tools.length && !noTools && /support tool|tools/i.test(res.error) && !th.got) { noTools = true; turns--; toast('Este modelo no admite herramientas: respondo sin ellas.', { key: 'nt', ms: 5000 }); continue; }
    if (s.cancelled || res.error || res.aborted || !res.calls.length || lastTurn) break;
    if (ai.content.length > base) {               // el texto previo a una llamada («voy a buscar…») no forma parte de la respuesta
      ai.content = ai.content.slice(0, base); s.tl = null; s.done = 0; if (cur === chat && live() && !ai.content) body.innerHTML = waitHtml();
    }
    messages.push({ role: 'assistant', content: res.content || '', tool_calls: res.calls });
    for (const tc of res.calls) {
      if (s.cancelled) break;
      let out; try { out = await runCall(tc); } catch (e) { out = 'Error: ' + (e && e.message || e); }
      messages.push({ role: 'tool', tool_name: (tc.function && tc.function.name) || '', content: String(out) });
    }
    s.phase = ''; if (s.cancelled) break;
  }
  const err = res && res.error && !res.aborted && !s.cancelled ? res : null, stopped = s.cancelled || (res && res.aborted);
  streaming = null; LIVE = null; clearTimeout(ctxT); ctxT = 0; s.phase = ''; s.waiting = false; clearInterval(s.tick);
  const has = !!(ai.content || ai.thinking || (ai.tools && ai.tools.length));
  if (stopped && has) { ai.stopped = true; if (s.interrupted) ai.interrupted = true; }
  if (res && res.reason === 'length' && !err) ai.cut = true;
  if (err) {
    if (!cont && !ai.content && !ai.thinking && !(ai.tools && ai.tools.length)) { const k = chat.msgs.indexOf(ai); if (k >= 0) chat.msgs.splice(k, 1); }
    else ai.stopped = true;
    chat.msgs.push({ role: 'assistant', content: '', error: friendlyErr(err.error, err.code) });
  } else if (!has && !cont) { const k = chat.msgs.indexOf(ai); if (k >= 0) chat.msgs.splice(k, 1); }
  if (has || err) { if (s.ft) ai.ttft = s.ft - t0; ai.meta = (conOC ? 'OpenCode' : model) + (tps ? ' · ' + tps + ' tokens/s' : '') + (ai.ttft ? ' · ' + ZPerf.fmtPrimera(ai.ttft) : ''); }
  syncBusy();
  if (err || (!has && !cont)) { clearTimeout(s.timer); document.documentElement.classList.remove('gen'); if (cur === chat) renderChat(true); }
  else finish();
  if (!err && !stopped && !conOC) bgSched(chat, model);
  if (!conOC) warmSched(0, true);                 // con OpenCode no: volvería a cargar el modelo del chat encima del suyo
  persist(); syncCtxChip(); renderList(); ZUI.say(err ? 'Error en la respuesta' : 'Respuesta completa');
  if (!err && !stopped && Date.now() - s.t0 > 20000) call('notify', { body: 'Respuesta lista · ' + chat.title, chat: chat.id }).catch(() => {});
}
$('#msgs').addEventListener('scroll', () => {
  const b = $('#msgs'), near = b.scrollHeight - b.scrollTop - b.clientHeight < 80;
  if (streaming) { streaming.stick = near; $('#jump').hidden = near || !busyHere(); } else $('#jump').hidden = true;
}, { passive: true });
$('#jump').onclick = () => { $('#msgs').scrollTop = 1e9; if (streaming) streaming.stick = true; $('#jump').hidden = true; };
$('#composer').onsubmit = e => { e.preventDefault(); send(); };
$('#inp').onkeydown = e => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!busyHere() || $('#inp').value.trim() || ATT.count()) send(); }
  else if (e.key === 'ArrowUp' && !e.shiftKey && !e.altKey && !$('#inp').value && !e.isComposing) { if (editLast()) e.preventDefault(); }
};
$('#inp').oninput = autosize;
$('#inp').addEventListener('input', () => { if (busyHere()) syncBusy(); warmSched(300); });   // empezar a escribir: precarga el modelo si no está (debounce 300 ms)
ATT.init();                                       // adjuntos: botón +, arrastrar, pegar, vista previa (adjuntos.js)
$('#model').onchange = e => { if (e.target.value) { saveCfg({ modelo: e.target.value }); syncModelChip(); } };
$('#model-chip').onclick = () => (window.ZMenus ? ZMenus.models($('#model-chip')) : palOpen('model'));
$('#eco-chip').onclick = toggleEco;
$('#ctx-chip').onclick = () => ($('#ctx-pop').hidden ? ctxPopOpen() : ctxPopClose());
// la petición del usuario («pero busca si tiene api pq no lo sé») → una búsqueda de verdad («Ollama API documentación»),
// con el propio modelo (ya cargado) y la conversación reciente; si falla, se limpia a mano
const RELLENO = /\b(pero|pues|oye|porfa|por favor|busca(?:me)?|buscar|mira(?:me)?|en internet|en google|si|pq|porque|no lo s[eé]|no s[eé]|dime|puedes|podr[ií]as|a ver|y|es que|me|lo|la|el)\b/gi;
async function consultaBusqueda(model, hist, texto, num) {
  const recientes = hist.filter(m => m.role === 'user' || m.role === 'assistant').slice(-5).map(m => (m.role === 'user' ? 'Usuario: ' : 'Asistente: ') + String(m.content || '').replace(/\s+/g, ' ').slice(0, 500)).join('\n');
  const aMano = () => { const q = String(texto).replace(RELLENO, ' ').replace(/[¿?¡!.,]+/g, ' ').replace(/\s+/g, ' ').trim(); return q.length >= 3 ? q : String(texto).trim(); };
  try {
    const r = await call('ollama', '/api/chat', { model, stream: false, keep_alive: keepAlive(), options: { ...opts(num), num_ctx: num, temperature: 0, num_predict: 40 }, messages: [
      { role: 'system', content: 'Escribes consultas para un buscador web. Devuelves SOLO la consulta: 2 a 8 palabras clave, sin comillas ni explicaciones, en el idioma en que haya más información (normalmente inglés para temas técnicos). Usa la conversación para saber de qué se habla: si la última petición dice «eso» o «si tiene API», nombra la cosa.' },
      { role: 'user', content: 'Conversación:\n' + recientes + '\n\nÚltima petición: ' + texto + '\n\nConsulta:' }] });
    const q = String((r && r.message && r.message.content) || '').replace(/<think>[\s\S]*?<\/think>/g, '').split('\n').map(x => x.trim()).find(Boolean) || '';
    const limpia = q.replace(/^(consulta|query|búsqueda)\s*:\s*/i, '').replace(/^["'«]|["'»]$/g, '').trim();
    return limpia.length >= 3 && limpia.length <= 120 ? limpia : aMano();
  } catch { return aMano(); }
}
async function toggleEco() { await saveCfg({ ahorro: !eco }); syncEco(); toast(eco ? 'Modo Ahorro activado' : 'Modo Ahorro desactivado'); }
function syncHint() { $('.hint').classList.toggle('gone', (UI.sent || 0) >= 5); }
function syncCaps() {                             // chip Internet y chip de skill según el chat actual
  const w = $('#web-chip'), on = !!(cur && cur.web), m = $('#model').value, tools = m && canTools(m);
  w.setAttribute('aria-pressed', String(on));
  w.title = on ? (tools ? 'Internet activado: el modelo busca y lee páginas cuando lo necesita. Pulsa para desactivarlo.' : 'Internet activado: buscaré en la web antes de responder (este modelo no usa herramientas). Pulsa para desactivarlo.') : 'Dejar que ZenAI busque en internet para responder (solo en este chat)';
  w.setAttribute('aria-label', 'Internet ' + (on ? 'activado' : 'desactivado'));
  const cc = $('#claude-chip'), con = !!(cur && cur.claude); if (cc) { cc.setAttribute('aria-pressed', String(con)); cc.setAttribute('aria-label', 'Claude Code ' + (con ? 'activado' : 'desactivado')); }
  const f = $('#fs-chip'), fon = !!(cur && cur.fs);
  if (f) { f.setAttribute('aria-pressed', String(fon)); f.setAttribute('aria-label', 'Carpetas ' + (fon ? 'activadas' : 'desactivadas')); }
  if (window.ZSK) ZSK.syncChip();
  if (window.ZOpenCode) ZOpenCode.syncChip();
}
let CLAUDE_OK = false;
call('claude:detectar').then(ok => { CLAUDE_OK = !!ok; const c = $('#claude-chip'); if (c) c.hidden = !CLAUDE_OK; }).catch(() => {});
$('#claude-chip').onclick = () => {
  if (!cur) newChat(); cur.claude = !cur.claude; if (cur.claude) cur.opencode = false; syncCaps(); if (chats.includes(cur)) persist();
  toast(cur.claude ? 'Este chat habla con Claude Code (tu plan de Claude). Ve tu ZenAI: modelos, Mi info, bases de datos' + (cur.fs ? ' y tus carpetas' : '') + '.' : 'Este chat vuelve a usar el modelo local', { ms: 4200, key: 'cl' });
};
async function fsToggle() {
  if (!cur) newChat();
  await ZCarpetas.refrescar();
  if (!cur.fs && !ZCarpetas.hay()) { ZCarpetas.gestionar(() => { if (ZCarpetas.hay() && cur && !cur.fs) { cur.fs = true; syncCaps(); if (chats.includes(cur)) persist(); } }); return; }
  cur.fs = !cur.fs; syncCaps(); if (chats.includes(cur)) persist();
  const m = $('#model').value;
  toast(cur.fs ? 'Carpetas activadas: ' + ZCarpetas.lista().map(c => c.nombre).join(', ') + (m && !canTools(m) ? '. Este modelo no usa herramientas: elige uno que sí.' : '') : 'Carpetas desactivadas', { ms: 3200, key: 'fs' });
}
$('#fs-chip').onclick = () => fsToggle();
$('#fs-chip').oncontextmenu = e => { e.preventDefault(); ZCarpetas.refrescar().then(() => ZCarpetas.gestionar(syncCaps)); };
$('#web-chip').onclick = () => {
  if (!cur) newChat(); cur.web = !cur.web; syncCaps(); if (chats.includes(cur)) persist();
  const m = $('#model').value;
  toast(cur.web ? (m && !canTools(m) ? 'Internet activado. Este modelo no usa herramientas: buscaré antes de responder.' : 'Internet activado en este chat') : 'Internet desactivado', { ms: 2600, key: 'web' });
};
function syncEco() {
  const c = $('#eco-chip'); c.setAttribute('aria-pressed', String(eco));
  c.title = eco ? 'Modo Ahorro activado: poca CPU, contexto corto y sin cristal ni sombras. Las animaciones no cambian. Pulsa para desactivarlo.' : 'Modo Ahorro desactivado. Pulsa para activarlo (poca CPU y contexto corto).';
  c.setAttribute('aria-label', 'Modo Ahorro ' + (eco ? 'activado' : 'desactivado'));
  const s = $('#s-eco'); if (s) s.checked = eco;
  if (view === 'settings') renderSettings();
  refreshPlan();
}

// ---------- entrenar ----------
let examples = [{ user: '', assistant: '' }], loraFile = null;
const slug = n => { n = (n || '').toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, ''); return n ? (n.startsWith('zen-') ? n : 'zen-' + n) : ''; };
function renderEx() {
  $('#t-ex').innerHTML = examples.map((x, i) => '<div class="ex"><textarea class="in" data-i="' + i + '" data-f="user" placeholder="Pregunta" aria-label="Pregunta del ejemplo ' + (i + 1) + '">' + esc(x.user) + '</textarea><textarea class="in" data-i="' + i + '" data-f="assistant" placeholder="Respuesta" aria-label="Respuesta del ejemplo ' + (i + 1) + '">' + esc(x.assistant) + '</textarea><button class="ibtn" data-rm="' + i + '" type="button" title="Quitar ejemplo" aria-label="Quitar ejemplo ' + (i + 1) + '">' + ic('x') + '</button></div>').join('');
}
$('#t-ex').oninput = e => { const t = e.target; if (t.dataset.f) examples[+t.dataset.i][t.dataset.f] = t.value; };
$('#t-ex').onclick = e => { const b = e.target.closest('[data-rm]'); if (b) { examples.splice(+b.dataset.rm, 1); if (!examples.length) examples.push({ user: '', assistant: '' }); renderEx(); } };
$('#t-add').onclick = () => { examples.push({ user: '', assistant: '' }); renderEx(); };
$('#t-temp').oninput = e => { $('#t-temp-o').textContent = e.target.value; };
$('#t-import').onclick = async () => {
  try {
    const f = await call('pick', 'jsonl'); if (!f) return;
    const got = [];
    for (const ln of f.text.split(/\r?\n/)) { if (!ln.trim()) continue; try { const o = JSON.parse(ln); if (o && o.user && o.assistant) got.push({ user: String(o.user), assistant: String(o.assistant) }); } catch {} }
    if (!got.length) return toast('No encontré ejemplos válidos en ' + f.name);
    examples = (examples.length === 1 && !examples[0].user && !examples[0].assistant) ? got : examples.concat(got);
    renderEx(); toast(got.length + ' ejemplos importados');
  } catch (e) { toast(e.message); }
};
function runCreate(statusEl, btn, startFn) {
  btn.disabled = true; statusEl.textContent = 'Creando…';
  startFn(d => {
    for (const it of d.items) if (it.status) statusEl.textContent = it.status;
    if (d.done) {
      btn.disabled = false;
      if (d.error) statusEl.textContent = 'Error: ' + d.error; else if (!d.aborted) { statusEl.textContent = 'Modelo creado'; toast('Modelo creado'); refreshModels(); }
    }
  });
}
$('#import-model').onclick = async () => {
  let r; try { r = await call('modelo:elegir'); } catch (er) { toast(String(er.message || er).replace(/^Error invoking remote method '[^']*': (Error: )?/, ''), { ms: 6000 }); return; }
  if (!r) return;
  const sh = ZUI.sheet({ title: 'Importar modelo', html: '<p class="mut">' + esc(r.ruta) + '</p><label class="fld"><span>Nombre en ZenAI</span><input id="imp-n" class="in" spellcheck="false" value="' + esc(r.sugerido) + '"></label><p id="imp-st" class="mut" role="status"></p>',
    actions: [{ t: 'Cancelar' }, { t: 'Importar', pri: true, keep: true, run: (close, btn) => {
      const nombre = slug(sh.body.querySelector('#imp-n').value), st = sh.body.querySelector('#imp-st');
      if (!nombre) { st.textContent = 'Ponle un nombre.'; return false; }
      btn.disabled = true; st.textContent = 'Preparando…';
      const id = uid();
      handlers.set(id, d => {
        for (const it of d.items) if (it.status) st.textContent = it.status;
        if (d.done) { handlers.delete(id); btn.disabled = false; if (d.error) st.textContent = 'Error: ' + d.error; else { toast('«' + nombre + '» importado'); refreshModels(); close(); } }
      });
      call('modelo:importar', id, { ruta: r.ruta, nombre }).catch(er => { handlers.delete(id); btn.disabled = false; st.textContent = String(er.message || er).replace(/^Error invoking remote method '[^']*': (Error: )?/, ''); });
      return false;
    } }] });
};
$('#t-create').onclick = () => {
  const name = slug($('#t-name').value), base = $('#t-base').value;
  if (!name) return toast('Ponle un nombre.'); if (!base) return toast('Elige un modelo base.');
  const messages = []; for (const x of examples) if (x.user.trim() && x.assistant.trim()) messages.push({ role: 'user', content: x.user.trim() }, { role: 'assistant', content: x.assistant.trim() });
  const body = { model: name, from: base, stream: true, parameters: { temperature: +$('#t-temp').value } };
  const sys = $('#t-sys').value.trim(); if (sys) body.system = sys; if (messages.length) body.messages = messages;
  $('#t-name').value = name;
  runCreate($('#t-status'), $('#t-create'), cb => startStream('/api/create', body, cb));
};
$('#l-pick').onclick = async () => { try { const f = await call('pick', 'gguf'); if (f) { loraFile = f.file; $('#l-file').textContent = f.name; } } catch (e) { toast(e.message); } };
// ---------- receta zen-py (la ejecuta el comando zenai en segundo plano) ----------
function recetaPintar(e) {
  const run = !!(e && e.en_marcha);
  $('#r-start').hidden = run; $('#r-stop').hidden = !run;
  $('#r-start').textContent = e && (e.ejemplos_generados || e.entrenado) ? 'Continuar' : 'Empezar';
  const p = $('#r-prog'), l = $('#r-log');
  const datos = e && [['Generados', e.ejemplos_generados], ['Válidos', e.ejemplos_validos], ['Para entrenar', e.para_entrenar]].filter(([, v]) => v != null);
  p.hidden = !datos || !datos.length;
  if (!p.hidden) p.innerHTML = datos.map(([k, v]) => '<span>' + esc(k) + ' <b>' + v + '</b></span>').join('') + (e.entrenado ? '<span><b>Entrenado</b></span>' : '');
  l.hidden = !(e && e.ultimas_lineas);
  if (!l.hidden) { const abajo = l.scrollTop + l.clientHeight >= l.scrollHeight - 8; l.textContent = e.ultimas_lineas; if (abajo) l.scrollTop = l.scrollHeight; }
  $('#r-status').textContent = run ? 'En marcha…' : e && e.entrenado ? 'Listo: elige ' + recetaId() + ' en el chat.' : '';
}
// recetas: la de ejemplo (zen-py) y las tuyas (~/.zenai/recetas/<id>/receta.json)
let RECETAS_L = [];
const recetaId = () => ($('#r-id') && $('#r-id').value) || 'zen-py';
function recetaInfo() {
  const r = RECETAS_L.find(x => x.id === recetaId()); if (!r) return;
  $('#r-titulo').textContent = r.titulo;
  $('#r-desc').innerHTML = r.ejemplo ? $('#r-desc').dataset.orig || $('#r-desc').innerHTML
    : esc('Tema: ' + r.tema + '. Modelo base ' + r.base + ', profesor ' + r.profesor + '. Documentación: ' + [r.carpeta && 'tu carpeta', r.fuentes && r.fuentes + ' páginas'].filter(Boolean).join(' y ') + '. Igual que la de ejemplo: descarga, genera ejemplos, filtra, se autocorrige, entrena en tu GPU y se compara con el original. El resultado se llama ') + '<b>' + esc(r.id) + '</b>.';
}
async function recetasCargar(elegir) {
  try { RECETAS_L = await call('receta:lista'); } catch { RECETAS_L = [{ id: 'zen-py', titulo: 'ZenPy: Python y scripts de ciberseguridad', ejemplo: true }]; }
  const s = $('#r-id'), v = elegir || s.value || 'zen-py'; if (!$('#r-desc').dataset.orig) $('#r-desc').dataset.orig = $('#r-desc').innerHTML;
  s.innerHTML = RECETAS_L.map(r => '<option value="' + esc(r.id) + '">' + esc(r.titulo) + (r.ejemplo ? ' (ejemplo)' : '') + '</option>').join('');
  s.value = RECETAS_L.some(r => r.id === v) ? v : 'zen-py'; recetaInfo();
}
async function recetaNueva() {
  const ms = await ZT.modelos();
  const f = ZT.form([
    { id: 'nombre', tipo: 'texto', etiqueta: 'Nombre del modelo', info: 'El nombre con el que aparecerá tu modelo cuando termine la receta. Minúsculas, sin espacios ni tildes; si no empieza por «zen-», se lo ponemos.\n\nElige uno que diga para qué sirve, por ejemplo «zen-cocina».', placeholder: 'zen-cocina' },
    { id: 'tipo', tipo: 'lista', etiqueta: 'Qué tiene que saber hacer', info: 'Decide el tipo de ejemplos con los que aprenderá el modelo.\n\n- Responder preguntas y redactar: para conocimiento, explicaciones y textos.\n- Escribir código: para programar; los ejemplos de código que no funcionan se descartan.\n\nSi dudas, deja «Responder preguntas y redactar».', opciones: [['qa', 'Responder preguntas y redactar'], ['codigo', 'Escribir código']], def: 'qa' },
    { id: 'tema', tipo: 'texto', etiqueta: 'Tema, en una frase', info: 'El asunto del que quieres que sepa el modelo. Sirve de guía para que el profesor invente ejemplos que vengan al caso.\n\nSé concreto: «recetas de cocina española casera, con cantidades y tiempos» funciona mejor que «cocina». Una sola frase basta.', full: true, placeholder: 'recetas de cocina española casera, con cantidades y tiempos' },
    { id: 'base', tipo: 'modelo', etiqueta: 'Modelo base (el que aprende)', info: 'Es el modelo pequeño que se entrena con los ejemplos. De él dependen la calidad final y lo que tardará: uno de 7 u 8 mil millones de parámetros (7b, 8b) es lo habitual y cabe en una gráfica de 8 a 12 GB.\n\nUno más grande aprende mejor, pero necesita más memoria y tarda mucho más. Si no sabes, deja el que viene elegido.', def: ms.find(m => /qwen2\.5:7b|llama3\.1:8b/.test(m)) || ms[0] },
    { id: 'profesor', tipo: 'modelo', etiqueta: 'Profesor (escribe los ejemplos)', info: 'Es el modelo que escribe las preguntas y respuestas de las que aprenderá el base, como un profesor que prepara los apuntes.\n\nCuanto mejor sea el profesor, mejores serán los ejemplos, así que conviene uno más grande que el base (14b o más), aunque vaya lento. Si tu equipo no da más, puede ser el mismo que el base, pero el resultado será más flojo.', ayuda: 'Mejor uno más grande que el base, aunque vaya lento.', def: ms.find(m => /14b|32b|20b/.test(m)) || ms[0] },
    { id: 'carpeta', tipo: 'carpeta', etiqueta: 'Tus documentos', info: 'La carpeta con el material del que quieres que aprenda: PDF, Word, texto, Markdown, código…\n\nLos ejemplos se escriben a partir de lo que haya ahí, así que el modelo sabrá de eso y no de lo demás. Es opcional si das páginas web, pero necesitas al menos una de las dos fuentes. No se envía nada fuera de tu equipo.', ayuda: 'PDF, Word, texto, Markdown, código… de aquí saca los ejemplos.' },
    { id: 'fuentes', tipo: 'area', etiqueta: 'Páginas web (una por línea, opcional)', info: 'Direcciones de páginas de las que descargar documentación, una por línea. Úsalo si no tienes archivos propios o quieres completarlos.\n\nCuantas más páginas, más tarda la preparación. Elige las que de verdad traten tu tema; si no sabes, con 5 a 10 es suficiente.', lineas: true, filas: 3, placeholder: 'https://…' },
    { id: 'sistema', tipo: 'area', etiqueta: 'Cómo debe comportarse (opcional)', info: 'Instrucciones fijas para el modelo, como las normas que le das a un empleado: quién es, cómo habla, qué evita. Se graban en el modelo final.\n\nPuedes dejarlo vacío: la receta pone unas por defecto. Tócalo si quieres un tono concreto, como «responde siempre corto y en español».', filas: 3, avanzado: true, placeholder: 'Eres zen-cocina, un cocinero…' },
    { id: 'n', tipo: 'numero', etiqueta: 'Ejemplos por trozo de documento', info: 'Los documentos se cortan en trozos y de cada trozo el profesor escribe esta cantidad de ejemplos. Subirlo da más ejemplos, pero más repetidos y la preparación tarda más; bajarlo da menos, pero más variados.\n\nDéjalo en 4. Súbelo solo si tienes pocos documentos.', def: 4, min: 1, max: 10, avanzado: true },
    { id: 'trozosPorFuente', tipo: 'numero', etiqueta: 'Trozos por documento', info: 'Cuántos trozos se cogen como máximo de cada documento o página. Es un tope para que un archivo enorme no domine el resultado.\n\nSi lo subes, se aprovechan más los documentos largos pero tarda más. Déjalo en 8. Bájalo si tienes muchísimos documentos y quieres terminar antes.', def: 8, min: 1, max: 50, avanzado: true },
    { id: 'preguntasConstitucion', tipo: 'numero', etiqueta: 'Preguntas de autocrítica (0 = sin autocrítica)', info: 'La autocrítica es un paso en el que el modelo responde a preguntas, revisa sus propias respuestas contra unas reglas de comportamiento y se corrige, como repasar un examen. Esta cifra es cuántas preguntas se usan.\n\nMás preguntas dan un efecto más fuerte, pero alargan la receta. Déjalo en 100.', def: 100, min: 0, max: 1000, avanzado: true },
  ]);
  ZUI.sheet({ title: 'Nueva receta', node: f.el, wide: true, actions: [{ t: 'Cancelar' }, { t: 'Crear receta', pri: true, run: async (close, b) => {
    f.error(''); b.disabled = true;
    try { const r = await call('receta:crear', f.valores()); close(); await recetasCargar(r.id); recetaRefrescar(); toast('Receta «' + r.id + '» creada. Dale a Empezar cuando quieras.'); }
    catch (e) { f.error(String(e.message || e).replace(/^Error invoking remote method '[^']*': (Error: )?/, '')); }
    finally { b.disabled = false; }
    return false;
  } }] });
}
$('#r-id').onchange = () => { recetaInfo(); recetaRefrescar(); };
$('#r-nueva').onclick = () => recetaNueva().catch(e => toast(e.message));

async function recetaRefrescar() {
  if (!RECETAS_L.length) await recetasCargar();
  try { const e = await call('receta:estado', recetaId()); recetaPintar(e); clearTimeout(recetaTimer); if (e.en_marcha) recetaTimer = setTimeout(recetaRefrescar, 3000); }
  catch (err) { $('#r-status').textContent = err.message; }
}
$('#r-start').onclick = async () => {
  $('#r-start').disabled = true; $('#r-status').textContent = 'Arrancando…';
  try { await call('receta:iniciar', recetaId(), { rapido: $('#r-rapido').checked, pensar: $('#r-pensar').checked, sinEntrenar: $('#r-sin').checked }); setTimeout(recetaRefrescar, 800); }
  catch (err) { $('#r-status').textContent = err.message; }
  finally { $('#r-start').disabled = false; }
};
$('#r-stop').onclick = async () => { try { await call('receta:parar', recetaId()); $('#r-status').textContent = 'Parando tras el paso actual…'; setTimeout(recetaRefrescar, 1500); } catch (err) { $('#r-status').textContent = err.message; } };
$('#mcp-claude').onclick = async () => {
  const b = $('#mcp-claude'); b.disabled = true;
  try { await call('mcp:claude'); $('#mcp-status').textContent = 'Hecho. Cierra y vuelve a abrir Claude Desktop.'; }
  catch (err) { $('#mcp-status').textContent = err.message; }
  finally { b.disabled = false; }
};
$('#l-create').onclick = () => {
  const name = slug($('#l-name').value), base = $('#l-base').value;
  if (!loraFile) return toast('Elige el adaptador .gguf.'); if (!name) return toast('Ponle un nombre.'); if (!base) return toast('Elige el modelo base.');
  $('#l-name').value = name;
  runCreate($('#l-status'), $('#l-create'), cb => { const id = uid(); handlers.set(id, d => { cb(d); if (d.done) handlers.delete(id); }); call('lora', id, { model: name, from: base, file: loraFile }); });
};
$('#colab').onclick = () => call('open', COLAB);

// ---------- ajustes ----------
function setTheme(k) {
  if (UI.style === 'cyber') return toast('El estilo Ciberseguridad usa su propia paleta. Cambia el estilo en Ajustes para elegir un tema.', 4500);
  const T = window.ZTheme.THEMES, u = { ...window.ZTheme.DEFAULT_UI, ...UI }, patch = { theme: k };
  if (T[k].light0 && u.scheme === 'dark') { patch.scheme = 'light'; patch.al = true; }
  else if (!T[k].light0 && u.al && u.scheme === 'light') { patch.scheme = 'dark'; patch.al = false; }
  saveUI(patch);
}
function toggleScheme() {
  const dark = document.documentElement.dataset.scheme === 'dark';
  saveUI({ scheme: dark ? 'light' : 'dark', al: false }); if (view === 'settings') renderSettings();
}
function memNote() {
  const p = PLAN; if (!p) return 'Se aplica al reiniciar el motor; si lo arrancó ZenAI, se reinicia solo.';
  return 'Ahora: contexto de ' + ctxLabel(p.num_ctx) + ' con ' + esc($('#model').value) + (p.kv !== (CFG.memoria || 'q8') ? ' · el motor actual usa ' + p.kv + (p.motorPropio ? ' (se reiniciará)' : ' (no lo arrancó ZenAI: reinícialo para aplicar el cambio)') : '') + '.';
}
let setTab = 'apariencia';
const SET_TABS = [['apariencia', 'Apariencia'], ['modelo', 'Modelo'], ['internet', 'Internet'], ['opencode', 'Agentes'], ['avanzado', 'Avanzado'], ['atajos', 'Atajos']];
const ANIM_D = { full: 'Todo el movimiento: transiciones entre vistas, muelle en hojas y paleta, reflejos del cristal.', soft: 'Lo esencial, sin reflejos ni cascadas: la mejor opción en equipos modestos.', none: 'Sin movimiento: solo cambios de color y avisos con un fundido breve.' };
// selectores deslizantes: una píldora se desplaza (transform) bajo el botón activo
function segSync(root) {
  (root || document).querySelectorAll('.seg').forEach(g => {
    let p = g.querySelector('.pill'); if (!p) { p = document.createElement('i'); p.className = 'pill'; p.setAttribute('aria-hidden', 'true'); g.prepend(p); }
    const a = g.querySelector('button.on'); if (!a || !a.offsetWidth) return;
    p.style.setProperty('--x', a.offsetLeft + 'px'); p.style.setProperty('--w', a.offsetWidth + 'px');
    if (!g.classList.contains('ready')) requestAnimationFrame(() => g.classList.add('ready'));
  });
}
function tabsInd(box) {
  if (!box) return; let i = box.querySelector('.vind'); if (!i) { i = document.createElement('i'); i.className = 'vind'; box.appendChild(i); }
  const a = box.querySelector('[aria-selected=true]'); if (a && a.offsetWidth) { i.style.setProperty('--x', a.offsetLeft + 'px'); i.style.setProperty('--w', a.offsetWidth + 'px'); }
}
function tabsHtml(list, cur, extra) { return list.map(([k, l, n]) => '<button class="vtab" type="button" role="tab" data-t="' + k + '" aria-selected="' + (k === cur) + '" tabindex="' + (k === cur ? 0 : -1) + '">' + l + (n != null ? ' <small>' + n + '</small>' : '') + '</button>').join(''); }
document.addEventListener('keydown', e => {      // ← → entre pestañas (role=tablist)
  const t = e.target.closest && e.target.closest('.vtab'); if (!t || (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft')) return;
  const all = [...t.parentElement.querySelectorAll('.vtab')], i = all.indexOf(t), n = all[(i + (e.key === 'ArrowRight' ? 1 : all.length - 1)) % all.length];
  e.preventDefault(); n.click(); n.focus();
});
function setSetTab(k) {
  setTab = k;
  $$('#set-tabs .vtab').forEach(t => { const on = t.dataset.t === k; t.setAttribute('aria-selected', String(on)); t.tabIndex = on ? 0 : -1; });
  $$('#set-body .spane').forEach(p => { p.hidden = p.dataset.sec !== k; });
  tabsInd($('#set-tabs')); segSync($('#set-body')); syncRanges($('#set-body')); $('#set-scroll').scrollTop = 0;
}
$('#set-tabs').onclick = e => { const t = e.target.closest('.vtab'); if (t) setSetTab(t.dataset.t); };
function renderSettings() {
  const body = $('#set-body'), scr = $('#set-scroll'), top = scr.scrollTop, ae = document.activeElement; let fk = null;
  if (ae && body.contains(ae)) fk = ae.dataset.theme ? '[data-theme="' + ae.dataset.theme + '"]' : ae.dataset.logoId ? '[data-logo-id="' + ae.dataset.logoId + '"]' : ae.dataset.fontId != null ? '[data-font-id="' + ae.dataset.fontId + '"]' : ae.dataset.seg ? '[data-seg="' + ae.dataset.seg + '"][data-v="' + ae.dataset.v + '"]' : ae.id ? '#' + ae.id : null;
  const T = window.ZTheme.THEMES, u = { ...window.ZTheme.DEFAULT_UI, ...UI }, schemeNow = document.documentElement.dataset.scheme;
  const cv = k => String(k === 'memoria' ? (CFG.memoria || 'q8') : k === 'buscador' ? (CFG.buscador || 'ddg') : u[k]);
  const seg = (k, label, o, w) => '<div class="seg' + (w ? ' wide' : '') + '" role="radiogroup" aria-label="' + label + '">' + o.map(([v, l]) => '<button type="button" role="radio" aria-checked="' + (cv(k) === v) + '" data-seg="' + k + '" data-v="' + v + '"' + (cv(k) === v ? ' class="on"' : '') + '>' + l + '</button>').join('') + '</div>';
  const rng = (k, min, max, unit, label) => '<input type="range" data-rng="' + k + '" data-peek="' + k + '" data-unit="' + unit + '" min="' + min + '" max="' + max + '" value="' + u[k] + '" aria-label="' + label + '"><output class="mono">' + u[k] + unit + '</output>';
  const row = (l, d, c, cls) => '<div class="srow' + (cls || '') + '"><div class="sl"><b>' + l + '</b>' + (d ? '<small>' + d + '</small>' : '') + '</div><div class="sc">' + c + '</div></div>';
  const tgl = (id, on, label, extra) => '<label class="tgl"><input type="checkbox" role="switch" id="' + id + '" aria-label="' + label + '"' + (extra || '') + (on ? ' checked' : '') + '><i></i></label>';
  const key = (l, k) => '<div class="srow"><div class="sl"><b>' + l + '</b></div><div class="sc krow">' + k.map(x => '<kbd>' + x + '</kbd>').join('') + '</div></div>';
  const pane = (k, h) => '<div class="spane" data-sec="' + k + '"' + (setTab === k ? '' : ' hidden') + '>' + h + '</div>';
  const rm = document.documentElement.dataset.anim === 'none' && u.anim !== 'none';
  const apar =
    '<h3 class="gt">Apariencia</h3><div class="group">' +
    (u.style === 'cyber' ? '<div class="srow stack"><div class="cy-pal" aria-label="Paleta del estilo"><span class="tp cy-tp" style="--b:' + window.ZTheme.CYBER[schemeNow].bg + ';--c:' + window.ZTheme.CYBER[schemeNow].s2 + ';--a:' + (schemeNow === 'light' ? window.ZTheme.CYBER.accL : window.ZTheme.CYBER.acc) + ';--a2:' + (schemeNow === 'light' ? window.ZTheme.CYBER.acc2L : window.ZTheme.CYBER.acc2) + ';--m:' + window.ZTheme.CYBER[schemeNow].tx + '"><i></i><i></i></span><div class="sl"><b>Paleta Ciberseguridad</b><small>Fósforo verde y ámbar de alerta; en claro, papel de informe. Los temas Zen, Sakura, Bosque, Noche y Papel se eligen con el estilo Normal o Pixel art.</small></div></div></div>' : '<div class="srow stack"><div class="themes" role="radiogroup" aria-label="Tema">' + Object.entries(T).map(([k, t]) => {
      const p = t[schemeNow] || t.dark, acc = schemeNow === 'light' ? t.accL : t.acc;
      return '<button class="tcard' + (u.theme === k ? ' on' : '') + '" data-theme="' + k + '" type="button" role="radio" aria-checked="' + (u.theme === k) + '"><span class="tp" style="--b:' + p.bg + ';--c:' + p.s2 + ';--a:' + acc + ';--a2:' + t.acc2 + ';--m:' + p.tx + '"><i></i><i></i></span><b>' + t.name + '</b><small>' + t.desc + '</small></button>';
    }).join('') + '</div></div>') +
    row('Estilo', 'Un solo toque cambia fuente, esquinas y logo', seg('style', 'Estilo', [['normal', 'Normal'], ['pixel', 'Pixel art'], ['cyber', 'Ciberseguridad']])) +
    '<div class="srow stack"><div class="sl"><b>Logo</b><small>Se ve en la app y en el icono del Dock o de la barra de tareas</small></div><div class="logos" role="radiogroup" aria-label="Logo">' + LOGOS.map(([id, n]) =>
      '<button class="lcard' + (logoId() === id ? ' on' : '') + '" type="button" role="radio" aria-checked="' + (logoId() === id) + '" data-logo-id="' + id + '"><img src="' + logoSrc(id) + '" alt="" width="40" height="40"><span>' + n + '</span></button>').join('') + '</div></div>' +
    row('Claro / oscuro', 'Auto sigue al sistema', seg('scheme', 'Esquema', [['auto', 'Auto'], ['light', 'Claro'], ['dark', 'Oscuro']])) +
    row('Acento propio', 'Cambia el color principal del tema', '<input type="color" id="s-acc" value="' + (/^#/.test(u.accent) ? u.accent : '#7cffc4') + '" aria-label="Color de acento"><button class="btn sm" id="s-acc-r" type="button">Quitar</button>') +
    row('Opacidad del fondo', 'Más baja deja ver el escritorio (Mac y Windows)', rng('ga', 30, 100, '%', 'Opacidad del fondo')) +
    '<div class="srow stack"><div class="sl"><b>Tipografía</b><small>Todas van incluidas en la app, sin descargar nada. «Según el estilo» deja la que trae Normal, Pixel o Ciberseguridad.</small></div><div class="fonts" role="radiogroup" aria-label="Tipografía">' +
    [['', { name: 'Según el estilo', stack: '' }]].concat(Object.entries(window.ZTheme.FONTS)).map(([id, f]) => '<button class="fcard' + ((u.font || '') === id ? ' on' : '') + '" type="button" role="radio" aria-checked="' + ((u.font || '') === id) + '" data-font-id="' + id + '"><span class="fa"' + (f.stack ? ' style="font-family:' + esc(f.stack) + '"' : '') + '>Aa</span><span class="fn">' + f.name + '</span></button>').join('') + '</div></div>' +
    row('Tamaño de letra del chat', 'De 13 a 19 px', '<input type="range" data-rng="fsize" data-unit=" px" min="13" max="19" step="1" value="' + (u.fsize >= 13 && u.fsize <= 19 ? u.fsize : 15) + '" aria-label="Tamaño de letra del chat"><output class="mono">' + (u.fsize >= 13 && u.fsize <= 19 ? u.fsize : 15) + ' px</output><button class="btn sm" id="s-fs-r" type="button">Por defecto</button>') +
    '<div class="srow stack"><div class="fprev" aria-label="Vista previa"><div class="msg user">¿Me explicas qué es un contexto de 8k?</div><div class="msg ai"><div class="body"><p><b>Claro.</b> Es la memoria de trabajo del modelo: cuánto texto puede tener presente a la vez. <code>8k</code> son unos 8.000 tokens.</p></div></div></div></div></div>' +
    '<h3 class="gt">Animaciones</h3><div class="group">' +
    '<div class="srow stack"><div class="sl"><b>Animaciones</b><small id="s-anim-d">' + ANIM_D[u.anim] + '</small></div>' + seg('anim', 'Animaciones', [['full', 'Completas'], ['soft', 'Suaves'], ['none', 'Ninguna']], true) +
    '<small class="mut" id="s-anim-n">' + (rm ? 'Tu sistema pide reducir el movimiento: se aplica «Ninguna» aunque elijas otra.' : 'Es independiente del modo Ahorro: Ahorro recorta consumo (cristal, sombras), no el movimiento.') + '</small></div>' +
    row('Cristal líquido', eco ? 'Modo Ahorro: se muestra como cristal simple' : 'Brillo en los bordes y reflejos en la búsqueda, la franja superior, la paleta y los avisos', tgl('s-glass', u.glass !== false, 'Cristal líquido')) + '</div>';
  const mod =
    '<h3 class="gt">Rendimiento</h3><div class="group">' +
    row('Modo Ahorro', 'Poca CPU, contexto de hasta 8k, sin cristal ni sombras grandes. No cambia las animaciones.', tgl('s-eco', !!CFG.ahorro, 'Modo Ahorro')) +
    '<div class="srow stack"><div class="sl"><b>Memoria</b><small>Cuánta RAM gasta el contexto de la conversación. Equilibrado la reduce a la mitad sin apenas perder calidad; Máximo contexto cabe cuatro veces más texto.</small></div>' +
    seg('memoria', 'Memoria', [['q8', 'Equilibrado (q8)'], ['q4', 'Máximo contexto (q4)'], ['f16', 'Máxima calidad (f16)']], true) +
    '<small class="mut" id="s-mem-o">' + memNote() + '</small></div>' +
    row('Priorizar modelos sin censura', 'En Modelos y Skills salen primero los que no rechazan peticiones', tgl('s-unc', CFG.sinCensuraPrimero !== false, 'Priorizar modelos sin censura')) + '</div>' +
    '<h3 class="gt">Comportamiento del modelo</h3><div class="group">' +
    '<div class="srow stack"><div class="sl"><b>Instrucciones fijas</b><small>Se envían al inicio de cada chat</small></div><textarea class="in" id="s-sys" rows="3" aria-label="Instrucciones fijas" placeholder="Responde siempre en español, claro y breve.">' + esc(CFG.sistema || '') + '</textarea></div>' +
    row('Temperatura', 'Baja: más preciso. Alta: más creativo', '<input type="range" id="s-temp" min="0" max="1.5" step="0.1" value="' + (CFG.temp ?? 0.7) + '" aria-label="Temperatura"><output class="mono" id="s-temp-o">' + (CFG.temp ?? 0.7) + '</output>') +
    row('Host de Ollama', 'Déjalo vacío para usar este equipo', '<input class="in" id="s-host" value="' + esc(CFG.host || '') + '" spellcheck="false" placeholder="http://127.0.0.1:11434" aria-label="Host de Ollama"><button class="btn sm" id="s-host-ok" type="button">Aplicar</button>', ' wide') + '</div>';
  const bus = CFG.buscador || 'ddg';
  const web =
    '<h3 class="gt">Buscador</h3><div class="group">' +
    '<div class="srow stack"><div class="sl"><b>Buscador para el chip Internet</b><small>Sin clave y sin cuenta por defecto. Todo pasa por el proceso principal: la interfaz no se conecta a nada.</small></div>' + seg('buscador', 'Buscador', [['ddg', 'DuckDuckGo'], ['searxng', 'SearXNG propio'], ['brave', 'Brave Search']], true) + '</div>' +
    (bus === 'searxng' ? row('Dirección de tu SearXNG', 'Una instancia tuya o de confianza, con JSON activado', '<input class="in" id="s-web-url" value="' + esc(CFG.searxUrl || '') + '" spellcheck="false" placeholder="https://searx.mi-casa.lan" aria-label="Dirección de SearXNG"><button class="btn sm" id="s-web-ok" type="button">Aplicar</button>', ' wide') : '') +
    (bus === 'brave' ? row('Clave de Brave Search', 'Se guarda solo en este equipo (~/.zenai/config.json); nunca sale de aquí', '<input class="in" id="s-web-key" type="password" value="' + esc(CFG.braveKey || '') + '" spellcheck="false" autocomplete="off" placeholder="BSA…" aria-label="Clave de Brave Search"><button class="btn sm" id="s-web-ok" type="button">Aplicar</button>', ' wide') : '') + '</div>' +
    '<h3 class="gt">Cómo funciona</h3><div class="group"><div class="srow stack"><div class="sl"><small>Con un modelo que usa herramientas (Qwen 2.5, Llama 3.1…) el propio modelo decide cuándo buscar y qué páginas leer, hasta 5 veces por respuesta. Con los demás, ZenAI busca primero, lee 2 o 3 resultados y se los da numerados. En ambos casos verás las fuentes bajo la respuesta.</small></div></div></div>';
  const avz =
    '<h3 class="gt">Ajuste fino del cristal</h3><div class="group">' +
    row('Refracción', u.corners === 'pixel' ? 'No se usa con las esquinas pixel' : eco ? 'Desactivada en modo Ahorro' : 'Desplaza un poco lo que hay detrás de la paleta', tgl('s-refr', u.refr !== false, 'Refracción', (u.glass === false || eco || u.corners === 'pixel') ? ' disabled' : '')) +
    row('Cristal del compositor', 'La caja de escribir, la paleta y los avisos. Más bajo, más transparente', rng('gk', 20, 100, '%', 'Opacidad del cristal del compositor')) +
    row('Cristal de la búsqueda y la cabecera', 'La búsqueda de la barra lateral y la franja superior del chat', rng('gt', 20, 100, '%', 'Opacidad del cristal de la búsqueda y la cabecera')) +
    row('Desenfoque', 'Del cristal; con menos de 35% de opacidad desaparece', rng('gb', 0, 30, 'px', 'Desenfoque')) +
    row('Valores por defecto', 'Vuelve a las opacidades y al desenfoque originales del cristal', '<button class="btn sm" id="s-glass-r" type="button">Restablecer</button>') + '</div>' +
    '<h3 class="gt">Terminal y versión</h3><div class="group">' +
    row('Comando <span class="mono">zenai</span>', '<span id="s-cli-o">Úsalo desde cualquier terminal</span>', '<button class="btn sm" id="s-cli" type="button">Instalar comando de terminal</button>') +
    row('ZenAI <span id="s-ver" class="mono"></span>', '<span id="s-upd-o">Se comprueban al abrir y cada 6 horas</span>', '<button class="btn sm" id="s-upd" type="button">Buscar actualizaciones</button>') + '</div>';
  const atj =
    '<h3 class="gt">Generales</h3><div class="group">' +
    key('Paleta de comandos', [sc('K')]) + key('Nuevo chat', [sc('N')]) + key('Ajustes', [sc(',')]) + key('Mostrar u ocultar barra lateral', [sc('\\')]) +
    key('Parar la respuesta', ['Esc']) + key('Editar tu último mensaje', ['↑']) + '</div>' +
    '<h3 class="gt">Lista de chats</h3><div class="group">' +
    key('Moverse por los chats', ['↑', '↓']) + key('Renombrar el chat', ['F2']) + key('Borrar el chat (con Deshacer)', ['⌫']) + key('Menú contextual', ['Shift', 'F10']) + '</div>';
  const tabs = $('#set-tabs'); if (!tabs.firstChild) tabs.innerHTML = tabsHtml(SET_TABS, setTab);
  body.innerHTML = pane('apariencia', apar) + pane('modelo', mod) + pane('internet', web) + pane('opencode', '<div id="oc-set"></div><div id="st-set"></div>') + pane('avanzado', avz) + pane('atajos', atj);
  scr.scrollTop = top; syncRanges(body); segSync(body); tabsInd(tabs);
  if (fk) { const f = body.querySelector(fk); if (f) f.focus(); }
  call('version').then(v => { const e = $('#s-ver'); if (e) e.textContent = 'v' + v; });
  if (window.ZOpenCode) ZOpenCode.ajustes($('#oc-set'));
  if (window.ZStrata) ZStrata.ajustes($('#st-set'));
}
$('#set-body').onclick = async e => {
  const t = e.target, th = t.closest('.tcard'), sg = t.closest('[data-seg]'), lg = t.closest('[data-logo-id]'), ft = t.closest('[data-font-id]');
  if (ft) { saveUI({ font: ft.dataset.fontId }); renderSettings(); }
  else if (t.id === 's-fs-r') { saveUI({ fsize: 0 }); renderSettings(); }
  else if (lg) { setLogo(lg.dataset.logoId); renderSettings(); }
  else if (th) { setTheme(th.dataset.theme); renderSettings(); }
  else if (sg) {
    const k = sg.dataset.seg, v = sg.dataset.v, grp = sg.closest('.seg'), inPlace = () => { grp.querySelectorAll('button').forEach(b => { const on = b === sg; b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on)); }); segSync(grp.parentElement); };
    if (k === 'buscador') { inPlace(); await saveCfg({ buscador: v }); renderSettings(); }
    else if (k === 'memoria') { const own = PLAN && PLAN.motorPropio; inPlace(); await saveCfg({ memoria: v }); toast(own ? 'Memoria cambiada: reiniciando el motor…' : 'Memoria guardada. Reinicia Ollama para aplicarla: el motor actual no lo arrancó ZenAI.', 4500); }
    else if (k === 'anim') { inPlace(); saveUI({ anim: v }); $('#s-anim-d').textContent = ANIM_D[v]; }
    else { if (k === 'style') setStyle(v); else saveUI(k === 'scheme' ? { scheme: v, al: false } : { [k]: v }); renderSettings(); }
  }
  else if (t.id === 's-acc-r') { saveUI({ accent: '' }); renderSettings(); }
  else if (t.id === 's-glass-r') { const D = window.ZTheme.DEFAULT_UI; saveUI({ gk: D.gk, gt: D.gt, gb: D.gb }); renderSettings(); }
  else if (t.id === 's-web-ok') { await saveCfg({ searxUrl: ($('#s-web-url') ? $('#s-web-url').value.trim() : CFG.searxUrl) || '', braveKey: ($('#s-web-key') ? $('#s-web-key').value.trim() : CFG.braveKey) || '' }); toast('Buscador guardado', { key: 'webok', ms: 1800 }); }
  else if (t.id === 's-host-ok') { await saveCfg({ host: $('#s-host').value.trim() || 'http://127.0.0.1:11434' }); call('engine:start'); toast('Host aplicado'); }
  else if (t.id === 's-cli') {
    t.disabled = true; const r = await call('cli:install'); t.disabled = false;
    $('#s-cli-o').textContent = r.error ? 'Error: ' + r.error : 'Instalado en ' + r.path + '. ' + (r.note || '');
  } else if (t.id === 's-upd') {
    $('#s-upd-o').textContent = 'Buscando…'; const r = await call('update:check');
    $('#s-upd-o').textContent = updText(r);
    if (r.nueva) showUpdate(r, true);
  }
};
$('#set-body').oninput = e => {
  const t = e.target;
  if (t.dataset.rng) { const k = t.dataset.rng; t.nextElementSibling.textContent = t.value + (t.dataset.unit || '%'); saveUI({ [k]: +t.value }); }
  else if (t.id === 's-acc') saveUI({ accent: t.value });
  else if (t.id === 's-temp') { $('#s-temp-o').textContent = t.value; }
};
$('#set-body').onchange = e => {
  const t = e.target;
  if (t.id === 's-eco') { saveCfg({ ahorro: t.checked }).then(syncEco); }
  else if (t.id === 's-pixel') saveUI({ pixel: t.checked });
  else if (t.id === 's-glass') { saveUI({ glass: t.checked }); renderSettings(); }
  else if (t.id === 's-refr') saveUI({ refr: t.checked });
  else if (t.id === 's-unc') saveCfg({ sinCensuraPrimero: t.checked }).then(renderCatalog);
  else if (t.id === 's-sys') saveCfg({ sistema: t.value });
  else if (t.id === 's-temp') saveCfg({ temp: +t.value });
};
// Actualizaciones: 'auto' (Windows, Mac, Linux AppImage) descarga, comprueba el sha256 e instala; 'deb' descarga, comprueba y abre el .deb; 'aviso' solo enlaza.
let updShown = '', updQuiet = false;
function updText(r) {
  if (r.error) return 'No se pudo comprobar (' + r.error + ')';
  if (!r.latest) return 'Aún no hay versiones publicadas.';
  if (!r.nueva) return 'Estás al día (' + r.current + ')';
  if (r.listo) return 'Nueva versión lista: ' + r.latest + '. Reinicia para actualizar.';
  return r.descargando ? 'Descargando ' + r.latest + '…' : 'Hay una nueva: ' + r.latest;
}
function banner(msg, btn, onbtn, bar) {
  const b = $('#banner'); b.hidden = false;
  b.innerHTML = '<span class="grow" id="ban-t">' + msg + '</span>' + (bar != null ? '<div class="bar"><i style="--p:' + (bar / 100) + '"></i></div>' : '') +
    (btn ? '<button class="btn sm" id="ban-go" type="button">' + btn + '</button>' : '') + '<button class="ibtn" id="ban-x" type="button" aria-label="Cerrar aviso">' + ic('x') + '</button>';
  if (btn) $('#ban-go').onclick = onbtn;
  $('#ban-x').onclick = () => { b.hidden = true; updQuiet = true; };
}
function showUpdate(r, manual) {
  const key = r.latest + (r.listo ? ':listo' : '');
  if (!manual && updShown === key) return;       // no repetir el aviso en cada comprobación
  updShown = key; updQuiet = false;
  const v = '<b>' + esc(r.latest) + '</b>', cur = r.current ? ' (tienes ' + esc(r.current) + ')' : '';
  const bajar = () => { banner('Descargando ' + v + '…', null, null, 0); call('update:download').then(x => { if (x && x.error) banner('No se pudo actualizar: ' + esc(x.error)); }); };
  if (r.listo) banner('Nueva versión lista · ' + v, 'Reiniciar y actualizar', () => call('update:install'));
  else if (r.descargando) banner('Descargando ' + v + '…', null, null, 0);
  else if (r.modo === 'auto' && r.descargable) banner('Hay una versión nueva de ZenAI: ' + v + cur + '.', 'Descargar e instalar', bajar);
  else if (r.modo === 'deb' && r.descargable) banner('Hay una versión nueva de ZenAI: ' + v + cur + '.', 'Descargar el .deb', bajar);
  else banner('Hay una versión nueva de ZenAI: ' + v + cur + '.', 'Ver descarga', () => call('open', r.url));
}
ZAPI.on('update', d => {
  if (d.phase === 'progress') {
    if (updQuiet) return;
    const t = $('#ban-t'), i = $('#banner .bar i'), txt = 'Descargando ' + (d.latest ? '<b>' + esc(d.latest) + '</b>' : 'la actualización') + '… ' + d.percent + '%';
    if (t && i && !$('#banner').hidden) { t.innerHTML = txt; bw(i, d.percent); } else banner(txt, null, null, d.percent);
    return;
  }
  updQuiet = false;
  if (d.phase === 'ready') showUpdate({ latest: d.latest, current: '', listo: true, modo: 'auto' }, true);
  else if (d.phase === 'installing') banner('Comprobada la descarga (sha256). Instalando <b>' + esc(d.latest || '') + '</b>: ZenAI se cerrará y volverá a abrirse…');
  else if (d.phase === 'deb') banner('Descarga comprobada (sha256) y abierta con el instalador de paquetes. <b>Instálala y vuelve a abrir ZenAI</b>.');
  else if (d.phase === 'error') banner('No se pudo actualizar: ' + esc(d.msg));
});
async function checkUpd() { const r = await call('update:check'); if (r && r.nueva) showUpdate(r); }

// ---------- barra de título: controles propios en Linux y Windows, semáforos en mac ----------
(() => {
  const root = document.documentElement, mx = $('#wc-max');
  const setMax = m => { root.classList.toggle('max', !!m); const t = m ? 'Restaurar' : 'Maximizar'; mx.title = t; mx.setAttribute('aria-label', t); mx.innerHTML = ic(m ? 'wres' : 'wmax'); };
  const apply = st => {                           // {max, full, material}: material=false → fondo sólido del tema (sin acrílico ni vibrancy)
    if (!st) return; setMax(st.max); root.classList.toggle('full', !!st.full); root.classList.toggle('nomat', st.material === false);
    root.classList.toggle('solid', st.material === false || (!IS_MAC && ZAPI.platform !== 'win32'));
  };
  $('#wc-min').onclick = () => call('win:min'); mx.onclick = () => call('win:max'); $('#wc-x').onclick = () => call('win:close');
  ZAPI.on('winstate', apply);
  call('win:state').then(st => st ? apply(st) : call('win:isMax').then(setMax)).catch(() => call('win:isMax').then(setMax).catch(() => {}));
  // doble clic en la franja: maximizar o restaurar (en mac lo hace el sistema)
  if (ZAPI.platform !== 'darwin') $('#topbar').addEventListener('dblclick', e => { if (!e.target.closest('button,input,select,a,.nodrag')) call('win:max'); });
})();

// ---------- paleta de comandos ----------
const pal = { el: $('#palette'), in: $('#pal-in'), list: $('#pal-list'), mode: 'root', items: [], sel: 0, prev: null };
function palCmds() {
  const A = 'Acciones', G = 'Ir a';
  return [
    { g: A, i: 'plus', t: 'Nuevo chat', kw: 'conversación', k: [sc('N')], run: startNew },
    { g: A, i: 'layers', t: 'Cambiar modelo…', kw: 'elegir usar', keep: true, run: () => palMode('model') },
    { g: A, i: 'palette', t: 'Cambiar tema…', kw: 'color apariencia zen sakura bosque noche papel', keep: true, run: () => palMode('theme') },
    { g: A, i: 'moon', t: 'Alternar claro / oscuro', kw: 'modo esquema', run: toggleScheme },
    { g: A, i: 'battery', t: 'Alternar modo Ahorro', kw: 'batería consumo', sub: eco ? 'Activado' : 'Desactivado', run: toggleEco },
    { g: A, i: 'sidebar', t: 'Mostrar u ocultar barra lateral', kw: 'panel', k: [sc('\\')], run: toggleSidebar },
    { g: A, i: 'globe', t: (cur && cur.web ? 'Desactivar' : 'Activar') + ' Internet en este chat', kw: 'buscar web navegar', run: () => $('#web-chip').click() },
    { g: A, i: 'folder', t: (cur && cur.fs ? 'Desactivar' : 'Activar') + ' carpetas en este chat', kw: 'archivos proyecto codigo editar', run: () => fsToggle() },
    { g: A, i: 'folder', t: 'Carpetas conectadas…', kw: 'conectar carpeta proyecto archivos', run: () => ZCarpetas.refrescar().then(() => ZCarpetas.gestionar(syncCaps)) },
    { g: A, i: 'sparkle', t: 'Activar una skill…', kw: 'habilidad rol instrucciones', keep: true, run: () => palMode('skill') },
    { g: A, i: 'search', t: 'Buscar en internet lo que escribo', kw: 'web google', run: () => { const t = $('#inp').value.trim(); if (!t) { toast('Escribe primero lo que quieres buscar.', { key: 'nosq' }); $('#inp').focus(); return; } if (!cur) newChat(); cur.web = true; syncCaps(); send(); } },
    { g: G, i: 'layers', t: 'Modelos', kw: 'bajar borrar instalar', run: () => tab('models') },
    { g: G, i: 'sparkle', t: 'Skills', kw: 'habilidades tienda propias ciberseguridad', run: () => tab('skills') },
    { g: G, i: 'puzzle', t: 'Plugins', kw: 'extensiones herramientas', run: () => tab('plugins') },
    { g: G, i: 'flask', t: 'Entrenar', kw: 'personalizar lora jsonl', run: () => tab('train') },
    { g: G, i: 'sliders', t: 'Ajustes', kw: 'preferencias configuración', k: [sc(',')], run: () => tab('settings') },
  ];
}
function palItems(q) {
  const toks = norm(q.trim()).split(/\s+/).filter(Boolean), hit = s => { const n = norm(s); return toks.every(t => n.includes(t)); };
  const T = window.ZTheme.THEMES, u = { ...window.ZTheme.DEFAULT_UI, ...UI }, scn = document.documentElement.dataset.scheme;
  const themeIt = (k, pre) => { const t = T[k]; return { g: 'Temas', sw: [scn === 'light' ? t.accL : t.acc, t.acc2], t: (pre || '') + t.name, sub: t.desc, on: u.theme === k, run: () => setTheme(k) }; };
  const modelIt = (m, pre) => ({ g: 'Modelos', i: 'layers', t: (pre || '') + m.name, sub: fmtGB(m.size), on: m.name === $('#model').value, run: () => useModel(m.name) });
  if (pal.mode === 'model') return models.map(m => modelIt(m)).filter(x => hit(x.t));
  if (pal.mode === 'skill') return (window.ZSK ? ZSK.installedSync() : []).map(x => ({ g: 'Skills instaladas', em: x.icono || '', i: 'sparkle', img: ZSK.iconUrl(x), t: x.nombre, sub: x.categoria || '', on: !!(cur && cur.skill && cur.skill.id === x.id), run: () => ZSK.use(x.id) })).filter(x => hit(x.t + ' ' + x.sub)).concat(hit('tienda explorar') ? [{ g: 'Más', i: 'sparkle', t: 'Explorar la tienda de Skills', run: () => tab('skills') }] : []);
  if (pal.mode === 'theme') return Object.keys(T).map(k => themeIt(k)).filter(x => hit(x.t + ' ' + x.sub));
  const chatIt = (c, g) => ({ g, i: 'chat', t: c.title, sub: dayGroup(c.ts), on: c === cur, run: () => openChat(c.id) });
  const cmds = palCmds().filter(c => hit(c.t + ' ' + (c.kw || '')));
  if (!toks.length) return cmds.concat(sortedChats().filter(c => c.msgs.length).slice(0, 5).map(c => chatIt(c, 'Chats recientes')));
  return cmds
    .concat(models.map(m => modelIt(m, 'Usar ')).filter(x => hit(x.t + ' modelo')))
    .concat((window.ZSK ? ZSK.installedSync() : []).map(x => ({ g: 'Skills', em: x.icono || '', i: 'sparkle', img: ZSK.iconUrl(x), t: 'Skill: ' + x.nombre, sub: x.categoria || '', on: !!(cur && cur.skill && cur.skill.id === x.id), run: () => ZSK.use(x.id) })).filter(x => hit(x.t + ' skill ' + x.sub)))
    .concat(Object.keys(T).map(k => themeIt(k, 'Tema ')).filter(x => hit(x.t)))
    .concat(sortedChats().filter(c => hit(c.title + ' ' + c.msgs.map(m => m.content).join(' '))).slice(0, 8).map(c => chatIt(c, 'Chats')));
}
function palRender(keep) {
  const items = pal.items = palItems(pal.in.value); if (!keep) pal.sel = 0; pal.sel = Math.min(pal.sel, Math.max(0, items.length - 1));
  let h = '', g = null;
  items.forEach((it, i) => {
    if (it.g !== g) { g = it.g; h += '<div class="pg" role="presentation">' + esc(g) + '</div>'; }
    h += '<div class="pi" role="option" id="pal-i-' + i + '" data-i="' + i + '" aria-selected="' + (i === pal.sel) + '">' +
      (it.sw ? '<span class="sw" style="--a:' + it.sw[0] + ';--a2:' + it.sw[1] + '"></span>' : it.img ? '<span class="pem">' + (window.ZSK ? ZSK.imgTag(it.img) : '<img class="zic" alt="" draggable="false" src="' + esc(it.img) + '">') + '</span>' : it.em ? '<span class="pem">' + esc(it.em) + '</span>' : ic(it.i)) + '<span class="pt">' + esc(it.t) + '</span>' +
      (it.sub ? '<span class="ps">' + esc(it.sub) + '</span>' : '') + (it.on ? ic('check', 'ok') : '') + (it.k ? it.k.map(x => '<kbd>' + esc(x) + '</kbd>').join('') : '') + '</div>';
  });
  pal.list.innerHTML = h || '<div class="pempty">' + (pal.mode === 'model' && !models.length ? 'No hay modelos instalados' : 'Sin resultados') + '</div>';
  pal.in.setAttribute('aria-activedescendant', items.length ? 'pal-i-' + pal.sel : '');
  const cr = $('#pal-crumb'); cr.hidden = pal.mode === 'root'; cr.textContent = pal.mode === 'model' ? 'Modelo' : pal.mode === 'skill' ? 'Skill' : 'Tema';
  pal.in.placeholder = pal.mode === 'model' ? 'Elige un modelo…' : pal.mode === 'theme' ? 'Elige un tema…' : pal.mode === 'skill' ? 'Elige una skill…' : 'Escribe un comando o busca chats…';
  const s = $('#pal-i-' + pal.sel); if (s) s.scrollIntoView({ block: 'nearest' });
}
function palSel(n) {
  if (!pal.items.length) return; n = (n + pal.items.length) % pal.items.length;
  const o = $('#pal-i-' + pal.sel); if (o) o.setAttribute('aria-selected', 'false');
  pal.sel = n; const s = $('#pal-i-' + n); if (s) { s.setAttribute('aria-selected', 'true'); s.scrollIntoView({ block: 'nearest' }); }
  pal.in.setAttribute('aria-activedescendant', 'pal-i-' + n);
}
function palOpen(mode) {
  if (!$('#welcome').hidden || !$('#onboard').hidden) return;
  ZUI.closeMenus(false, true);
  pal.el.classList.remove('closing'); pal.prev = document.activeElement; pal.mode = mode || 'root'; pal.in.value = ''; pal.el.hidden = false; palRender(); pal.in.focus();
}
function palClose() {
  if (pal.el.hidden) return;
  ZUI.hideAnim(pal.el);
  if (pal.prev && document.contains(pal.prev) && !pal.prev.disabled) pal.prev.focus();
}
function palMode(m) { pal.mode = m; pal.in.value = ''; palRender(); pal.in.focus(); }
function palRun(it) { if (!it) return; if (it.keep) { it.run(); return; } palClose(); it.run(); }
pal.in.oninput = () => palRender();
pal.in.onkeydown = e => {
  if (e.key === 'ArrowDown') { e.preventDefault(); palSel(pal.sel + 1); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); palSel(pal.sel - 1); }
  else if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); palRun(pal.items[pal.sel]); }
  else if (e.key === 'Backspace' && !pal.in.value && pal.mode !== 'root') { e.preventDefault(); palMode('root'); }
  else if (e.key === 'Tab') e.preventDefault();
};
pal.list.onmousemove = e => { const el = e.target.closest('.pi'); if (el && +el.dataset.i !== pal.sel) palSel(+el.dataset.i); };
pal.list.onclick = e => { const el = e.target.closest('.pi'); if (el) palRun(pal.items[+el.dataset.i]); };
pal.el.onmousedown = e => { if (e.target === pal.el) palClose(); };

// ---------- bienvenida: elegir estilo ----------
function obSelect(st) { $$('.scard').forEach(c => { const on = c.dataset.style === st; c.classList.toggle('on', on); c.setAttribute('aria-checked', String(on)); }); }
$('.styles').onclick = e => { const c = e.target.closest('.scard'); if (!c) return; setStyle(c.dataset.style); obSelect(c.dataset.style); };
$('#ob-go').onclick = () => {
  saveUI({ onboarded: true, style: UI.style || 'normal' }); $('#onboard').hidden = true;
  $('#welcome').hidden = engine.state !== 'missing'; if (!$('#welcome').hidden) $('#inst-go').focus(); else $('#inp').focus();
};

// ---------- atajos globales ----------
document.addEventListener('keydown', e => {
  if (!$('#welcome').hidden || !$('#onboard').hidden) return;
  const mod = e.metaKey || e.ctrlKey, k = e.key;
  if (mod && !e.shiftKey && !e.altKey) {
    if (k === 'k' || k === 'K') { e.preventDefault(); pal.el.hidden ? palOpen() : palClose(); return; }
    if (!pal.el.hidden) return;
    if (k === 'n' || k === 'N') { e.preventDefault(); startNew(); return; }
    if (k === ',') { e.preventDefault(); tab('settings'); return; }
    if (k === '\\' || e.code === 'Backslash') { e.preventDefault(); toggleSidebar(); return; }
  }
  if (k === 'Escape') {
    if (!pal.el.hidden) { e.preventDefault(); palClose(); }
    else if (streaming) { e.preventDefault(); stopStream(); }
    else if (edit) { e.preventDefault(); cancelEdit(); }
    else if (view !== 'chat') { e.preventDefault(); tab('chat'); }
  }
});
