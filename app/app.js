'use strict';
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const api = window.api, call = api.call;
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
const LOGOS = [['loto', 'Loto'], ['loto-pixel', 'Loto pixel'], ['enso', 'Ensō'], ['cairn', 'Cairn'], ['z-red', 'Z red'], ['recorte', 'Recorte']];
const COLAB = 'https://github.com/luckicla/ZenAI/tree/main/training';
const IS_MAC = api.platform === 'darwin';
const sc = k => (IS_MAC ? '⌘' : 'Ctrl ') + k;
let CFG = {}, UI = {}, chats = [], cur = null, models = [], engine = { state: 'starting' }, streaming = null, eco = true, view = 'chat', edit = null;
const handlers = new Map();

document.documentElement.dataset.os = IS_MAC ? 'mac' : api.platform === 'win32' ? 'win' : 'other';
if (!IS_MAC && api.platform !== 'win32') document.documentElement.classList.add('solid');
$$('[data-kbd]').forEach(e => { e.textContent = sc(e.dataset.kbd); });

// ---------- utilidades ----------
const logoId = () => (LOGOS.some(l => l[0] === (UI || {}).logo) ? UI.logo : 'loto');
const logoSrc = id => 'assets/logos/' + (id || logoId()) + '.svg';
function applyLogo() { $$('[data-logo]').forEach(i => { delete i.dataset.fb; i.src = logoSrc(); }); }
// si falta el SVG del logo elegido, se usa el logo base
document.addEventListener('error', e => { const i = e.target; if (i && i.tagName === 'IMG' && !i.dataset.fb) { i.dataset.fb = '1'; i.src = 'assets/logo.svg'; } }, true);
function setLogo(id) { if (!LOGOS.some(l => l[0] === id)) return; saveUI({ logo: id }); call('icon:set', id); applyLogo(); }
function setStyle(st) {
  saveUI(st === 'pixel' ? { style: 'pixel', corners: 'pixel', pixel: true, logo: 'loto-pixel' } : { style: 'normal', corners: 'round', pixel: false, logo: 'loto' });
  call('icon:set', logoId()); applyLogo();
}
function toast(t, ms = 3200) {
  const d = document.createElement('div'); d.className = 'toast'; d.textContent = t; $('#toasts').appendChild(d);
  setTimeout(() => d.remove(), ms);
}
function startStream(path, body, cb) {
  const id = uid();
  handlers.set(id, d => { cb(d); if (d.done) handlers.delete(id); });
  return call('stream', id, path, body).then(() => id, e => { handlers.delete(id); cb({ items: [], done: true, error: e.message }); return null; });
}
api.on('stream', d => { const h = handlers.get(d.id); if (h) h(d); });
const fmtGB = b => (b / 1e9).toFixed(b > 1e10 ? 0 : 1) + ' GB';
async function saveUI(patch) {
  UI = { ...UI, ...patch }; call('ui:set', UI);
  window.ZTheme.apply(UI, eco);
}
async function saveCfg(patch) { CFG = (await call('cfg:set', patch)) || { ...CFG, ...patch }; eco = !!CFG.ahorro; window.ZTheme.apply(UI, eco); return CFG; }
const opts = () => ({ ...(eco ? { num_thread: 2, num_ctx: 2048 } : { num_thread: 4, num_ctx: 4096 }), temperature: +CFG.temp });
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
  return esc(s).replace(/`([^`\n]+)`/g, '<code>$1</code>').replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>').replace(/(^|[\s(])\*([^*\n]+)\*/g, '$1<i>$2</i>');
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
function md(src) {
  return src.split('```').map((p, i) => {
    if (i % 2 === 0) return block(p);
    const nl = p.indexOf('\n'), lang = nl >= 0 ? p.slice(0, nl).trim() : '', code = nl >= 0 ? p.slice(nl + 1).replace(/\n$/, '') : '';
    return '<div class="code"><div class="ch"><span>' + (esc(lang) || 'código') + '</span><button class="cp" type="button">' + ic('copy') + 'Copiar</button></div><pre><code>' + hl(code, lang) + '</code></pre></div>';
  }).join('');
}

