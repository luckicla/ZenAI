'use strict';
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const api = window.api, call = api.call;
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const uid = () => Math.random().toString(36).slice(2, 10);
const SUGG = [
  ['llama3.2:3b', '2 GB · inicial, rápido'], ['qwen2.5:3b', '1.9 GB · ligero, bueno en español'], ['qwen2.5:7b', '4.7 GB · más listo'],
  ['llama3.1:8b', '4.9 GB · general'], ['qwen2.5-coder:7b', '4.7 GB · programación'],
  ['dolphin-mistral:7b', '4.1 GB · sin censura'], ['dolphin-llama3:8b', '4.7 GB · sin censura'],
];
const COLAB = 'https://github.com/luckicla/ZenAI/tree/main/training';
let CFG = {}, UI = {}, chats = [], cur = null, models = [], engine = { state: 'starting' }, streaming = null, eco = true;
const handlers = new Map();

document.documentElement.dataset.os = api.platform === 'darwin' ? 'mac' : api.platform === 'win32' ? 'win' : 'other';
if (api.platform !== 'darwin' && api.platform !== 'win32') document.documentElement.classList.add('solid');

// ---------- utilidades ----------
function toast(t, ms = 3500) {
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
async function saveCfg(patch) { CFG = await call('cfg:set', patch); eco = !!CFG.ahorro; window.ZTheme.apply(UI, eco); return CFG; }
const opts = () => ({ ...(eco ? { num_thread: 2, num_ctx: 2048 } : { num_thread: 4, num_ctx: 4096 }), temperature: +CFG.temp });

// ---------- markdown básico ----------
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
    const nl = p.indexOf('\n'), lang = nl >= 0 ? p.slice(0, nl).trim() : '', code = nl >= 0 ? p.slice(nl + 1) : '';
    return '<div class="code"><div class="ch"><span>' + (esc(lang) || 'código') + '</span><button class="cp" type="button">Copiar</button></div><pre><code>' + esc(code.replace(/\n$/, '')) + '</code></pre></div>';
  }).join('');
}

// ---------- pestañas ----------
function tab(t) {
  $$('.page').forEach(p => p.classList.toggle('on', p.id === 'p-' + t));
  $$('.nav').forEach(n => n.classList.toggle('on', n.dataset.tab === t));
  if (t === 'models') refreshModels();
  if (t === 'settings') renderSettings();
}
$('#nav').onclick = e => { const b = e.target.closest('.nav'); if (b) tab(b.dataset.tab); };

