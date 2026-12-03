'use strict';
// ZenAI · Strata en la interfaz: Ajustes › Agentes › Memoria entre sesiones.
// Todo pasa por main.js (strata:*): aquí no hay red ni Node.
const ZStrata = (() => {
  const E = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const limpio = e => String((e && e.message) || e || '').replace(/^Error invoking remote method '[^']*': (Error: )?/, '');
  const row = (l, d, c) => '<div class="srow"><div class="sl"><b>' + l + '</b>' + (d ? '<small>' + d + '</small>' : '') + '</div><div class="sc">' + c + '</div></div>';
  let EST = null, log = [];

  async function estado(forzar) { try { EST = await call('strata:estado', !!forzar); } catch { EST = null; } return EST; }

  async function ajustes(box) {
    if (!box) return;
    box.innerHTML = '<h3 class="gt">Memoria entre sesiones</h3><div class="group"><div class="srow"><div class="sl"><small>Comprobando…</small></div></div></div>';
    await estado(true);
    pintar(box);
  }
  function pintar(box) {
    const e = EST || {};
    const est = e.instalando ? 'Instalando…'
      : e.usable ? 'Instalado · versión ' + E(e.version) + (e.node ? ' · Node ' + E(e.node) : '') + '<br><span class="mono">' + E(e.bin) + '</span>'
      : e.instalado ? E(e.problema)
      : 'No está instalado. ZenAI lo instala con npm (hace falta Node.js 20 o más nuevo).';
    box.innerHTML =
      '<h3 class="gt">Memoria entre sesiones</h3><div class="group">' +
      '<div class="srow stack"><div class="sl"><small>Strata es una memoria de código abierto para agentes. Con ella, Claude Code y OpenCode guardan decisiones, errores resueltos y lo que les cuentas, y lo recuerdan en sesiones nuevas. ' +
      'Se guarda en <span class="mono">' + E(e.datos || '~/.strata') + '</span>, en este equipo, y ZenAI la arranca sin clave de Gemini para que nada salga a internet. No cambia cómo usa la RAM el modelo ni Mi info.</small></div></div>' +
      row('Estado', est, (e.instalado ? '<button class="btn sm" id="st-comprobar" type="button">Comprobar</button>' : '') +
        '<button class="btn sm' + (e.instalado ? '' : ' pri') + '" id="st-instalar" type="button"' + (e.instalando ? ' disabled' : '') + '>' + (e.instalado ? 'Reinstalar' : 'Instalar') + '</button>') +
      row('Usar en Claude Code y OpenCode', e.activo ? (e.usable ? 'Activada. Se nota en las sesiones nuevas' : 'Activada, pero Strata no se puede usar ahora') : 'Desactivada',
        '<button class="btn sm' + (e.activo ? '' : ' pri') + '" id="st-activar" type="button"' + (!e.usable && !e.activo ? ' disabled' : '') + '>' + (e.activo ? 'Desactivar' : 'Activar') + '</button>') +
      '<div class="srow stack" id="st-log-row"' + (log.length ? '' : ' hidden') + '><pre class="rlog" id="st-log">' + E(log.join('\n')) + '</pre></div>' +
      '<div class="srow stack" id="st-msg-row" hidden><small class="mut" id="st-msg" role="status"></small></div></div>';
    box.onclick = ev => clic(ev, box);
  }
  const msg = (t, err) => { const m = $('#st-msg'), r = $('#st-msg-row'); if (!m) return toast(t, { kind: err ? 'err' : undefined, ms: 5000 }); r.hidden = false; m.textContent = t; };
  async function clic(ev, box) {
    const b = ev.target.closest('button'); if (!b || b.disabled) return;
    if (b.id === 'st-instalar') return instalar(box);
    if (b.id === 'st-comprobar') { b.disabled = true; await ajustes(box); return; }
    if (b.id === 'st-activar') {
      b.disabled = true;
      try {
        EST = await call('strata:activar', !(EST && EST.activo)); pintar(box);
        msg(EST.activo ? 'Activada. Las sesiones nuevas de Claude Code y OpenCode ya pueden recordar.' : 'Desactivada. Lo guardado sigue en tu equipo.');
      } catch (e) { msg(limpio(e), true); b.disabled = false; }
    }
  }
  function instalar(box) {
    const id = uid(); log = [];
    const pinta = () => { const p = $('#st-log'), r = $('#st-log-row'); if (p) { r.hidden = false; p.textContent = log.slice(-200).join('\n'); p.scrollTop = 1e9; } };
    const btn = $('#st-instalar'); if (btn) btn.disabled = true;
    handlers.set(id, d => {
      for (const it of d.items || []) if (it.status) log.push(it.status);
      if (d.error) log.push('Error: ' + d.error);
      pinta();
      if (d.done) {
        handlers.delete(id);
        estado(true).then(() => { if (box.isConnected) pintar(box); const ok = EST && EST.usable; toast(ok ? 'Strata instalado' : 'No se pudo instalar Strata', { kind: ok ? 'ok' : 'err', ms: 4000 }); });
      }
    });
    log.push('Instalando Strata…'); pinta();
    call('strata:instalar', id).catch(e => { handlers.delete(id); log.push('Error: ' + limpio(e)); pinta(); if (btn) btn.disabled = false; });
  }
  return { estado, ajustes };
})();
window.ZStrata = ZStrata;