// ---------- vistas y barra lateral ----------
const TITLES = { models: 'Modelos', train: 'Entrenar', settings: 'Ajustes' };
function setTitle() {
  $('#ttl').textContent = view === 'chat' ? (cur && cur.msgs.length ? cur.title : 'Nuevo chat') : '';
}
function tab(t) {
  view = t;
  $$('.page').forEach(p => p.classList.toggle('on', p.id === 'p-' + t));
  $$('.nav').forEach(n => { const on = n.dataset.tab === t; n.classList.toggle('on', on); on ? n.setAttribute('aria-current', 'page') : n.removeAttribute('aria-current'); });
  setTitle();
  if (t === 'models') refreshModels();
  if (t === 'settings') renderSettings();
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
const toggleSidebar = () => setSidebar(!sbOpen());
$('#sb-hide').onclick = () => { setSidebar(false); $('#sb-show').focus(); };
$('#sb-show').onclick = () => { setSidebar(true); $('#sb-hide').focus(); };

// ---------- motor ----------
function showEngine(e) {
  engine = e;
  const el = $('#engine'), map = { ready: ['ok', 'Motor listo'], remote: ['ok', 'Equipo remoto'], starting: ['wait', 'Arrancando motor…'], missing: ['bad', 'Falta Ollama'], error: ['bad', e.msg || 'Motor no responde'] };
  const [c, t] = map[e.state] || ['wait', '…'];
  el.className = 'engine ' + c; el.querySelector('span').textContent = t;
  const was = !$('#welcome').hidden;
  $('#welcome').hidden = e.state !== 'missing' || !UI.onboarded;
  if (!was && !$('#welcome').hidden) $('#inst-go').focus();
  if (e.state === 'ready' || e.state === 'remote') refreshModels();
}
api.on('engine', showEngine);
$('#inst-go').onclick = async () => {
  $('#inst-go').disabled = true; $('#inst-bar').hidden = false;
  const r = await call('install:ollama');
  $('#inst-go').disabled = false;
  if (r.manual) $('#inst-msg').textContent = 'Se abrió ollama.com/download. Instálalo y pulsa «reintentar».';
};
$('#inst-retry').onclick = () => call('engine:start');
api.on('install', d => {
  const b = $('#inst-bar'), i = b.querySelector('i'), s = b.querySelector('small');
  if (d.phase === 'download') { const p = d.total ? d.got / d.total * 100 : 0; i.style.width = p + '%'; s.textContent = 'Descargando… ' + fmtGB(d.got) + (d.total ? ' de ' + fmtGB(d.total) : ''); }
  else if (d.phase === 'unzip') { i.style.width = '100%'; s.textContent = 'Instalando…'; }
  else if (d.phase === 'done') s.textContent = 'Instalado en ' + d.dest;
  else if (d.phase === 'error') $('#inst-msg').textContent = 'Error: ' + d.msg;
});

// ---------- modelos ----------
async function refreshModels() {
  try { models = ((await call('ollama', '/api/tags')).models || []).sort((a, b) => a.name.localeCompare(b.name)); } catch { models = []; }
  renderModels(); fillSelects(); if (!streaming) renderChat();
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
function syncModelChip() { $('#model-name').textContent = $('#model').value || 'Sin modelo'; }
function useModel(name) {
  const sel = $('#model'); if (![...sel.options].some(o => o.value === name)) return;
  sel.value = name; saveCfg({ modelo: name }); syncModelChip(); renderModels();
}
function renderModels() {
  const active = $('#model').value || CFG.modelo;
  $('#inst-list').innerHTML = models.length ? models.map(m =>
    '<div class="srow"><div class="sl"><b>' + esc(m.name) + (m.name === active ? '<span class="tag">En uso</span>' : '') + '</b><small>' + fmtGB(m.size) + '</small></div><div class="sc">' +
    (m.name === active ? '' : '<button class="btn sm" data-use="' + esc(m.name) + '" type="button">Usar</button>') +
    '<button class="btn sm ghost danger" data-del="' + esc(m.name) + '" type="button">Borrar</button></div></div>').join('')
    : '<div class="srow"><span class="mut">Aún no hay modelos. Baja uno de los sugeridos.</span></div>';
  $('#sugg-list').innerHTML = SUGG.map(([n, d]) =>
    '<div class="srow"><div class="sl"><b>' + n + '</b><small>' + d + '</small></div><div class="sc">' +
    (models.some(m => m.name === n) ? '<span class="tag mutd">Instalado</span>' : '<button class="btn sm" data-pull="' + n + '" type="button">Bajar</button>') + '</div></div>').join('');
}
$('#p-models').onclick = async e => {
  const d = e.target.closest('[data-del]'), p = e.target.closest('[data-pull]'), u = e.target.closest('[data-use]');
  if (u) useModel(u.dataset.use);
  if (d && confirm('¿Borrar ' + d.dataset.del + '?')) {
    try { await call('ollama', '/api/delete', { model: d.dataset.del }, 'DELETE'); toast('Borrado'); } catch (er) { toast(er.message); }
    refreshModels();
  }
  if (p) pull(p.dataset.pull);
};
$('#reload-models').onclick = refreshModels;
let pullId = null;
async function pull(name) {
  name = (name || '').trim(); if (!name || pullId) return;
  const box = $('#pull-status'), bar = box.querySelector('i'), txt = box.querySelector('small');
  box.hidden = false; bar.style.width = '0'; txt.textContent = 'Preparando ' + name + '…';
  $('#pull-stop').hidden = false; $('#pull-go').disabled = true; pullId = 'x';
  pullId = await startStream('/api/pull', { model: name, stream: true }, d => {
    for (const it of d.items) {
      if (it.total && it.completed != null) { bar.style.width = (it.completed / it.total * 100).toFixed(1) + '%'; txt.textContent = name + ' · ' + (it.completed / it.total * 100).toFixed(0) + '% · ' + fmtGB(it.completed) + ' de ' + fmtGB(it.total); }
      else if (it.status) txt.textContent = name + ' · ' + it.status;
    }
    if (d.done) {
      pullId = null; $('#pull-stop').hidden = true; $('#pull-go').disabled = false;
      if (d.error) txt.textContent = 'Error: ' + d.error; else if (d.aborted) txt.textContent = 'Parado'; else { toast(name + ' listo'); refreshModels(); }
    }
  }) || null;
}
$('#pull-go').onclick = () => pull($('#pull-name').value);
$('#pull-name').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); pull(e.target.value); } };
$('#pull-stop').onclick = () => { if (pullId && pullId !== 'x') call('abort', pullId); };

