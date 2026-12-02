'use strict';
// ZenAI · OpenCode en la interfaz: chip del chat (junto al de Claude) y la pestaña Ajustes › OpenCode.
// Todo pasa por main.js (opencode:*): aquí no hay red ni Node.
const ZOpenCode = (() => {
  const E = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const limpio = e => String((e && e.message) || e || '').replace(/^Error invoking remote method '[^']*': (Error: )?/, '');
  let EST = null, REC = null, log = [];
  const ok = () => !!(EST && EST.instalado);

  async function estado(forzar) {
    try { EST = await call('opencode:estado', !!forzar); } catch { EST = null; }
    const c = $('#oc-chip'); if (c) c.hidden = !ok();
    return EST;
  }

  // ---------- chip del chat ----------
  function syncChip() {
    const c = $('#oc-chip'); if (!c) return;
    const on = !!(cur && cur.opencode);
    c.setAttribute('aria-pressed', String(on)); c.setAttribute('aria-label', 'OpenCode ' + (on ? 'activado' : 'desactivado'));
  }
  async function elegirCarpeta(anchor) {
    const l = window.ZCarpetas ? await ZCarpetas.refrescar() : [];
    if (l.length < 2) return;
    const r = anchor.getBoundingClientRect();
    ZUI.menu([{ head: 'Carpeta en la que trabaja OpenCode' }, ...l.map(x => ({ t: x.nombre + (cur.ocCarpeta === x.nombre ? '  (actual)' : ''), i: 'folder', run: () => { cur.ocCarpeta = x.nombre; cur.ocSession = ''; persist(); toast('OpenCode trabajará en «' + x.nombre + '». Empieza una sesión nueva.', { key: 'oc', ms: 3500 }); } }))],
      r.left, r.top - 8 - 36 * (l.length + 1), { opener: anchor, kb: true });
  }
  async function pulsarChip(e) {
    if (!cur) newChat();
    cur.opencode = !cur.opencode;
    if (cur.opencode) cur.claude = false;
    syncCaps(); if (chats.includes(cur)) persist();
    if (!cur.opencode) return toast('Este chat vuelve a usar el modelo local', { ms: 3000, key: 'oc' });
    const l = window.ZCarpetas ? await ZCarpetas.refrescar() : [];
    const carp = cur.fs && l.length ? (l.find(x => x.nombre === cur.ocCarpeta) || l[0]).nombre : '';
    toast(carp ? 'Este chat habla con OpenCode, que trabaja en «' + carp + '» con tus modelos locales. Puede leer y editar ahí; no ejecuta órdenes.'
      : 'Este chat habla con OpenCode con tus modelos locales. Activa Carpetas para que trabaje en un proyecto tuyo.', { ms: 5200, key: 'oc' });
    if (carp && l.length > 1 && e) elegirCarpeta(e.currentTarget || $('#oc-chip'));
  }

  // ---------- Ajustes › OpenCode ----------
  const row = (l, d, c, cls) => '<div class="srow' + (cls || '') + '"><div class="sl"><b>' + l + '</b>' + (d ? '<small>' + d + '</small>' : '') + '</div><div class="sc">' + c + '</div></div>';
  const CTX = [[0, 'El del modelo'], [8192, '8k'], [16384, '16k'], [32768, '32k'], [65536, '64k']];
  async function ajustes(box) {
    if (!box) return;
    box.innerHTML = '<h3 class="gt">OpenCode</h3><div class="group"><div class="srow"><div class="sl"><small>Comprobando…</small></div></div></div>';
    await estado(true);
    let inst = [], carps = [];
    try { inst = ((await call('ollama', '/api/tags')).models || []).map(m => m.name).filter(n => n && !/embed/i.test(n)); } catch {}
    try { carps = window.ZCarpetas ? await ZCarpetas.refrescar() : []; } catch {}
    if (!REC) { try { REC = await call('opencode:recomendar'); } catch { REC = null; } }
    pintar(box, inst, carps);
  }
  function pintar(box, inst, carps) {
    const e = EST || {}, aj = e.ajustes || {}, r = REC || {};
    const opciones = (sel, extra) => [...new Set([...(extra || []), ...inst.filter(n => !/-ctx\d+k$/.test(n))])].map(n => '<option value="' + E(n) + '"' + (n === sel ? ' selected' : '') + '>' + E(n) + (inst.includes(n) || inst.includes(n + ':latest') ? '' : ' (sin descargar)') + '</option>').join('');
    const pr = aj.principal || r.principal || '', pq = aj.pequeno || r.pequeno || '', ctx = aj.contexto != null ? aj.contexto : 32768;
    const recTxt = r.principal ? 'Para tu equipo: <b>' + E(r.principal) + '</b>' + (r.tps ? ' (unas ' + Math.round(r.tps) + ' palabras/s)' : '') + ' como principal y <b>' + E(r.pequeno) + '</b> como pequeño.' + (r.faltan && r.faltan.length ? ' Falta descargar ' + r.faltan.map(E).join(' y ') + '.' : '') : '';
    const estadoTxt = e.instalando ? 'Instalando…' : e.instalado ? 'Instalado · versión ' + E(e.version) + '<br><span class="mono">' + E(e.bin) + '</span>' : 'No está instalado. ZenAI lo instala por ti (con npm si tienes Node.js; si no, con el instalador oficial).';
    box.innerHTML =
      '<h3 class="gt">OpenCode</h3><div class="group">' +
      '<div class="srow stack"><div class="sl"><small>OpenCode es un agente de programación de código abierto. Con ZenAI usa tus modelos de Ollama, sin nube, y ve tus modelos, Mi info y bases de datos por MCP.</small></div></div>' +
      row('Estado', estadoTxt, (e.instalado ? '<button class="btn sm" id="oc-comprobar" type="button">Comprobar</button>' : '') + '<button class="btn sm' + (e.instalado ? '' : ' pri') + '" id="oc-instalar" type="button"' + (e.instalando ? ' disabled' : '') + '>' + (e.instalado ? 'Actualizar' : 'Instalar') + '</button>') +
      '<div class="srow stack" id="oc-log-row"' + (log.length ? '' : ' hidden') + '><pre class="rlog" id="oc-log">' + E(log.join('\n')) + '</pre></div></div>' +
      '<h3 class="gt">Modelos</h3><div class="group">' +
      (recTxt ? '<div class="srow stack"><div class="sl"><small>' + recTxt + '</small></div>' + (r.faltan && r.faltan.length ? '<div class="sc"><button class="btn sm" id="oc-bajar" type="button">Descargar</button></div>' : '') + '</div>' : '') +
      row('Modelo principal', 'Escribe y edita el código. Mejor un modelo coder con herramientas', '<select class="in" id="oc-pri" aria-label="Modelo principal">' + opciones(pr, [r.principal].filter(Boolean)) + '</select>') +
      row('Modelo pequeño', 'Títulos y resúmenes de la sesión. Si tu equipo no tiene memoria para los dos a la vez, pon el mismo', '<select class="in" id="oc-peq" aria-label="Modelo pequeño">' + opciones(pq, [r.pequeno].filter(Boolean)) + '</select>') +
      row('Contexto', 'OpenCode habla con Ollama por su API compatible con OpenAI, que no deja elegir el contexto en cada petición. ZenAI crea una copia ligera del modelo (no duplica el archivo) con ese contexto. Más contexto gasta más memoria', '<select class="in" id="oc-ctx" aria-label="Contexto">' + CTX.map(([v, l]) => '<option value="' + v + '"' + (v === ctx ? ' selected' : '') + '>' + l + '</option>').join('') + '</select>') +
      row('Aplicar', e.configurado ? 'Configurado' + (aj.efectivo ? ': usa ' + E(aj.efectivo.principal) : '') + '. Se guarda en <span class="mono">' + E(e.archivo) + '</span>; tu configuración de OpenCode no se toca' : 'Aún sin configurar', '<button class="btn sm" id="oc-conf" type="button"' + (e.instalado ? '' : ' disabled') + '>Reconfigurar</button>') +
      '<div class="srow stack" id="oc-msg-row" hidden><small class="mut" id="oc-msg" role="status"></small></div></div>' +
      '<h3 class="gt">Terminal</h3><div class="group">' +
      row('Abrir OpenCode en una terminal', 'Con la interfaz completa de OpenCode, en una de tus carpetas conectadas y con la configuración de ZenAI',
        (carps.length ? '<select class="in" id="oc-carp" aria-label="Carpeta">' + carps.map(c => '<option value="' + E(c.nombre) + '" title="' + E(c.ruta) + '">' + E(c.nombre) + '</option>').join('') + '</select><button class="btn sm" id="oc-term" type="button"' + (e.instalado ? '' : ' disabled') + '>Abrir</button>' : '') +
        '<button class="btn sm" id="oc-dir" type="button">Conectar carpeta…</button>', ' wide') + '</div>';
    box.onclick = ev => clic(ev, box, inst, carps);
  }
  const msg = (t, err) => { const m = $('#oc-msg'), r = $('#oc-msg-row'); if (!m) return toast(t, { kind: err ? 'err' : undefined, ms: 5000 }); r.hidden = false; m.textContent = t; };
  async function clic(ev, box, inst, carps) {
    const b = ev.target.closest('button'); if (!b || b.disabled) return;
    if (b.id === 'oc-instalar') return instalar(box);
    if (b.id === 'oc-comprobar') {
      b.disabled = true; msg('Comprobando qué modelos ve OpenCode…');
      try { const r = await call('opencode:probar'); log = ['$ opencode models ollama', ...r.texto.split('\n')]; await estado(true); await ajustes(box); }
      catch (e) { msg(limpio(e), true); } finally { b.disabled = false; }
      return;
    }
    if (b.id === 'oc-bajar') { for (const t of (REC && REC.faltan) || []) call('pull:start', t).catch(() => {}); msg('Descargando en Modelos. Cuando termine, pulsa Reconfigurar.'); return; }
    if (b.id === 'oc-conf') {
      b.disabled = true; msg('Configurando… (la primera vez puede tardar unos segundos)');
      try { await call('opencode:configurar', { principal: $('#oc-pri').value, pequeno: $('#oc-peq').value, contexto: +$('#oc-ctx').value }); REC = null; await ajustes(box); msg('Listo. Los chats con OpenCode y la terminal usan esta configuración.'); }
      catch (e) { msg(limpio(e), true); b.disabled = false; }
      return;
    }
    if (b.id === 'oc-dir') { try { await call('dir:add'); } catch (e) { return msg(limpio(e), true); } return ajustes(box); }
    if (b.id === 'oc-term') {
      b.disabled = true;
      try { const n = await call('opencode:terminal', $('#oc-carp').value); msg('Abierto en «' + n + '».'); }
      catch (e) { msg(limpio(e), true); } finally { b.disabled = false; }
    }
  }
  // instalación con registro visible (las líneas llegan por el canal 'stream')
  function instalar(box) {
    const id = uid(); log = [];
    const pinta = () => { const p = $('#oc-log'), r = $('#oc-log-row'); if (p) { r.hidden = false; p.textContent = log.slice(-200).join('\n'); p.scrollTop = 1e9; } };
    const btn = $('#oc-instalar'); if (btn) btn.disabled = true;
    handlers.set(id, d => {
      for (const it of d.items || []) if (it.status) log.push(it.status);
      if (d.error) log.push('Error: ' + d.error);
      pinta();
      if (d.done) {
        handlers.delete(id);
        estado(true).then(() => { if (box.isConnected) ajustes(box); toast(ok() ? 'OpenCode instalado' : 'No se pudo instalar OpenCode', { kind: ok() ? 'ok' : 'err', ms: 4000 }); });
      }
    });
    log.push('Instalando OpenCode…'); pinta();
    call('opencode:instalar', id).catch(e => { handlers.delete(id); log.push('Error: ' + limpio(e)); pinta(); if (btn) btn.disabled = false; });
  }

  const chip = $('#oc-chip');
  if (chip) {
    chip.onclick = pulsarChip;
    chip.oncontextmenu = ev => { ev.preventDefault(); if (cur && cur.opencode) elegirCarpeta(chip); };
  }
  estado(false);
  return { ok, estado, syncChip, ajustes };
})();
window.ZOpenCode = ZOpenCode;
