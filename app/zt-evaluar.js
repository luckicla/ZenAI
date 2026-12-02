'use strict';
// Entrenar › Evaluar: ¿el modelo entrenado es mejor, peor o igual que el original? ¿cuánto corre en este equipo?
// Comparar (juez local), Pruebas automáticas (sin juez), Velocidad y Perplejidad. La lógica está en la CLI (trabajos evaluar-*).
(() => {
  const Z = window.ZT; if (!Z) return;
  const { esc, ico } = Z, call = window.api.call;
  const num = (x, d = 1) => x == null || !Number.isFinite(+x) ? '–' : (+x).toLocaleString('es-ES', { maximumFractionDigits: d });
  const BATERIAS = [['calculo', 'Cálculo y razonamiento'], ['conocimiento', 'Conocimiento general'], ['instrucciones', 'Seguir instrucciones'], ['codigo', 'Código Python'], ['pureza', 'Español limpio'], ['identidad', 'Identidad']];

  // tamaños de los modelos instalados (para el juez por defecto y la estimación de velocidad)
  let cacheTags = null;
  const tags = () => (cacheTags = cacheTags || call('ollama', '/api/tags').then(r => (r && r.models) || []).catch(() => []));

  // ---------- selección de varios modelos con casillas ----------
  function selector({ min = 1, max = 6, clave, etiqueta = 'Modelos' }) {
    const el = document.createElement('div'); el.className = 'zte-ms fld full';
    el.innerHTML = '<span class="fl">' + esc(etiqueta) + ' <small class="mut">(' + (min === max ? min : min + ' a ' + max) + ')</small></span><div class="zte-cas"><span class="mut">Cargando modelos…</span></div>' +
      '<div class="row"><button type="button" class="btn sm zte-rec">' + ico('refresh') + 'Recargar</button><small class="mut grow zte-cuenta"></small></div>';
    const caja = el.querySelector('.zte-cas'), cuenta = el.querySelector('.zte-cuenta');
    let marcados = []; try { marcados = JSON.parse(localStorage.getItem('zte-' + clave) || '[]'); } catch {}
    const elegidos = () => [...caja.querySelectorAll('input:checked')].map(i => i.value);
    const pinta = () => { const n = elegidos().length; cuenta.textContent = n + ' elegido' + (n === 1 ? '' : 's') + (n > max ? ' · sobran ' + (n - max) : n < min ? ' · faltan ' + (min - n) : ''); };
    async function cargar(force) {
      const ms = await Z.modelos(force);
      if (!ms.length) { caja.innerHTML = '<span class="mut">No hay modelos en Ollama. Descarga alguno en Modelos.</span>'; return pinta(); }
      const antes = caja.querySelector('input') ? elegidos() : marcados;
      caja.innerHTML = ms.map(m => '<label class="zte-ca"><input type="checkbox" value="' + esc(m) + '"' + (antes.includes(m) ? ' checked' : '') + '><span>' + esc(m) + '</span></label>').join('');
      pinta();
    }
    caja.addEventListener('change', () => { pinta(); try { localStorage.setItem('zte-' + clave, JSON.stringify(elegidos())); } catch {} });
    el.querySelector('.zte-rec').onclick = () => cargar(true);
    cargar();
    return { el, valores() {
      const v = elegidos();
      if (v.length < min) throw new Error(min === 1 ? 'Marca al menos un modelo.' : 'Marca al menos ' + min + ' modelos.');
      if (v.length > max) throw new Error('Como mucho ' + max + ' modelos a la vez.');
      return v;
    } };
  }

  // barras de porcentaje en CSS: filas = [[nombre, pct 0..100, texto]]
  const barras = filas => '<div class="zte-bars">' + filas.map(([n, p, t]) => '<div class="zte-b"><span class="zte-bn" title="' + esc(n) + '">' + esc(n) + '</span><span class="zte-bt"><i style="width:' + Math.max(0, Math.min(100, +p || 0)) + '%"></i></span><span class="zte-bv mono">' + esc(t) + '</span></div>').join('') + '</div>';
  const json = async (id, f) => JSON.parse(await Z.archivo(id, f));
  const jsonl = async (id, f) => (await Z.archivo(id, f)).split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);

  // ---------- resultados ----------
  Z.resultado('evaluar-comparar', (t, el) => {
    const r = t.resultado || {}, cl = r.clasificacion || [];
    el.innerHTML = '<p class="mut">' + num(r.preguntas, 0) + ' preguntas · juez ' + esc(r.juez) + ' · ' + (r.modo === 'nota' ? 'nota del 1 al 10' : 'por parejas') + '</p>' +
      barras(cl.map(f => [f.modelo, f.victorias_pct, num(f.victorias_pct) + ' % (' + num(f.ic_pct && f.ic_pct[0]) + '–' + num(f.ic_pct && f.ic_pct[1]) + ')'])) +
      Z.tabla(['Modelo', 'Elo', 'Intervalo', 'Gana', ...(r.modo === 'nota' ? ['Nota'] : []), 's por respuesta', 'tokens/s'], cl.map(f => [f.modelo, num(f.elo, 0), f.elo_ic ? num(f.elo_ic[0], 0) + '–' + num(f.elo_ic[1], 0) : '–', num(f.victorias_pct) + ' %', ...(r.modo === 'nota' ? [num(f.nota, 1) + (f.nota_ic ? ' (' + num(f.nota_ic[0]) + '–' + num(f.nota_ic[1]) + ')' : '')] : []), num(f.s_media), num(f.tps)])) +
      (r.frases || []).map(f => '<p class="zte-v">' + esc(f) + '</p>').join('') +
      (r.sesgo_posicion_a != null ? '<p class="mut zte-s">El juez eligió la primera respuesta el ' + num(r.sesgo_posicion_a) + ' % de las veces' + (r.consistencia != null ? ' · mantiene su opinión al cambiar el orden el ' + num(r.consistencia) + ' %' : '') + (Math.abs(r.sesgo_posicion_a - 50) > 15 ? '. Tiene sesgo de posición: activa «las dos posiciones» o usa otro juez.' : '.') + '</p>' : '') +
      (r.ejemplos ? '<div class="gfoot"><button type="button" class="btn sm zte-ej">' + ico('eye') + 'Ver dónde más difieren</button></div>' : '');
    const b = el.querySelector('.zte-ej'); if (b) b.onclick = () => verEjemplos(t.id, r.modo);
  });
  async function verEjemplos(id, modo) {
    let ej; try { ej = await json(id, 'ejemplos.json'); } catch (e) { ZUI.toast(Z.limpio(e)); return; }
    const html = ej.map((x, i) => {
      const ms = Object.keys(x.respuestas);
      const v = modo === 'nota'
        ? ms.map(m => '<li><b>' + esc(m) + '</b>: ' + (x.notas[m] && x.notas[m].nota != null ? num(x.notas[m].nota) + '/10' : 'sin nota') + (x.notas[m] && x.notas[m].motivo ? ' · ' + esc(x.notas[m].motivo) : '') + '</li>').join('')
        : (x.veredictos || []).map(v => '<li>' + esc(v.a) + ' contra ' + esc(v.b) + ': <b>' + esc(v.ganador == null ? 'sin veredicto' : v.ganador === 'empate' ? 'empate' : 'gana ' + v.ganador) + '</b>' + (v.motivo ? ' · ' + esc(v.motivo) : '') + '</li>').join('');
      return '<div class="zte-ejm"><h3>' + (i + 1) + '. ' + esc(x.pregunta) + '</h3>' + (x.referencia ? '<details><summary class="mut">Respuesta de referencia</summary><pre class="zte-r">' + esc(x.referencia) + '</pre></details>' : '') +
        '<div class="zte-lado" style="--n:' + Math.min(ms.length, 3) + '">' + ms.map(m => '<div><b>' + esc(m) + '</b><pre class="zte-r">' + esc(x.respuestas[m]) + '</pre></div>').join('') + '</div><ul class="zte-ver">' + v + '</ul></div>';
    }).join('') || '<p class="mut">No hubo diferencias entre los modelos.</p>';
    ZUI.sheet({ title: 'Dónde más difieren', html, wide: true, actions: [{ t: 'Cerrar', pri: true }] });
  }

  Z.resultado('evaluar-pruebas', (t, el) => {
    const r = t.resultado || {}, bs = Object.keys(r.baterias || {}), ms = r.modelos || [];
    el.innerHTML = barras(ms.map(m => [m.modelo, m.total, num(m.total) + ' %'])) +
      Z.tabla(['Modelo', ...bs.map(b => r.baterias[b].titulo + ' (' + r.baterias[b].n + ')'), 'Total', 'Español en todo'], ms.map(m => [m.modelo, ...bs.map(b => num(m.baterias[b]) + ' %'), num(m.total) + ' %', num(m.pureza_global) + ' %'])) +
      (ms.some(m => m.usa_nombre != null) ? '<p class="mut zte-s">Dice su nombre en: ' + ms.map(m => esc(m.modelo) + ' ' + num(m.usa_nombre) + ' %').join(' · ') + '</p>' : '') +
      ((r.saltadas || []).length ? '<p class="note">' + ico('info') + '<span>No se hizo: ' + esc(r.saltadas.join(', ')) + ' (no hay Python en este equipo).</span></p>' : '') +
      '<div class="gfoot"><button type="button" class="btn sm zte-f">' + ico('eye') + 'Ver fallos</button></div>';
    el.querySelector('.zte-f').onclick = async () => {
      let fs; try { fs = (await jsonl(t.id, 'respuestas.jsonl')).filter(x => !x.ok); } catch (e) { ZUI.toast(Z.limpio(e)); return; }
      const html = fs.length ? fs.slice(0, 120).map(x => '<div class="zte-ejm"><h3>' + esc(x.modelo) + ' · ' + esc(x.bateria) + ' · ' + esc(x.id) + '</h3><p>' + esc(x.pregunta) + '</p><pre class="zte-r">' + esc(x.respuesta) + '</pre><p class="zte-mal">' + esc(x.detalle) + '</p></div>').join('') + (fs.length > 120 ? '<p class="mut">Y ' + (fs.length - 120) + ' más en respuestas.jsonl (carpeta del trabajo).</p>' : '') : '<p class="mut">Ningún fallo.</p>';
      ZUI.sheet({ title: fs.length + ' fallos', html, wide: true, actions: [{ t: 'Cerrar', pri: true }] });
    };
  });

  Z.resultado('evaluar-velocidad', async (t, el) => {
    const r = t.resultado || {}, fs = r.filas || [], info = r.modelos || {};
    let est = {};
    try {   // lo que esperaba la estimación del equipo (app/equipo.js) frente a lo medido
      const ms = Object.keys(info), e = await call('equipo:estimar', ms.map(m => ({ tag: m, disco_gb: info[m].size_gb, params: info[m].params })));
      ms.forEach((m, i) => { if (e && e[i]) est[m] = e[i].tps; });
    } catch {}
    const top = Math.max(1, ...fs.map(f => f.gen_tps || 0));
    el.innerHTML = barras(fs.filter(f => f.gen_tps).map(f => [f.modelo + ' · ' + Math.round(f.ctx / 1024) + 'k', 100 * f.gen_tps / top, num(f.gen_tps) + ' tok/s'])) +
      Z.tabla(['Modelo', 'Contexto', 'Genera (tok/s)', 'Estimado', 'Lee (tok/s)', 'Primera palabra', 'VRAM', 'En GPU'], fs.map(f => f.error ? [f.modelo, f.ctx ? Math.round(f.ctx / 1024) + 'k' : '–', f.error, '', '', '', '', ''] :
        [f.modelo, Math.round(f.ctx / 1024) + 'k', num(f.gen_tps), est[f.modelo] != null ? '~' + num(est[f.modelo]) : '–', num(f.lectura_tps, 0), num(f.ttft_s, 2) + ' s', f.vram_gb != null ? num(f.vram_gb, 1) + ' GB' : '–', f.gpu_pct != null ? f.gpu_pct + ' %' : '–'])) +
      '<p class="mut zte-s">«Primera palabra» incluye leer todo el prompt (lo llena un 75 % del contexto). Si «En GPU» baja de 100 %, parte del modelo va en la RAM y todo se frena: baja el contexto o usa una cuantización menor.</p>';
  });

  Z.resultado('evaluar-perplejidad', (t, el) => {
    const fs = (t.resultado && t.resultado.filas) || [];
    el.innerHTML = Z.tabla(['Modelo', 'Perplejidad', 'Bits por byte', 'Tokens', 'Tiempo'], fs.map(f => f.error ? [f.modelo, 'Error: ' + f.error, '', '', ''] : [f.modelo, num(f.perplejidad, 2), num(f.bits_por_byte, 3), num(f.tokens, 0), num(f.segundos, 0) + ' s'])) +
      '<p class="mut zte-s">Más baja es mejor. Entre modelos con tokenizadores distintos compara los bits por byte.</p>';
  });

  // ---------- pestaña ----------
  Z.seccion({
    id: 'evaluar', titulo: 'Evaluar', icono: 'target', orden: 50,
    async render(p) {
      p.innerHTML = Z.cabecera('Evaluar', 'Comprueba si un modelo entrenado es mejor, peor o igual que el original y cuánto corre en tu equipo. Todo se hace en local: el juez también es un modelo tuyo.');
      const eq = await Z.equipo().catch(() => null), hw = eq && eq.hw, g = hw && hw.gpu;
      const vram = g ? (g.unificada ? (hw.ram.total_gb || 0) * 0.7 : g.vram_gb || 0) : 0, grande = vram >= 16;
      const ts = await tags();
      // juez por defecto: el modelo más grande que quepa holgado en la memoria de la gráfica (o el más grande si no se sabe)
      const cabe = ts.filter(m => !vram || m.size / 1e9 <= vram * 0.9).sort((a, b) => b.size - a.size);
      const juez = (cabe[0] || ts.slice().sort((a, b) => b.size - a.size)[0] || {}).name || '';

      // Comparar
      const sc = selector({ min: 2, max: 6, clave: 'comparar', etiqueta: 'Modelos a comparar' });
      const bc = Z.bloque({
        titulo: 'Comparar modelos', tipo: 'evaluar-comparar', boton: 'Comparar', extra: sc.el,
        desc: 'Cada modelo responde a las mismas preguntas y un juez local decide. Para saber si tu modelo entrenado mejora, compáralo con el original.',
        campos: [
          { id: 'juez', tipo: 'modelo', etiqueta: 'Juez', def: juez, ayuda: 'Mejor uno grande que no esté entre los comparados.' },
          { id: 'modo', tipo: 'lista', etiqueta: 'Cómo juzga', def: 'parejas', opciones: [['parejas', 'Por parejas (tipo arena)'], ['nota', 'Nota del 1 al 10']] },
          { id: 'fuente', tipo: 'lista', etiqueta: 'Preguntas', def: 'incluido', opciones: [['incluido', 'Las incluidas (40 variadas)'], ['archivo', 'Mi archivo (.txt o .jsonl)']] },
          { id: 'max', tipo: 'numero', etiqueta: 'Cuántas preguntas', def: grande ? 40 : 20, min: 1, max: 1000, ayuda: 'Con menos de 20 las diferencias pequeñas no se notan.' },
          { id: 'ruta', tipo: 'archivo', etiqueta: 'Archivo de preguntas', ext: ['txt', 'jsonl', 'json'], si: v => v.fuente === 'archivo', ayuda: 'Un .txt con una pregunta por línea, o el .val.jsonl de un dataset (la respuesta de ahí se le da al juez como referencia).' },
          { id: 'dos_posiciones', tipo: 'interruptor', etiqueta: 'Juzgar en las dos posiciones', def: grande, avanzado: true, ayuda: 'Pregunta al juez con A y B y luego al revés; si cambia de opinión cuenta empate. Dobla el tiempo del juez.', si: v => v.modo !== 'nota' },
          { id: 'temp', tipo: 'rango', etiqueta: 'Temperatura de los modelos', def: 0.3, min: 0, max: 1.2, paso: 0.1, avanzado: true },
          { id: 'max_tokens', tipo: 'numero', etiqueta: 'Largo máximo de cada respuesta (tokens)', def: 1024, min: 64, max: 8192, avanzado: true },
          { id: 'semilla', tipo: 'numero', etiqueta: 'Semilla', def: 1234, avanzado: true, ayuda: 'Misma semilla, mismas preguntas y mismo orden.' },
        ],
        onLanzar: v => ({ ...v, modelos: sc.valores() }),
      });

      // Pruebas automáticas
      const sp = selector({ min: 1, max: 6, clave: 'pruebas' });
      const bp = Z.bloque({
        titulo: 'Pruebas automáticas', tipo: 'evaluar-pruebas', boton: 'Pasar pruebas', extra: sp.el,
        desc: 'Sin juez: preguntas con respuesta comprobable (cuentas, datos, formato, código que se ejecuta, que no se pase al inglés ni diga que es otro asistente).',
        campos: [
          { id: 'tam', tipo: 'lista', etiqueta: 'Tamaño', def: grande ? 'completa' : 'rapida', opciones: [['rapida', 'Rápida (10 por batería)'], ['media', 'Media (25 por batería)'], ['completa', 'Completa (todas, unas 250)']] },
          { id: 'nombre', tipo: 'texto', etiqueta: 'Nombre que debería decir (opcional)', placeholder: 'p. ej. Zen', ayuda: 'Si tu modelo tiene nombre propio, mide cuántas veces lo dice al presentarse.' },
          ...BATERIAS.map(([id, t]) => ({ id: 'b_' + id, tipo: 'interruptor', etiqueta: t, def: true, avanzado: true })),
          { id: 'pruebas', tipo: 'archivo', etiqueta: 'Mis propias pruebas (mismo formato que training/pruebas_es.json)', ext: ['json'], avanzado: true },
        ],
        onLanzar: v => {
          const baterias = BATERIAS.map(([id]) => id).filter(id => v['b_' + id]);
          if (!baterias.length) throw new Error('Activa al menos una batería en «Más opciones».');
          return { modelos: sp.valores(), baterias, max: { rapida: 10, media: 25, completa: 0 }[v.tam], nombre: v.nombre, pruebas: v.pruebas || undefined };
        },
      });

      // Velocidad
      const sv = selector({ min: 1, max: 6, clave: 'velocidad' });
      const ctxs = [[2048, '2k'], [8192, '8k'], [16384, '16k'], [32768, '32k']];
      const bv = Z.bloque({
        titulo: 'Velocidad', tipo: 'evaluar-velocidad', boton: 'Medir', extra: sv.el,
        desc: 'Tokens por segundo al generar y al leer, tiempo hasta la primera palabra y memoria de la gráfica con distintos contextos. Cierra otras apps pesadas mientras mide.',
        campos: [
          ...ctxs.map(([n, t]) => ({ id: 'c' + n, tipo: 'interruptor', etiqueta: 'Contexto de ' + t, def: n === 2048 || n === 8192 || (n === 32768 && grande) })),
          { id: 'generar', tipo: 'numero', etiqueta: 'Tokens a generar en cada medida', def: 128, min: 16, max: 2048, avanzado: true },
        ],
        onLanzar: v => {
          const contextos = ctxs.map(([n]) => n).filter(n => v['c' + n]);
          if (!contextos.length) throw new Error('Elige al menos un contexto.');
          return { modelos: sv.valores(), contextos, generar: v.generar };
        },
      });

      // Perplejidad (avanzado)
      const bx = Z.bloque({
        titulo: 'Perplejidad', tipo: 'evaluar-perplejidad', boton: 'Medir perplejidad',
        desc: 'Lo bien que un modelo predice un texto tuyo. Útil tras un preentrenamiento continuo. Funciona con modelos de Hugging Face o con la carpeta de un modelo entrenado (no con los de Ollama). La primera vez prepara Python.',
        campos: [
          { id: 'modelos', tipo: 'area', etiqueta: 'Modelos (uno por línea)', lineas: true, filas: 3, placeholder: 'Qwen/Qwen2.5-1.5B-Instruct\n/ruta/a/mi-modelo-fusionado' },
          { id: 'texto', tipo: 'archivo', etiqueta: 'Texto', ext: ['txt', 'md'] },
          { id: 'ventana', tipo: 'numero', etiqueta: 'Ventana (tokens)', def: g && vram >= 12 ? 2048 : 1024, min: 128, max: 32768, avanzado: true },
          { id: 'max_tokens', tipo: 'numero', etiqueta: 'Tokens como mucho', def: 50000, min: 512, avanzado: true },
          { id: 'cuatro_bits', tipo: 'interruptor', etiqueta: 'Cargar en 4 bits', def: !!g && !g.unificada && vram < 16, avanzado: true, ayuda: 'Solo con GPU NVIDIA. Para que quepa un 7B en 8 GB.' },
        ],
      });
      const det = document.createElement('details'); det.className = 'zte-px';
      det.innerHTML = '<summary>Perplejidad (avanzado)</summary>'; det.appendChild(bx.el);

      const h = document.createElement('h3'); h.className = 'gt'; h.textContent = 'Trabajos';
      const lista = document.createElement('div');
      p.append(bc.el, bp.el, bv.el, det, h, lista);
      Z.trabajos(lista, { seccion: 'evaluar' });
    },
  });
})();
