'use strict';
// Entrenar › Datos: estudio de datasets. Generar con un profesor local (documentos o web), sintéticos, limpiar, convertir o importar de
// Hugging Face, mezclar, traducir y estadísticas. Cada tarea lanza un trabajo «datos-*» de la CLI (cli/zenai.js, sección trabajos:datos).
(() => {
  if (!window.ZT) return;
  const { esc, ico } = ZT;
  const IDIOMAS = [['es', 'Español'], ['en', 'Inglés'], ['pt', 'Portugués'], ['fr', 'Francés'], ['de', 'Alemán'], ['it', 'Italiano'], ['ca', 'Catalán'], ['gl', 'Gallego'], ['eu', 'Euskera']];
  const EXT = ['jsonl', 'json', 'csv', 'tsv'];
  const FORMATOS = [['messages', 'messages (Unsloth, TRL, Axolotl)'], ['sharegpt', 'ShareGPT'], ['alpaca', 'Alpaca'], ['user-assistant', 'user / assistant (ZenAI)'], ['prompt-completion', 'prompt / completion'], ['texto', 'Texto continuo'], ['dpo', 'DPO (prompt / chosen / rejected)']];
  const MOTIVOS = { formato: 'Formato no válido', vacio: 'Vacíos', corto: 'Respuesta demasiado corta', largo: 'Demasiado largos', mojibake: 'Texto mal codificado', cjk: 'Caracteres chinos, japoneses o coreanos',
    identidad: 'Dicen ser otro modelo', rechazo: 'Rechazos', idioma: 'En otro idioma', duplicado: 'Duplicados exactos', casi_duplicado: 'Casi duplicados', juez: 'Nota baja del juez',
    parecida: 'Preguntas casi iguales', no_valida: 'Preguntas no válidas', evol_fallida: 'No se pudo hacer más difícil', vacia: 'Respuesta vacía' };
  const num = n => Number(n || 0).toLocaleString('es-ES');
  const idioma = (def = 'es') => ({ id: 'idioma', tipo: 'lista', etiqueta: 'Idioma', opciones: IDIOMAS, def, avanzado: true });
  const sistema = { id: 'sistema', tipo: 'area', etiqueta: 'Prompt de sistema (opcional)', filas: 2, avanzado: true, ayuda: 'Se pone en todos los ejemplos. Usa el mismo al entrenar y al usar el modelo.' };
  const cols = [
    { id: 'colPregunta', tipo: 'texto', etiqueta: 'Columna de la pregunta', avanzado: true, placeholder: 'p. ej. question', ayuda: 'Solo si las columnas no son las habituales.' },
    { id: 'colRespuesta', tipo: 'texto', etiqueta: 'Columna de la respuesta', avanzado: true, placeholder: 'p. ej. answer' },
  ];

  // ---------- profesor propuesto según el equipo ----------
  const tamano = m => { const x = /(\d+(?:\.\d+)?)b\b/i.exec(m); return x ? +x[1] : 0; };
  async function propuesta() {
    const [eq, ms] = await Promise.all([ZT.equipo(), ZT.modelos()]);
    const hw = eq && eq.hw || {}, g = hw.gpu || {}, ram = hw.ram && hw.ram.total_gb || 0;
    const mem = g.unificada ? ram * 0.65 : (g.vram_gb || 0);
    const tope = mem >= 40 ? 72 : mem >= 20 ? 32 : mem >= 14 ? 14 : mem >= 7 ? 9 : 4;   // B de parámetros en 4 bits que caben con contexto
    const vale = ms.filter(m => !/embed|bge|nomic|minilm|e5-|rerank/i.test(m) && !/[-:]cloud$/i.test(m));
    const elegido = vale.filter(m => tamano(m) && tamano(m) <= tope).sort((a, b) => tamano(b) - tamano(a))[0] || vale[0] || '';
    const texto = !mem ? 'Sin gráfica dedicada: un profesor de 3-4B va lento pero sirve; deja los trozos máximos bajos para probar.'
      : mem < 10 ? 'Con ' + Math.round(mem) + ' GB, un profesor de 7-8B en 4 bits (p. ej. qwen2.5:7b) es el punto justo. Los de 14B irán en parte por la CPU.'
      : mem < 20 ? 'Con ' + Math.round(mem) + ' GB caben profesores de hasta 14B (p. ej. qwen2.5:14b): mejores ejemplos que uno de 7B.'
      : 'Con ' + Math.round(mem) + ' GB puedes usar un profesor de 32B o más (p. ej. qwen2.5:32b): los datos salen bastante mejores.';
    return { modelo: elegido, texto };
  }

  // ---------- tareas ----------
  const TAREAS = [
    { id: 'generar', titulo: 'Generar', icono: 'sparkle', tipo: 'datos-generar', boton: 'Generar datos',
      desc: 'Un modelo local lee tus documentos o páginas web y escribe ejemplos de pregunta y respuesta.',
      campos: [
        { id: 'carpeta', tipo: 'carpeta', etiqueta: 'Carpeta o documento', ayuda: 'Texto, Markdown, CSV, código… Los PDF y Word, pásalos antes a texto.' },
        { id: 'urls', tipo: 'area', etiqueta: 'Páginas web (opcional, una por línea)', filas: 2, lineas: true, placeholder: 'https://…' },
        { id: 'profesor', tipo: 'modelo', etiqueta: 'Profesor (modelo local)' },
        { id: 'estilo', tipo: 'lista', etiqueta: 'Estilo', def: 'qa', opciones: [['qa', 'Preguntas y respuestas'], ['instrucciones', 'Instrucciones'], ['conversacion', 'Conversación de varios turnos'], ['razonamiento', 'Razonamiento paso a paso']] },
        { id: 'n', tipo: 'numero', etiqueta: 'Ejemplos por trozo', def: 5, min: 1, max: 30 },
        { id: 'tema', tipo: 'texto', etiqueta: 'Centrarse en (opcional)', avanzado: true, placeholder: 'p. ej. horarios y devoluciones' },
        { id: 'maxTrozos', tipo: 'numero', etiqueta: 'Trozos máximos (0 = todos)', def: 0, min: 0, avanzado: true, ayuda: 'Para probar rápido. Se reparten por todo el material.' },
        { id: 'trozo', tipo: 'numero', etiqueta: 'Tamaño del trozo (tokens)', def: 1500, min: 300, max: 6000, avanzado: true },
        idioma(), sistema,
      ] },
    { id: 'sintetico', titulo: 'Sintético', icono: 'wand', tipo: 'datos-sintetico', boton: 'Crear datos',
      desc: 'Sin documentos: a partir de un tema y unas pocas preguntas de ejemplo, el profesor inventa muchas más, las hace más difíciles en rondas y las responde.',
      campos: [
        { id: 'tema', tipo: 'texto', etiqueta: 'Tema', placeholder: 'p. ej. jardinería en balcones', full: true },
        { id: 'semillas', tipo: 'area', etiqueta: 'Preguntas de ejemplo (una por línea)', filas: 4, lineas: true, placeholder: '¿Cada cuánto riego un potus?\n¿Qué tierra uso para tomates en maceta?' },
        { id: 'profesor', tipo: 'modelo', etiqueta: 'Profesor (modelo local)' },
        { id: 'n', tipo: 'numero', etiqueta: 'Cuántos ejemplos', def: 200, min: 5, max: 50000 },
        { id: 'rondas', tipo: 'lista', etiqueta: 'Rondas para hacerlas más difíciles', def: '1', opciones: [['0', 'Ninguna'], ['1', '1'], ['2', '2'], ['3', '3']], avanzado: true, ayuda: 'Evol-instruct: añade requisitos, pide más detalle, más razonamiento…' },
        { id: 'diversidad', tipo: 'rango', etiqueta: 'Parecido máximo entre preguntas', def: 0.7, min: 0.4, max: 0.95, paso: 0.05, avanzado: true, ayuda: 'Más bajo = preguntas más variadas (se descartan más).' },
        { id: 'respondedor', tipo: 'modelo', etiqueta: 'Modelo que responde', vacio: 'El mismo profesor', avanzado: true },
        { id: 'lote', tipo: 'numero', etiqueta: 'Preguntas por llamada', def: 8, min: 2, max: 20, avanzado: true },
        idioma(), sistema,
      ],
      prep: v => ({ ...v, rondas: +v.rondas }) },
    { id: 'limpiar', titulo: 'Limpiar', icono: 'check', tipo: 'datos-limpiar', boton: 'Limpiar',
      desc: 'Quita repetidos y casi repetidos, vacíos, respuestas con chino o japonés, negativas («como modelo de lenguaje…»), respuestas que dicen ser Claude o ChatGPT y texto mal codificado.',
      campos: [
        { id: 'archivo', tipo: 'archivo', etiqueta: 'Dataset', ext: EXT },
        { id: 'idioma', tipo: 'lista', etiqueta: 'Idioma del dataset', opciones: IDIOMAS, def: 'es' },
        { id: 'juez', tipo: 'modelo', etiqueta: 'Juez local (opcional)', vacio: 'Sin juez', ayuda: 'Puntúa cada ejemplo de 1 a 5. Tarda: una llamada por fila.' },
        { id: 'umbral', tipo: 'lista', etiqueta: 'Quitar si la nota es menor que', def: '3', opciones: [['2', '2'], ['3', '3'], ['4', '4'], ['5', '5']], si: v => !!v.juez },
        { id: 'casi', tipo: 'rango', etiqueta: 'Casi duplicados: parecido', def: 0.8, min: 0.5, max: 0.98, paso: 0.02, avanzado: true, ayuda: 'Por encima de este parecido se quita. 0,8 va bien; más bajo quita más.' },
        { id: 'minTok', tipo: 'numero', etiqueta: 'Respuesta mínima (tokens)', def: 2, min: 0, avanzado: true },
        { id: 'maxTok', tipo: 'numero', etiqueta: 'Ejemplo máximo (tokens, 0 = sin límite)', def: 4096, min: 0, avanzado: true },
        { id: 'duplicados', tipo: 'interruptor', etiqueta: 'Quitar duplicados y casi duplicados', def: true, avanzado: true },
        { id: 'cjk', tipo: 'interruptor', etiqueta: 'Quitar respuestas con caracteres chinos, japoneses o coreanos', def: true, avanzado: true },
        { id: 'rechazos', tipo: 'interruptor', etiqueta: 'Quitar negativas («como modelo de lenguaje…», «lo siento, no puedo…»)', def: true, avanzado: true },
        { id: 'identidad', tipo: 'interruptor', etiqueta: 'Quitar respuestas que mencionan Claude, ChatGPT, OpenAI, Anthropic…', def: true, avanzado: true },
        { id: 'mojibake', tipo: 'interruptor', etiqueta: 'Quitar texto mal codificado («Ã©», «â€™»)', def: true, avanzado: true },
        { id: 'soloIdioma', tipo: 'interruptor', etiqueta: 'Quitar respuestas en otro idioma', def: false, avanzado: true },
        ...cols,
      ],
      prep: v => ({ ...v, umbral: +v.umbral || 3 }) },
    { id: 'convertir', titulo: 'Convertir', icono: 'refresh', tipo: 'datos-convertir', boton: 'Convertir',
      desc: 'Cambia el formato (messages, ShareGPT, Alpaca, DPO…) o importa un dataset de Hugging Face por su nombre.',
      campos: [
        { id: 'origen', tipo: 'lista', etiqueta: 'Desde', def: 'archivo', opciones: [['archivo', 'Un archivo (JSONL, JSON o CSV)'], ['hf', 'Hugging Face']] },
        { id: 'formato', tipo: 'lista', etiqueta: 'Formato de salida', def: 'messages', opciones: FORMATOS },
        { id: 'archivo', tipo: 'archivo', etiqueta: 'Archivo', ext: EXT, si: v => v.origen !== 'hf' },
        { id: 'hf', tipo: 'texto', etiqueta: 'Dataset de Hugging Face', placeholder: 'usuario/dataset', si: v => v.origen === 'hf', full: true },
        { id: 'split', tipo: 'texto', etiqueta: 'Split', def: 'train', si: v => v.origen === 'hf' },
        { id: 'maxFilas', tipo: 'numero', etiqueta: 'Filas máximas', def: 10000, min: 0, si: v => v.origen === 'hf' },
        { id: 'config', tipo: 'texto', etiqueta: 'Configuración (si el dataset tiene varias)', avanzado: true, si: v => v.origen === 'hf' },
        { id: 'tipoArchivo', tipo: 'lista', etiqueta: 'Tipo de archivo', def: 'jsonl', opciones: [['jsonl', 'JSONL'], ['json', 'JSON'], ['csv', 'CSV']], avanzado: true },
        { id: 'sinDuplicados', tipo: 'interruptor', etiqueta: 'Quitar repetidos exactos', def: true, avanzado: true },
        ...cols, { ...sistema, ayuda: 'Pone (o cambia) el prompt de sistema en todos los ejemplos.' },
      ],
      prep: v => { const o = { ...v }; if (v.origen === 'hf') delete o.archivo; else { delete o.hf; delete o.maxFilas; } delete o.origen; return o; } },
    { id: 'mezclar', titulo: 'Mezclar', icono: 'merge', tipo: 'datos-mezclar', boton: 'Mezclar',
      desc: 'Junta varios datasets en la proporción que quieras (p. ej. 70 % tuyos y 30 % generales para que no olvide lo que sabía) y los divide en entrenamiento, validación y prueba.',
      campos: [
        { id: 'a1', tipo: 'archivo', etiqueta: 'Archivo 1', ext: EXT }, { id: 'p1', tipo: 'numero', etiqueta: 'Peso del 1 (%)', def: 70, min: 0 },
        { id: 'a2', tipo: 'archivo', etiqueta: 'Archivo 2', ext: EXT }, { id: 'p2', tipo: 'numero', etiqueta: 'Peso del 2 (%)', def: 30, min: 0 },
        { id: 'val', tipo: 'numero', etiqueta: 'Validación (%)', def: 5, min: 0, max: 45 },
        { id: 'test', tipo: 'numero', etiqueta: 'Prueba (%)', def: 0, min: 0, max: 45 },
        { id: 'a3', tipo: 'archivo', etiqueta: 'Archivo 3', ext: EXT, avanzado: true }, { id: 'p3', tipo: 'numero', etiqueta: 'Peso del 3 (%)', def: 0, min: 0, avanzado: true },
        { id: 'a4', tipo: 'archivo', etiqueta: 'Archivo 4', ext: EXT, avanzado: true }, { id: 'p4', tipo: 'numero', etiqueta: 'Peso del 4 (%)', def: 0, min: 0, avanzado: true },
        { id: 'total', tipo: 'numero', etiqueta: 'Total de filas (0 = el máximo posible)', def: 0, min: 0, avanzado: true },
        { id: 'semilla', tipo: 'numero', etiqueta: 'Semilla', def: 3407, min: 0, avanzado: true, ayuda: 'La misma semilla da siempre la misma mezcla.' },
        { id: 'repetir', tipo: 'interruptor', etiqueta: 'Repetir filas si un archivo se queda corto para llegar al total', def: false, avanzado: true },
        { id: 'sinDuplicados', tipo: 'interruptor', etiqueta: 'Quitar repetidos exactos', def: true, avanzado: true },
      ],
      prep: v => {
        const fuentes = [1, 2, 3, 4].map(i => ({ archivo: v['a' + i], peso: v['p' + i] })).filter(f => f.archivo);
        if (!fuentes.length) throw new Error('Elige al menos un archivo.');
        return { fuentes, val: v.val, test: v.test, total: v.total, semilla: v.semilla, repetir: v.repetir, sinDuplicados: v.sinDuplicados };
      } },
    { id: 'traducir', titulo: 'Traducir', icono: 'globe', tipo: 'datos-traducir', boton: 'Traducir',
      desc: 'Traduce un dataset (por ejemplo, uno inglés de Hugging Face) con un modelo local. El código y el formato no se tocan.',
      campos: [
        { id: 'archivo', tipo: 'archivo', etiqueta: 'Dataset', ext: EXT },
        { id: 'modelo', tipo: 'modelo', etiqueta: 'Modelo que traduce' },
        { id: 'idioma', tipo: 'lista', etiqueta: 'Traducir al', opciones: IDIOMAS, def: 'es' },
        { id: 'maxFilas', tipo: 'numero', etiqueta: 'Filas máximas (0 = todas)', def: 0, min: 0, avanzado: true },
        { id: 'saltarYa', tipo: 'interruptor', etiqueta: 'Dejar como están las filas que ya están en ese idioma', def: true, avanzado: true },
      ] },
    { id: 'estadisticas', titulo: 'Estadísticas', icono: 'gauge', tipo: 'datos-estadisticas', boton: 'Analizar',
      desc: 'Filas, turnos, longitudes, idioma, repetidos y problemas típicos, con unas filas al azar para echar un vistazo.',
      campos: [{ id: 'archivo', tipo: 'archivo', etiqueta: 'Dataset', ext: EXT }, { id: 'maxTok', tipo: 'numero', etiqueta: 'Longitud máxima al entrenar (tokens)', def: 2048, min: 128, avanzado: true }, ...cols] },
  ];

  // ---------- resultados ----------
  async function vistaPrevia(t, el) {
    let m = null; try { m = JSON.parse(await ZT.archivo(t.id, 'muestra.json') || 'null'); } catch {}
    if (!m || !m.length) return;
    const h = document.createElement('div');
    const dpo = m.some(x => x.rechazada != null), txt = m.every(x => x.texto != null);
    h.innerHTML = '<h4 class="ztd-h">Vista previa</h4>' + (txt ? ZT.tabla(['Fila', 'Texto'], m.map(x => [x.fila, x.texto]))
      : ZT.tabla(['Fila', 'Pregunta', dpo ? 'Elegida' : 'Respuesta', ...(dpo ? ['Rechazada'] : [])], m.map(x => [x.fila + (x.turnos ? ' (' + x.turnos + ' turnos)' : ''), x.pregunta || x.texto || '', x.respuesta || '', ...(dpo ? [x.rechazada || ''] : [])])));
    el.appendChild(h);
  }
  function ruta(el, archivo, extra = '') {
    if (!archivo) return;
    const p = document.createElement('div'); p.className = 'ztd-ruta';
    p.innerHTML = '<span class="mut">' + ico('file') + ' </span><code class="mono grow"></code><button type="button" class="btn sm">Copiar ruta</button><button type="button" class="btn sm">Usar en Afinar</button>' + extra;
    p.querySelector('code').textContent = archivo;
    const [copiar, usar] = p.querySelectorAll('button');
    copiar.onclick = () => navigator.clipboard.writeText(archivo).then(() => window.ZUI && ZUI.toast('Ruta copiada'));
    usar.onclick = () => { ZT.abrir('afinar'); document.dispatchEvent(new CustomEvent('zt-usar-datos', { detail: { archivo } })); };
    el.appendChild(p);
  }
  const resumen = (el, html) => el.insertAdjacentHTML('beforeend', '<p class="ztd-res">' + html + '</p>');
  const motivosTabla = (el, obj) => { const f = Object.entries(obj || {}).filter(([, n]) => n).sort((a, b) => b[1] - a[1]); if (f.length) el.insertAdjacentHTML('beforeend', ZT.tabla(['Descartados', 'Filas'], f.map(([k, n]) => [MOTIVOS[k] || k, num(n)]))); };
  const pintor = fn => async (t, el) => { const r = t.resultado || {}; await fn(r, el, t); await vistaPrevia(t, el); };

  ZT.resultado('datos-generar', pintor((r, el) => { resumen(el, '<b>' + num(r.filas) + '</b> ejemplos de ' + num(r.trozos) + ' fragmentos' + (r.fallos ? ' · ' + num(r.fallos) + ' fragmentos sin respuesta útil' : '') + '. Revísalos: el profesor también se equivoca.'); motivosTabla(el, r.descartados); ruta(el, r.archivo); }));
  ZT.resultado('datos-sintetico', pintor((r, el) => { resumen(el, '<b>' + num(r.filas) + '</b> ejemplos de ' + num(r.preguntas) + ' preguntas · ' + num(r.evolucionadas) + ' hechas más difíciles.'); motivosTabla(el, r.descartes); ruta(el, r.archivo); }));
  ZT.resultado('datos-limpiar', pintor((r, el) => {
    resumen(el, 'Quedan <b>' + num(r.filas) + '</b> de ' + num(r.entrada) + ' filas (' + num(r.quitadas) + ' quitadas' + (r.sin_nota ? ', ' + num(r.sin_nota) + ' sin nota del juez se han dejado' : '') + ').');
    if (r.motivos && r.motivos.length) {
      el.insertAdjacentHTML('beforeend', ZT.tabla(['Motivo', 'Filas', 'Ejemplo'], r.motivos.map(m => { const e = m.ejemplos[0] || {}; return [m.texto, num(m.n), e.respuesta || e.texto || e.pregunta || '']; })));
    }
    ruta(el, r.archivo);
  }));
  ZT.resultado('datos-convertir', pintor((r, el) => {
    resumen(el, '<b>' + num(r.filas) + '</b> filas en formato ' + esc(r.formato) + (r.hf ? ' desde ' + esc(r.hf) + ' (' + esc(r.split) + ')' : '') + (r.errores ? ' · ' + num(r.errores) + ' con errores' : '') + (r.no_caben ? ' · ' + num(r.no_caben) + ' no caben en ese formato' : '') + (r.repetidas ? ' · ' + num(r.repetidas) + ' repetidas quitadas' : '') + '.');
    if (r.primeros_errores && r.primeros_errores.length) el.insertAdjacentHTML('beforeend', ZT.tabla(['Línea', 'Error'], r.primeros_errores.map(e => [e.linea, e.msg])));
    ruta(el, r.archivo);
  }));
  ZT.resultado('datos-mezclar', pintor((r, el) => {
    resumen(el, '<b>' + num(r.filas) + '</b> filas · entrenamiento ' + num(r.n_train) + ' · validación ' + num(r.n_val) + ' · prueba ' + num(r.n_test) + (r.repetidas ? ' · ' + num(r.repetidas) + ' repetidas quitadas' : '') + '.');
    el.insertAdjacentHTML('beforeend', ZT.tabla(['Archivo', 'Peso', 'Disponibles', 'Usadas', '% final'], (r.fuentes || []).map(f => [f.archivo.split(/[\\/]/).pop(), f.peso, num(f.disponibles), num(f.usadas), String(f.pct).replace('.', ',') + ' %'])));
    ruta(el, r.train || r.archivo);
    if (r.val) ruta(el, r.val);
  }));
  ZT.resultado('datos-traducir', pintor((r, el) => { resumen(el, '<b>' + num(r.traducidas) + '</b> filas traducidas · ' + num(r.ya_estaban) + ' ya estaban en ese idioma' + (r.fallos ? ' · ' + num(r.fallos) + ' no se pudieron traducir bien y se han dejado fuera' : '') + '.'); ruta(el, r.archivo); }));
  ZT.resultado('datos-estadisticas', pintor((r, el) => {
    const tk = r.tokens || {}, fila = (n, x) => [n, num(x && x.media), num(x && x.mediana), num(x && x.p90), num(x && x.max)];
    const tipos = Object.entries(r.familias || {}).map(([k, n]) => num(n) + ' ' + ({ sft: 'conversaciones', dpo: 'pares DPO', texto: 'de texto' }[k] || k)).join(', ');
    const turnos = Object.entries(r.turnos || {}).map(([k, n]) => num(n) + ' de ' + k + ' turno' + (k === '1' ? '' : 's')).join(', ');
    const idi = Object.entries(r.idiomas || {}).sort((a, b) => b[1] - a[1]).map(([k, n]) => (k === '?' ? 'sin detectar' : k) + ' ' + Math.round(100 * n / (r.filas || 1)) + ' %').join(' · ');
    resumen(el, '<b>' + num(r.filas) + '</b> filas (' + esc(tipos) + ')' + (turnos ? ' · ' + esc(turnos) : '') + ' · ~' + num(tk.suma) + ' tokens en total' + (r.errores ? ' · ' + num(r.errores) + ' líneas con errores' : '') + '<br><span class="mut">Idioma: ' + esc(idi) + '</span>');
    el.insertAdjacentHTML('beforeend', ZT.tabla(['Tokens (aprox.)', 'Media', 'Mediana', 'p90', 'Máx.'], [fila('Pregunta', tk.pregunta), fila('Respuesta', tk.respuesta), fila('Ejemplo entero', tk.total)]));
    el.insertAdjacentHTML('beforeend', ZT.tabla(['Longitud (tokens)', ...(r.histograma || []).map(h => h.rango)], [['Filas', ...(r.histograma || []).map(h => num(h.n))]]));
    for (const a of r.avisos || []) el.insertAdjacentHTML('beforeend', '<p class="note">' + ico('alert') + '<span>' + esc(a) + '</span></p>');
  }));

  // ---------- pestaña ----------
  ZT.seccion({ id: 'datos', titulo: 'Datos', icono: 'table', orden: 25, render(panel) {
    panel.innerHTML = ZT.cabecera('Datos', 'Los datos deciden cómo de bueno sale el modelo. Créalos con un profesor local, límpialos, mézclalos y revísalos antes de afinar.') +
      '<div class="seg ztd-seg" role="tablist" aria-label="Tareas de datos"></div><div class="ztd-bloques"></div><h3 class="gt">Trabajos</h3><div class="ztd-trab"></div>';
    const seg = panel.querySelector('.ztd-seg'), cont = panel.querySelector('.ztd-bloques'), bloques = {};
    for (const tr of TAREAS) {
      const b = ZT.bloque({ titulo: tr.titulo, desc: esc(tr.desc), campos: tr.campos, boton: tr.boton, tipo: tr.tipo, onLanzar: v => (tr.prep ? tr.prep(v) : v) });
      b.el.hidden = true; b.el.dataset.tarea = tr.id; cont.appendChild(b.el); bloques[tr.id] = b;
      seg.insertAdjacentHTML('beforeend', '<button type="button" role="tab" data-t="' + tr.id + '">' + ico(tr.icono) + '<span>' + esc(tr.titulo) + '</span></button>');
    }
    const elegir = id => {
      if (!bloques[id]) id = TAREAS[0].id;
      for (const k in bloques) bloques[k].el.hidden = k !== id;
      seg.querySelectorAll('button').forEach(b => { const on = b.dataset.t === id; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); });
      try { localStorage.setItem('zt-datos-tarea', id); } catch {}
    };
    seg.addEventListener('click', e => { const b = e.target.closest('button'); if (b) elegir(b.dataset.t); });
    let g = ''; try { g = localStorage.getItem('zt-datos-tarea') || ''; } catch {}
    elegir(g);
    // profesor y consejo según la gráfica
    const consejo = document.createElement('p'); consejo.className = 'note ztd-consejo'; consejo.hidden = true;
    bloques.generar.el.insertBefore(consejo, bloques.generar.el.querySelector('.ztf'));
    propuesta().then(p => {
      if (p.modelo) { bloques.generar.form.poner({ profesor: p.modelo }); bloques.sintetico.form.poner({ profesor: p.modelo }); bloques.traducir.form.poner({ modelo: p.modelo }); }
      consejo.innerHTML = ico('info') + '<span>' + esc(p.texto) + '</span>'; consejo.hidden = false;
    }).catch(() => {});
    ZT.trabajos(panel.querySelector('.ztd-trab'), { seccion: 'datos' });
  } });
})();