// ---------- motor ----------
function showEngine(e) {
  engine = e;
  const el = $('#engine'), map = { ready: ['ok', 'Motor listo'], remote: ['ok', 'Equipo remoto'], starting: ['wait', 'Arrancando motor…'], missing: ['bad', 'Falta Ollama'], error: ['bad', e.msg || 'Motor no responde'] };
  const [c, t] = map[e.state] || ['wait', '…'];
  el.className = 'engine ' + c; el.querySelector('span').textContent = t;
  $('#welcome').hidden = e.state !== 'missing';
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
  renderModels(); fillSelects(); renderChat();
}
function fillSelects() {
  const opt = models.map(m => '<option>' + esc(m.name) + '</option>').join('') || '<option value="">(sin modelos)</option>';
  for (const id of ['#model', '#t-base', '#l-base']) {
    const sel = $(id), prev = sel.value; sel.innerHTML = opt;
    const want = id === '#model' ? CFG.modelo : (prev || CFG.modelo);
    if (models.some(m => m.name === want)) sel.value = want;
  }
}
function renderModels() {
  $('#inst-list').innerHTML = models.length ? models.map(m =>
    '<div class="li"><div class="grow"><b>' + esc(m.name) + '</b><br><small>' + fmtGB(m.size) + '</small></div><button class="btn" data-del="' + esc(m.name) + '" type="button">Borrar</button></div>').join('')
    : '<span class="mut">Aún no hay modelos. Baja uno de los sugeridos.</span>';
  $('#sugg-list').innerHTML = SUGG.map(([n, d]) =>
    '<div class="li"><div class="grow"><b>' + n + '</b><br><small>' + d + '</small></div><button class="btn" data-pull="' + n + '" type="button">' + (models.some(m => m.name === n) ? 'Instalado' : 'Bajar') + '</button></div>').join('');
}
$('#p-models').onclick = async e => {
  const d = e.target.closest('[data-del]'), p = e.target.closest('[data-pull]');
  if (d && confirm('¿Borrar ' + d.dataset.del + '?')) {
    try { await call('ollama', '/api/delete', { model: d.dataset.del }, 'DELETE'); toast('Borrado'); } catch (er) { toast(er.message); }
    refreshModels();
  }
  if (p && p.textContent === 'Bajar') pull(p.dataset.pull);
};
$('#reload-models').onclick = refreshModels;
let pullId = null;
async function pull(name) {
  name = (name || '').trim(); if (!name || pullId) return;
  const box = $('#pull-status'), bar = box.querySelector('i'), txt = box.querySelector('small');
  box.hidden = false; bar.style.width = '0'; txt.textContent = 'Preparando ' + name + '…';
  $('#pull-stop').hidden = false; $('#pull-go').disabled = true; pullId = 'x';
  let last = 0;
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
$('#pull-stop').onclick = () => { if (pullId && pullId !== 'x') call('abort', pullId); };

// ---------- chats ----------
let saveT = null;
const persist = () => { clearTimeout(saveT); saveT = setTimeout(() => call('chats:set', chats.slice(0, 100)), 700); };
function newChat() { cur = { id: uid(), title: 'Chat nuevo', ts: Date.now(), msgs: [] }; chats.unshift(cur); renderList(); renderChat(); return cur; }
function renderList() {
  $('#chatlist').innerHTML = chats.map(c => '<div class="chat' + (c === cur ? ' on' : '') + '" data-id="' + c.id + '" role="button" tabindex="0"><span>' + esc(c.title) + '</span><button class="x" data-x="' + c.id + '" type="button" title="Borrar">×</button></div>').join('');
}
$('#chatlist').onclick = e => {
  const x = e.target.closest('[data-x]');
  if (x) { chats = chats.filter(c => c.id !== x.dataset.x); if (cur && cur.id === x.dataset.x) cur = chats[0] || null; renderList(); renderChat(); persist(); return; }
  const c = e.target.closest('.chat'); if (c && !streaming) { cur = chats.find(k => k.id === c.dataset.id); renderList(); renderChat(); tab('chat'); }
};
$('#newchat').onclick = () => { if (!streaming) { if (!(cur && !cur.msgs.length)) newChat(); tab('chat'); $('#inp').focus(); } };
function msgEl(m) {
  const d = document.createElement('div'); d.className = 'msg ' + (m.role === 'user' ? 'user' : 'ai');
  if (m.role === 'user') d.textContent = m.content; else d.innerHTML = md(m.content);
  return d;
}
function renderChat() {
  const box = $('#msgs'); box.innerHTML = '';
  if (!cur || !cur.msgs.length) {
    const none = !models.length && (engine.state === 'ready' || engine.state === 'remote');
    box.innerHTML = '<div class="empty"><img src="assets/logo.svg" width="64" height="64" alt=""><p>' + (none ? 'Aún no tienes ningún modelo.' : api.platform === 'darwin' ? 'Tu IA. En tu Mac. Sin nube.' : 'Tu IA. En tu ordenador. Sin nube.') + '</p>' +
      (none ? '<p><button class="btn pri" id="first-model" type="button">Bajar llama3.2:3b</button></p>' : '') + '</div>';
    const b = $('#first-model'); if (b) b.onclick = () => { tab('models'); pull('llama3.2:3b'); };
    return;
  }
  cur.msgs.forEach(m => box.appendChild(msgEl(m)));
  box.scrollTop = box.scrollHeight;
}
$('#msgs').onclick = e => {
  const b = e.target.closest('.cp'); if (!b) return;
  call('copy', b.closest('.code').querySelector('code').textContent);
  b.textContent = 'Copiado'; setTimeout(() => { b.textContent = 'Copiar'; }, 1200);
};
function setBusy(on) { $('#send').textContent = on ? 'Parar' : 'Enviar'; }
async function send() {
  if (streaming) { call('abort', streaming.id); return; }
  const inp = $('#inp'), text = inp.value.trim(), model = $('#model').value;
  if (!text) return;
  if (!model) { toast('Elige o baja un modelo primero.'); return; }
  if (engine.state !== 'ready' && engine.state !== 'remote') { toast('El motor aún no está listo.'); return; }
  if (!cur) newChat();
  const chat = cur;
  if (!chat.msgs.length) chat.title = text.slice(0, 40);
  chat.msgs.push({ role: 'user', content: text });
  const ai = { role: 'assistant', content: '' }; chat.msgs.push(ai);
  inp.value = ''; inp.style.height = 'auto'; renderList(); renderChat();
  const el = msgEl(ai); $('#msgs').appendChild(el); el.textContent = '…';
  const hist = chat.msgs.slice(0, -1).slice(-(eco ? 10 : 20));
  const messages = (CFG.sistema ? [{ role: 'system', content: CFG.sistema }] : []).concat(hist);
  const s = streaming = { id: null, raf: false };
  setBusy(true); $('#tps').textContent = '';
  const paint = () => {
    s.raf = false; const box = $('#msgs'), near = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
    if (cur === chat) { el.innerHTML = md(ai.content) || '…'; if (near) box.scrollTop = box.scrollHeight; }
  };
  s.id = 'pending';
  const id = await startStream('/api/chat', { model, messages, stream: true, keep_alive: eco ? '1m' : '5m', options: opts() }, d => {
    for (const it of d.items) {
      if (it.message && it.message.content) ai.content += it.message.content;
      if (it.done && it.eval_count && it.eval_duration) $('#tps').textContent = (it.eval_count / it.eval_duration * 1e9).toFixed(1) + ' tok/s';
    }
    if (d.error) ai.content += (ai.content ? '\n\n' : '') + 'Error: ' + d.error;
    if (!s.raf) { s.raf = true; requestAnimationFrame(paint); }
    if (d.done) { streaming = null; setBusy(false); persist(); requestAnimationFrame(paint); }
  });
  if (id) s.id = id;
}
$('#composer').onsubmit = e => { e.preventDefault(); send(); };
$('#inp').onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); } };
$('#inp').oninput = e => { const t = e.target; t.style.height = 'auto'; t.style.height = Math.min(t.scrollHeight, 180) + 'px'; };
$('#model').onchange = e => { if (e.target.value) saveCfg({ modelo: e.target.value }); };

