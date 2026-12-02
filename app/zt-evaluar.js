'use strict';
// Entrenar › Evaluar: ¿el modelo entrenado es mejor, peor o igual que el original? ¿cuánto corre en este equipo?
// Comparar (juez local), Pruebas automáticas (sin juez), Velocidad y Perplejidad. La lógica está en la CLI (trabajos evaluar-*).
(() => {
  const Z = window.ZT; if (!Z) return;
  const { esc, ico } = Z, call = window.api.call;
  const num = (x, d = 1) => x == null || !Number.isFinite(+x) ? '–' : (+x).toLocaleString('es-ES', { maximumFractionDigits: d });
  const BAT_INFO = {
    calculo: 'Cuentas, problemas de lógica y razonamiento paso a paso. La respuesta es un número o dato que se puede comprobar. Si falla aquí, el modelo ha perdido capacidad de razonar.',
    conocimiento: 'Preguntas de cultura general con una respuesta concreta. Detecta si el entrenamiento le ha hecho olvidar cosas que sabía.',
    instrucciones: 'Órdenes con requisitos que se pueden verificar: «responde en tres líneas», «solo con una palabra», «en formato lista». Mide si hace lo que se le pide.',
    codigo: 'Pide pequeñas funciones en Python y las ejecuta contra pruebas para ver si funcionan. Necesita Python en el equipo; si no hay, esta batería se salta y te lo avisa.',
    pureza: 'Comprueba que responde en español y no se pasa al inglés ni mezcla idiomas. Útil si has entrenado con datos mezclados.',
    identidad: 'Comprueba que no dice ser otro asistente (por ejemplo, de otra empresa). Si pusiste un nombre arriba, también mira que lo diga.'
  };
  const CTX_INFO = {
    2048: 'Es una conversación corta, de más o menos 1500 palabras en total. Es lo que usas casi siempre y lo más rápido de medir. Déjalo activado.',
    8192: 'Una conversación larga o un documento de unas pocas páginas (unas 6000 palabras). Es el uso habitual con archivos adjuntos. Déjalo activado.',
    16384: 'Documentos largos (unas 12 000 palabras). Gasta bastante más memoria; actívalo solo si sueles trabajar con textos así.',
    32768: 'Libros enteros o muchos archivos a la vez. Pide mucha memoria y el modelo va más lento: si no cabe en la gráfica, parte pasa a la RAM y se frena. ZenAI lo activa solo si tu gráfica tiene 16 GB o más.'
  };
  const BATERIAS = [['calculo', 'Cálculo y razonamiento'], ['conocimiento', 'Conocimiento general'], ['instrucciones', 'Seguir instrucciones'], ['codigo', 'Código Python'], ['pureza', 'Español limpio'], ['identidad', 'Identidad']];

  // tamaños de los modelos instalados (para el juez por defecto y la estimación de velocidad)
  let cacheTags = null;
  const tags = () => (cacheTags = cacheTags || call('ollama', '/api/tags').then(r => (r && r.models) || []).catch(() => []));

  // ---------- selección de varios modelos con casillas ----------
  function selector({ min = 1, max = 6, clave, etiqueta = 'Modelos', info }) {
    const el = document.createElement('div'); el.className = 'zte-ms fld full';
    el.innerHTML = '<span class="fl">' + esc(etiqueta) + ' <small class="mut">(' + (min === max ? min : min + ' a ' + max) + ')</small>' + (info ? Z.info(info, etiqueta) : '') + '</span><div class="zte-cas"><span class="mut">Cargando modelos…</span></div>' +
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
      p.innerHTML = Z.cabecera('Evaluar', 'Comprueba si un modelo entrenado es mejor, peor o igual que el original y cuánto corre en tu equipo. Todo se hace en local: el juez también es un modelo tuyo.',
        'Cuando entrenas o modificas un modelo no basta con la impresión de «parece que contesta mejor»: hay que comprobarlo. Esta pestaña lo hace de cuatro maneras:\n- Comparar: varios modelos contestan a las mismas preguntas y otro modelo hace de juez. Sirve para saber si tu versión es mejor que el original.\n- Pruebas automáticas: preguntas con respuesta que se puede comprobar sin juez (una cuenta, un dato, código que se ejecuta). Sirve para detectar si el modelo ha empeorado en lo básico.\n- Velocidad: cuántas palabras por segundo da en tu equipo y cuánta memoria gasta.\n- Perplejidad (avanzado): cuánto «se sorprende» el modelo con un texto tuyo.\n\nNinguna prueba es definitiva, y con pocas preguntas el azar pesa mucho. Si dos modelos salen casi iguales, probablemente lo sean. Los trabajos salen en el panel «Actividad», arriba a la derecha, con su registro en vivo.');
      const eq = await Z.equipo().catch(() => null), hw = eq && eq.hw, g = hw && hw.gpu;
      const vram = g ? (g.unificada ? (hw.ram.total_gb || 0) * 0.7 : g.vram_gb || 0) : 0, grande = vram >= 16;
      const ts = await tags();
      // juez por defecto: el modelo más grande que quepa holgado en la memoria de la gráfica (o el más grande si no se sabe)
      const cabe = ts.filter(m => !vram || m.size / 1e9 <= vram * 0.9).sort((a, b) => b.size - a.size);
      const juez = (cabe[0] || ts.slice().sort((a, b) => b.size - a.size)[0] || {}).name || '';

      // Comparar
      const sc = selector({ min: 2, max: 6, clave: 'comparar', etiqueta: 'Modelos a comparar', info: 'Los modelos que van a competir: marca de 2 a 6 de los que tienes en Ollama. Todos responden a las mismas preguntas.\n\nPara saber si un entrenamiento ha servido, marca el modelo original y el entrenado, y nada más. Cuantos más marques, más tarda (se multiplica el tiempo). Tu selección se recuerda para la próxima vez.' });
      const bc = Z.bloque({
        titulo: 'Comparar modelos', info: 'Para qué sirve: saber si un modelo es mejor que otro, por ejemplo si el que has entrenado supera al original. Los modelos responden a las mismas preguntas y un modelo «juez» decide.\n\nNecesitas: al menos dos modelos y un juez instalados en Ollama. No hace falta internet.\n\nObtienes un ranking con porcentaje de victorias, puntuación Elo (como la del ajedrez) e intervalos que indican cuánta confianza dar al resultado, más un botón para ver las preguntas donde más se diferencian. Aparece en el panel «Actividad», arriba a la derecha. Con los valores por defecto tarda desde unos 10 minutos hasta una hora o más, según tamaño de los modelos y del juez.\n\nLímites: el juez es otro modelo y puede equivocarse. Si los intervalos de dos modelos se solapan, no hay diferencia clara.', tipo: 'evaluar-comparar', boton: 'Comparar', extra: sc.el,
        desc: 'Cada modelo responde a las mismas preguntas y un juez local decide. Para saber si tu modelo entrenado mejora, compáralo con el original.',
        campos: [
          { id: 'juez', tipo: 'modelo', etiqueta: 'Juez', info: 'El juez es un modelo que lee las respuestas y decide cuál es mejor, como un profesor que corrige redacciones. Es un modelo tuyo, instalado en Ollama, así que no sale nada de tu equipo.\n\nCuanto más grande y capaz sea, mejores veredictos dará. Un juez pequeño se equivoca más y suele preferir la primera respuesta que lee. ZenAI propone el mayor que cabe en tu memoria gráfica. No uses como juez a uno de los modelos comparados: tiende a favorecerse a sí mismo.', def: juez, ayuda: 'Mejor uno grande que no esté entre los comparados.' },
          { id: 'modo', tipo: 'lista', etiqueta: 'Cómo juzga', info: '- Por parejas: el juez ve las respuestas de dos modelos y dice cuál es mejor, o si empatan. Se resume en un ranking tipo Elo (el sistema de puntos del ajedrez: ganar a uno bueno suma más). Es lo más fiable para decidir cuál es mejor. Valor recomendado.\n- Nota del 1 al 10: el juez puntúa cada respuesta por separado. Sirve para saber cuánto vale cada una, aunque los jueces pequeños suelen poner notas muy parecidas.\n\nSi dudas, déjalo en «Por parejas».', def: 'parejas', opciones: [['parejas', 'Por parejas (tipo arena)'], ['nota', 'Nota del 1 al 10']] },
          { id: 'fuente', tipo: 'lista', etiqueta: 'Preguntas', def: 'incluido', info: 'De dónde salen las preguntas que se hacen a los modelos.\n\n- Las incluidas: 40 preguntas variadas (explicar, razonar, escribir, programar…). Cómodo para empezar.\n- Mi archivo: tus propias preguntas, que son las que más importan si el modelo es para un uso concreto.\n\nSi el modelo se ha entrenado para algo específico, pon preguntas de ese tema.', opciones: [['incluido', 'Las incluidas (40 variadas)'], ['archivo', 'Mi archivo (.txt o .jsonl)']] },
          { id: 'max', tipo: 'numero', etiqueta: 'Cuántas preguntas', info: 'Cuántas preguntas se usan. Con pocas, el azar manda: un modelo puede parecer mejor solo por suerte. Con muchas, el resultado es más fiable pero tarda más.\n\nZenAI propone 40 si tu gráfica tiene 16 GB o más, y 20 si no. Con las incluidas el máximo útil es 40. No bajes de 20 si quieres notar diferencias pequeñas. La tabla de resultados trae un intervalo: si los intervalos de dos modelos se pisan, no se puede decir que uno sea mejor.', def: grande ? 40 : 20, min: 1, max: 1000, ayuda: 'Con menos de 20 las diferencias pequeñas no se notan.' },
          { id: 'ruta', tipo: 'archivo', etiqueta: 'Archivo de preguntas', info: 'Tus preguntas en un archivo: un .txt con una por línea, o el .val.jsonl que genera un dataset de Datos. En ese caso, la respuesta del archivo se da al juez como referencia, para que sepa qué se esperaba.\n\nSolo aparece si eliges «Mi archivo». Mejor entre 20 y 100 preguntas, y que se parezcan a lo que le vas a pedir de verdad.', ext: ['txt', 'jsonl', 'json'], si: v => v.fuente === 'archivo', ayuda: 'Un .txt con una pregunta por línea, o el .val.jsonl de un dataset (la respuesta de ahí se le da al juez como referencia).' },
          { id: 'dos_posiciones', tipo: 'interruptor', etiqueta: 'Juzgar en las dos posiciones', info: 'Los jueces tienen sesgo de orden: suelen preferir la respuesta que leen primero, sea cual sea. Para neutralizarlo se pregunta dos veces, con las respuestas en un orden y en el contrario. Si el juez cambia de opinión, cuenta como empate.\n\nTarda el doble en la parte del juez. Viene activado si tu gráfica tiene 16 GB o más. Con un juez pequeño o poco tiempo puedes quitarlo, pero entonces mira el aviso de «sesgo de posición» que aparece al final.', def: grande, avanzado: true, ayuda: 'Pregunta al juez con A y B y luego al revés; si cambia de opinión cuenta empate. Dobla el tiempo del juez.', si: v => v.modo !== 'nota' },
          { id: 'temp', tipo: 'rango', etiqueta: 'Temperatura de los modelos', info: 'La temperatura es cuánto se arriesga el modelo al elegir cada palabra: baja = más previsible, alta = más variado y propenso a despistarse.\n\nPara comparar conviene baja, para que la diferencia venga del modelo y no de la suerte. Déjala en 0,3. Súbela solo si quieres evaluar creatividad.', def: 0.3, min: 0, max: 1.2, paso: 0.1, avanzado: true },
          { id: 'max_tokens', tipo: 'numero', etiqueta: 'Largo máximo de cada respuesta (tokens)', def: 1024, info: 'Un token es un trozo de palabra (más o menos tres cuartos de una palabra). Esto corta las respuestas que se alarguen demasiado.\n\n1024 son unas 750 palabras: sobra para casi todo. Bájalo si quieres prueba más rápida, pero una respuesta cortada a medias puede perjudicar a los modelos que explican más. Súbelo si evalúas textos largos.', min: 64, max: 8192, avanzado: true },
          { id: 'semilla', tipo: 'numero', etiqueta: 'Semilla', info: 'Un número que fija cualquier sorteo (qué preguntas se eligen y en qué orden se enseñan las respuestas). Con la misma semilla, la misma prueba da el mismo reparto, así que puedes repetirla y comparar con justicia.\n\nDéjalo en 1234. Cámbialo si quieres otro reparto de preguntas, por ejemplo para ver si el resultado se mantiene.', def: 1234, avanzado: true, ayuda: 'Misma semilla, mismas preguntas y mismo orden.' },
        ],
        onLanzar: v => ({ ...v, modelos: sc.valores() }),
      });

      // Pruebas automáticas
      const sp = selector({ min: 1, max: 6, clave: 'pruebas', info: 'Los modelos a los que se pasan las pruebas, de 1 a 6. Cada uno recibe las mismas preguntas y se puntúa por separado.\n\nPon el original y el modificado si quieres ver si ha perdido facultades. Con uno solo ves cuánto saca en valor absoluto, pero sin nada con lo que compararlo.' });
      const bp = Z.bloque({
        titulo: 'Pruebas automáticas', info: 'Para qué sirve: comprobar con preguntas de respuesta objetiva (cuentas, datos, formato, código, idioma, identidad) si un modelo hace bien lo básico. No hay juez: cada respuesta se corrige con una regla fija, así que es más repetible que «Comparar».\n\nNecesitas: uno o varios modelos en Ollama. La batería de código necesita Python en el equipo.\n\nObtienes un porcentaje de aciertos por batería y total, y un botón «Ver fallos» para leer qué contestó. Aparece en el panel «Actividad», arriba a la derecha. La rápida tarda unos minutos; la completa, bastante más, según el modelo.\n\nLímite: mide solo lo que se puede comprobar con reglas; no dice nada de si el estilo o la creatividad son buenos.', tipo: 'evaluar-pruebas', boton: 'Pasar pruebas', extra: sp.el,
        desc: 'Sin juez: preguntas con respuesta comprobable (cuentas, datos, formato, código que se ejecuta, que no se pase al inglés ni diga que es otro asistente).',
        campos: [
          { id: 'tam', tipo: 'lista', etiqueta: 'Tamaño', info: 'Cuántas preguntas de cada batería (grupo de preguntas del mismo tipo) se hacen.\n\n- Rápida: 10 por batería. Unos minutos; sirve para una primera impresión.\n- Media: 25 por batería.\n- Completa: todas, unas 250. Es la más fiable y la que más tarda.\n\nZenAI propone «Completa» si tu gráfica tiene 16 GB o más, y «Rápida» si no. Con la rápida, una diferencia de uno o dos puntos no significa nada.', def: grande ? 'completa' : 'rapida', opciones: [['rapida', 'Rápida (10 por batería)'], ['media', 'Media (25 por batería)'], ['completa', 'Completa (todas, unas 250)']] },
          { id: 'nombre', tipo: 'texto', etiqueta: 'Nombre que debería decir (opcional)', info: 'Si has entrenado un modelo con identidad propia (por ejemplo «Zen»), aquí pones cómo debe presentarse. La prueba le pregunta quién es de varias formas y cuenta cuántas veces dice ese nombre.\n\nDéjalo vacío si tu modelo no tiene nombre propio: entonces esa medida se omite. Escríbelo tal cual, con las mayúsculas.', placeholder: 'p. ej. Zen', ayuda: 'Si tu modelo tiene nombre propio, mide cuántas veces lo dice al presentarse.' },
          ...BATERIAS.map(([id, t]) => ({ id: 'b_' + id, tipo: 'interruptor', etiqueta: t, def: true, avanzado: true, info: BAT_INFO[id] + '\n\nDéjala activada para una evaluación completa. Quítala solo si no te importa ese aspecto.' })),
          { id: 'pruebas', tipo: 'archivo', etiqueta: 'Mis propias pruebas (mismo formato que training/pruebas_es.json)', info: 'Un archivo JSON con tus propias preguntas y la forma de comprobar cada respuesta (el formato está en training/pruebas_es.json). Se añaden a las baterías normales.\n\nSolo hace falta si quieres comprobar algo muy específico de tu caso, por ejemplo datos de tu empresa. Para un uso normal, déjalo vacío.', ext: ['json'], avanzado: true },
        ],
        onLanzar: v => {
          const baterias = BATERIAS.map(([id]) => id).filter(id => v['b_' + id]);
          if (!baterias.length) throw new Error('Activa al menos una batería en «Más opciones».');
          return { modelos: sp.valores(), baterias, max: { rapida: 10, media: 25, completa: 0 }[v.tam], nombre: v.nombre, pruebas: v.pruebas || undefined };
        },
      });

      // Velocidad
      const sv = selector({ min: 1, max: 6, clave: 'velocidad', info: 'Los modelos cuya velocidad quieres medir, de 1 a 6. Se miden de uno en uno, para que no se estorben.\n\nElige los que dudes entre usar: uno grande y uno pequeño, o dos cuantizaciones del mismo (versiones más o menos comprimidas). Cierra el resto de programas pesados mientras mide.' });
      const ctxs = [[2048, '2k'], [8192, '8k'], [16384, '16k'], [32768, '32k']];
      const bv = Z.bloque({
        titulo: 'Velocidad', info: 'Para qué sirve: saber cómo de rápido va un modelo en tu equipo, y si cabe entero en la memoria gráfica. Mide cuántas palabras por segundo escribe, cuántas lee, cuánto tarda en empezar a contestar y la memoria que gasta con distintos tamaños de contexto.\n\nNecesitas: modelos instalados en Ollama. Cierra los programas pesados mientras mide, o las cifras saldrán peores de lo real.\n\nObtienes una tabla con la velocidad medida junto a la que estimaba ZenAI, y la columna «En GPU»: si baja del 100 %, parte del modelo va en la RAM y todo se frena. Aparece en el panel «Actividad», arriba a la derecha. Tarda de uno a pocos minutos por modelo.\n\nLímite: el resultado depende de lo que tengas abierto en ese momento y de la temperatura del equipo.', tipo: 'evaluar-velocidad', boton: 'Medir', extra: sv.el,
        desc: 'Tokens por segundo al generar y al leer, tiempo hasta la primera palabra y memoria de la gráfica con distintos contextos. Cierra otras apps pesadas mientras mide.',
        campos: [
          ...ctxs.map(([n, t]) => ({ id: 'c' + n, tipo: 'interruptor', etiqueta: 'Contexto de ' + t, def: n === 2048 || n === 8192 || (n === 32768 && grande), info: 'El contexto es la cantidad de texto que el modelo tiene presente a la vez (la conversación y lo que le pegas). Se mide en tokens, trozos de palabra. Cuanto más contexto, más memoria y más lento.\n\n' + CTX_INFO[n] })),
          { id: 'generar', tipo: 'numero', etiqueta: 'Tokens a generar en cada medida', info: 'Cuántos tokens (trozos de palabra) escribe el modelo en cada medición. Con más, la velocidad media es más estable, pero tarda más.\n\n128 es suficiente para una cifra fiable. Súbelo a 256 o 512 si los resultados te parecen muy variables entre una medición y otra.', def: 128, min: 16, max: 2048, avanzado: true },
        ],
        onLanzar: v => {
          const contextos = ctxs.map(([n]) => n).filter(n => v['c' + n]);
          if (!contextos.length) throw new Error('Elige al menos un contexto.');
          return { modelos: sv.valores(), contextos, generar: v.generar };
        },
      });

      // Perplejidad (avanzado)
      const bx = Z.bloque({
        titulo: 'Perplejidad', info: 'La perplejidad mide cuánto «se sorprende» un modelo al leer un texto: si predice bien cada palabra siguiente, la perplejidad es baja. Es como medir cuánto conoce un alumno un tema por lo poco que le sorprenden las preguntas. Más baja es mejor.\n\nPara qué sirve: sobre todo tras un preentrenamiento continuo (seguir entrenando un modelo con tus textos), para ver si ha aprendido tu material. No sirve para saber si contesta bien ni si sigue instrucciones.\n\nNecesitas: modelos de Hugging Face o la carpeta de un modelo entrenado (no los de Ollama) y un texto. La primera vez prepara Python y puede tardar un buen rato.\n\nObtienes una tabla con la perplejidad y los bits por byte de cada modelo, en el panel «Actividad», arriba a la derecha. Si comparas modelos con distinto tokenizador (la forma de trocear el texto), fíjate en los bits por byte.', tipo: 'evaluar-perplejidad', boton: 'Medir perplejidad',
        desc: 'Lo bien que un modelo predice un texto tuyo. Útil tras un preentrenamiento continuo. Funciona con modelos de Hugging Face o con la carpeta de un modelo entrenado (no con los de Ollama). La primera vez prepara Python.',
        campos: [
          { id: 'modelos', tipo: 'area', etiqueta: 'Modelos (uno por línea)', info: 'Los modelos a medir, uno por línea. Aquí no valen los nombres de Ollama: hay que poner el repo de Hugging Face (autor/nombre, como Qwen/Qwen2.5-1.5B-Instruct) o la ruta de una carpeta con un modelo, por ejemplo el resultado de un entrenamiento fusionado.\n\nPara ver el efecto de un entrenamiento, pon el original y el entrenado y compara los números.', lineas: true, filas: 3, placeholder: 'Qwen/Qwen2.5-1.5B-Instruct\n/ruta/a/mi-modelo-fusionado' },
          { id: 'texto', tipo: 'archivo', etiqueta: 'Texto', info: 'El texto con el que se mide, en .txt o .md. Cuanto más se parezca a lo que quieres que el modelo sepa (tus documentos, tu estilo), más útil es el resultado.\n\nUsa un texto que el modelo no haya visto en el entrenamiento: si lo ha visto, saldrá mejor de lo que realmente es. Con unas pocas páginas basta.', ext: ['txt', 'md'] },
          { id: 'ventana', tipo: 'numero', etiqueta: 'Ventana (tokens)', info: 'El texto se lee por trozos de este tamaño (en tokens, o trozos de palabra). Un trozo más grande da al modelo más contexto para predecir y una cifra algo mejor, pero gasta más memoria.\n\nZenAI propone 2048 si tu gráfica tiene 12 GB o más, y 1024 si no. Si falla por falta de memoria, bájalo. Para comparar modelos, usa la misma ventana en todos.', def: g && vram >= 12 ? 2048 : 1024, min: 128, max: 32768, avanzado: true },
          { id: 'max_tokens', tipo: 'numero', etiqueta: 'Tokens como mucho', def: 50000, info: 'Tope del texto que se lee, para que la medición no se haga eterna con un archivo enorme. 50 000 tokens son unas 35 000 palabras, de sobra para una cifra estable.\n\nSúbelo solo si tu texto es muy largo y quieres medirlo entero; bájalo para una prueba rápida.', min: 512, avanzado: true },
          { id: 'cuatro_bits', tipo: 'interruptor', etiqueta: 'Cargar en 4 bits', info: 'Cargar en 4 bits comprime el modelo mientras se mide, como bajar la calidad de una foto para que pese menos. Así un modelo de 7B cabe en una gráfica de 8 GB. A cambio, la cifra de perplejidad sale algo peor de lo real.\n\nViene activado en gráficas NVIDIA de menos de 16 GB. Para comparar modelos, ponlo igual en todos. Solo funciona con GPU NVIDIA.', def: !!g && !g.unificada && vram < 16, avanzado: true, ayuda: 'Solo con GPU NVIDIA. Para que quepa un 7B en 8 GB.' },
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
