'use strict';
// Skills y plugins en la interfaz: tienda, instaladas, propias (editor), skill activa por chat, y herramientas de plugins
// ejecutadas en un iframe con sandbox (plugin-host.html) que solo habla por postMessage.
const ZSK = (() => {
  const E = s => ZUI.esc(s), ico = (n, c) => ZUI.ico(n, c);
  const CATS = { 'ciberseguridad': 'Ciberseguridad', 'sin-censura': 'Sin censura', escritura: 'Escritura', codigo: 'Código', estudio: 'Estudio', trabajo: 'Trabajo', negocio: 'Negocio', creatividad: 'Creatividad', vision: 'Visión', utilidades: 'Utilidades' };
  const PRIO = ['ciberseguridad', 'sin-censura'];
  const ENT = { texto: 'Texto', imagen: 'Imagen', video: 'Vídeo', archivo: 'Archivo' };
  const catName = c => CATS[c] || (c ? c.charAt(0).toUpperCase() + c.slice(1) : '');
  const msg = e => String((e && e.message) || e || 'Error').replace(/^Error invoking remote method '[^']*': (Error: )?/, '');
  const fail = (e, k) => ZUI.toast(msg(e), { kind: 'err', ms: 6000, key: k || 'zsk-err' });

  // ---------- estado ----------
  const S = { sk: { tab: 'tienda', cat: '', q: '', idx: null, loading: false, err: '' }, pl: { tab: 'tienda', idx: null, loading: false, err: '' } };
  let inst = [];                    // skills instaladas (con propia:bool)
  let plugins = [];                 // [{manifest, activo}]
  const full = {};                  // skill completa por id (para resolver en el envío)
  const instSet = () => new Set(inst.map(x => x.id));

  // ---------- iconos: SVG de la tienda / imagen propia (data URL que sirve el proceso principal); el emoji queda de respaldo ----------
  const ICON = new Map();           // 'tipo|id' → data URL ('' = no tiene) | true (pidiéndolo)
  const plEntry = id => { const a = plugins.find(p => p.manifest.id === id); return a ? { ...a.manifest, icono_url: a.icono_url } : ((S.pl.idx && (S.pl.idx.plugins || []).find(x => x.id === id)) || {}); };
  function iconUrl(x, tipo) {
    tipo = tipo || 'skills'; if (!x) return ''; if (x.icono_url) return x.icono_url;
    const id = x.id || (x.manifest && x.manifest.id); if (!id) return '';
    const a = tipo === 'skills' ? inst.find(s => s.id === id) || full[id] || idxEntry(id) : plEntry(id);
    if (a && a.icono_url) return a.icono_url;
    const c = ICON.get(tipo + '|' + id); return typeof c === 'string' ? c : '';
  }
  // iconos de línea de la tienda (id «zen-linea»): máscara pintada con el color del tema; el resto (imágenes propias), tal cual
  const MONO = new Map();
  const esLinea = u => {
    if (!/^data:image\/svg\+xml;base64,/.test(u)) return false;
    if (!MONO.has(u)) { let r = false; try { r = atob(u.slice(u.indexOf(',') + 1)).includes('id="zen-linea"'); } catch {} MONO.set(u, r); }
    return MONO.get(u);
  };
  const imgTag = u => esLinea(u) ? '<span class="zic zic-m" aria-hidden="true" style="--u:url(\'' + E(u) + '\')"></span>' : '<img class="zic" alt="" draggable="false" src="' + E(u) + '">';
  // <img> si hay icono; si no, el emoji (y si la tienda tiene SVG, se pide y se cambia al llegar)
  function icoHtml(x, tipo, em) {
    tipo = tipo || 'skills'; const u = iconUrl(x, tipo), id = x && (x.id || (x.manifest && x.manifest.id)), m = x && (x.manifest || x);
    if (u) return imgTag(u);
    const k = tipo + '|' + id;
    const a = tipo === 'skills' ? idxEntry(id) : plEntry(id);
    const pend = id && (m.icono_svg || a.icono_svg) && (!ICON.has(k) || ICON.get(k) === true);
    if (id && (m.icono_svg || a.icono_svg) && !ICON.has(k)) {
      ICON.set(k, true);
      call('icono:get', tipo, id).then(r => {
        ICON.set(k, typeof r === 'string' ? r : '');
        if (r) document.querySelectorAll('[data-icof="' + k + '"]').forEach(el => { el.outerHTML = imgTag(r); });
      }).catch(() => ICON.set(k, ''));
    }
    if (pend) return '<span class="zem" data-icof="' + E(k) + '">' + ico(tipo === 'plugins' ? 'puzzle' : 'sparkle') + '</span>';   // mientras llega el icono: un glifo, no un emoji
    const emoji = (m && m.icono) || '';                                   // el emoji solo si lo eligió quien hizo la skill; si no, un glifo
    return '<span class="zem" data-icof="' + E(k) + '">' + (emoji ? E(emoji) : ico(tipo === 'plugins' ? 'puzzle' : 'sparkle')) + '</span>';
  }

  // ---------- skill activa por chat ----------
  const idxEntry = id => (S.sk.idx && (S.sk.idx.skills || []).find(x => x.id === id)) || {};
  const enrich = x => (x.icono && x.categoria ? x : { ...idxEntry(x.id), ...x, icono: x.icono || idxEntry(x.id).icono, categoria: x.categoria || idxEntry(x.id).categoria, desc: x.desc || idxEntry(x.id).desc, sin_censura: x.sin_censura != null ? x.sin_censura : idxEntry(x.id).sin_censura });
  const installedSync = () => inst.map(enrich).sort((a, b) => (b.propia ? 1 : 0) - (a.propia ? 1 : 0) || a.nombre.localeCompare(b.nombre));
  const cached = id => (full[id] || inst.find(x => x.id === id)) ? enrich(full[id] || inst.find(x => x.id === id)) : null;
  async function fetchSkill(id) {
    if (full[id] && full[id].sistema) return full[id];
    try { const s = await call('skills:get', id); if (s) full[id] = s; return s; } catch { return null; }
  }
  async function refreshInst() { try { inst = (await call('skills:list')) || []; inst.forEach(x => { full[x.id] = x; }); } catch { inst = []; } }
  const fill = (t, v) => String(t || '').replace(/\{\{\s*([\w-]+)\s*\}\}/g, (m, k) => (v[k] != null && v[k] !== '' ? v[k] : m));
  function varsOf(f, chat) { const v = {}; (f.variables || []).forEach(x => { v[x.id] = x.defecto != null ? x.defecto : ''; }); return { ...v, ...((chat.skill && chat.skill.vars) || {}) }; }
  async function resolve(chat, model) {
    const sk = chat.skill; if (!sk) return null;
    const f = await fetchSkill(sk.id);
    if (!f) { ZUI.toast('No pude cargar la skill «' + sk.nombre + '»: respondo sin ella.', { kind: 'err', key: 'sk-miss', ms: 5000 }); return null; }
    const v = varsOf(f, chat), m = String(model || '').toLowerCase();
    const key = Object.keys(f.por_modelo || {}).filter(k => m.startsWith(k.toLowerCase())).sort((a, b) => b.length - a.length)[0], pm = key ? f.por_modelo[key] : null;
    const sistema = fill(f.sistema, v) + (pm && pm.sistema_extra ? '\n\n' + fill(pm.sistema_extra, v) : '');
    const ejemplos = (f.ejemplos || []).map(x => ({ user: fill(x.user, v), assistant: fill(x.assistant, v) }));
    const chars = sistema.length + ejemplos.reduce((n, x) => n + x.user.length + x.assistant.length, 0);
    return { sistema, ejemplos, params: { ...(f.parametros || {}), ...((pm && pm.parametros) || {}) }, chars };
  }
  function syncChip() {
    const b = $('#skill-chip'); if (!b) return; const sk = cur && cur.skill;
    b.setAttribute('aria-pressed', String(!!sk)); b.classList.toggle('on', !!sk);
    b.innerHTML = sk ? '<span class="em">' + icoHtml(sk, 'skills') + '</span><span>' + E(sk.nombre) + '</span><span class="sx" role="button" tabindex="-1" aria-label="Quitar la skill" data-skx>' + ico('x') + '</span>' : ico('sparkle') + '<span>Skills</span>';
    b.title = sk ? 'Skill activa: ' + sk.nombre + '. Pulsa para cambiarla o quitarla.' : 'Skills: instrucciones especializadas para este chat';
    b.setAttribute('aria-label', sk ? 'Skill activa: ' + sk.nombre : 'Skills');
  }
  async function use(id, opt) {
    opt = opt || {}; let f = cached(id);
    if (!instSet().has(id)) {                     // aún no instalada: se instala (una skill es solo datos) y se usa
      try { f = await call('skills:install', id); await refreshInst(); } catch (e) { fail(e); return; }
    }
    f = (await fetchSkill(id)) || f; if (!f) return;
    tab('chat'); if (!cur) newChat();
    if (streaming && streaming.chat === cur) { ZUI.toast('Espera a que termine la respuesta para cambiar de skill.', { key: 'sk-busy' }); return; }
    const vars = {}; (f.variables || []).forEach(x => { vars[x.id] = x.defecto != null ? x.defecto : ''; });
    f = enrich(f); cur.skill = { id: f.id, nombre: f.nombre, icono: f.icono || '✨', vars };
    if (chats.includes(cur)) persist(); syncCaps(); if (!cur.msgs.length) renderChat(true);
    ZUI.pulse($('.cbox')); $('#inp').focus();
    if (!opt.quiet) ZUI.toast('Skill «' + f.nombre + '» activa en este chat', { key: 'sk-on', ms: 2600 });
    if ((f.variables || []).length && !opt.noVars && opt.vars !== false && (f.variables || []).some(x => x.defecto == null || x.defecto === '')) varsSheet();
  }
  function clearSkill() { if (!cur || !cur.skill) return; const n = cur.skill.nombre; cur.skill = null; cur.skillChars = 0; if (chats.includes(cur)) persist(); syncCaps(); if (!cur.msgs.length) renderChat(true); ZUI.toast('Skill «' + n + '» quitada de este chat', { key: 'sk-off', ms: 2200 }); }
  async function varsSheet() {
    if (!cur || !cur.skill) return; const f = await fetchSkill(cur.skill.id); if (!f || !(f.variables || []).length) { ZUI.toast('Esta skill no tiene variables.', { key: 'sk-nov' }); return; }
    const v = varsOf(f, cur);
    const sh = ZUI.sheet({ title: f.nombre + ': variables', html: '<p>Se aplican a las instrucciones de esta skill en este chat.</p>' + f.variables.map(x => '<label class="fld" style="margin-top:12px"><span>' + E(x.nombre || x.id) + '</span><input class="in" data-v="' + E(x.id) + '" value="' + E(v[x.id] || '') + '" spellcheck="false"></label>').join(''),
      actions: [{ t: 'Cancelar' }, { t: 'Guardar', pri: true, run: () => { sh.el.querySelectorAll('[data-v]').forEach(i => { cur.skill.vars[i.dataset.v] = i.value; }); if (chats.includes(cur)) persist(); ZUI.toast('Variables guardadas', { ms: 1800, key: 'sk-v' }); } }] });
  }
  function chipMenu() {
    const b = $('#skill-chip'), r = b.getBoundingClientRect(), sk = cur && cur.skill;
    const list = installedSync().slice(0, 12);
    const items = [];
    if (sk) {
      items.push({ head: 'Skill activa' });
      items.push({ t: 'Quitar «' + sk.nombre + '»', i: 'x', run: clearSkill });
      items.push({ t: 'Variables…', i: 'sliders', off: !(cached(sk.id) && (cached(sk.id).variables || []).length), run: varsSheet });
      items.push({ sep: true });
    }
    if (list.length) { items.push({ head: sk ? 'Cambiar a' : 'Tus skills' }); list.forEach(x => { const on = !!(sk && sk.id === x.id), u = iconUrl(x); items.push({ t: x.nombre, i: null, ...(u ? { img: u } : { check: on }), tags: [...(on && u ? [{ t: 'Activa', cls: 'ok' }] : []), ...(x.propia ? [{ t: 'Propia' }] : [])], run: () => use(x.id) }); }); items.push({ sep: true }); }
    items.push({ t: 'Explorar la tienda de Skills', i: 'store', run: () => tab('skills') });
    items.push({ t: 'Crear una skill', i: 'plus', run: () => { tab('skills'); setSkTab('propias'); editor(); } });
    const m = ZUI.menu(items, r.left, r.top - 6, { opener: b, label: 'Skills', kb: true });
    if (m) { const h = m.el.offsetHeight; m.el.style.top = Math.max(8, r.top - 8 - h) + 'px'; m.el.style.transformOrigin = '20px ' + h + 'px'; }
  }

  // ---------- plugins: sandbox ----------
  const hosts = new Map();           // id → {frame, ready, tools, calls:Map, loading:Promise}
  let toolMap = new Map();           // nombre de herramienta → id de plugin
  const cid = (() => { let n = 0; return () => ++n; })();
  function killHost(id) { const h = hosts.get(id); if (!h) return; hosts.delete(id); try { h.frame.remove(); } catch {} h.calls.forEach(c => c.no(new Error('El plugin se detuvo.'))); window.removeEventListener('message', h.onmsg); }
  function getHost(id) {
    let h = hosts.get(id); if (h) return h.loading;
    const frame = document.createElement('iframe');
    frame.setAttribute('sandbox', 'allow-scripts'); frame.setAttribute('referrerpolicy', 'no-referrer'); frame.setAttribute('aria-hidden', 'true'); frame.tabIndex = -1; frame.title = 'Plugin ' + id;
    frame.style.cssText = 'position:fixed;width:0;height:0;border:0;visibility:hidden;pointer-events:none';
    h = { frame, calls: new Map(), tools: [] };
    h.loading = new Promise((ok, no) => {
      const t = setTimeout(() => { killHost(id); no(new Error('El plugin no arrancó.')); }, 8000);
      h.onmsg = async e => {
        if (e.source !== frame.contentWindow) return; const m = e.data; if (!m || typeof m !== 'object') return;
        if (m.z === 'ready') { try { const c = await call('plugins:code', id); frame.contentWindow.postMessage({ z: 'load', js: c.js }, '*'); } catch (er) { clearTimeout(t); killHost(id); no(er); } }
        else if (m.z === 'loaded') { clearTimeout(t); if (m.error) { killHost(id); no(new Error('El plugin tiene un error: ' + m.error)); } else { h.tools = m.tools || []; ok(h); } }
        else if (m.z === 'result') { const c = h.calls.get(m.cid); if (c) { h.calls.delete(m.cid); m.ok ? c.ok(m.value) : c.no(new Error(m.error || 'Error del plugin')); } }
        else if (m.z === 'api') {
          const reply = (value, error) => frame.contentWindow && frame.contentWindow.postMessage({ z: 'res', rid: m.rid, value, error }, '*');
          try { reply(await pluginApi(id, m)); } catch (er) { reply(undefined, msg(er)); }
        }
      };
      window.addEventListener('message', h.onmsg);
      hosts.set(id, h); frame.src = 'plugin-host.html'; document.body.appendChild(frame);
    });
    h.loading.catch(() => {});
    return h.loading;
  }
  async function pluginApi(id, m) {
    const pl = plugins.find(p => p.manifest.id === id); if (!pl || !pl.activo) throw new Error('El plugin está desactivado.');
    const perms = pl.manifest.permisos || [];
    if (m.op === 'fetch') return call('plugin:fetch', id, String(m.url || ''), m.opts || {});
    if (m.op === 'clip') {
      if (!perms.includes('portapapeles')) throw new Error('Este plugin no tiene permiso para leer el portapapeles.');
      const r = await call('adj:clip'); if (!r || r.tipo !== 'texto') return '';
      return new TextDecoder().decode(r.bytes instanceof Uint8Array ? r.bytes : new Uint8Array(r.bytes));
    }
    if (m.op === 'file') {
      if (!perms.includes('archivos-lectura')) throw new Error('Este plugin no tiene permiso para leer archivos.');
      const r = await call('adj:pick'); const f = r && r[0]; if (!f) return null; if (f.error) throw new Error(f.error);
      const b = f.bytes instanceof Uint8Array ? f.bytes : new Uint8Array(f.bytes); return { nombre: f.name, texto: new TextDecoder().decode(b.slice(0, 400000)) };
    }
    throw new Error('Operación no permitida.');
  }
  async function refreshPlugins() {
    try { plugins = (await call('plugins:list')) || []; } catch { plugins = []; }
    const live = new Set(plugins.filter(p => p.activo).map(p => p.manifest.id)); [...hosts.keys()].forEach(id => { if (!live.has(id)) killHost(id); });
    toolMap = new Map(); plugins.filter(p => p.activo).forEach(p => (p.manifest.herramientas || []).forEach(t => { if (t && t.name) toolMap.set(t.name, p.manifest.id); }));
  }
  async function pluginTools() {
    await refreshPlugins(); const tools = [];
    plugins.filter(p => p.activo).forEach(p => (p.manifest.herramientas || []).forEach(t => { if (t && t.name) tools.push({ type: 'function', function: { name: t.name, description: t.description || '', parameters: t.parameters || { type: 'object', properties: {} } } }); }));
    return { tools };
  }
  async function runTool(name, args, ctx) {
    const id = toolMap.get(name), ai = ctx.ai, list = (ai.tools = ai.tools || []), pl = plugins.find(p => p.manifest.id === id);
    const t = { id: list.length + 1, name, label: name + (pl ? ' · ' + pl.manifest.nombre : ''), plugin: id || '', status: 'run', args: args || {}, results: [] };
    list.push(t); ctx.dirty && ctx.dirty(); const t0 = Date.now();
    try {
      if (!id) throw new Error('No hay ningún plugin activo con la herramienta «' + name + '».');
      const h = await getHost(id), c = cid();
      const v = await new Promise((ok, no) => {
        const to = setTimeout(() => { h.calls.delete(c); killHost(id); no(new Error('El plugin tardó más de 20 s y se detuvo.')); }, 20000);
        h.calls.set(c, { ok: x => { clearTimeout(to); ok(x); }, no: x => { clearTimeout(to); no(x); } });
        h.frame.contentWindow.postMessage({ z: 'call', cid: c, tool: name, args: args || {} }, '*');
      });
      const out = typeof v === 'string' ? v : JSON.stringify(v); t.out = out.slice(0, 6000); t.status = 'ok'; t.ms = Date.now() - t0; return t.out;
    } catch (e) { t.status = 'err'; t.err = msg(e); t.ms = Date.now() - t0; return 'Error del plugin: ' + t.err; }
    finally { ctx.dirty && ctx.dirty(); }
  }
  async function disableAllPlugins() { for (const p of plugins.filter(x => x.activo)) { try { await call('plugins:toggle', p.manifest.id, false); } catch {} } await refreshPlugins(); if (view === 'plugins') renderPl(); ZUI.toast('Plugins desactivados', { ms: 2200, key: 'pl-off' }); }

  // ---------- piezas comunes ----------
  const sortStore = list => {
    const first = CFG.sinCensuraPrimero !== false;
    const p = x => (first ? (x.categoria === 'ciberseguridad' ? 2 : 0) + (x.sin_censura || x.categoria === 'sin-censura' ? 1 : 0) : 0);
    return list.slice().sort((a, b) => p(b) - p(a) || a.nombre.localeCompare(b.nombre));
  };
  const recFor = x => { const m = String(($('#model') && $('#model').value) || '').toLowerCase().split(':')[0]; return !!m && (x.modelos_recomendados || []).some(r => String(r).toLowerCase().split(':')[0] === m); };
  const skelCards = n => Array.from({ length: n }, () => '<div class="sk-card" aria-hidden="true"><div class="sk-top"><span class="sk-ic skel"></span><div class="sk-name"><span class="skel" style="display:block;height:14px;width:60%"></span><span class="skel" style="display:block;height:10px;width:35%;margin-top:6px"></span></div></div><span class="skel" style="display:block;height:12px;width:92%"></span><span class="skel" style="display:block;height:12px;width:70%"></span></div>').join('') + '<span class="sr">Cargando…</span>';
  function tagsOf(x) {
    const t = [];
    if (x.propia) t.push('<span class="tag own">Propia</span>');
    if (x.categoria) t.push('<span class="tag' + (x.categoria === 'ciberseguridad' ? ' cy' : '') + '">' + E(catName(x.categoria)) + '</span>');
    if (x.sin_censura || x.categoria === 'sin-censura') t.push('<span class="tag unc">' + ico('alert') + 'Sin censura</span>');
    (x.tipos_entrada || []).filter(k => k !== 'texto').forEach(k => t.push('<span class="tag mutd">' + E(ENT[k] || k) + '</span>'));
    if (x.min_params) t.push('<span class="tag mutd">Desde ' + E(x.min_params) + '</span>');
    if (recFor(x)) t.push('<span class="tag ok">' + ico('check') + 'Para tu modelo</span>');
    return t.join('');
  }
  function skCard(x, mode) {
    const ins = instSet().has(x.id), active = !!(cur && cur.skill && cur.skill.id === x.id);
    const main = active ? '<button class="btn sm" type="button" data-skx="off" data-sid="' + E(x.id) + '">' + ico('check') + 'En uso · Quitar</button>'
      : ins ? '<button class="btn sm pri" type="button" data-skx="use" data-sid="' + E(x.id) + '">Usar en este chat</button>'
      : '<button class="btn sm pri" type="button" data-skx="install" data-sid="' + E(x.id) + '">' + ico('download') + 'Instalar</button>';
    return '<div class="sk-card' + (active ? ' on' : '') + '" role="group" tabindex="0" data-sid="' + E(x.id) + '" aria-label="' + E(x.nombre) + '"><div class="sk-top"><span class="sk-ic" aria-hidden="true">' + icoHtml(x, 'skills') + '</span><div class="sk-name"><b>' + E(x.nombre) + '</b><small>' + E([x.autor, x.version ? 'v' + x.version : ''].filter(Boolean).join(' · ')) + '</small></div></div>' +
      '<p class="sk-desc">' + E(x.desc || 'Sin descripción.') + '</p><div class="sk-tags">' + tagsOf(x) + '</div><div class="sk-act">' + main + '<span class="grow"></span>' + (ins && mode !== 'tienda' ? '<span class="tag mutd">Instalada</span>' : '') +
      '<button class="ibtn more" type="button" data-skx="more" data-sid="' + E(x.id) + '" aria-label="Más acciones" aria-haspopup="menu">' + ico('dots') + '</button></div></div>';
  }
  const empty = (icon, t, d, btn) => '<div class="empty sk-empty"><span class="eic">' + ico(icon) + '</span><b>' + t + '</b><span>' + d + '</span>' + (btn || '') + '</div>';

  // ---------- vista Skills ----------
  function setSkTab(t) { S.sk.tab = t; renderSk(); }
  async function loadSkIdx(force) {
    S.sk.loading = true; S.sk.err = ''; renderSk();
    try { S.sk.idx = await call('skills:index', !!force); if (!S.sk.idx || !(S.sk.idx.skills || []).length) S.sk.err = 'La tienda no tiene skills ahora mismo.'; } catch (e) { S.sk.err = msg(e); }
    S.sk.loading = false; if (view === 'skills') renderSk();
  }
  function renderSk() {
    const q = S.sk, idx = q.idx, ids = instSet(), ai_ = inst.map(enrich), own = ai_.filter(x => x.propia), mine = ai_.filter(x => !x.propia);
    const tabs = $('#sk-tabs'); tabs.innerHTML = tabsHtml([['tienda', 'Tienda', idx ? (idx.skills || []).length : null], ['instaladas', 'Instaladas', mine.length], ['propias', 'Propias', own.length]], q.tab); tabsInd(tabs);
    const list = $('#sk-list'), tok = norm(q.q).split(/\s+/).filter(Boolean), hit = x => tok.every(t => norm([x.nombre, x.desc, x.autor, catName(x.categoria), x.sin_censura ? 'sin censura' : ''].join(' ')).includes(t));
    const fil = $('#sk-fil'); fil.hidden = q.tab !== 'tienda';
    if (q.tab === 'tienda') {
      const cats = idx ? [...new Set([...(idx.categorias || []), ...(idx.skills || []).map(s => s.categoria)].filter(Boolean))] : [];
      cats.sort((a, b) => (PRIO.indexOf(a) < 0 ? 9 : PRIO.indexOf(a)) - (PRIO.indexOf(b) < 0 ? 9 : PRIO.indexOf(b)) || catName(a).localeCompare(catName(b)));
      fil.innerHTML = [['', 'Todas']].concat(cats.map(c => [c, catName(c)])).map(([c, l]) => '<button class="chip' + (c === 'sin-censura' ? ' unc' : '') + '" type="button" data-cat="' + E(c) + '" aria-pressed="' + (q.cat === c) + '">' + (c === 'sin-censura' ? ico('alert') : '') + '<span>' + E(l) + '</span></button>').join('');
      if (q.loading && !idx) list.innerHTML = skelCards(6);
      else if (!idx || !(idx.skills || []).length) list.innerHTML = empty('store', 'No se pudo cargar la tienda', E(q.err || 'Comprueba tu conexión.'), '<button class="btn sm" type="button" data-skx="reload">Reintentar</button>');
      else {
        const l = sortStore(idx.skills.filter(x => (!q.cat || x.categoria === q.cat || (q.cat === 'sin-censura' && x.sin_censura)) && hit(x)));
        list.innerHTML = (q.cat === 'sin-censura' ? '<p class="note warn sk-empty"><svg class="i"><use href="#i-alert"/></svg><span>Estas skills no suavizan las respuestas. Funcionan mejor con un modelo sin censura: míralos en Modelos › Sin censura.</span></p>' : '') +
          (l.length ? l.map(x => skCard(x, 'tienda')).join('') : empty('search', 'Ninguna skill coincide', 'Prueba con otra palabra o quita la categoría.', '<button class="btn sm" type="button" data-skx="reset">Quitar filtros</button>'));
      }
    } else if (q.tab === 'instaladas') {
      const l = sortStore(mine.filter(hit));
      list.innerHTML = l.length ? l.map(x => skCard(x, 'inst')).join('') : empty('sparkle', mine.length ? 'Ninguna coincide' : 'Aún no has instalado skills', mine.length ? 'Prueba con otra búsqueda.' : 'En la Tienda hay traductores, revisores de código, analistas de logs y más.', mine.length ? '' : '<button class="btn sm pri" type="button" data-skx="tab-tienda">Ver la tienda</button>');
    } else {
      const l = own.filter(hit).sort((a, b) => a.nombre.localeCompare(b.nombre));
      list.innerHTML = l.length ? l.map(x => skCard(x, 'inst')).join('') : empty('pen', own.length ? 'Ninguna coincide' : 'Crea tu primera skill', own.length ? 'Prueba con otra búsqueda.' : 'Dale un nombre, unas instrucciones y listo. También puedes importar un .json.', own.length ? '' : '<div class="row" style="gap:8px;justify-content:center"><button class="btn sm pri" type="button" data-skx="new">' + ico('plus') + 'Crear skill</button><button class="btn sm" type="button" data-skx="import">Importar .json</button></div>');
    }
    $('#sk-q').value !== q.q && ($('#sk-q').value = q.q);
  }
  async function skAction(act, id, btn) {
    try {
      if (act === 'install') { btn && (btn.disabled = true); await call('skills:install', id); await refreshInst(); ZUI.toast('Skill instalada', { ms: 2200, key: 'sk-ins', action: { label: 'Usar ahora', run: () => use(id) } }); renderSk(); }
      else if (act === 'use') use(id);
      else if (act === 'off') { if (cur && cur.skill && cur.skill.id === id) clearSkill(); renderSk(); }
      else if (act === 'more') { const r = btn.getBoundingClientRect(); menuSkill(id, r.left, r.bottom + 4, btn); }
      else if (act === 'new') editor();
      else if (act === 'import') importSkill();
      else if (act === 'reload') loadSkIdx(true);
      else if (act === 'reset') { S.sk.q = ''; S.sk.cat = ''; renderSk(); }
      else if (act === 'tab-tienda') setSkTab('tienda');
    } catch (e) { if (btn) btn.disabled = false; fail(e); }
  }
  async function removeSkill(id) {
    const x = cached(id), snap = full[id] ? { ...full[id] } : null;
    try { await call('skills:remove', id); } catch (e) { fail(e); return; }
    if (cur && cur.skill && cur.skill.id === id) clearSkill();
    chats.forEach(c => { if (c.skill && c.skill.id === id) c.skill = null; });
    await refreshInst(); delete full[id]; renderSk();
    ZUI.toast('Skill «' + (x ? x.nombre : id) + '» eliminada', { key: 'sk-rm', ms: 6000, action: snap ? { label: 'Deshacer', run: async () => { try { await call('skills:save', { ...snap, propia: undefined }); if (!snap.propia) { await call('skills:install', id); } await refreshInst(); renderSk(); } catch (e) { fail(e); } } } : null });
  }
  function exportSkill(id) {
    fetchSkill(id).then(f => { if (!f) return; const o = { ...f }; delete o.propia; delete o.instalada; download(id + '.json', JSON.stringify(o, null, 2), 'application/json'); ZUI.toast('Exportada como ' + id + '.json', { key: 'sk-exp', ms: 2400 }); });
  }
  async function importSkill() {
    try { const r = await call('skills:import'); if (!r) return; await refreshInst(); setSkTab('propias'); ZUI.toast('Skill «' + r.nombre + '» importada', { key: 'sk-imp', ms: 5000, action: { label: 'Usar', run: () => use(r.id) } }); } catch (e) { fail(e); }
  }
  function menuSkill(id, x, y, opener) {
    const f = cached(id) || (S.sk.idx && (S.sk.idx.skills || []).find(s => s.id === id)); if (!f) return;
    const ins = instSet().has(id), own = ins && inst.find(s => s.id === id).propia, active = !!(cur && cur.skill && cur.skill.id === id);
    ZUI.menu([
      { head: f.nombre },
      active ? { t: 'Quitar de este chat', i: 'x', run: () => { clearSkill(); renderSk(); } } : { t: ins ? 'Usar en este chat' : 'Instalar y usar', i: 'sparkle', run: () => use(id) },
      !ins ? { t: 'Instalar', i: 'download', run: () => skAction('install', id) } : null,
      { t: 'Ver detalle', i: 'eye', run: () => detail(id) },
      own ? { t: 'Editar', i: 'pen', run: () => editor(id) } : null,
      ins ? { t: own ? 'Duplicar' : 'Duplicar como propia', i: 'copy', run: () => dupSkill(id) } : null,
      ins ? { t: 'Exportar .json', i: 'download', run: () => exportSkill(id) } : null,
      ins ? { sep: true } : null,
      ins ? { t: own ? 'Borrar' : 'Quitar', i: 'trash', danger: true, run: () => removeSkill(id) } : null,
    ], x, y, { opener, label: 'Acciones de la skill' });
  }
  async function dupSkill(id) {
    const f = await fetchSkill(id); if (!f) return; const o = { ...f }; delete o.propia; delete o.instalada; o.nombre = f.nombre + ' (copia)'; o.id = (f.id + '-copia').slice(0, 64); o.autor = ''; o.version = '1.0.0';
    try { const r = await call('skills:save', o); await refreshInst(); setSkTab('propias'); ZUI.toast('Copia creada: «' + r.nombre + '»', { key: 'sk-dup', ms: 4000, action: { label: 'Editar', run: () => editor(r.id) } }); } catch (e) { fail(e); }
  }
  async function detail(id) {
    const f = await fetchSkill(id) || (S.sk.idx && (S.sk.idx.skills || []).find(s => s.id === id)); if (!f) { ZUI.toast('No pude cargar la skill.', { kind: 'err', key: 'sk-det' }); return; }
    const ins = instSet().has(id);
    ZUI.sheet({ title: f.nombre, wide: true, html:
      '<div class="sk-tags" style="margin:2px 0 12px">' + tagsOf({ ...f, propia: ins && inst.find(s => s.id === id).propia }) + '</div>' +
      '<p>' + E(f.desc || '') + '</p>' +
      (f.sistema ? '<div class="fl" style="margin-top:14px;font-size:12.5px;font-weight:600;color:var(--mut)">Instrucciones</div><div class="pre-box">' + E(f.sistema) + '</div>' : '<p class="mut" style="margin-top:12px">Las instrucciones se descargan al instalarla.</p>') +
      ((f.ejemplos || []).length ? '<p style="margin-top:12px"><b>' + f.ejemplos.length + '</b> ' + (f.ejemplos.length === 1 ? 'ejemplo' : 'ejemplos') + ' para guiar el estilo de la respuesta.</p>' : '') +
      ((f.variables || []).length ? '<p style="margin-top:8px">Variables: ' + f.variables.map(v => '<span class="tag mutd">' + E(v.nombre || v.id) + '</span>').join(' ') + '</p>' : '') +
      ((f.modelos_recomendados || []).length ? '<p style="margin-top:8px">Modelos recomendados: ' + f.modelos_recomendados.map(m => '<span class="tag mutd">' + E(m) + '</span>').join(' ') + '</p>' : '') +
      ((f.sugerencias || []).length ? '<div class="fl" style="margin-top:14px;font-size:12.5px;font-weight:600;color:var(--mut)">Sugerencias</div><ul style="margin:6px 0 0 18px;font-size:13.5px;line-height:1.6;color:var(--fg2)">' + f.sugerencias.map(s => '<li>' + E(s) + '</li>').join('') + '</ul>' : ''),
      actions: [{ t: 'Cerrar' }, { t: ins ? 'Usar en este chat' : 'Instalar y usar', pri: true, run: () => { use(id); } }] });
  }

  // ---------- editor de skill propia ----------
  const PAR = [['temperature', 'Temperatura', 0, 2, 0.1], ['top_p', 'top_p', 0, 1, 0.05], ['top_k', 'top_k', 0, 200, 1], ['repeat_penalty', 'Penalización de repetición', 0, 3, 0.05], ['num_predict', 'Máx. de tokens (num_predict)', -2, 8192, 1]];
  async function editor(id) {
    const f = id ? await fetchSkill(id) : null, o = f || { nombre: '', icono: '', desc: '', categoria: '', sistema: '', parametros: {}, ejemplos: [], por_modelo: {}, sugerencias: [], variables: [] };
    const cats = Object.keys(CATS).filter(c => c !== 'sin-censura');
    const rowV = (v) => '<div class="ed-row var3" data-r="var"><input class="in" data-k="id" placeholder="idioma" value="' + E(v.id || '') + '" aria-label="Identificador" spellcheck="false"><input class="in" data-k="nombre" placeholder="Idioma destino" value="' + E(v.nombre || '') + '" aria-label="Nombre visible"><input class="in" data-k="defecto" placeholder="inglés" value="' + E(v.defecto || '') + '" aria-label="Valor por defecto"><button class="ibtn" type="button" data-del aria-label="Quitar">' + ico('x') + '</button></div>';
    const rowE = (e) => '<div class="ed-row" data-r="ej"><textarea class="in" data-k="user" rows="2" placeholder="Lo que escribe el usuario" aria-label="Usuario">' + E(e.user || '') + '</textarea><textarea class="in" data-k="assistant" rows="2" placeholder="Cómo debe responder" aria-label="Respuesta">' + E(e.assistant || '') + '</textarea><button class="ibtn" type="button" data-del aria-label="Quitar">' + ico('x') + '</button></div>';
    const rowM = (k, v) => '<div class="ed-row mod" data-r="mod"><input class="in" data-k="k" placeholder="llama3.2" value="' + E(k || '') + '" aria-label="Prefijo del modelo" spellcheck="false"><textarea class="in" data-k="extra" rows="2" placeholder="Instrucción extra para este modelo" aria-label="Instrucción extra">' + E((v && v.sistema_extra) || '') + '</textarea><input class="in" data-k="temp" type="number" step="0.05" min="0" max="2" placeholder="temp." value="' + E(v && v.parametros && v.parametros.temperature != null ? v.parametros.temperature : '') + '" aria-label="Temperatura"><button class="ibtn" type="button" data-del aria-label="Quitar">' + ico('x') + '</button></div>';
    const html = '<div class="ed-g"><div class="fld"><span>Icono</span><button class="ed-prev" id="ed-prev" type="button" aria-label="Elegir icono de la galería" aria-expanded="false"></button></div><label class="fld"><span>Nombre</span><input class="in" id="ed-n" maxlength="80" value="' + E(o.nombre) + '" placeholder="Mi revisor de contratos" spellcheck="false"></label></div>' +
      '<div class="ed-icon"><div class="ed-ic-act"><button class="btn sm" type="button" id="ed-ig">' + ico('sparkle') + 'Galería</button><button class="btn sm" type="button" id="ed-iu">' + ico('download') + 'Subir imagen</button><button class="btn sm ghost" type="button" id="ed-ix" hidden>Quitar imagen</button><span class="grow"></span><label class="ed-em"><span>Emoji de respaldo</span><input class="in ed-ic" id="ed-ic" maxlength="4" value="' + E(o.icono || '') + '" placeholder="opcional" aria-label="Emoji de respaldo"></label><input type="file" id="ed-if" accept="image/png,image/svg+xml,image/jpeg,image/webp" hidden></div>' +
      '<div class="ed-gal" id="ed-gal" hidden><div class="ed-cols" id="ed-cols" role="radiogroup" aria-label="Color"></div><div class="ed-gl" id="ed-gl" role="listbox" aria-label="Glifos"></div><small class="mut">PNG o SVG de hasta 64 KB: se reduce a 128 px. El icono se guarda dentro de la skill.</small></div></div>' +
      '<label class="fld" style="margin-top:12px"><span>Descripción corta</span><input class="in" id="ed-d" maxlength="300" value="' + E(o.desc || '') + '" placeholder="Qué hace, en una frase"></label>' +
      '<div class="fgrid" style="margin-top:12px"><label class="fld"><span>Categoría</span><select class="in" id="ed-c"><option value="">Sin categoría</option>' + cats.map(c => '<option value="' + c + '"' + (o.categoria === c ? ' selected' : '') + '>' + E(catName(c)) + '</option>').join('') + '</select></label>' +
      '<label class="fld"><span>Sin censura</span><span class="row" style="gap:10px;height:36px"><label class="tgl"><input type="checkbox" role="switch" id="ed-u" aria-label="Pensada para modelos sin censura"' + (o.sin_censura ? ' checked' : '') + '><i></i></label><small class="mut">Pensada para ellos</small></span></label></div>' +
      '<div class="ed-sec"><div class="fl"><b>Instrucciones</b></div><small class="mut">Cómo debe comportarse el modelo. Usa {{variable}} para valores que cambian (idioma, tono…).</small><textarea class="in" id="ed-s" rows="8" placeholder="Eres un revisor de contratos. Señalas cláusulas abusivas y propones una redacción alternativa…">' + E(o.sistema || '') + '</textarea></div>' +
      '<details class="ed-sec"' + ((o.variables || []).length ? ' open' : '') + '><summary class="fl">' + ico('chev', 'dc') + '<b>Variables</b></summary><small class="mut">Se rellenan al activar la skill. Ejemplo: idioma → inglés.</small><div id="ed-vars">' + (o.variables || []).map(rowV).join('') + '</div><button class="btn sm" type="button" id="ed-addv">' + ico('plus') + 'Añadir variable</button></details>' +
      '<details class="ed-sec"' + (Object.keys(o.parametros || {}).length ? ' open' : '') + '><summary class="fl">' + ico('chev', 'dc') + '<b>Parámetros</b></summary><small class="mut">Vacío = valor por defecto del modelo. El contexto lo decide ZenAI según tu RAM.</small><div class="ed-par">' + PAR.map(([k, l, mn, mx, st]) => '<label class="fld"><span>' + l + '</span><input class="in" type="number" data-p="' + k + '" min="' + mn + '" max="' + mx + '" step="' + st + '" placeholder="auto" value="' + E(o.parametros && o.parametros[k] != null ? o.parametros[k] : '') + '"></label>').join('') + '</div></details>' +
      '<details class="ed-sec"' + ((o.ejemplos || []).length ? ' open' : '') + '><summary class="fl">' + ico('chev', 'dc') + '<b>Ejemplos</b></summary><small class="mut">Pares de pregunta y respuesta que enseñan el estilo (few-shot).</small><div id="ed-ej">' + (o.ejemplos || []).map(rowE).join('') + '</div><button class="btn sm" type="button" id="ed-adde">' + ico('plus') + 'Añadir ejemplo</button></details>' +
      '<details class="ed-sec"' + (Object.keys(o.por_modelo || {}).length ? ' open' : '') + '><summary class="fl">' + ico('chev', 'dc') + '<b>Ajustes por modelo</b></summary><small class="mut">Un prefijo de modelo (llama3.2, qwen2.5…) con instrucciones o temperatura propias. Se aplica el prefijo más largo que coincida.</small><div id="ed-mod">' + Object.entries(o.por_modelo || {}).map(([k, v]) => rowM(k, v)).join('') + '</div><button class="btn sm" type="button" id="ed-addm">' + ico('plus') + 'Añadir modelo</button></details>' +
      '<details class="ed-sec"' + ((o.sugerencias || []).length ? ' open' : '') + '><summary class="fl">' + ico('chev', 'dc') + '<b>Sugerencias</b></summary><small class="mut">Ideas que aparecen al empezar un chat con esta skill. Una por línea.</small><textarea class="in" id="ed-sg" rows="3" placeholder="Revisa este contrato de alquiler">' + E((o.sugerencias || []).join('\n')) + '</textarea></details>' +
      '<div class="ed-err" id="ed-err" role="alert" hidden></div>';
    const sh = ZUI.sheet({ title: id ? 'Editar skill' : 'Crear skill', wide: true, html, focus: '#ed-n', actions: [{ t: 'Cancelar' }, { t: id ? 'Guardar cambios' : 'Crear skill', pri: true, run: (close) => { save(sh, o, id, close); return false; } }] });
    const R = sh.el;
    const add = (box, html) => { R.querySelector(box).insertAdjacentHTML('beforeend', html); const l = R.querySelector(box).lastElementChild; const f1 = l.querySelector('input,textarea'); f1 && f1.focus(); };
    R.querySelector('#ed-addv').onclick = () => add('#ed-vars', rowV({})); R.querySelector('#ed-adde').onclick = () => add('#ed-ej', rowE({})); R.querySelector('#ed-addm').onclick = () => add('#ed-mod', rowM('', null));
    R.addEventListener('click', e => { const d = e.target.closest('[data-del]'); if (d) d.closest('.ed-row').remove(); });
    iconPicker(R, o);
  }
  // ---------- icono propio: galería (60 glifos × 10 colores) o imagen subida (PNG/SVG ≤ 64 KB → 128 px) → icono_img ----------
  function iconPicker(R, o) {
    const g = s => R.querySelector(s), st = R._ico = { img: o.icono_img || '', glifo: '', color: '', tocado: false };
    const catColor = () => (window.ZICO && ZICO.COLORES[g('#ed-c').value] ? g('#ed-c').value : 'utilidades');
    const prev = () => {
      g('#ed-prev').innerHTML = st.img ? imgTag(st.img) : '<span class="zem">' + (g('#ed-ic').value.trim() ? E(g('#ed-ic').value.trim()) : ico('sparkle')) + '</span>';
      g('#ed-ix').hidden = !st.img;
    };
    const cols = () => { const c = st.color || catColor(); g('#ed-cols').innerHTML = ZICO.colores().map(k => '<button type="button" class="ed-col' + (k === c ? ' on' : '') + '" role="radio" aria-checked="' + (k === c) + '" data-col="' + k + '" title="' + E(catName(k)) + '" aria-label="' + E(catName(k)) + '" style="--a:' + ZICO.COLORES[k][0] + ';--b:' + ZICO.COLORES[k][1] + '"></button>').join(''); };
    const gl = () => { g('#ed-gl').innerHTML = ZICO.glifos().map(x => '<button type="button" class="ed-g1' + (x.id === st.glifo ? ' on' : '') + '" role="option" aria-selected="' + (x.id === st.glifo) + '" data-g="' + x.id + '" title="' + E(x.nombre) + '" aria-label="' + E(x.nombre) + '">' + imgTag(ZICO.url(x.id, st.color || catColor())) + '</button>').join(''); };
    const aplicar = () => { if (st.glifo) st.img = ZICO.url(st.glifo, st.color || catColor()); prev(); };
    prev();
    if (!window.ZICO) { g('#ed-ig').hidden = true; g('#ed-prev').disabled = true; }
    const abrir = on => { const p = g('#ed-gal'); p.hidden = on === undefined ? !p.hidden : !on; g('#ed-prev').setAttribute('aria-expanded', String(!p.hidden)); if (!p.hidden) { cols(); gl(); } };
    g('#ed-ig').onclick = g('#ed-prev').onclick = () => abrir();
    g('#ed-ic').addEventListener('input', () => { if (!st.img) prev(); });
    g('#ed-c').addEventListener('change', () => { if (!st.tocado && st.glifo) { aplicar(); } if (!g('#ed-gal').hidden) { cols(); gl(); } });
    g('#ed-gal').addEventListener('click', e => {
      const c = e.target.closest('[data-col]'), x = e.target.closest('[data-g]');
      if (c) { st.color = c.dataset.col; st.tocado = true; aplicar(); cols(); gl(); }
      else if (x) { st.glifo = x.dataset.g; aplicar(); gl(); }
    });
    g('#ed-ix').onclick = () => { st.img = ''; st.glifo = ''; prev(); if (!g('#ed-gal').hidden) gl(); };
    g('#ed-iu').onclick = () => g('#ed-if').click();
    g('#ed-if').onchange = async e => {
      const f = e.target.files && e.target.files[0]; e.target.value = ''; if (!f) return;
      try {
        if (!/^image\/(png|svg\+xml)$/.test(f.type) && !/\.(png|svg)$/i.test(f.name)) throw new Error('Sube un PNG o un SVG.');
        if (f.size > 65536) throw new Error('La imagen pesa más de 64 KB.');
        st.img = await rasterize(f); st.glifo = ''; prev(); if (!g('#ed-gal').hidden) gl();
      } catch (er) { fail(er, 'sk-ico'); }
    };
  }
  // PNG/SVG → PNG de 128 px (contenido centrado y sin deformar). Un <img> nunca ejecuta scripts ni carga recursos externos.
  function rasterize(f) {
    return new Promise((ok, no) => {
      const fr = new FileReader();
      fr.onerror = () => no(new Error('No pude leer la imagen.'));
      fr.onload = () => {
        let url = String(fr.result); if (/\.svg$/i.test(f.name) || f.type === 'image/svg+xml') url = url.replace(/^data:[^,]*,/, 'data:image/svg+xml;base64,');
        const im = new Image();
        im.onerror = () => no(new Error('La imagen no es válida.'));
        im.onload = () => {
          const c = document.createElement('canvas'); c.width = c.height = 128; const cx = c.getContext('2d');
          const w = im.naturalWidth || 128, h = im.naturalHeight || 128, k = Math.min(128 / w, 128 / h), dw = w * k, dh = h * k;
          cx.imageSmoothingQuality = 'high'; cx.drawImage(im, (128 - dw) / 2, (128 - dh) / 2, dw, dh);
          let out = c.toDataURL('image/png'); if (out.length > 87000) out = c.toDataURL('image/webp', 0.85);
          out.length > 87000 ? no(new Error('La imagen reducida sigue pesando más de 64 KB.')) : ok(out);
        };
        im.src = url;
      };
      fr.readAsDataURL(f);
    });
  }
  async function save(sh, o, id, close) {
    const R = sh.el, g = s => R.querySelector(s), err = g('#ed-err'), bad = (el, t) => { err.hidden = false; err.textContent = t; if (el) { el.classList.add('bad'); el.focus(); el.addEventListener('input', () => el.classList.remove('bad'), { once: true }); } return false; };
    R.querySelectorAll('.bad').forEach(x => x.classList.remove('bad')); err.hidden = true;
    const nombre = g('#ed-n').value.trim(), sistema = g('#ed-s').value.trim();
    if (!nombre) return bad(g('#ed-n'), 'Ponle un nombre a la skill.'); if (!sistema) return bad(g('#ed-s'), 'Escribe las instrucciones: es lo que hace especial a la skill.');
    const obj = { ...(id ? { id } : {}), nombre, version: o.version || '1.0.0', autor: o.autor || '', icono: g('#ed-ic').value.trim(), desc: g('#ed-d').value.trim(), categoria: g('#ed-c').value, sistema, sin_censura: g('#ed-u').checked };
    if (!obj.autor) delete obj.autor; if (!obj.categoria) delete obj.categoria; if (!obj.desc) delete obj.desc; if (!obj.sin_censura) delete obj.sin_censura;
    const ic2 = R._ico && R._ico.img; if (ic2) obj.icono_img = ic2;
    const par = {}; for (const [k] of PAR) { const el = g('[data-p="' + k + '"]'), v = el.value.trim(); if (v !== '') { const n = Number(v); if (!Number.isFinite(n) || n < +el.min || n > +el.max) return bad(el, '«' + k + '» debe estar entre ' + el.min + ' y ' + el.max + '.'); par[k] = n; } }
    obj.parametros = par;
    obj.variables = [...R.querySelectorAll('[data-r=var]')].map(r => ({ id: r.querySelector('[data-k=id]').value.trim(), nombre: r.querySelector('[data-k=nombre]').value.trim(), defecto: r.querySelector('[data-k=defecto]').value })).filter(v => v.id);
    for (const v of obj.variables) if (!/^[\w-]+$/.test(v.id)) return bad(R.querySelector('[data-r=var] [data-k=id]'), 'El identificador de una variable solo admite letras, números y guiones.');
    if (!obj.variables.length) delete obj.variables; else obj.variables.forEach(v => { if (!v.nombre) v.nombre = v.id; });
    obj.ejemplos = [...R.querySelectorAll('[data-r=ej]')].map(r => ({ user: r.querySelector('[data-k=user]').value.trim(), assistant: r.querySelector('[data-k=assistant]').value.trim() })).filter(x => x.user || x.assistant);
    if (obj.ejemplos.some(x => !x.user || !x.assistant)) return bad(null, 'Cada ejemplo necesita la pregunta y la respuesta.');
    if (!obj.ejemplos.length) delete obj.ejemplos;
    const pm = {}; for (const r of R.querySelectorAll('[data-r=mod]')) { const k = r.querySelector('[data-k=k]').value.trim().toLowerCase(), ex = r.querySelector('[data-k=extra]').value.trim(), t = r.querySelector('[data-k=temp]').value.trim(); if (!k) continue; pm[k] = { parametros: t !== '' ? { temperature: Number(t) } : {}, ...(ex ? { sistema_extra: ex } : {}) }; }
    if (Object.keys(pm).length) obj.por_modelo = pm;
    const sg = g('#ed-sg').value.split('\n').map(x => x.trim()).filter(Boolean); if (sg.length) obj.sugerencias = sg;
    if (o.tipos_entrada) obj.tipos_entrada = o.tipos_entrada; if (o.modelos_recomendados) obj.modelos_recomendados = o.modelos_recomendados; if (o.min_params) obj.min_params = o.min_params;
    const btn = sh.foot.querySelector('.pri'); btn.disabled = true;
    try {
      const r = await call('skills:save', obj); delete full[r.id]; full[r.id] = r; await refreshInst();
      if (cur && cur.skill && cur.skill.id === r.id) { cur.skill.nombre = r.nombre; cur.skill.icono = r.icono || '✨'; syncCaps(); }
      close(); S.sk.tab = 'propias'; if (view === 'skills') renderSk();
      ZUI.toast(id ? 'Skill guardada' : 'Skill «' + r.nombre + '» creada', { key: 'sk-save', ms: 5000, action: { label: 'Usar', run: () => use(r.id) } });
    } catch (e) { btn.disabled = false; bad(null, msg(e)); }
    return false;
  }

  // ---------- vista Plugins ----------
  const PERM = {
    portapapeles: ['Leer el portapapeles', 'Puede ver lo último que copiaste, solo cuando el modelo usa la herramienta.', 'eye', true],
    'archivos-lectura': ['Leer archivos que elijas', 'Te pide el archivo con un diálogo cada vez; nunca recorre tus carpetas.', 'file', true],
  };
  const permInfo = p => p.startsWith('red:') ? ['Conectarse a ' + p.slice(4), 'Puede enviar y recibir datos de ese sitio, y solo de ese.', 'globe', true] : PERM[p] || [p, 'Permiso del plugin.', 'lock', true];
  const permChips = ps => (ps || []).length ? '<div class="perms">' + ps.map(p => { const net = p.startsWith('red:'); return '<span class="pchip' + (net ? ' net' : '') + '">' + ico(net ? 'globe' : p === 'portapapeles' ? 'eye' : 'file') + '<span>' + E(net ? p.slice(4) : p === 'portapapeles' ? 'Portapapeles' : 'Leer archivos') + '</span></span>'; }).join('') + '</div>' : '<div class="perms"><span class="pchip zero">' + ico('check') + '<span>Sin permisos: solo calcula</span></span></div>';
  async function loadPlIdx(force) {
    S.pl.loading = true; S.pl.err = ''; renderPl();
    try { S.pl.idx = await call('plugins:index', !!force); if (!S.pl.idx || !(S.pl.idx.plugins || []).length) S.pl.err = 'La tienda no tiene plugins ahora mismo.'; } catch (e) { S.pl.err = msg(e); }
    S.pl.loading = false; if (view === 'plugins') renderPl();
  }
  function plCard(x, store) {
    const m = x.manifest || x, id = m.id, pl = plugins.find(p => p.manifest.id === id), ins = !!pl, tools = (m.herramientas || []).map(t => typeof t === 'string' ? t : t.name);
    const act = store ? (ins ? '<span class="tag mutd">Instalado</span>' : '<button class="btn sm pri" type="button" data-plx="install" data-pid="' + E(id) + '">' + ico('download') + 'Instalar</button>')
      : '<label class="sk-sw"><span class="tgl"><input type="checkbox" role="switch" data-plx="toggle" data-pid="' + E(id) + '" aria-label="Activar ' + E(m.nombre) + '"' + (pl && pl.activo ? ' checked' : '') + '><i></i></span><span>' + (pl && pl.activo ? 'Activo' : 'Desactivado') + '</span></label>';
    return '<div class="sk-card' + (!store && pl && pl.activo ? ' on' : '') + '" role="group" tabindex="0" data-pid="' + E(id) + '" aria-label="' + E(m.nombre) + '"><div class="sk-top"><span class="sk-ic" aria-hidden="true">' + icoHtml({ ...m, id, icono_url: x.icono_url }, 'plugins') + '</span><div class="sk-name"><b>' + E(m.nombre) + '</b><small>' + E([m.autor, m.version ? 'v' + m.version : ''].filter(Boolean).join(' · ')) + '</small></div></div>' +
      '<p class="sk-desc">' + E(m.desc || '') + '</p>' + (tools.length ? '<div class="sk-tools">' + ico('tool') + tools.map(t => '<code>' + E(t) + '</code>').join('') + '</div>' : '') + permChips(m.permisos) +
      '<div class="sk-act">' + act + '<span class="grow"></span><button class="ibtn more" type="button" data-plx="more" data-pid="' + E(id) + '" aria-label="Más acciones" aria-haspopup="menu">' + ico('dots') + '</button></div></div>';
  }
  function renderPl() {
    const q = S.pl, idx = q.idx, tabs = $('#pl-tabs');
    tabs.innerHTML = tabsHtml([['tienda', 'Tienda', idx ? (idx.plugins || []).length : null], ['instalados', 'Instalados', plugins.length]], q.tab); tabsInd(tabs);
    const list = $('#pl-list');
    if (q.tab === 'tienda') {
      if (q.loading && !idx) list.innerHTML = skelCards(3);
      else if (!idx || !(idx.plugins || []).length) list.innerHTML = empty('puzzle', 'No se pudo cargar la tienda', E(q.err || 'Comprueba tu conexión.'), '<button class="btn sm" type="button" data-plx="reload">Reintentar</button>');
      else list.innerHTML = idx.plugins.map(x => plCard(x, true)).join('');
    } else list.innerHTML = plugins.length ? plugins.map(x => plCard(x, false)).join('') : empty('puzzle', 'Aún no hay plugins instalados', 'Los plugins dan al modelo herramientas nuevas: calcular, consultar el tiempo, leer el portapapeles…', '<button class="btn sm pri" type="button" data-plx="tab-tienda">Ver la tienda</button>');
  }
  function permSheet(m, o) {
    const ps = m.permisos || [];
    return new Promise(res => {
      const html = '<p>«<b>' + E(m.nombre) + '</b>»' + (m.autor ? ' de ' + E(m.autor) : '') + ' quiere poder:</p><div style="margin-top:10px">' + (ps.length ? ps.map(p => { const [t, d, ic2, risk] = permInfo(p); return '<div class="perm' + (risk ? ' risk' : '') + '"><span class="pi2">' + ico(ic2) + '</span><div><b>' + E(t) + '</b><small>' + E(d) + '</small></div></div>'; }).join('') : '<div class="perm none"><span class="pi2">' + ico('check') + '</span><div><b>Ningún permiso</b><small>Solo calcula con lo que le da el modelo. No puede conectarse ni leer nada.</small></div></div>') + '</div>' +
        ((m.herramientas || []).length ? '<p style="margin-top:12px;font-size:12.5px" class="mut">Herramientas que añade: ' + m.herramientas.map(t => '<code class="mono">' + E(typeof t === 'string' ? t : t.name) + '</code>').join(', ') + '</p>' : '') +
        '<div class="warnbox">' + ico('lock') + '<span>Los plugins <b>ejecutan código</b>. Corre aislado, sin acceso al resto de ZenAI ni a tus archivos, y solo hace lo que aceptes aquí. Instala solo los que entiendas o de confianza.</span></div>';
      let done = false; const fin = v => { if (!done) { done = true; res(v); } };
      ZUI.sheet({ title: o && o.title || 'Permisos del plugin', html, actions: [{ t: 'Cancelar', run: () => fin(false) }, { t: o && o.ok || 'Instalar y activar', pri: true, run: () => fin(true) }], onClose: () => fin(false) });
    });
  }
  async function plAction(act, id, el) {
    try {
      if (act === 'install') {
        const ent = (S.pl.idx.plugins || []).find(p => p.id === id); if (!ent) return;
        if (!(await permSheet(ent))) return;
        el && (el.disabled = true); const r = await call('plugins:install', id); await refreshPlugins(); renderPl();
        ZUI.toast('Plugin «' + ((r && r.manifest && r.manifest.nombre) || ent.nombre) + '» instalado y activo', { key: 'pl-ins', ms: 4200 });
        if (!canTools($('#model').value)) ZUI.toast('Ojo: el modelo actual no usa herramientas. Cambia a uno como qwen2.5 o llama3.1 para usar plugins.', { key: 'pl-nt', ms: 7000 });
      } else if (act === 'toggle') {
        const on = el.checked, pl = plugins.find(p => p.manifest.id === id); if (!pl) return;
        if (on && !(await permSheet(pl.manifest, { title: 'Activar «' + pl.manifest.nombre + '»', ok: 'Activar' }))) { el.checked = false; return; }
        await call('plugins:toggle', id, on); await refreshPlugins(); renderPl();
        ZUI.toast(on ? 'Plugin activado' : 'Plugin desactivado', { key: 'pl-tg', ms: 1800 });
      } else if (act === 'more') { const r = el.getBoundingClientRect(); menuPlugin(id, r.left, r.bottom + 4, el); }
      else if (act === 'reload') loadPlIdx(true);
      else if (act === 'tab-tienda') { S.pl.tab = 'tienda'; renderPl(); }
      else if (act === 'local') {
        const r = await call('plugins:installLocal'); if (!r) return; await refreshPlugins(); S.pl.tab = 'instalados'; renderPl();
        if (!r.manifest) return;
        if (await permSheet(r.manifest, { title: 'Plugin local: permisos', ok: 'Aceptar y activar' })) { await call('plugins:toggle', r.manifest.id, true); await refreshPlugins(); renderPl(); ZUI.toast('Plugin «' + r.manifest.nombre + '» activo', { key: 'pl-loc', ms: 3200 }); }
        else ZUI.toast('Plugin instalado pero desactivado. Actívalo cuando quieras.', { key: 'pl-loc', ms: 5000 });
      }
    } catch (e) { if (el && el.checked != null && act === 'toggle') el.checked = !el.checked; if (el && el.disabled) el.disabled = false; fail(e); }
  }
  async function removePlugin(id) {
    const pl = plugins.find(p => p.manifest.id === id);
    try { await call('plugins:remove', id); } catch (e) { fail(e); return; }
    killHost(id); await refreshPlugins(); renderPl(); ZUI.toast('Plugin «' + (pl ? pl.manifest.nombre : id) + '» eliminado', { key: 'pl-rm', ms: 3000 });
  }
  function menuPlugin(id, x, y, opener) {
    const pl = plugins.find(p => p.manifest.id === id), ent = S.pl.idx && (S.pl.idx.plugins || []).find(p => p.id === id), m = pl ? pl.manifest : ent; if (!m) return;
    ZUI.menu([
      { head: m.nombre },
      pl ? { t: pl.activo ? 'Desactivar' : 'Activar', i: pl.activo ? 'x' : 'check', run: async () => { if (!pl.activo && !(await permSheet(m, { title: 'Activar «' + m.nombre + '»', ok: 'Activar' }))) return; try { await call('plugins:toggle', id, !pl.activo); await refreshPlugins(); renderPl(); } catch (e) { fail(e); } } } : { t: 'Instalar…', i: 'download', run: () => plAction('install', id) },
      { t: 'Ver permisos', i: 'lock', run: () => permSheet(m, { title: 'Permisos de «' + m.nombre + '»', ok: 'Cerrar' }) },
      pl ? { sep: true } : null,
      pl ? { t: 'Eliminar', i: 'trash', danger: true, run: () => removePlugin(id) } : null,
    ], x, y, { opener, label: 'Acciones del plugin' });
  }

  // ---------- montaje ----------
  function show(t) {
    if (t === 'skills') { renderSk(); refreshInst().then(() => view === 'skills' && renderSk()); loadSkIdx(false); }
    else { renderPl(); refreshPlugins().then(() => view === 'plugins' && renderPl()); loadPlIdx(false); }
  }
  async function tryDrop(files) {
    const l = [...files]; if (!l.length || !l.every(f => /\.json$/i.test(f.name) && f.size < 262144)) return false;
    let o; try { o = JSON.parse((await l[0].text()).replace(/^﻿/, '')); } catch { return false; }
    if (l.length !== 1 || !o || typeof o !== 'object' || typeof o.sistema !== 'string' || typeof o.nombre !== 'string') return false;
    try { const r = await call('skills:save', o); await refreshInst(); ZUI.toast('Skill «' + r.nombre + '» instalada desde el archivo', { key: 'sk-drop', ms: 6000, action: { label: 'Usar', run: () => use(r.id) } }); if (view === 'skills') renderSk(); }
    catch (e) { fail(e, 'sk-drop'); }
    return true;
  }
  function init() {
    refreshInst().then(() => { syncChip(); if (typeof softChat === 'function') softChat(); });
    refreshPlugins(); call('skills:index', false).then(ix => { S.sk.idx = ix; syncChip(); if (typeof softChat === 'function') softChat(); }).catch(() => {});
    const sk = $('#p-skills'), pl = $('#p-plugins');
    $('#sk-tabs').onclick = e => { const t = e.target.closest('.vtab'); if (t) setSkTab(t.dataset.t); };
    $('#pl-tabs').onclick = e => { const t = e.target.closest('.vtab'); if (t) { S.pl.tab = t.dataset.t; renderPl(); } };
    $('#sk-q').oninput = e => { S.sk.q = e.target.value; renderSk(); };
    $('#sk-fil').onclick = e => { const c = e.target.closest('[data-cat]'); if (c) { S.sk.cat = c.dataset.cat; renderSk(); } };
    $('#sk-new').onclick = () => editor(); $('#sk-import').onclick = importSkill; $('#pl-local').onclick = () => plAction('local');
    sk.addEventListener('click', e => { const b = e.target.closest('[data-skx]'); if (b && b.dataset.sid !== undefined) { skAction(b.dataset.skx, b.dataset.sid, b); return; } if (b) { skAction(b.dataset.skx, '', b); return; } const c = e.target.closest('.sk-card[data-sid]'); if (c && !e.target.closest('button,a,input')) detail(c.dataset.sid); });
    sk.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.classList && e.target.classList.contains('sk-card')) detail(e.target.dataset.sid); });
    pl.addEventListener('click', e => { const b = e.target.closest('button[data-plx]'); if (b) plAction(b.dataset.plx, b.dataset.pid, b); });
    pl.addEventListener('change', e => { const b = e.target.closest('input[data-plx]'); if (b) plAction(b.dataset.plx, b.dataset.pid, b); });
    $('#skill-chip').addEventListener('click', e => { if (e.target.closest('[data-skx]')) { e.stopPropagation(); clearSkill(); return; } chipMenu(); });
  }
  return { init, show, installedSync, iconUrl, icoHtml, imgTag, cached, fetch: fetchSkill, use, resolve, syncChip, pluginTools, runTool, disableAllPlugins, menuSkill, menuPlugin, chipMenu, clearSkill, tryDrop, editor, detail, varsSheet };
})();
window.ZSK = ZSK;