// ---------- chats ----------
let saveT = null;
const persist = () => { clearTimeout(saveT); saveT = setTimeout(() => call('chats:set', chats.slice(0, 100)), 700); };
function newChat() { cur = { id: uid(), title: 'Chat nuevo', ts: Date.now(), msgs: [] }; chats.unshift(cur); renderList(); renderChat(); return cur; }
function dayGroup(ts) {
  if (!ts) return 'Anteriores';
  const s0 = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((s0(new Date()) - s0(new Date(ts))) / 864e5);
  return diff <= 0 ? 'Hoy' : diff === 1 ? 'Ayer' : 'Anteriores';
}
const sortedChats = () => chats.slice().sort((a, b) => (b.ts || 0) - (a.ts || 0));
function renderList() {
  const q = norm($('#chatsearch').value.trim());
  const list = sortedChats().filter(c => !q || norm(c.title).includes(q) || c.msgs.some(m => norm(m.content).includes(q)));
  let h = '', g = null;
  for (const c of list) {
    const k = dayGroup(c.ts);
    if (k !== g) { g = k; h += '<div class="gl" role="presentation">' + k + '</div>'; }
    h += '<div class="chat' + (c === cur ? ' on' : '') + '" role="listitem"><button class="ct" data-id="' + c.id + '" type="button"' + (c === cur ? ' aria-current="true"' : '') + '>' + esc(c.title) + '</button><button class="x" data-x="' + c.id + '" type="button" title="Borrar chat" aria-label="Borrar chat ' + esc(c.title) + '">' + ic('x') + '</button></div>';
  }
  $('#chatlist').innerHTML = h || '<div class="none">' + (q ? 'Sin resultados' : 'Aún no hay chats') + '</div>';
  setTitle();
}
$('#chatsearch').oninput = renderList;
$('#chatsearch').onkeydown = e => { if (e.key === 'Escape' && e.target.value) { e.target.value = ''; renderList(); e.stopPropagation(); } };
function openChat(id) {
  if (streaming) return toast('Espera a que termine la respuesta.');
  const c = chats.find(k => k.id === id); if (!c) return;
  cancelEdit(); cur = c; renderList(); renderChat(); tab('chat');
}
$('#chatlist').onclick = e => {
  const x = e.target.closest('[data-x]');
  if (x) {
    if (streaming && streaming.chat && streaming.chat.id === x.dataset.x) return toast('Espera a que termine la respuesta.');
    chats = chats.filter(c => c.id !== x.dataset.x); if (cur && cur.id === x.dataset.x) { cur = chats[0] || null; cancelEdit(); }
    renderList(); renderChat(); persist(); return;
  }
  const c = e.target.closest('.ct'); if (c) openChat(c.dataset.id);
};
function startNew() {
  if (streaming) return;
  cancelEdit();
  if (!(cur && !cur.msgs.length)) newChat(); else renderChat();
  tab('chat'); $('#inp').focus();
}
$('#newchat').onclick = startNew;

