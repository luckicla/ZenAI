'use strict';
// Entrenar: pestañas, formularios y trabajos en segundo plano. Cada pestaña vive en su archivo app/zt-*.js y se registra con ZT.seccion().
//
//   ZT.seccion({ id, titulo, icono, orden, render(panel) })   → añade una pestaña (render se llama la primera vez que se abre)
//   ZT.form(campos, valores?) → { el, valores(), poner(obj), error(msg) }
//       campo = { id, tipo, etiqueta, ayuda?, def?, full?, avanzado?, si?(vals), min, max, paso, opciones:[[valor, texto]], ext:[...], placeholder }
//       tipos: texto, numero, rango, lista, interruptor, modelo (modelos instalados en Ollama), archivo, carpeta, area, nota
//   ZT.lanzar(tipo, opciones) → id del trabajo (lo ejecuta el comando zenai en un proceso aparte; sigue aunque cierres la app)
//   ZT.trabajos(contenedor, { seccion, tipos }) → lista viva de trabajos (progreso, registro, parar, abrir carpeta, resultado)
//   ZT.resultado(tipo, fn(trabajo, el)) → cómo pintar el resultado de un tipo de trabajo terminado
//   ZT.modelos(force?) → nombres de los modelos instalados · ZT.equipo() → { hw, texto, consejos } · ZT.archivo(id, nombre) → texto
(() => {
  const call = window.api.call, $ = (s, r = document) => r.querySelector(s);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const ico = n => '<svg class="i" aria-hidden="true"><use href="#i-' + n + '"/></svg>';
  const limpio = e => String((e && e.message) || e).replace(/^Error invoking remote method '[^']*': (Error: )?/, '');
  const toast = (m, o) => window.ZUI ? ZUI.toast(m, o) : console.log(m);
  const secciones = [], pintores = {}, vivos = new Set();
  let actual = null, montado = false;

  // ---------- pestañas ----------
  function seccion(def) {
    secciones.push({ orden: 50, ...def }); secciones.sort((a, b) => a.orden - b.orden);
    if (montado) pintarPestanas();
  }
  function montar() {
    const raiz = $('#zt'); if (!raiz || montado) return; montado = true;
    // las partes que ya estaban en index.html (receta, personalizar, Claude) se convierten en pestañas
    raiz.querySelectorAll('[data-zt]').forEach(p => {
      if (!secciones.some(s => s.id === p.dataset.zt)) secciones.push({ id: p.dataset.zt, titulo: p.dataset.titulo, icono: p.dataset.icono, orden: +p.dataset.orden || 50, estatico: p });
    });
    secciones.sort((a, b) => a.orden - b.orden);
    pintarPestanas();
    let guardada = ''; try { guardada = localStorage.getItem('zt-pestana') || ''; } catch {}
    abrir(secciones.some(s => s.id === guardada) ? guardada : secciones[0] && secciones[0].id);
  }
  function pintarPestanas() {
    const nav = $('#zt-tabs'); if (!nav) return;
    nav.innerHTML = secciones.map(s => '<button type="button" role="tab" title="' + esc(s.titulo) + '" data-id="' + esc(s.id) + '" aria-selected="' + (s.id === actual) + '"' + (s.id === actual ? ' class="on"' : '') + '>' + ico(s.icono || 'flask') + '<span>' + esc(s.titulo) + '</span></button>').join('');
  }
  function abrir(id) {
    const s = secciones.find(x => x.id === id); if (!s) return;
    actual = id; try { localStorage.setItem('zt-pestana', id); } catch {}
    pintarPestanas();
    const cont = $('#zt-panel');
    [...cont.children].forEach(c => { c.hidden = c.dataset.zt !== id; });
    let p = [...cont.children].find(c => c.dataset.zt === id);
    if (!p) {
      p = s.estatico || document.createElement('div'); p.dataset.zt = id; p.className = 'ztp'; cont.appendChild(p); p.hidden = false;
      if (s.render) { try { s.render(p); } catch (e) { p.innerHTML = '<p class="note">' + ico('alert') + '<span>' + esc(limpio(e)) + '</span></p>'; console.error(e); } }
    }
    if (s.alAbrir) s.alAbrir(p);
    document.dispatchEvent(new CustomEvent('zt-abrir', { detail: id }));
  }
  document.addEventListener('click', e => { const b = e.target.closest('#zt-tabs button'); if (b) abrir(b.dataset.id); });
  document.addEventListener('keydown', e => {
    const b = e.target.closest && e.target.closest('#zt-tabs button'); if (!b || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    const bs = [...b.parentNode.children], i = bs.indexOf(b) + (e.key === 'ArrowRight' ? 1 : -1), n = bs[(i + bs.length) % bs.length];
    n.focus(); abrir(n.dataset.id); e.preventDefault();
  });

  // ---------- datos de la app ----------
  let cacheModelos = null, cacheEquipo = null;
  async function modelos(force) {
    if (!cacheModelos || force) cacheModelos = call('ollama', '/api/tags').then(r => (r && r.models || []).map(m => m.name).sort()).catch(() => []);
    return cacheModelos;
  }
  const equipo = () => (cacheEquipo = cacheEquipo || call('equipo:get').catch(() => null));
  const archivo = (id, nombre) => call('trabajo:archivo', id, nombre);

  // ---------- formularios ----------
  let nCampo = 0;
  function form(campos, valores = {}) {
    const el = document.createElement('div'); el.className = 'ztf';
    const basicos = document.createElement('div'), mas = document.createElement('details');
    basicos.className = 'fgrid'; mas.className = 'ztmas'; mas.innerHTML = '<summary>Más opciones</summary><div class="fgrid"></div>';
    const filas = {}, getters = {}, setters = {};
    for (const c of campos) {
      const id = 'ztc' + (++nCampo), fila = document.createElement(c.tipo === 'interruptor' ? 'label' : 'div');
      fila.className = 'fld' + (c.full || ['area', 'nota', 'interruptor', 'archivo', 'carpeta'].includes(c.tipo) ? ' full' : '');
      const ay = c.ayuda ? '<small class="mut">' + esc(c.ayuda) + '</small>' : '', v0 = c.id in valores ? valores[c.id] : c.def, ib = c.info ? info(c.info, c.etiqueta) : '';
      if (c.tipo === 'nota') fila.innerHTML = '<p class="ztnota mut">' + esc(c.etiqueta) + ib + '</p>';
      else if (c.tipo === 'interruptor') {
        fila.className += ' ropt'; fila.innerHTML = '<span class="tgl"><input type="checkbox" role="switch" id="' + id + '"' + (v0 ? ' checked' : '') + '><i></i></span><span>' + esc(c.etiqueta) + ib + (c.ayuda ? ' <small class="mut">' + esc(c.ayuda) + '</small>' : '') + '</span>';
        getters[c.id] = () => fila.querySelector('input').checked; setters[c.id] = v => { fila.querySelector('input').checked = !!v; };
      } else if (c.tipo === 'rango') {
        fila.innerHTML = '<label for="' + id + '">' + esc(c.etiqueta) + ' <output class="mono"></output>' + ib + '</label><input type="range" id="' + id + '" min="' + (c.min ?? 0) + '" max="' + (c.max ?? 1) + '" step="' + (c.paso ?? 0.1) + '">' + ay;
        const r = fila.querySelector('input'), o = fila.querySelector('output'), fmt = () => { o.textContent = c.formato ? c.formato(+r.value) : String(r.value).replace('.', ','); };
        r.value = v0 ?? c.min ?? 0; fmt(); r.addEventListener('input', fmt);
        getters[c.id] = () => +r.value; setters[c.id] = v => { r.value = v; fmt(); };
      } else if (c.tipo === 'lista' || c.tipo === 'modelo') {
        fila.innerHTML = '<label for="' + id + '">' + esc(c.etiqueta) + ib + '</label><select id="' + id + '" class="in"></select>' + ay;
        const s = fila.querySelector('select');
        const llenar = ops => { const v = s.value || v0; s.innerHTML = (c.vacio ? '<option value="">' + esc(c.vacio) + '</option>' : '') + ops.map(([k, t]) => '<option value="' + esc(k) + '">' + esc(t) + '</option>').join(''); if (v != null && ops.some(([k]) => String(k) === String(v))) s.value = v; };
        if (c.tipo === 'modelo') { llenar(v0 ? [[v0, v0]] : []); modelos().then(ms => llenar([...new Set([...(v0 ? [v0] : []), ...ms])].map(m => [m, m]))); }
        else llenar(c.opciones || []);
        getters[c.id] = () => s.value; setters[c.id] = v => { if (![...s.options].some(o => o.value === String(v))) s.insertAdjacentHTML('beforeend', '<option value="' + esc(v) + '">' + esc(v) + '</option>'); s.value = v; };
      } else if (c.tipo === 'archivo' || c.tipo === 'carpeta') {
        fila.innerHTML = '<span class="fl">' + esc(c.etiqueta) + ib + '</span><div class="row"><button type="button" class="btn sm">' + ico(c.tipo === 'carpeta' ? 'folder' : 'file') + (c.tipo === 'carpeta' ? 'Elegir carpeta…' : 'Elegir archivo…') + '</button><span class="mut grow ztruta"></span><button type="button" class="ibtn sm ztquitar" aria-label="Quitar" hidden>' + ico('x') + '</button></div>' + ay;
        let ruta = v0 || ''; const span = fila.querySelector('.ztruta'), q = fila.querySelector('.ztquitar');
        const pinta = () => { span.textContent = ruta || 'Nada elegido'; span.title = ruta; q.hidden = !ruta; refrescar(); };
        fila.querySelector('.btn').onclick = async () => { try { const r = await call('pick', c.tipo === 'carpeta' ? 'dir' : 'ruta', c.ext || []); if (r) { ruta = r.dir || r.file; pinta(); } } catch (e) { toast(limpio(e)); } };
        q.onclick = () => { ruta = ''; pinta(); };
        getters[c.id] = () => ruta; setters[c.id] = v => { ruta = v || ''; pinta(); }; span.textContent = ruta || 'Nada elegido';
      } else {
        const tag = c.tipo === 'area' ? '<textarea class="in" rows="' + (c.filas || 4) + '"' : '<input class="in" type="' + (c.tipo === 'numero' ? 'number' : 'text') + '"' + (c.min != null ? ' min="' + c.min + '"' : '') + (c.max != null ? ' max="' + c.max + '"' : '') + (c.paso != null ? ' step="' + c.paso + '"' : '');
        fila.innerHTML = '<label for="' + id + '">' + esc(c.etiqueta) + ib + '</label>' + tag + ' id="' + id + '" spellcheck="false"' + (c.placeholder ? ' placeholder="' + esc(c.placeholder) + '"' : '') + '>' + (c.tipo === 'area' ? '</textarea>' : '') + ay;
        const i = fila.querySelector('.in'); if (v0 != null) i.value = Array.isArray(v0) ? v0.join('\n') : v0;
        getters[c.id] = () => c.tipo === 'numero' ? (i.value === '' ? null : +i.value) : c.lineas ? i.value.split('\n').map(x => x.trim()).filter(Boolean) : i.value.trim();
        setters[c.id] = v => { i.value = Array.isArray(v) ? v.join('\n') : (v ?? ''); };
      }
      filas[c.id || id] = fila;
      (c.avanzado ? mas.querySelector('.fgrid') : basicos).appendChild(fila);
    }
    const err = document.createElement('p'); err.className = 'zterr'; err.setAttribute('role', 'alert'); err.hidden = true;
    el.append(basicos); if (mas.querySelector('.fgrid').children.length) el.append(mas); el.append(err);
    const valores_ = () => { const v = {}; for (const k in getters) v[k] = getters[k](); return v; };
    function refrescar() { const v = valores_(); for (const c of campos) if (c.si && filas[c.id]) filas[c.id].hidden = !c.si(v); }
    el.addEventListener('input', refrescar); el.addEventListener('change', refrescar); setTimeout(refrescar);
    return {
      el, refrescar,
      valores: () => { const v = valores_(); for (const c of campos) if (c.si && !c.si(v)) delete v[c.id]; return v; },
      poner: o => { for (const k in o) if (setters[k]) setters[k](o[k]); refrescar(); },
      error: m => { err.textContent = m || ''; err.hidden = !m; },
    };
  }

  // ---------- trabajos ----------
  async function lanzar(tipo, opciones, { mostrar = true } = {}) {
    const r = await call('trabajo:lanzar', tipo, opciones || {});
    conocidos.set(r.id, true);
    document.dispatchEvent(new CustomEvent('zt-trabajo', { detail: { id: r.id, tipo } }));
    if (mostrar) actividad(r.id);
    return r.id;
  }
  const resultado = (tipo, fn) => { pintores[tipo] = fn; };
  const pct = p => Math.round((Number(p) || 0) * 100) + ' %';
  const cuando = s => { if (!s) return ''; const d = new Date(s), m = (Date.now() - d) / 60000; return m < 1 ? 'ahora' : m < 60 ? 'hace ' + Math.round(m) + ' min' : m < 1440 ? 'hace ' + Math.round(m / 60) + ' h' : d.toLocaleDateString('es-ES', { day: 'numeric', month: 'short' }); };

  function tarjeta(t) {
    const el = document.createElement('div'); el.className = 'ztj'; el.dataset.id = t.id;
    el.innerHTML = '<div class="ztj-h"><b class="ztj-t"></b><span class="ztj-f mut"></span><div class="grow"></div>' +
      '<button type="button" class="btn sm ztj-log">Registro</button><button type="button" class="btn sm ztj-parar" hidden>Parar</button>' +
      '<button type="button" class="ibtn sm ztj-abrir" title="Abrir carpeta" aria-label="Abrir carpeta">' + ico('folder') + '</button><button type="button" class="ibtn sm ztj-borrar" title="Borrar" aria-label="Borrar">' + ico('trash') + '</button></div>' +
      '<div class="ztj-bar" hidden><i></i></div><p class="ztj-d mut"></p><div class="ztj-r"></div><pre class="rlog" hidden></pre>';
    const log = $('pre', el);
    $('.ztj-log', el).onclick = () => { log.hidden = !log.hidden; if (!log.hidden) refrescar(el, true); };
    $('.ztj-parar', el).onclick = async () => { try { await call('trabajo:parar', t.id); $('.ztj-d', el).textContent = 'Parando…'; } catch (e) { toast(limpio(e)); } };
    $('.ztj-abrir', el).onclick = () => call('trabajo:abrir', t.id).catch(e => toast(limpio(e)));
    $('.ztj-borrar', el).onclick = e => {
      const go = async () => { try { await call('trabajo:borrar', t.id); el.remove(); } catch (er) { toast(limpio(er)); } };
      ZUI.confirmAt(e.currentTarget, { text: '¿Borrar este trabajo y sus archivos?', ok: 'Borrar', danger: true, icon: 'trash' }).then(ok => ok && go());
    };
    pintar(el, t); return el;
  }
  function pintar(el, t) {
    el._t = t;
    $('.ztj-t', el).textContent = t.titulo || t.tipo;
    $('.ztj-f', el).textContent = (t.en_marcha ? (t.fase || 'En marcha') + (t.progreso ? ' · ' + pct(t.progreso) : '') : t.ok ? 'Terminado' : t.parado ? 'Parado' : t.error ? 'Error' : t.fase || '') + ' · ' + cuando(t.fin || t.creado);
    el.classList.toggle('vivo', !!t.en_marcha); el.classList.toggle('mal', !t.en_marcha && t.ok === false && !t.parado);
    $('.ztj-parar', el).hidden = !t.en_marcha; $('.ztj-borrar', el).hidden = !!t.en_marcha;
    const bar = $('.ztj-bar', el); bar.hidden = !t.en_marcha; if (t.en_marcha) { $('i', bar).style.width = Math.round((Number(t.progreso) || 0) * 100) + '%'; bar.title = pct(t.progreso); }
    $('.ztj-d', el).textContent = t.en_marcha ? (t.detalle || '') : t.error || '';
    const r = $('.ztj-r', el);
    if (!t.en_marcha && t.ok && pintores[t.tipo] && !r.dataset.hecho) { r.dataset.hecho = '1'; Promise.resolve(pintores[t.tipo](t, r)).catch(e => { r.textContent = limpio(e); }); }
  }
  async function refrescar(el, conLog) {
    if (!el.isConnected) return;
    try {
      const t = await call('trabajo:estado', el.dataset.id); pintar(el, t);
      const log = $('pre', el);
      if (!log.hidden || conLog) { const abajo = log.scrollTop + log.clientHeight >= log.scrollHeight - 8; log.textContent = t.ultimas_lineas || '(todavía nada)'; if (abajo) log.scrollTop = log.scrollHeight; }
    } catch {}
  }
  function trabajos(cont, { seccion: sec, tipos, vacio } = {}) {
    cont.classList.add('ztjs');
    const vale = t => (!sec || t.seccion === sec) && (!tipos || tipos.includes(t.tipo));
    const vista = { cont, vale, async cargar() {
      let ls = []; try { ls = await call('trabajo:lista'); } catch {}
      ls = ls.filter(vale);
      const hay = new Map([...cont.querySelectorAll('.ztj')].map(x => [x.dataset.id, x]));
      cont.querySelectorAll('.ztvacio').forEach(x => x.remove());
      ls.forEach((t, i) => { let el = hay.get(t.id); if (el) pintar(el, { ...el._t, ...t }); else { el = tarjeta(t); } if (cont.children[i] !== el) cont.insertBefore(el, cont.children[i] || null); });
      for (const [id, el] of hay) if (!ls.some(t => t.id === id)) el.remove();
      if (!ls.length && vacio !== false) cont.innerHTML = '<p class="ztvacio mut">' + esc(vacio || 'Aquí aparecerán los trabajos que lances. Siguen aunque cierres la app.') + '</p>';
    } };
    vivos.add(vista); vista.cargar(); return vista;
  }
  // un solo temporizador para todo: rápido si hay algo en marcha y la pestaña Entrenar está a la vista
  async function latido() {
    await repasar();
    const visible = document.querySelector('#p-train.on') && !document.hidden;
    if (visible) for (const v of vivos) {
      if (!v.cont.isConnected) { vivos.delete(v); continue; }
      if (v.cont.offsetParent === null) continue;
      await v.cargar();
      for (const el of v.cont.querySelectorAll('.ztj.vivo')) await refrescar(el);
    }
    const algo = enMarcha > 0;
    setTimeout(latido, algo ? (visible ? 2500 : 5000) : 8000);
  }
  document.addEventListener('zt-trabajo', () => { for (const v of vivos) v.cargar(); });
  document.addEventListener('zview', () => { if (document.querySelector('#p-train.on')) { montar(); for (const v of vivos) v.cargar(); } });

  // ---------- piezas comunes para las pestañas ----------
  // cabecera de una pestaña: título corto y una frase de qué hace
  const cabecera = (titulo, desc, inf) => '<div class="zth"><h2>' + esc(titulo) + (inf ? info(inf, titulo) : '') + '</h2>' + (desc ? '<p class="mut">' + desc + '</p>' : '') + '</div>';
  // bloque con formulario y botón de lanzar; onLanzar(valores) → opciones del trabajo (o lanza Error con un mensaje para el usuario)
  function bloque({ titulo, desc, campos, boton = 'Empezar', tipo, valores, onLanzar, extra, info: inf }) {
    const g = document.createElement('div'); g.className = 'group ztb';
    g.innerHTML = (titulo ? '<div class="ztb-h"><h3>' + esc(titulo) + (inf ? info(inf, titulo) : '') + '</h3>' + (desc ? '<p class="mut">' + desc + '</p>' : '') + '</div>' : '');
    const f = form(campos, valores); g.appendChild(f.el);
    if (extra) g.appendChild(extra);
    const pie = document.createElement('div'); pie.className = 'gfoot';
    pie.innerHTML = '<button type="button" class="btn pri">' + esc(boton) + '</button><span class="mut grow" role="status"></span>';
    const b = $('button', pie), st = $('span', pie);
    b.onclick = async () => {
      f.error(''); b.disabled = true; st.textContent = 'Arrancando…';
      try { const o = onLanzar ? await onLanzar(f.valores(), f) : f.valores(); if (o === false) { st.textContent = ''; return; } const id = await lanzar(tipo, o); vigilar(st, id); return id; }
      catch (e) { st.textContent = ''; f.error(limpio(e)); }
      finally { b.disabled = false; }
    };
    g.appendChild(pie);
    return { el: g, form: f, boton: b, estado: st };
  }
  // tabla sencilla para resultados: filas = [[celda, …]], cabecera = [títulos]
  const tabla = (cab, filas) => '<div class="ztt"><table><thead><tr>' + cab.map(c => '<th>' + esc(c) + '</th>').join('') + '</tr></thead><tbody>' + filas.map(f => '<tr>' + f.map(c => '<td>' + esc(c) + '</td>').join('') + '</tr>').join('') + '</tbody></table></div>';


  // ---------- «i»: explicaciones sencillas ----------
  // En HTML fijo: <button type="button" class="zti" data-titulo="…" data-texto="…">i</button> (\n para separar párrafos).
  // info(texto, titulo) → botón «i» que abre una hoja con la explicación. Párrafos separados por una línea en blanco; líneas que empiezan por «- » = lista.
  const textosInfo = new Map(); let nInfo = 0;
  function info(texto, titulo) {
    const k = 'zti' + (++nInfo); textosInfo.set(k, { texto: String(texto), titulo: titulo || 'Qué es esto' });
    return '<button type="button" class="zti" data-info="' + k + '" aria-label="Qué es ' + esc(titulo || 'esto') + '" title="Explicación">i</button>';
  }
  function verInfo(k, b) {
    const d = textosInfo.get(k) || (b && b.dataset.texto ? { texto: b.dataset.texto.replace(/\\n/g, '\n'), titulo: b.dataset.titulo || 'Qué es esto' } : null); if (!d) return;
    const el = document.createElement('div'); el.className = 'ztinfo';
    el.innerHTML = d.texto.split(/\n\s*\n/).map(p => {
      const ls = p.split('\n'); if (ls.every(l => /^\s*- /.test(l))) return '<ul>' + ls.map(l => '<li>' + esc(l.replace(/^\s*- /, '')) + '</li>').join('') + '</ul>';
      return '<p>' + esc(p).replace(/\n/g, '<br>') + '</p>';
    }).join('');
    ZUI.sheet({ title: d.titulo, node: el, actions: [{ t: 'Entendido', pri: true }] });
  }
  document.addEventListener('click', e => { const b = e.target.closest('.zti'); if (!b) return; e.preventDefault(); e.stopPropagation(); verInfo(b.dataset.info, b); }, true);

  // ---------- Actividad: todo lo que se lanza se ve ----------
  // panel lateral con los trabajos (en marcha arriba, con su registro abierto), botón con el número en marcha junto a las pestañas,
  // punto en «Entrenar» del menú y, al terminar, un aviso con «Ver».
  const conocidos = new Map(); let enMarcha = 0, panelAct = null, vistaAct = null, primera = true;
  function montarActividad() {
    if (panelAct || !$('#zt-tabs')) return;
    const b = document.createElement('button'); b.type = 'button'; b.id = 'zt-actb'; b.className = 'ztactb'; b.title = 'Ver lo que está haciendo ZenAI';
    b.innerHTML = '<i class="ztpunto"></i><span>Actividad</span><b class="ztn" hidden></b>';
    b.onclick = () => (panelAct.hidden ? actividad() : cerrarActividad());
    const nav = $('#zt-tabs'), w = document.createElement('div'); w.className = 'zttabsw'; nav.before(w); w.append(nav, b);
    panelAct = document.createElement('aside'); panelAct.id = 'zt-act'; panelAct.className = 'ztact'; panelAct.hidden = true; panelAct.setAttribute('aria-label', 'Actividad');
    panelAct.innerHTML = '<div class="ztact-h"><h2>Actividad' + info('Aquí ves todo lo que has lanzado desde Entrenar: lo que está en marcha arriba y lo terminado debajo.\n\n- La barra es cuánto lleva hecho.\n- «Registro» enseña lo que va haciendo por dentro, línea a línea. Si algo falla, ahí está el porqué.\n- «Parar» lo detiene. Muchos trabajos siguen donde lo dejaron si los vuelves a lanzar.\n- El icono de carpeta abre los archivos que ha creado.\n\nLos trabajos siguen aunque cierres este panel o la app.', 'Actividad') +
      '</h2><div class="grow"></div><button type="button" class="ibtn sm" aria-label="Cerrar">' + ico('x') + '</button></div><div class="ztact-l"></div>';
    $('#p-train').appendChild(panelAct);
    panelAct.querySelector('.ztact-h .ibtn').onclick = cerrarActividad;
    vistaAct = trabajos(panelAct.querySelector('.ztact-l'), { vacio: 'Todavía no has lanzado nada. Cuando pulses un botón de Entrenar, aquí verás qué está haciendo, paso a paso.' });
  }
  async function actividad(id) {
    montarActividad(); if (!panelAct) return;
    panelAct.hidden = false; $('#p-train').classList.add('conact');
    await vistaAct.cargar();
    if (id) {
      const el = panelAct.querySelector('.ztj[data-id="' + id + '"]');
      if (el) { $('pre', el).hidden = false; refrescar(el, true); el.classList.remove('nuevo'); void el.offsetWidth; el.classList.add('nuevo'); el.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
    }
  }
  function cerrarActividad() { if (panelAct) { panelAct.hidden = true; $('#p-train').classList.remove('conact'); } }
  // estado en línea junto al botón que lo lanzó: «Paso · 42 %. Ver qué hace»
  function vigilar(st, id) {
    st.innerHTML = '<span>Arrancado.</span> <button type="button" class="ztver">Ver qué hace</button>'; st.dataset.vigila = id;
    st.querySelector('.ztver').onclick = () => actividad(id);
  }
  async function repasar() {
    let ls = []; try { ls = await call('trabajo:lista'); } catch { return; }
    enMarcha = ls.filter(t => t.en_marcha).length;
    for (const t of ls) {
      if (conocidos.get(t.id) === true && !t.en_marcha && !primera) {
        const mal = t.ok === false && !t.parado;
        toast((t.parado ? 'Parado: ' : mal ? 'Ha fallado: ' : 'Terminado: ') + (t.titulo || t.tipo), { kind: mal ? 'err' : undefined, ms: 9000, key: 'fin-' + t.id,
          action: { label: 'Ver', run: () => { if (!document.querySelector('#p-train.on')) { const n = document.querySelector('.nav[data-tab=train]'); if (n) n.click(); } setTimeout(() => actividad(t.id), 250); } } });
      }
      conocidos.set(t.id, !!t.en_marcha);
    }
    primera = false;
    const nb = $('#zt-actb');
    if (nb) { nb.classList.toggle('vivo', enMarcha > 0); const n = $('.ztn', nb); n.hidden = !enMarcha; n.textContent = enMarcha; nb.title = enMarcha ? enMarcha + ' en marcha: ver qué hacen' : 'Ver lo que ha hecho ZenAI'; }
    const nav = document.querySelector('.nav[data-tab=train]');
    if (nav) { nav.classList.toggle('ztocupado', enMarcha > 0); nav.title = enMarcha ? 'Entrenar: ' + enMarcha + ' trabajo' + (enMarcha > 1 ? 's' : '') + ' en marcha' : ''; }
    for (const st of document.querySelectorAll('[data-vigila]')) {
      const t = ls.find(x => x.id === st.dataset.vigila); if (!t) continue;
      const sp = st.querySelector('span'); if (sp) sp.textContent = (t.en_marcha ? (t.fase || 'En marcha') + (t.progreso ? ' · ' + pct(t.progreso) : '') : t.ok ? 'Terminado' : t.parado ? 'Parado' : 'Ha fallado') + '.';
      if (!t.en_marcha) delete st.dataset.vigila;
    }
  }
  document.addEventListener('zt-abrir', montarActividad);

  window.ZT = { seccion, abrir, form, bloque, lanzar, trabajos, resultado, tabla, cabecera, modelos, equipo, archivo, esc, ico, limpio, montar, info, actividad };
  if (document.readyState !== 'loading') setTimeout(latido, 1500); else document.addEventListener('DOMContentLoaded', () => setTimeout(latido, 1500));
})();
