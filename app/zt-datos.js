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

  // ---------- explicaciones («i») ----------
  const P = (...p) => p.join('\n\n');
  const TOK = 'Un token es un trozo de palabra: en español, unos 3 o 4 caracteres; 100 palabras son unos 150 tokens.';
  const INFO = {
    generar: {
      carpeta: P('Los documentos de donde el profesor sacará las preguntas y las respuestas: apuntes, manuales, preguntas frecuentes, código, páginas guardadas en Markdown… Vale un archivo suelto o una carpeta.', 'Solo puede preguntar por lo que está escrito ahí, así que cuanto más claro y correcto sea el texto, mejores salen los ejemplos. Los PDF y Word no se leen: pásalos antes a texto. Si no tienes documentos, usa las páginas web de abajo o la pestaña Sintético.'),
      urls: P('Direcciones de páginas web, una por línea, de las que el profesor leerá el texto, además de la carpeta o en lugar de ella. Cada dirección debe empezar por http:// o https://.', 'Si una página no se puede leer, el registro lo dice y se sigue con las demás. Usa solo contenido que tengas derecho a usar.'),
      profesor: P('El modelo que lee tus documentos y escribe los ejemplos. Es un modelo de los que tienes en Ollama, así que todo ocurre en tu equipo.', 'Uno más grande escribe mejores ejemplos, pero va más lento. Si dudas, deja el que propone ZenAI según tu gráfica (arriba lo explica). Con un modelo muy pequeño salen más ejemplos flojos o con errores.'),
      estilo: P('Qué forma tendrán los ejemplos:', '- Preguntas y respuestas: lo más general; vale para casi todo.\n- Instrucciones: órdenes del tipo «resume…», «redacta…» con su resultado.\n- Conversación: diálogos de varios turnos, para un modelo que charla.\n- Razonamiento: la respuesta explica los pasos antes de dar el resultado.', 'Si no sabes, déjalo en «Preguntas y respuestas».'),
      n: P('Cuántos ejemplos escribe el profesor por cada trozo de texto. El total es más o menos trozos × este número, menos lo que se descarte por repetido o mal formado.', 'Más ejemplos por trozo salen más repetidos y se acaba preguntando cosas poco importantes. Déjalo en 5; baja a 3 si el texto es corto o denso.'),
      tema: P('Una frase que orienta al profesor hacia un asunto concreto del material, por ejemplo «horarios y devoluciones». Los ejemplos se centran en eso y se ignora el resto.', 'Déjalo vacío si quieres que cubra todo el contenido. No inventa información que no esté en los documentos.'),
      maxTrozos: P('Tope de trozos que se procesan. Con 0 se lee todo el material. Si pones un número, se eligen trozos repartidos por todo el texto, no solo los primeros.', 'Es ideal para una primera prueba: pon 5 o 10, mira los ejemplos y, si te convencen, vuelve a lanzarlo con 0. Evita esperar horas para descubrir que algo estaba mal.'),
      trozo: P('Cada documento se corta en trozos para que el profesor los lea de uno en uno. Este número es el tamaño de cada trozo en tokens. ' + TOK + ' El valor por defecto, 1500, son unas 1.100 palabras.', 'Trozos grandes dan preguntas que unen ideas lejanas, pero al modelo le cuesta más y sale más lento. Trozos pequeños dan preguntas más sueltas. Déjalo en 1500 salvo que el profesor sea muy pequeño: entonces prueba con 800.'),
      idioma: P('El idioma en el que se escriben las preguntas y las respuestas, aunque el documento esté en otro. Déjalo en el idioma en el que quieres usar el modelo después.', 'Un modelo pequeño escribe mejor en inglés y español que en idiomas con menos material; revisa unos cuantos ejemplos.'),
      sistema: P('Una instrucción fija que se añade al principio de todos los ejemplos, como «Eres el asistente de la tienda X». Sirve para dar al modelo un papel o un tono.', 'Si la pones aquí, usa exactamente la misma al entrenar en Afinar y al usar el modelo, porque el modelo aprende a responder con ella delante. Si no la necesitas, déjala vacía.'),
    },
    sintetico: {
      tema: P('El asunto del que quieres que trate el dataset, en una frase. El profesor lo usa para inventar preguntas nuevas que no salen de ningún documento.', 'Sé concreto: «jardinería en balcones» da mejores resultados que «plantas». Un tema demasiado amplio da ejemplos genéricos.'),
      semillas: P('Unas pocas preguntas escritas por ti, una por línea, que enseñan al profesor el tipo y el nivel de pregunta que buscas. A partir de ellas inventa muchas más.', 'Con 3 a 10 suele bastar. Si las pones muy parecidas entre sí, las nuevas también lo serán; mézclalas fáciles y difíciles.'),
      profesor: P('El modelo que inventa las preguntas y, salvo que elijas otro abajo, las responde. Todo corre en tu equipo con Ollama.', 'Uno más grande inventa preguntas más variadas y responde mejor, pero tarda más. Deja el que propone ZenAI según tu gráfica si no sabes.'),
      n: P('Cuántos ejemplos quieres al final (pregunta con su respuesta). Es un objetivo: se descartan los repetidos o mal formados, así que puede salir algo menos.', 'Para una primera prueba pon 20 o 30 y mira el resultado. Para entrenar de verdad, entre 200 y 1.000 suele ser un punto de partida razonable. Cada ejemplo son varias llamadas al modelo, así que 200 pueden tardar de decenas de minutos a horas, según el equipo.'),
      rondas: P('Cada ronda coge las preguntas y las reescribe para hacerlas más difíciles: más requisitos, más detalle, más razonamiento. Esta técnica se llama Evol-Instruct.', 'Más rondas dan preguntas más complejas, pero también más fallos y más tiempo. Déjalo en 1. Pon «Ninguna» si quieres preguntas sencillas o si el profesor es muy pequeño.'),
      diversidad: P('Cuánto pueden parecerse dos preguntas antes de descartar una. Por encima de este valor se considera que son casi la misma.', 'Más bajo = más variedad, pero se tira más y puede que no llegues al número pedido. Más alto = salen más preguntas parecidas. Déjalo en 0,7.'),
      respondedor: P('Por defecto, el mismo profesor responde las preguntas que inventa. Aquí puedes elegir otro modelo para las respuestas, por ejemplo uno más grande y cuidadoso.', 'Las respuestas son lo que aprenderá tu modelo, así que si tienes un modelo mejor, merece la pena ponerlo aquí. Déjalo vacío si solo tienes uno.'),
      lote: P('Cuántas preguntas nuevas pide el profesor en cada llamada. Con pocas por llamada salen mejor hechas, pero se hacen más llamadas y tarda más; con muchas es más rápido, pero un modelo pequeño se confunde o repite.', 'Déjalo en 8. Bájalo a 4 si ves preguntas repetidas o mal formadas.'),
      idioma: P('El idioma de las preguntas y las respuestas generadas. Ponlo en el idioma en el que vas a usar el modelo.'),
      sistema: P('Una instrucción fija que se añade al principio de todos los ejemplos, como «Eres el asistente de la tienda X».', 'Si la pones, usa exactamente la misma al entrenar en Afinar y al usar el modelo. Si no la necesitas, déjala vacía.'),
    },
    limpiar: {
      archivo: P('El dataset que quieres limpiar: un archivo JSONL, JSON, CSV o TSV. No se modifica: la versión limpia se guarda en un archivo nuevo y el original queda intacto.', 'Si no sabes qué formato tiene o qué problemas trae, pasa antes por Estadísticas.'),
      idioma: P('El idioma que se espera en las respuestas. Solo se usa para detectar las que están en otro idioma, y solo si activas esa opción en «Más opciones».', 'Si tu dataset mezcla idiomas a propósito, no actives esa opción.'),
      juez: P('Un modelo de Ollama que lee cada ejemplo y le pone una nota de 1 a 5 según su calidad. Quita los peores con el umbral de abajo.', 'Es la parte más lenta: una llamada al modelo por fila, así que 10.000 filas pueden llevar horas. Es opcional: sin juez ya se limpian repetidos, vacíos y demás problemas típicos. Un juez pequeño es poco fiable; si lo usas, mejor uno grande.'),
      umbral: P('Se quitan los ejemplos cuya nota del juez sea menor que este número. Con 3 se quitan los que sacan 1 o 2.', 'Más alto = dataset más pequeño y más exigente; con 5 solo se quedan los perfectos y pierdes casi todo. Déjalo en 3.'),
      casi: P('Dos ejemplos se consideran casi iguales si se parecen más que este valor, aunque no sean idénticos. Entonces se queda uno solo. 1 sería idénticos y 0,5, vagamente parecidos.', 'Más bajo = se quita más. Más alto = solo caen los casi idénticos. Déjalo en 0,8; baja a 0,7 si tu dataset salió de un generador y ves muchas preguntas repetidas con otras palabras.'),
      minTok: P('Las respuestas con menos tokens que este número se quitan por demasiado cortas. ' + TOK, 'Con 2 solo caen las vacías o de una palabra suelta. Súbelo a 5 o 10 si no quieres respuestas tipo «Sí». Pero hay datasets donde una respuesta corta es lo correcto (clasificar, sí/no): entonces déjalo bajo.'),
      maxTok: P('Los ejemplos más largos que esto (pregunta y respuesta juntas, en tokens) se quitan. Con 0 no se quita ninguno por largo.', 'Al entrenar, lo que pasa del largo máximo de Afinar (2048 por defecto) se corta o se pierde, así que no tiene sentido guardar ejemplos mucho más largos que eso. Si piensas subir ese largo en Afinar, sube también este número.'),
      duplicados: P('Quita los ejemplos repetidos y los casi repetidos (según el parecido de arriba). Tener lo mismo muchas veces hace que el modelo lo memorice y le da más peso del que merece.', 'Déjalo activado.'),
      cjk: P('Quita las respuestas que contienen caracteres chinos, japoneses o coreanos. Algunos modelos, sobre todo los de origen chino, los cuelan sin querer en una respuesta en español.', 'Déjalo activado, salvo que tu dataset sea precisamente de esos idiomas.'),
      rechazos: P('Quita las respuestas del tipo «como modelo de lenguaje no puedo…» o «lo siento, no puedo ayudarte con eso». Si las dejas, tu modelo aprenderá a negarse sin motivo.', 'Déjalo activado. Desactívalo solo si quieres conservar esas negativas a propósito, por ejemplo si estás midiendo rechazos.'),
      identidad: P('Quita las respuestas donde el modelo dice ser Claude, ChatGPT, OpenAI o Anthropic. Si entrenases con ellas, tu modelo diría ser otro, y además las respuestas de esos servicios no se pueden usar para entrenar.', 'Déjalo activado. Detecta menciones directas; no puede reconocer respuestas copiadas de otro modelo si no lo nombran.'),
      mojibake: P('A veces un archivo se guarda con una codificación equivocada y las tildes se estropean: «Ã©» en vez de «é», «â€™» en vez de una comilla. Esto quita esas filas.', 'Déjalo activado. Si tienes muchas, quizá el archivo entero está mal guardado: conviene volver a exportarlo en UTF-8 en lugar de perder las filas.'),
      soloIdioma: P('Quita las respuestas que parecen escritas en un idioma distinto del que has elegido arriba. Va desactivado porque la detección puede fallar con textos cortos o con mucho código.', 'Actívalo si tu dataset salió de una mezcla de fuentes y quieres uno limpio en un solo idioma; revisa luego la tabla de descartados.'),
      colPregunta: P('El dataset se lee buscando columnas con nombres habituales (pregunta, instrucción, user…). Si las tuyas se llaman de otra forma, escribe aquí el nombre exacto de la columna con la pregunta.', 'Es para archivos con columnas, como un CSV. Déjalo vacío si el formato es el normal.'),
      colRespuesta: P('Igual que la columna de la pregunta, pero para la respuesta: el nombre exacto de la columna que la contiene.', 'Déjalo vacío si las columnas tienen nombres habituales.'),
    },
    convertir: {
      origen: P('De dónde vienen los datos: de un archivo que ya tienes, o de un dataset público de Hugging Face (una web que reúne datasets y modelos) que se descarga por su nombre.', 'Elige «Hugging Face» si has visto un dataset que te interesa y no quieres bajarlo a mano.'),
      formato: P('La forma en que se escribe cada ejemplo en el archivo de salida. Cada herramienta de entrenamiento espera una:', '- messages: lista de mensajes con rol (system, user, assistant). El más extendido y el que usan Unsloth y TRL.\n- ShareGPT y Alpaca: formatos populares en datasets públicos.\n- user / assistant: el de ZenAI.\n- Texto continuo: solo texto, para enseñar vocabulario y estilo.\n- DPO: pregunta con una respuesta buena y otra mala.', 'Si vas a usar Afinar, déjalo en messages. Si el dataset no trae lo que pide el formato (por ejemplo, no tiene respuestas malas para DPO), esas filas se cuentan como «no caben».'),
      archivo: P('El archivo que quieres convertir: JSONL, JSON o CSV. El original no se toca; el resultado va a un archivo nuevo.'),
      hf: P('El nombre del dataset en Hugging Face con la forma usuario/dataset, que verás en la barra de su página. Se descarga solo lo necesario, no hace falta cuenta para los públicos.', 'Revisa su licencia antes de entrenar con él. Los datasets muy grandes: usa «Filas máximas» para no bajar más de la cuenta.'),
      split: P('Los datasets de Hugging Face suelen venir divididos en partes: «train» (para entrenar), «validation» o «test». Aquí eliges cuál bajas.', 'Déjalo en train. Si te da error, mira en la página del dataset cómo se llaman sus partes.'),
      maxFilas: P('Tope de filas que se descargan. Con 0 se baja todo el dataset, que a veces son millones de filas.', 'Déjalo en 10000, que da para una primera prueba de afinado. Más filas no siempre mejoran el modelo: calidad antes que cantidad.'),
      config: P('Algunos datasets de Hugging Face traen varias versiones o idiomas, y hay que decir cuál quieres (por ejemplo «es» o «default»). Se llama configuración.', 'Déjalo vacío. Si el dataset tiene varias y no eliges, el error te las enseña.'),
      tipoArchivo: P('El formato del archivo que se escribe: JSONL (un ejemplo por línea, el recomendado), JSON (todo en una lista) o CSV (hoja de cálculo). No confundir con el formato de salida de arriba, que es la estructura de cada ejemplo.', 'Déjalo en JSONL: es el que esperan Afinar y el resto de herramientas. CSV solo vale para estructuras planas y se desordena con textos de varias líneas.'),
      sinDuplicados: P('Quita los ejemplos que son exactamente iguales a otro. No quita los parecidos: para eso está Limpiar.', 'Déjalo activado.'),
      colPregunta: P('Si las columnas de tu archivo no tienen nombres habituales, escribe aquí el nombre exacto de la que contiene la pregunta.', 'Déjalo vacío si el archivo ya está en un formato conocido (messages, ShareGPT, Alpaca…).'),
      colRespuesta: P('El nombre exacto de la columna que contiene la respuesta, para archivos con columnas de nombre poco habitual.', 'Déjalo vacío en los formatos conocidos.'),
      sistema: P('Una instrucción fija que se pone al principio de todos los ejemplos o sustituye a la que ya tuvieran, como «Eres el asistente de la tienda X».', 'Usa la misma al entrenar en Afinar y al usar el modelo. Si no la necesitas, déjala vacía y se respetan los ejemplos como están.'),
    },
    mezclar: {
      a1: P('El primer dataset que entra en la mezcla. Mezclar sirve para juntar tus datos con otros más generales, de modo que el modelo aprenda lo nuevo sin olvidar lo que ya sabía.', 'Al menos hace falta un archivo. Conviene que sean del mismo tipo (no mezcles conversaciones con parejas DPO); si tienen formatos distintos, pasa antes por Convertir.'),
      p1: P('Qué parte de la mezcla final sale de este archivo, en porcentaje. Los pesos se reparten en proporción, así que 70 y 30 es lo mismo que 7 y 3.', 'Una proporción habitual es 70 % tus datos y 30 % generales. Si el archivo tiene pocas filas, se repiten solo si activas la opción de repetir, y si no la mezcla sale más pequeña.'),
      a2: P('El segundo dataset, normalmente uno general para que el modelo no olvide lo que ya sabía. Si lo dejas vacío no se usa.'),
      p2: P('El porcentaje de la mezcla que sale de este archivo. Con tus datos al 70 %, déjalo en 30.'),
      val: P('El porcentaje de filas que se aparta para validar. Estas filas no se usan para aprender: el entrenamiento las usa después para comprobar si el modelo funciona con ejemplos que no ha visto, como un examen con preguntas nuevas.', 'Déjalo en 5. Con pocos datos (menos de 200 filas) sube a 10 para que la comprobación valga algo.'),
      test: P('Porcentaje de filas que se aparta para una prueba final, que no se toca ni durante el entrenamiento. Sirve para comparar al final modelos distintos con un examen justo.', 'Déjalo en 0 si no vas a hacer esa comparación; con 5 es suficiente si la vas a hacer.'),
      a3: P('Un tercer dataset, si quieres mezclar más de dos.'),
      p3: P('El porcentaje de la mezcla que sale del tercer archivo. Con 0 no se usa.'),
      a4: P('Un cuarto dataset, si quieres mezclar más.'),
      p4: P('El porcentaje de la mezcla que sale del cuarto archivo. Con 0 no se usa.'),
      total: P('Cuántas filas debe tener la mezcla final. Con 0 se saca el máximo posible respetando los pesos, lo que depende del archivo más pequeño.', 'Pon un número si quieres una mezcla de un tamaño concreto, por ejemplo para entrenar rápido con 2.000 filas.'),
      semilla: P('Un número que fija el azar de la mezcla. Con la misma semilla y los mismos archivos sale siempre exactamente la misma mezcla.', 'No hace falta tocarlo. Cámbialo solo si quieres otra mezcla distinta con los mismos datos.'),
      repetir: P('Si un archivo no tiene filas suficientes para su parte del total, se repiten filas suyas hasta llegar. Repetir mucho hace que el modelo memorice esos ejemplos.', 'Déjalo desactivado salvo que necesites esa proporción exacta con un archivo pequeño, y repite poco.'),
      sinDuplicados: P('Quita los ejemplos exactamente iguales que aparezcan en más de un archivo o dentro de uno.', 'Déjalo activado.'),
    },
    traducir: {
      archivo: P('El dataset que quieres traducir (JSONL, JSON, CSV o TSV). Es útil con datasets públicos en inglés. El original no se toca: la traducción va a un archivo nuevo.', 'Se traduce el texto; el formato, los roles y el código dentro de las respuestas se dejan como están.'),
      modelo: P('El modelo de Ollama que traduce. Uno más grande traduce mejor, pero es más lento. Con uno muy pequeño salen traducciones torpes o a medias, y eso lo aprendería tu modelo.', 'Si dudas, deja el que propone ZenAI según tu gráfica. Traducir es lento, una llamada por fila: prueba antes con pocas filas.'),
      idioma: P('El idioma al que se traduce. Ponlo en el idioma en el que vas a usar el modelo.'),
      maxFilas: P('Tope de filas que se traducen. Con 0 se traducen todas.', 'Prueba primero con 20 o 50 y comprueba la calidad de la traducción antes de lanzarlo con miles.'),
      saltarYa: P('Si una fila ya está en el idioma de destino, se deja como está en lugar de traducirla otra vez. Ahorra tiempo y evita estropear lo que ya estaba bien.', 'Déjalo activado.'),
    },
    estadisticas: {
      archivo: P('El dataset que quieres revisar. Solo se lee: no se cambia nada.', 'Es buena idea mirarlo antes de afinar para saber cuántas filas tiene, cómo de largas son y si trae errores.'),
      maxTok: P('El largo máximo, en tokens, con el que vas a entrenar. Se usa para avisarte de cuántos ejemplos pasan de ese tamaño y se cortarían. ' + TOK, 'Ponlo igual que el «Largo máximo» de Afinar; por defecto, 2048.'),
      colPregunta: P('Si las columnas de tu archivo no tienen nombres habituales, escribe aquí el nombre exacto de la columna de la pregunta. Déjalo vacío si el formato es el normal.'),
      colRespuesta: P('El nombre exacto de la columna de la respuesta, para archivos con columnas de nombre poco habitual. Déjalo vacío en los formatos conocidos.'),
    },
  };
  const BLOQUES = {
    generar: P('Convierte tus documentos o páginas web en un dataset (una colección de ejemplos de pregunta y respuesta) con el que enseñar a un modelo. Un modelo «profesor» lee el texto por trozos y escribe los ejemplos.', 'Necesitas: Ollama con al menos un modelo instalado y algo de texto (una carpeta, un archivo o direcciones web).', 'Al terminar tienes un archivo JSONL con los ejemplos, su ruta y una vista previa en el panel «Actividad», arriba a la derecha, donde ves también el registro en vivo. Revisa unos cuantos: el profesor también se equivoca, y lo que aprende tu modelo es lo que haya ahí.', 'Tarda de unos minutos a varias horas, según la cantidad de texto y el modelo. Haz una prueba con «Trozos máximos» a 5 antes de lanzar todo.'),
    sintetico: P('Crea un dataset sin tener documentos. Le das un tema y unas pocas preguntas de ejemplo; el profesor inventa muchas más, las hace más difíciles en rondas y las responde.', 'Necesitas: Ollama con un modelo y algunas preguntas tuyas. Los modelos pequeños inventan cosas que parecen ciertas y no lo son, así que esto sirve mejor para estilo y forma que para datos exactos.', 'Obtienes un archivo JSONL con los ejemplos y una vista previa en el panel «Actividad», arriba a la derecha, con su registro en vivo.', 'Con 200 ejemplos, de media hora a varias horas, según el modelo. Prueba antes con 20.'),
    limpiar: P('Revisa un dataset y quita lo que estropearía el entrenamiento: repetidos, vacíos, respuestas en chino, negativas, textos mal codificados o respuestas que dicen ser otro modelo.', 'Necesitas: un dataset en JSONL, JSON, CSV o TSV. El juez es opcional y necesita Ollama.', 'Se guarda un archivo nuevo con las filas que quedan y una tabla con cuántas se quitaron y por qué, con un ejemplo de cada motivo. Lo ves en el panel «Actividad», arriba a la derecha. El original no se toca.', 'Segundos o pocos minutos sin juez. Con juez, una llamada al modelo por fila.'),
    convertir: P('Cambia la estructura de un dataset a la que pide la herramienta que vayas a usar, o descarga uno público de Hugging Face y lo deja listo.', 'Necesitas: un archivo, o el nombre de un dataset público (usuario/dataset) y conexión a internet.', 'Se crea un archivo nuevo con el formato elegido, con el resumen de filas convertidas, errores y las que no caben en ese formato. Lo ves en el panel «Actividad», arriba a la derecha.', 'Segundos para archivos locales; la descarga depende del tamaño y de tu conexión.'),
    mezclar: P('Junta varios datasets en las proporciones que elijas y los divide en tres partes: entrenamiento, validación y prueba. Mezclar tus datos con otros generales ayuda a que el modelo no olvide lo que ya sabía.', 'Necesitas: uno o más datasets en el mismo formato.', 'Se crean archivos separados para entrenamiento y validación (y prueba si la pides), y una tabla con cuántas filas salieron de cada archivo. Los ves en el panel «Actividad», arriba a la derecha. Con «Usar en Afinar» envías el de entrenamiento al formulario de Afinar.', 'Segundos.'),
    traducir: P('Traduce un dataset a otro idioma con un modelo local, por ejemplo uno en inglés que has descargado de Hugging Face, para entrenar un modelo en español.', 'Necesitas: un dataset y Ollama con un modelo que traduzca bien. No garantiza una traducción perfecta: las filas que fallan se dejan fuera.', 'Se guarda un archivo nuevo con las filas traducidas, y el resumen cuenta cuántas ya estaban en ese idioma y cuántas fallaron. Lo ves en el panel «Actividad», arriba a la derecha, con su registro en vivo.', 'Lento: una llamada al modelo por fila. Mil filas pueden llevar de media hora a varias horas.'),
    estadisticas: P('Te enseña cómo es un dataset antes de usarlo: cuántas filas tiene, cuántos turnos, cuánto miden las preguntas y respuestas, en qué idiomas están, cuántas se repiten y qué problemas típicos hay, con unas filas al azar para echar un vistazo.', 'Necesitas: un dataset en JSONL, JSON, CSV o TSV.', 'Un resumen con tablas y avisos en el panel «Actividad», arriba a la derecha. No cambia ningún archivo.', 'Segundos.'),
  };
  const CABECERA = P('Aquí preparas los datos con los que enseñarás a un modelo. Un dataset es una colección de ejemplos, normalmente una pregunta y la respuesta que querrías que diera el modelo.', 'Los datos importan más que casi cualquier otro ajuste: pocos ejemplos buenos enseñan más que muchos malos. Un orden típico es generar o importar, limpiar, mezclar, revisar con Estadísticas y, por último, afinar.', 'Cada tarea corre en segundo plano y la ves en el panel «Actividad», arriba a la derecha.');
  const conInfo = (id, campos) => campos.map(c => (INFO[id] && INFO[id][c.id] && !c.info) ? { ...c, info: INFO[id][c.id] } : c);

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
    panel.innerHTML = ZT.cabecera('Datos', 'Los datos deciden cómo de bueno sale el modelo. Créalos con un profesor local, límpialos, mézclalos y revísalos antes de afinar.', CABECERA) +
      '<div class="seg ztd-seg" role="tablist" aria-label="Tareas de datos"></div><div class="ztd-bloques"></div><h3 class="gt">Trabajos</h3><div class="ztd-trab"></div>';
    const seg = panel.querySelector('.ztd-seg'), cont = panel.querySelector('.ztd-bloques'), bloques = {};
    for (const tr of TAREAS) {
      const b = ZT.bloque({ titulo: tr.titulo, desc: esc(tr.desc), info: BLOQUES[tr.id], campos: conInfo(tr.id, tr.campos), boton: tr.boton, tipo: tr.tipo, onLanzar: v => (tr.prep ? tr.prep(v) : v) });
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
