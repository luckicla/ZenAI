'use strict';
// Menús contextuales propios (clic derecho, botón «⋯», Shift+F10 / tecla Menú) y popovers de modelo y motor.
// Todo usa ZUI.menu: mismo diseño que la app, navegable con teclado, animación de 120 ms desde el punto del clic.
const ZMenus = (() => {
  const T = (t, o) => ZUI.toast(t, o || { ms: 1500, key: 'copied' });
  const copyTxt = (t, label) => { call('copy', t); ZUI.toast(label || 'Copiado', { ms: 1400, key: 'copied' }); };
  const mod = k => (IS_MAC ? '⌘' : 'Ctrl+') + k;
  const idxOf = m => (cur ? cur.msgs.indexOf(m) : -1);
  const selText = () => { const s = getSelection(); return s && !s.isCollapsed ? s.toString().trim() : ''; };
  const selIn = el => { const s = getSelection(); return !!(s && !s.isCollapsed && el && el.contains(s.anchorNode) && el.contains(s.focusNode)); };
  const cap = (t, n) => { t = String(t || '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };

  // ---------- chat de la lista ----------
  function chat(id, x, y, opener, kb) {
    const c = chats.find(k => k.id === id); if (!c) return;
    const gen = !!(streaming && streaming.chat === c);
    ZUI.menu([
      { t: 'Abrir', i: 'chat', run: () => openChat(id) },
      { t: 'Renombrar', i: 'pen', k: 'F2', run: () => renameChat(id) },
      { t: c.pinned ? 'Desfijar' : 'Fijar arriba', i: 'pin', run: () => pinChat(id) },
      { t: 'Duplicar', i: 'copy', run: () => dupChat(id) },
      { t: 'Exportar como Markdown', i: 'download', off: !c.msgs.length, run: () => exportChat(id) },
      { sep: true },
      { t: 'Borrar', i: 'trash', danger: true, k: '⌫', off: gen, d: gen ? 'Está generando' : '', run: () => deleteChat(id) },
    ], x, y, { opener, kb, label: 'Acciones del chat' });
  }

  // ---------- mensajes ----------
  function selectAllIn(el) { const r = document.createRange(); r.selectNodeContents(el); const s = getSelection(); s.removeAllRanges(); s.addRange(r); }
  function message(m, el, x, y, opener, kb) {
    if (!m || m.error) return;
    const i = idxOf(m), last = cur && i === cur.msgs.length - 1, busy = !!streaming, body = el.querySelector('.body') || el.querySelector('.ub') || el;
    const items = [];
    if (m.role === 'user') {
      items.push({ t: 'Copiar mensaje', i: 'copy', run: () => copyTxt(m.content) });
      items.push({ t: 'Editar y reenviar', i: 'pen', off: busy, run: () => editAt(i) });
      items.push({ t: 'Citar en el mensaje', i: 'quote', run: () => insertInComposer(quoteOf(m.content)) });
    } else {
      items.push({ t: 'Copiar respuesta', i: 'copy', run: () => copyTxt(m.content) });
      items.push({ t: 'Citar en el mensaje', i: 'quote', run: () => insertInComposer(quoteOf(m.content)) });
      items.push({ t: 'Regenerar', i: 'refresh', off: busy, run: () => regenerate(i, el) });
      if (last && isCut(m)) items.push({ t: 'Continuar', i: 'next', off: busy, run: () => continueAt(i) });
      items.push({ sep: true });
      items.push({ t: 'Guardar como Markdown', i: 'download', run: () => { download(fileSlug((cur && cur.title) || 'respuesta') + '-respuesta.md', m.content); T('Guardada como .md', { ms: 1800, key: 'savemd' }); } });
      if (m.sources && m.sources.length) items.push({ t: 'Copiar fuentes', i: 'link', run: () => copyTxt(m.sources.map(s => s.n + '. ' + s.titulo + ' — ' + s.url).join('\n'), 'Fuentes copiadas') });
    }
    items.push({ sep: true }); items.push({ t: 'Seleccionar todo el mensaje', i: 'selall', run: () => selectAllIn(body) });
    ZUI.menu(items, x, y, { opener, kb, label: m.role === 'user' ? 'Acciones del mensaje' : 'Acciones de la respuesta' });
  }

  // ---------- texto seleccionado ----------
  function selection(text, x, y, kb) {
    const web = () => {
      if (streaming) { T('Espera a que termine la respuesta.', { ms: 2000, key: 'wait' }); return; }
      if (!cur) newChat(); cur.web = true; syncCaps(); const inp = $('#inp'); inp.value = 'Busca en internet y cuéntame lo más importante sobre: ' + cap(text, 200); autosize(); send();
    };
    ZUI.menu([
      { t: 'Copiar', i: 'copy', k: mod('C'), run: () => copyTxt(text) },
      { t: 'Preguntar sobre esto', i: 'chat', run: () => { insertInComposer(quoteOf(text) + 'Explícame esto: '); } },
      { t: 'Buscar en internet', i: 'globe', d: cap(text, 40), run: web },
      { t: 'Citar en el mensaje', i: 'quote', run: () => insertInComposer(quoteOf(text)) },
    ], x, y, { kb, label: 'Texto seleccionado' });
  }

  // ---------- bloque de código ----------
  const EXT = { javascript: 'js', js: 'js', typescript: 'ts', ts: 'ts', python: 'py', py: 'py', bash: 'sh', sh: 'sh', shell: 'sh', zsh: 'sh', json: 'json', html: 'html', css: 'css', sql: 'sql', yaml: 'yml', yml: 'yml', c: 'c', cpp: 'cpp', java: 'java', go: 'go', rust: 'rs', rs: 'rs', php: 'php', ruby: 'rb', powershell: 'ps1', markdown: 'md', md: 'md', xml: 'xml', swift: 'swift', kotlin: 'kt' };
  function code(box, x, y, opener, kb) {
    const lang = (box.querySelector('.ch span') || {}).textContent || '', c = box.querySelector('code'), text = c ? c.textContent : '', ext = EXT[lang.toLowerCase()] || 'txt', sel = selIn(box) ? selText() : '';
    ZUI.menu([
      sel ? { t: 'Copiar selección', i: 'copy', k: mod('C'), run: () => copyTxt(sel) } : null,
      { t: 'Copiar código', i: 'copy', run: () => copyTxt(text, 'Código copiado') },
      { t: 'Copiar como bloque Markdown', i: 'code', run: () => copyTxt('```' + (lang === 'código' ? '' : lang) + '\n' + text.replace(/\n$/, '') + '\n```', 'Copiado con formato') },
      { t: 'Guardar como archivo .' + ext, i: 'download', run: () => { download('codigo.' + ext, text, 'text/plain'); T('Guardado como codigo.' + ext, { ms: 1800, key: 'savecode' }); } },
      { sep: true },
      { t: 'Preguntar sobre este código', i: 'chat', run: () => insertInComposer('```' + (lang === 'código' ? '' : lang) + '\n' + text.replace(/\n$/, '') + '\n```\n\nExplícame este código: ') },
      { t: 'Seleccionar el código', i: 'selall', run: () => selectAllIn(c) },
    ], x, y, { opener, kb, label: 'Bloque de código' });
  }

  // ---------- adjuntos ----------
  function attach(el, x, y, opener, kb) {
    const nm = (el.querySelector('.att-nm') || {}).textContent || (el.getAttribute('aria-label') || '').replace(/^Quitar /, ''), x2 = el.querySelector('.att-x');
    ZUI.menu([
      { t: 'Ver', i: 'eye', run: () => el.click() },
      nm ? { t: 'Copiar nombre', i: 'copy', run: () => copyTxt(nm, 'Nombre copiado') } : null,
      x2 ? { sep: true } : null,
      x2 ? { t: 'Quitar del mensaje', i: 'x', danger: true, run: () => x2.click() } : null,
    ], x, y, { opener, kb, label: 'Adjunto' });
  }

  // ---------- campos de texto ----------
  function field(el, x, y, kb) {
    const ro = el.readOnly || el.disabled, has = el.selectionStart != null && el.selectionStart !== el.selectionEnd, isInp = el.id === 'inp';
    const exec = c => { el.focus(); document.execCommand(c); };
    ZUI.menu([
      { t: 'Cortar', i: 'scissors', k: mod('X'), off: ro || !has, run: () => exec('cut') },
      { t: 'Copiar', i: 'copy', k: mod('C'), off: !has, run: () => exec('copy') },
      { t: 'Pegar', i: 'clip', k: mod('V'), off: ro, run: async () => { el.focus(); if (!document.execCommand('paste')) { try { const t = await navigator.clipboard.readText(); if (t) document.execCommand('insertText', false, t); } catch { T('Pega con ' + mod('V'), { ms: 2200, key: 'pastehint' }); } } } },
      { t: 'Seleccionar todo', i: 'selall', k: mod('A'), off: !el.value, run: () => { el.focus(); el.select(); } },
      isInp ? { sep: true } : null,
      isInp ? { t: 'Adjuntar archivo…', i: 'clip', run: () => ATT.pick() } : null,
      isInp ? { t: 'Pegar archivo o imagen del portapapeles', i: 'upload', run: () => call('adj:clip').then(r => { if (!r) T('No hay nada que pegar en el portapapeles.', { ms: 2200, key: 'noclip' }); else ATT.add([new File([r.bytes], r.name, { type: r.tipo === 'imagen' ? 'image/png' : 'text/plain' })]); }) } : null,
    ], x, y, { opener: el, kb, label: 'Editar texto' });
  }

  // ---------- modelos ----------
  const tagsOf = name => {
    const c = catOf(name), v = variantOf(name), tags = [];
    if (c && c.sin_censura) tags.push({ t: 'Sin censura', cls: 'unc' });
    if (slowInfo(v)) tags.push({ t: 'Lento', cls: 'slow' });
    if (c && (c.tipos || []).includes('vision')) tags.push({ t: 'Visión' });
    if (c && (c.tipos || []).includes('herramientas')) tags.push({ t: 'Herramientas' });
    return tags;
  };
  function modelsPop(anchor) {
    const r = anchor.getBoundingClientRect(), cur_ = $('#model').value;
    const items = models.length ? [{ head: 'Modelo para este chat' }].concat(models.map(m => ({ t: mdl(m.name), d: fmtGB(m.size), check: m.name === cur_, tags: tagsOf(m.name).slice(0, 2), run: () => useModel(m.name) }))) : [{ head: 'Aún no hay modelos instalados.' }];
    items.push({ sep: true }); items.push({ t: 'Bajar más modelos…', i: 'download', run: () => tab('models') }); items.push({ t: 'Cambiar con la paleta', i: 'search', k: mod('K'), run: () => palOpen('model') });
    const m = ZUI.menu(items, r.left, r.top - 6, { opener: anchor, kb: true, cls: 'rich', label: 'Modelos' });
    if (m) { const h = m.el.offsetHeight; m.el.style.top = Math.max(8, r.top - 8 - h) + 'px'; m.el.style.transformOrigin = '24px ' + h + 'px'; }
  }
  function modelRow(row, x, y, opener, kb) {
    let name = row.dataset.model, inCat = false, mm = null;
    if (!name) { mm = CAT && CAT.modelos.find(k => k.id === row.dataset.mid); if (!mm) return; name = selVar(mm).tag; inCat = true; }
    const ins = inCat ? instName(name) : name, base = String(name).split(':')[0], tag = pullOf(name);
    ZUI.menu([
      { head: mdl(name) },
      ins ? { t: ins === ($('#model').value || CFG.modelo) ? 'En uso' : 'Usar este modelo', i: 'check', off: ins === $('#model').value, run: () => useModel(ins) } : (tag ? { t: 'Parar la descarga', i: 'stop', run: () => call('pull:cancel', name) } : { t: 'Bajar', i: 'download', run: () => { pull(name, true); } }),
      { t: 'Copiar nombre', i: 'copy', run: () => copyTxt(name, 'Nombre copiado') },
      { t: 'Ver en ollama.com', i: 'link', run: () => ZWeb.open('https://ollama.com/library/' + encodeURIComponent(base)) },
      ins ? { sep: true } : null,
      ins ? { t: 'Borrar…', i: 'trash', danger: true, run: () => { const b = row.querySelector('[data-del]'); if (b) b.click(); else ZUI.toast('Bórralo desde Modelos › Instalados.', { key: 'delhint' }); } } : null,
    ], x, y, { opener, kb, label: 'Acciones del modelo' });
  }

  // ---------- motor ----------
  let engPop = null;
  function engineClose() { if (!engPop) return; const p = engPop; engPop = null; p.classList.add('out'); setTimeout(() => p.remove(), 90); $('#engine').setAttribute('aria-expanded', 'false'); document.removeEventListener('mousedown', engOut, true); document.removeEventListener('keydown', engKey, true); }
  const engOut = e => { if (!e.target.closest('.enginepop,#engine')) engineClose(); };
  const engKey = e => { if (e.key === 'Escape') { e.stopPropagation(); engineClose(); $('#engine').focus(); } };
  function enginePop() {
    if (engPop) return engineClose();
    ZUI.closeMenus(false, true);
    const b = $('#engine'), r = b.getBoundingClientRect(), e = engine || {}, p = PLAN || {};
    const st = { ready: ['ok', 'Motor listo', 'Ollama responde en este equipo.'], remote: ['ok', 'Equipo remoto', 'Usas el Ollama de otro equipo.'], starting: ['wait', 'Arrancando…', 'Un momento: el motor se está iniciando.'], missing: ['bad', 'Falta Ollama', 'ZenAI necesita Ollama para generar respuestas.'], error: ['bad', 'No responde', e.msg || 'El motor no contesta.'] }[e.state] || ['wait', '…', ''];
    const pop = document.createElement('div'); pop.className = 'enginepop'; pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-label', 'Estado del motor');
    pop.innerHTML = '<h4><i class="ed ' + st[0] + '"></i>' + esc(st[1]) + '</h4><p>' + esc(st[2]) + '</p>' +
      '<div class="ctab" style="margin-top:10px"><div class="cr"><span>Modelos instalados</span><b>' + models.length + '</b></div>' + (p.ramTotal ? '<div class="cr"><span>RAM del equipo</span><b>' + p.ramTotal + ' GB</b></div>' : '') + (p.ramLibre != null ? '<div class="cr"><span>RAM libre</span><b>' + p.ramLibre + ' GB</b></div>' : '') + (p.num_ctx ? '<div class="cr"><span>Contexto ahora</span><b>' + ctxLabel(p.num_ctx) + '</b></div>' : '') + '</div>' +
      '<div class="cact" style="margin-top:12px"><button class="btn sm" type="button" data-e="restart">Reiniciar motor</button><button class="btn sm" type="button" data-e="models">Modelos</button></div>';
    document.body.appendChild(pop); engPop = pop; b.setAttribute('aria-expanded', 'true');
    const w = pop.offsetWidth, h = pop.offsetHeight; pop.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left)) + 'px'; pop.style.top = Math.max(8, r.top - h - 8) + 'px'; pop.style.transformOrigin = '20px ' + h + 'px';
    pop.onclick = ev => { const a = ev.target.closest('[data-e]'); if (!a) return; if (a.dataset.e === 'restart') { call('engine:start'); ZUI.toast('Reiniciando el motor…', { key: 'rs', ms: 2500 }); } else tab('models'); engineClose(); };
    document.addEventListener('mousedown', engOut, true); document.addEventListener('keydown', engKey, true);
    const f = pop.querySelector('button'); f && f.focus();
  }

  // ---------- delegación ----------
  function route(e, kb) {
    const t = e.target, x = kb ? e.clientX : e.clientX, y = e.clientY, op = kb ? document.activeElement : null;
    if (t.closest('.ctxm')) { e.preventDefault(); return true; }
    const ren = t.closest('.ren'); if (ren) { e.preventDefault(); field(ren, x, y, kb); return true; }
    const fld = t.closest('textarea, input[type=text], input[type=search], input:not([type]), input[type=number], input[type=url]');
    if (fld && !fld.closest('.ctxm')) { e.preventDefault(); field(fld, x, y, kb); return true; }
    const row = t.closest('#chatlist .chat'); if (row) { e.preventDefault(); chat(row.dataset.id, x, y, row, kb); return true; }
    const sk = t.closest('.sk-card[data-sid]'); if (sk) { e.preventDefault(); ZSK.menuSkill(sk.dataset.sid, x, y, sk); return true; }
    const pl = t.closest('.sk-card[data-pid]'); if (pl) { e.preventDefault(); ZSK.menuPlugin(pl.dataset.pid, x, y, pl); return true; }
    const mr = t.closest('#p-models [data-model], #p-models .mrow[data-mid]'); if (mr) { e.preventDefault(); modelRow(mr, x, y, mr, kb); return true; }
    const att = t.closest('.att'); if (att) { e.preventDefault(); attach(att, x, y, att, kb); return true; }
    const msgs = t.closest('#msgs');
    if (msgs) {
      const el = t.closest('.msg');
      const st = selText(); if (st && el && selIn(el)) { e.preventDefault(); const cb = t.closest('.code'); if (cb) code(cb, x, y, op, kb); else selection(st, x, y, kb); return true; }
      const cb = t.closest('.code'); if (cb) { e.preventDefault(); code(cb, x, y, op, kb); return true; }
      if (el && el._m && !el._m.error) { e.preventDefault(); message(el._m, el, x, y, op, kb); return true; }
    }
    const st = selText(); if (st && !t.closest('button')) { e.preventDefault(); ZUI.menu([{ t: 'Copiar', i: 'copy', k: mod('C'), run: () => copyTxt(st) }], x, y, { kb, label: 'Texto seleccionado' }); return true; }
    e.preventDefault(); return true;                // sin menú nativo del navegador en el resto de la interfaz
  }
  function init() {
    document.addEventListener('contextmenu', e => { route(e, false); });
    document.addEventListener('keydown', e => {      // Shift+F10 o tecla Menú: el menú del elemento enfocado
      if (!(e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey))) return;
      let el = document.activeElement; if (!el || el === document.body) return;
      const host = el.closest('#chatlist .chat, .msg, .sk-card, .att, textarea, input, .mrow, [data-model]') || el, r = host.getBoundingClientRect();
      e.preventDefault(); route({ target: host, clientX: Math.round(r.left + Math.min(40, r.width / 2)), clientY: Math.round(r.top + Math.min(24, r.height / 2)), preventDefault() {} }, true);
    });
    $('#engine').addEventListener('click', enginePop);
    document.addEventListener('keydown', e => {     // F2 renombra el chat enfocado o el actual
      if (e.key !== 'F2' || e.target.closest('input,textarea')) return;
      const row = e.target.closest && e.target.closest('#chatlist .chat'); const id = row ? row.dataset.id : (cur && chats.includes(cur) ? cur.id : null); if (id) { e.preventDefault(); renameChat(id); }
    });
  }
  return { init, chat, message, models: modelsPop, selection, code, engine: enginePop };
})();
window.ZMenus = ZMenus;