function msgEl(m) {
  const d = document.createElement('div'); d.className = 'msg ' + (m.role === 'user' ? 'user' : 'ai'); d._m = m;
  if (m.role === 'user') d.textContent = m.content;
  else {
    d.innerHTML = '<div class="body">' + md(m.content) + '</div><div class="mfoot"><button class="ibtn" data-cpm type="button" title="Copiar respuesta" aria-label="Copiar respuesta">' + ic('copy') + '</button><span class="meta">' + esc(m.meta || '') + '</span></div>';
  }
  return d;
}
const greet = () => { const h = new Date().getHours(); return (h < 6 ? 'Buenas noches' : h < 13 ? 'Buenos días' : h < 21 ? 'Buenas tardes' : 'Buenas noches') + '. ¿En qué te ayudo?'; };
function renderChat() {
  const box = $('#thread'); box.innerHTML = '';
  const empty = !cur || !cur.msgs.length;
  box.classList.toggle('isempty', empty); setTitle();
  if (empty) {
    const none = !models.length && (engine.state === 'ready' || engine.state === 'remote');
    box.innerHTML = '<div class="hero"><img src="' + logoSrc() + '" data-logo width="46" height="46" alt="">' + (none
      ? '<h1 class="greet">Aún no tienes ningún modelo</h1><p class="sub">Baja uno para empezar. Todo se queda en tu equipo.</p><button class="btn pri" id="first-model" type="button">Bajar llama3.2:3b</button>'
      : '<h1 class="greet">' + greet() + '</h1><p class="sub">' + (IS_MAC ? 'Tu IA. En tu Mac. Sin nube.' : 'Tu IA. En tu ordenador. Sin nube.') + '</p><div class="ideas">' +
        IDEAS.map(([l, t]) => '<button class="idea" type="button" data-p="' + esc(t) + '"><small>' + l + '</small><span>' + esc(t) + '</span></button>').join('') + '</div>') + '</div>';
    return;
  }
  cur.msgs.forEach((m, i) => { const el = msgEl(m); if (edit && edit.chat === cur && i >= edit.i) el.classList.add('dim'); box.appendChild(el); });
  const sc2 = $('#msgs'); sc2.scrollTop = sc2.scrollHeight;
}
$('#msgs').onclick = e => {
  const idea = e.target.closest('.idea');
  if (idea) { const inp = $('#inp'); inp.value = idea.dataset.p; autosize(); send(); return; }
  if (e.target.closest('#first-model')) { tab('models'); pull('llama3.2:3b'); return; }
  const m = e.target.closest('[data-cpm]');
  if (m) { call('copy', m.closest('.msg')._m.content); m.innerHTML = ic('check'); m.style.color = 'var(--acc)'; setTimeout(() => { m.innerHTML = ic('copy'); m.style.color = ''; }, 1200); return; }
  const b = e.target.closest('.cp'); if (!b) return;
  call('copy', b.closest('.code').querySelector('code').textContent);
  b.classList.add('ok'); b.innerHTML = ic('check') + 'Copiado'; setTimeout(() => { b.classList.remove('ok'); b.innerHTML = ic('copy') + 'Copiar'; }, 1200);
};
function syncSend() { const b = $('#send'); b.disabled = !streaming && !$('#inp').value.trim(); }
function setBusy(on) {
  const b = $('#send'); b.innerHTML = ic(on ? 'stop' : 'arrow-up'); b.setAttribute('aria-label', on ? 'Parar' : 'Enviar'); b.title = on ? 'Parar (Esc)' : 'Enviar'; b.classList.toggle('busy', on); syncSend();
}
function autosize() { const t = $('#inp'); t.style.height = 'auto'; t.style.height = Math.min(t.scrollHeight, 200) + 'px'; syncSend(); }
function cancelEdit() {
  if (!edit) return;
  edit = null; $('#editbar').hidden = true; $('#inp').value = ''; autosize(); $$('#thread .msg.dim').forEach(e => e.classList.remove('dim'));
}
function editLast() {
  if (streaming || !cur) return false;
  for (let i = cur.msgs.length - 1; i >= 0; i--) {
    if (cur.msgs[i].role !== 'user') continue;
    edit = { chat: cur, i }; const inp = $('#inp'); inp.value = cur.msgs[i].content; autosize();
    inp.setSelectionRange(inp.value.length, inp.value.length);
    $('#editbar').hidden = false; $$('#thread .msg').forEach((el, k) => el.classList.toggle('dim', k >= i));
    return true;
  }
  return false;
}
$('#edit-x').onclick = () => { cancelEdit(); $('#inp').focus(); };
async function send() {
  if (streaming) { call('abort', streaming.id); return; }
  const inp = $('#inp'), text = inp.value.trim(), model = $('#model').value;
  if (!text) return;
  if (!model) { toast('Elige o baja un modelo primero.'); return; }
  if (engine.state !== 'ready' && engine.state !== 'remote') { toast('El motor aún no está listo.'); return; }
  if (!cur) newChat();
  const chat = cur;
  if (edit && edit.chat === chat) chat.msgs.length = Math.min(edit.i, chat.msgs.length);
  edit = null; $('#editbar').hidden = true;
  if (!chat.msgs.length) chat.title = text.slice(0, 40);
  chat.ts = Date.now();
  chat.msgs.push({ role: 'user', content: text });
  const ai = { role: 'assistant', content: '' }; chat.msgs.push(ai);
  inp.value = ''; autosize(); renderList(); renderChat();
  const el = msgEl(ai); el.classList.add('streaming'); $('#thread').appendChild(el);
  const body = el.querySelector('.body'), dots = '<span class="dots" aria-label="Pensando"><i></i><i></i><i></i></span>';
  body.innerHTML = dots; $('#msgs').scrollTop = $('#msgs').scrollHeight;
  const hist = chat.msgs.slice(0, -1).slice(-(eco ? 10 : 20));
  const messages = (CFG.sistema ? [{ role: 'system', content: CFG.sistema }] : []).concat(hist);
  const s = streaming = { id: null, raf: false, chat };
  setBusy(true); $('#tps').textContent = ''; let tps = '';
  const paint = () => {
    s.raf = false; const box = $('#msgs'), near = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
    if (cur === chat) { body.innerHTML = md(ai.content) || dots; if (near) box.scrollTop = box.scrollHeight; }
  };
  s.id = 'pending';
  const id = await startStream('/api/chat', { model, messages, stream: true, keep_alive: eco ? '1m' : '5m', options: opts() }, d => {
    for (const it of d.items) {
      if (it.message && it.message.content) ai.content += it.message.content;
      if (it.done && it.eval_count && it.eval_duration) { tps = (it.eval_count / it.eval_duration * 1e9).toFixed(1); $('#tps').textContent = tps + ' tok/s'; }
    }
    if (d.error) ai.content += (ai.content ? '\n\n' : '') + 'Error: ' + d.error;
    if (!s.raf) { s.raf = true; requestAnimationFrame(paint); }
    if (d.done) {
      streaming = null; setBusy(false);
      if (!ai.content) { const k = chat.msgs.indexOf(ai); if (k >= 0) chat.msgs.splice(k, 1); el.remove(); }
      else { ai.meta = model + (tps ? ' · ' + tps + ' tokens/s' : ''); el.querySelector('.meta').textContent = ai.meta; }
      el.classList.remove('streaming'); persist(); requestAnimationFrame(paint);
    }
  });
  if (id) s.id = id;
}
$('#composer').onsubmit = e => { e.preventDefault(); send(); };
$('#inp').onkeydown = e => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!streaming) send(); }
  else if (e.key === 'ArrowUp' && !e.shiftKey && !e.altKey && !$('#inp').value && !e.isComposing) { if (editLast()) e.preventDefault(); }
};
$('#inp').oninput = autosize;
$('#model').onchange = e => { if (e.target.value) { saveCfg({ modelo: e.target.value }); syncModelChip(); } };
$('#model-chip').onclick = () => palOpen('model');
$('#eco-chip').onclick = toggleEco;
async function toggleEco() { await saveCfg({ ahorro: !eco }); syncEco(); toast(eco ? 'Modo Ahorro activado' : 'Modo Ahorro desactivado'); }
function syncEco() {
  const c = $('#eco-chip'); c.setAttribute('aria-pressed', String(eco)); c.querySelector('span').textContent = eco ? 'Ahorro' : 'Normal';
  c.title = eco ? 'Modo Ahorro activado: poca CPU, contexto corto y sin efectos. Pulsa para desactivar.' : 'Modo Ahorro desactivado. Pulsa para activarlo.';
  const s = $('#s-eco'); if (s) s.checked = eco;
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
$('#l-create').onclick = () => {
  const name = slug($('#l-name').value), base = $('#l-base').value;
  if (!loraFile) return toast('Elige el adaptador .gguf.'); if (!name) return toast('Ponle un nombre.'); if (!base) return toast('Elige el modelo base.');
  $('#l-name').value = name;
  runCreate($('#l-status'), $('#l-create'), cb => { const id = uid(); handlers.set(id, d => { cb(d); if (d.done) handlers.delete(id); }); call('lora', id, { model: name, from: base, file: loraFile }); });
};
$('#colab').onclick = () => call('open', COLAB);

// ---------- ajustes ----------
function setTheme(k) {
  const T = window.ZTheme.THEMES, u = { ...window.ZTheme.DEFAULT_UI, ...UI }, patch = { theme: k };
  if (T[k].light0 && u.scheme === 'dark') { patch.scheme = 'light'; patch.al = true; }
  else if (!T[k].light0 && u.al && u.scheme === 'light') { patch.scheme = 'dark'; patch.al = false; }
  saveUI(patch);
}
function toggleScheme() {
  const dark = document.documentElement.dataset.scheme === 'dark';
  saveUI({ scheme: dark ? 'light' : 'dark', al: false }); if (view === 'settings') renderSettings();
}
function renderSettings() {
  const body = $('#set-body'), scr = $('#set-scroll'), top = scr.scrollTop, ae = document.activeElement; let fk = null;
  if (ae && body.contains(ae)) fk = ae.dataset.theme ? '[data-theme="' + ae.dataset.theme + '"]' : ae.dataset.logoId ? '[data-logo-id="' + ae.dataset.logoId + '"]' : ae.dataset.seg ? '[data-seg="' + ae.dataset.seg + '"][data-v="' + ae.dataset.v + '"]' : ae.id ? '#' + ae.id : null;
  const T = window.ZTheme.THEMES, u = { ...window.ZTheme.DEFAULT_UI, ...UI }, schemeNow = document.documentElement.dataset.scheme;
  const seg = (k, label, o) => '<div class="seg" role="radiogroup" aria-label="' + label + '">' + o.map(([v, l]) => '<button type="button" role="radio" aria-checked="' + (String(u[k]) === v) + '" data-seg="' + k + '" data-v="' + v + '"' + (String(u[k]) === v ? ' class="on"' : '') + '>' + l + '</button>').join('') + '</div>';
  const rng = (k, min, max, unit, label) => '<input type="range" data-rng="' + k + '" min="' + min + '" max="' + max + '" value="' + u[k] + '" aria-label="' + label + '"><output class="mono">' + u[k] + unit + '</output>';
  const row = (l, d, c, cls) => '<div class="srow' + (cls || '') + '"><div class="sl"><b>' + l + '</b>' + (d ? '<small>' + d + '</small>' : '') + '</div><div class="sc' + (cls === ' wide' ? '' : '') + '">' + c + '</div></div>';
  const tgl = (id, on, label, extra) => '<label class="tgl"><input type="checkbox" role="switch" id="' + id + '" aria-label="' + label + '"' + (extra || '') + (on ? ' checked' : '') + '><i></i></label>';
  const key = (l, k) => '<div class="srow"><div class="sl"><b>' + l + '</b></div><div class="sc krow">' + k.map(x => '<kbd>' + x + '</kbd>').join('') + '</div></div>';
  body.innerHTML =
    '<h3 class="gt">Apariencia</h3><div class="group">' +
    '<div class="srow stack"><div class="themes" role="radiogroup" aria-label="Tema">' + Object.entries(T).map(([k, t]) => {
      const p = t[schemeNow] || t.dark, acc = schemeNow === 'light' ? t.accL : t.acc;
      return '<button class="tcard' + (u.theme === k ? ' on' : '') + '" data-theme="' + k + '" type="button" role="radio" aria-checked="' + (u.theme === k) + '"><span class="tp" style="--b:' + p.bg + ';--c:' + p.s2 + ';--a:' + acc + ';--a2:' + t.acc2 + ';--m:' + p.tx + '"><i></i><i></i></span><b>' + t.name + '</b><small>' + t.desc + '</small></button>';
    }).join('') + '</div></div>' +
    row('Estilo', 'Un solo toque cambia fuente, esquinas y logo', seg('style', 'Estilo', [['normal', 'Normal'], ['pixel', 'Pixel art']])) +
    '<div class="srow stack"><div class="sl"><b>Logo</b><small>Se ve en la app y en el icono del Dock o de la barra de tareas</small></div><div class="logos" role="radiogroup" aria-label="Logo">' + LOGOS.map(([id, n]) =>
      '<button class="lcard' + (logoId() === id ? ' on' : '') + '" type="button" role="radio" aria-checked="' + (logoId() === id) + '" data-logo-id="' + id + '"><img src="' + logoSrc(id) + '" alt="" width="40" height="40"><span>' + n + '</span></button>').join('') + '</div></div>' +
    row('Claro / oscuro', 'Auto sigue al sistema', seg('scheme', 'Esquema', [['auto', 'Auto'], ['light', 'Claro'], ['dark', 'Oscuro']])) +
    row('Acento propio', 'Cambia el color principal del tema', '<input type="color" id="s-acc" value="' + (/^#/.test(u.accent) ? u.accent : '#7cffc4') + '" aria-label="Color de acento"><button class="btn sm" id="s-acc-r" type="button">Quitar</button>') +
    row('Opacidad del fondo', 'Más baja deja ver el escritorio (Mac y Windows)', rng('ga', 30, 100, '%', 'Opacidad del fondo')) +
    row('Desenfoque', 'En la paleta y los avisos', rng('gb', 0, 30, 'px', 'Desenfoque')) +
    row('Esquinas', null, seg('corners', 'Esquinas', [['round', 'Redondas'], ['pixel', 'Pixel']])) +
    row('Fuente pixel en títulos', 'Un toque retro, opcional', tgl('s-pixel', !!u.pixel, 'Fuente pixel en títulos')) + '</div>' +
    '<h3 class="gt">Modelo y consumo</h3><div class="group">' +
    row('Modo Ahorro', 'Poca CPU, contexto corto y sin efectos', tgl('s-eco', !!CFG.ahorro, 'Modo Ahorro')) +
    '<div class="srow stack"><div class="sl"><b>Instrucciones fijas</b><small>Se envían al inicio de cada chat</small></div><textarea class="in" id="s-sys" rows="3" aria-label="Instrucciones fijas" placeholder="Responde siempre en español, claro y breve.">' + esc(CFG.sistema || '') + '</textarea></div>' +
    row('Temperatura', 'Baja: más preciso. Alta: más creativo', '<input type="range" id="s-temp" min="0" max="1.5" step="0.1" value="' + (CFG.temp ?? 0.7) + '" aria-label="Temperatura"><output class="mono" id="s-temp-o">' + (CFG.temp ?? 0.7) + '</output>') +
    row('Host de Ollama', 'Déjalo vacío para usar este equipo', '<input class="in" id="s-host" value="' + esc(CFG.host || '') + '" spellcheck="false" placeholder="http://127.0.0.1:11434" aria-label="Host de Ollama"><button class="btn sm" id="s-host-ok" type="button">Aplicar</button>', ' wide') + '</div>' +
    '<h3 class="gt">Terminal y versión</h3><div class="group">' +
    row('Comando <span class="mono">zenai</span>', '<span id="s-cli-o">Úsalo desde cualquier terminal</span>', '<button class="btn sm" id="s-cli" type="button">Instalar comando de terminal</button>') +
    row('ZenAI <span id="s-ver" class="mono"></span>', '<span id="s-upd-o">Las actualizaciones nunca se instalan solas</span>', '<button class="btn sm" id="s-upd" type="button">Buscar actualizaciones</button>') + '</div>' +
    '<h3 class="gt">Atajos</h3><div class="group">' +
    key('Paleta de comandos', [sc('K')]) + key('Nuevo chat', [sc('N')]) + key('Ajustes', [sc(',')]) + key('Mostrar u ocultar barra lateral', [sc('\\')]) +
    key('Parar la respuesta', ['Esc']) + key('Editar tu último mensaje', ['↑']) + '</div>';
  scr.scrollTop = top; syncRanges(body);
  if (fk) { const f = body.querySelector(fk); if (f) f.focus(); }
  call('version').then(v => { const e = $('#s-ver'); if (e) e.textContent = 'v' + v; });
}
$('#set-body').onclick = async e => {
  const t = e.target, th = t.closest('.tcard'), sg = t.closest('[data-seg]'), lg = t.closest('[data-logo-id]');
  if (lg) { setLogo(lg.dataset.logoId); renderSettings(); }
  else if (th) { setTheme(th.dataset.theme); renderSettings(); }
  else if (sg) { const k = sg.dataset.seg, v = sg.dataset.v; if (k === 'style') setStyle(v); else saveUI(k === 'scheme' ? { scheme: v, al: false } : { [k]: v }); renderSettings(); }
  else if (t.id === 's-acc-r') { saveUI({ accent: '' }); renderSettings(); }
  else if (t.id === 's-host-ok') { await saveCfg({ host: $('#s-host').value.trim() || 'http://127.0.0.1:11434' }); call('engine:start'); toast('Host aplicado'); }
  else if (t.id === 's-cli') {
    t.disabled = true; const r = await call('cli:install'); t.disabled = false;
    $('#s-cli-o').textContent = r.error ? 'Error: ' + r.error : 'Instalado en ' + r.path + '. ' + (r.note || '');
  } else if (t.id === 's-upd') {
    $('#s-upd-o').textContent = 'Buscando…'; const r = await call('update:check');
    $('#s-upd-o').textContent = r.error ? 'No se pudo comprobar (' + r.error + ')' : !r.latest ? 'Aún no hay versiones publicadas.' : r.nueva ? 'Hay una nueva: ' + r.latest : 'Estás al día (' + r.current + ')';
    if (r.nueva) showUpdate(r);
  }
};
$('#set-body').oninput = e => {
  const t = e.target;
  if (t.dataset.rng) { const k = t.dataset.rng; t.nextElementSibling.textContent = t.value + (k === 'ga' ? '%' : 'px'); saveUI({ [k]: +t.value }); }
  else if (t.id === 's-acc') saveUI({ accent: t.value });
  else if (t.id === 's-temp') { $('#s-temp-o').textContent = t.value; }
};
$('#set-body').onchange = e => {
  const t = e.target;
  if (t.id === 's-eco') { saveCfg({ ahorro: t.checked }).then(syncEco); }
  else if (t.id === 's-pixel') saveUI({ pixel: t.checked });
  else if (t.id === 's-sys') saveCfg({ sistema: t.value });
  else if (t.id === 's-temp') saveCfg({ temp: +t.value });
};
function showUpdate(r) {
  const b = $('#banner'); b.hidden = false;
  b.innerHTML = '<span class="grow">Hay una versión nueva de ZenAI: <b>' + esc(r.latest) + '</b> (tienes ' + esc(r.current) + ').</span><button class="btn sm" id="ban-open" type="button">Ver descarga</button><button class="ibtn" id="ban-x" type="button" aria-label="Cerrar aviso">' + ic('x') + '</button>';
  $('#ban-open').onclick = () => call('open', r.url); $('#ban-x').onclick = () => { b.hidden = true; };
}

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
    { g: G, i: 'layers', t: 'Modelos', kw: 'bajar borrar instalar', run: () => tab('models') },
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
  if (pal.mode === 'theme') return Object.keys(T).map(k => themeIt(k)).filter(x => hit(x.t + ' ' + x.sub));
  const chatIt = (c, g) => ({ g, i: 'chat', t: c.title, sub: dayGroup(c.ts), on: c === cur, run: () => openChat(c.id) });
  const cmds = palCmds().filter(c => hit(c.t + ' ' + (c.kw || '')));
  if (!toks.length) return cmds.concat(sortedChats().filter(c => c.msgs.length).slice(0, 5).map(c => chatIt(c, 'Chats recientes')));
  return cmds
    .concat(models.map(m => modelIt(m, 'Usar ')).filter(x => hit(x.t + ' modelo')))
    .concat(Object.keys(T).map(k => themeIt(k, 'Tema ')).filter(x => hit(x.t)))
    .concat(sortedChats().filter(c => hit(c.title + ' ' + c.msgs.map(m => m.content).join(' '))).slice(0, 8).map(c => chatIt(c, 'Chats')));
}
function palRender(keep) {
  const items = pal.items = palItems(pal.in.value); if (!keep) pal.sel = 0; pal.sel = Math.min(pal.sel, Math.max(0, items.length - 1));
  let h = '', g = null;
  items.forEach((it, i) => {
    if (it.g !== g) { g = it.g; h += '<div class="pg" role="presentation">' + esc(g) + '</div>'; }
    h += '<div class="pi" role="option" id="pal-i-' + i + '" data-i="' + i + '" aria-selected="' + (i === pal.sel) + '">' +
      (it.sw ? '<span class="sw" style="--a:' + it.sw[0] + ';--a2:' + it.sw[1] + '"></span>' : ic(it.i)) + '<span class="pt">' + esc(it.t) + '</span>' +
      (it.sub ? '<span class="ps">' + esc(it.sub) + '</span>' : '') + (it.on ? ic('check', 'ok') : '') + (it.k ? it.k.map(x => '<kbd>' + esc(x) + '</kbd>').join('') : '') + '</div>';
  });
  pal.list.innerHTML = h || '<div class="pempty">' + (pal.mode === 'model' && !models.length ? 'No hay modelos instalados' : 'Sin resultados') + '</div>';
  pal.in.setAttribute('aria-activedescendant', items.length ? 'pal-i-' + pal.sel : '');
  const cr = $('#pal-crumb'); cr.hidden = pal.mode === 'root'; cr.textContent = pal.mode === 'model' ? 'Modelo' : 'Tema';
  pal.in.placeholder = pal.mode === 'model' ? 'Elige un modelo…' : pal.mode === 'theme' ? 'Elige un tema…' : 'Escribe un comando o busca chats…';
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
  pal.prev = document.activeElement; pal.mode = mode || 'root'; pal.in.value = ''; pal.el.hidden = false; palRender(); pal.in.focus();
}
function palClose() {
  pal.el.hidden = true;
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
    else if (streaming) { e.preventDefault(); call('abort', streaming.id); }
    else if (edit) { e.preventDefault(); cancelEdit(); }
    else if (view !== 'chat') { e.preventDefault(); tab('chat'); }
  }
});

// ---------- arranque ----------
(async () => {
  [CFG, UI, chats] = await Promise.all([call('cfg:get'), call('ui:get'), call('chats:get')]);
  CFG = CFG || {}; UI = UI || {}; chats = Array.isArray(chats) ? chats : [];
  chats.forEach(c => { if (!Array.isArray(c.msgs)) c.msgs = []; });
  eco = !!CFG.ahorro; window.ZTheme.apply(UI, eco);
  matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => window.ZTheme.apply(UI, eco));
  setSidebar(UI.sb !== false, false); applyLogo();
  renderEx(); renderModels(); fillSelects(); renderList(); renderChat(); syncEco(); setBusy(false); syncRanges();
  cur = null; renderList(); renderChat();
  requestAnimationFrame(() => requestAnimationFrame(() => document.documentElement.classList.remove('boot')));
  if (!UI.onboarded) { obSelect(UI.style === 'pixel' ? 'pixel' : 'normal'); $('#onboard').hidden = false; $('.scard.on').focus(); }
  showEngine(await call('engine:status'));
  setTimeout(async () => { const r = await call('update:check'); if (r && r.nueva) showUpdate(r); }, 5000);   // una sola vez al abrir
})();