// ---------- entrenar ----------
let examples = [{ user: '', assistant: '' }], loraFile = null;
const slug = n => { n = (n || '').toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, ''); return n ? (n.startsWith('zen-') ? n : 'zen-' + n) : ''; };
function renderEx() {
  $('#t-ex').innerHTML = examples.map((x, i) => '<div class="ex"><textarea class="in" data-i="' + i + '" data-f="user" placeholder="Pregunta">' + esc(x.user) + '</textarea><textarea class="in" data-i="' + i + '" data-f="assistant" placeholder="Respuesta">' + esc(x.assistant) + '</textarea><button class="btn" data-rm="' + i + '" type="button">×</button></div>').join('');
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
function renderSettings() {
  const T = window.ZTheme.THEMES, u = { ...window.ZTheme.DEFAULT_UI, ...UI };
  const seg = (k, opts2) => '<div class="seg">' + opts2.map(([v, l]) => '<button type="button" data-seg="' + k + '" data-v="' + v + '"' + (String(u[k]) === v ? ' class="on"' : '') + '>' + l + '</button>').join('') + '</div>';
  const rng = (k, min, max, unit) => '<div class="row"><input type="range" data-rng="' + k + '" min="' + min + '" max="' + max + '" value="' + u[k] + '"><output class="mono">' + u[k] + unit + '</output></div>';
  $('#set-body').innerHTML =
    '<h3>Apariencia</h3><div class="panel"><div class="themes">' + Object.entries(T).map(([k, t]) =>
      '<button class="tcard' + (u.theme === k ? ' on' : '') + '" data-theme="' + k + '" type="button"><div class="sw"><i style="background:' + t.dark.bg + '"></i><i style="background:' + t.acc + '"></i><i style="background:' + t.acc2 + '"></i><i style="background:' + t.light.bg + '"></i></div><span>' + t.name + '</span></button>').join('') + '</div>' +
    '<div class="set-row"><b>Claro / oscuro</b>' + seg('scheme', [['auto', 'Auto'], ['light', 'Claro'], ['dark', 'Oscuro']]) + '</div>' +
    '<div class="set-row"><b>Acento propio</b><div class="row"><input type="color" id="s-acc" value="' + (/^#/.test(u.accent) ? u.accent : '#7cffc4') + '"><button class="btn" id="s-acc-r" type="button">Quitar</button></div></div>' +
    '<div class="set-row"><b>Transparencia</b>' + rng('ga', 30, 100, '%') + '</div>' +
    '<div class="set-row"><b>Desenfoque</b>' + rng('gb', 0, 30, 'px') + '</div>' +
    '<div class="set-row"><b>Esquinas</b>' + seg('corners', [['pixel', 'Pixel'], ['round', 'Redondas']]) + '</div>' +
    '<div class="set-row"><b>Fuente pixel en títulos</b>' + seg('pixel', [['true', 'Sí'], ['false', 'No']]) + '</div></div>' +
    '<h3>Modelo y consumo</h3><div class="panel">' +
    '<div class="set-row"><b>Modo Ahorro</b><label class="switch"><input type="checkbox" id="s-eco"' + (CFG.ahorro ? ' checked' : '') + '> Poca CPU, contexto corto y sin efectos</label></div>' +
    '<div class="set-row"><b>Instrucciones fijas</b><textarea class="in" id="s-sys" rows="3" placeholder="Se envían al inicio de cada chat">' + esc(CFG.sistema || '') + '</textarea></div>' +
    '<div class="set-row"><b>Temperatura</b><div class="row"><input type="range" id="s-temp" min="0" max="1.5" step="0.1" value="' + CFG.temp + '"><output class="mono" id="s-temp-o">' + CFG.temp + '</output></div></div>' +
    '<div class="set-row"><b>Host de Ollama</b><div class="row"><input class="in" id="s-host" value="' + esc(CFG.host) + '" spellcheck="false"><button class="btn" id="s-host-ok" type="button">Aplicar</button></div></div></div>' +
    '<h3>Terminal y versión</h3><div class="panel">' +
    '<div class="set-row"><b>Comando <span class="mono">zenai</span></b><div class="row"><button class="btn" id="s-cli" type="button">Instalar comando de terminal</button><small class="mut" id="s-cli-o"></small></div></div>' +
    '<div class="set-row"><b>ZenAI <span id="s-ver" class="mono"></span></b><div class="row"><button class="btn" id="s-upd" type="button">Buscar actualizaciones</button><small class="mut" id="s-upd-o"></small></div></div></div>';
  call('version').then(v => { const e = $('#s-ver'); if (e) e.textContent = 'v' + v; });
}
$('#set-body').onclick = async e => {
  const t = e.target, th = t.closest('[data-theme]'), sg = t.closest('[data-seg]');
  if (th) { saveUI({ theme: th.dataset.theme }); renderSettings(); }
  else if (sg) { const k = sg.dataset.seg, v = sg.dataset.v; saveUI({ [k]: k === 'pixel' ? v === 'true' : v }); renderSettings(); }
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
  if (t.id === 's-eco') saveCfg({ ahorro: t.checked });
  else if (t.id === 's-sys') saveCfg({ sistema: t.value });
  else if (t.id === 's-temp') saveCfg({ temp: +t.value });
};
function showUpdate(r) {
  const b = $('#banner'); b.hidden = false;
  b.innerHTML = '<span class="grow">Hay una versión nueva de ZenAI: <b>' + esc(r.latest) + '</b> (tienes ' + esc(r.current) + ').</span><button class="btn" id="ban-open" type="button">Ver descarga</button><button class="btn" id="ban-x" type="button">×</button>';
  $('#ban-open').onclick = () => call('open', r.url); $('#ban-x').onclick = () => { b.hidden = true; };
}

// ---------- arranque ----------
(async () => {
  [CFG, UI, chats] = await Promise.all([call('cfg:get'), call('ui:get'), call('chats:get')]);
  eco = !!CFG.ahorro; window.ZTheme.apply(UI, eco);
  matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => window.ZTheme.apply(UI, eco));
  renderEx(); renderModels(); fillSelects(); renderList(); renderChat();
  cur = null;
  showEngine(await call('engine:status'));
  setTimeout(async () => { const r = await call('update:check'); if (r.nueva) showUpdate(r); }, 5000);   // una sola vez al abrir
})();
