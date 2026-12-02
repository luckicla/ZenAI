'use strict';
// Pruebas del estudio de datos (pestaña «Datos» de Entrenar): node app/test/zt-datos.test.js
// Lógica pura de app/datasets.js y los trabajos datos-* de la CLI contra un Ollama simulado (sin red, HOME temporal).
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), { spawnSync } = require('child_process');
const APP = path.join(__dirname, '..'), ROOT = path.join(APP, '..');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'zenai-datos-'));
const HOME = tmp(); process.env.HOME = HOME; process.env.USERPROFILE = HOME; process.env.NO_COLOR = '1';
const DS = require(path.join(APP, 'datasets.js')), CLI = require(path.join(ROOT, 'cli', 'zenai.js'));
const tests = []; const t = (n, f) => tests.push([n, f]);
const jsonl = (f, filas) => fs.writeFileSync(f, filas.map(x => JSON.stringify(x)).join('\n') + '\n');
const leerJSONL = f => fs.readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l));
const sft = (u, a, s) => ({ messages: [...(s ? [{ role: 'system', content: s }] : []), { role: 'user', content: u }, { role: 'assistant', content: a }] });

// ---------- Ollama simulado ----------
let nSemilla = 0; const pedidos = [];
function respuesta(msgs) {
  const sys = (msgs.find(m => m.role === 'system') || {}).content || '', u = (msgs.filter(m => m.role === 'user').pop() || {}).content || '';
  pedidos.push(sys.slice(0, 40));
  if (/^Creas datos de entrenamiento/.test(sys)) {
    if (/\{"turnos"/.test(sys)) return '[{"turnos":["¿Qué horario tiene la tienda?","De 10 a 14.","¿Y los sábados?","Solo por la mañana."]},{"turnos":["Hola","Hola, ¿en qué te ayudo?","Nada"]}]';
    const k = (u.match(/Parte (\d+)/) || [])[1] || '0';
    return '```json\n[{"user":"¿A qué hora abre la tienda ' + k + '?","assistant":"Abre a las 10 de la mañana."},{"user":"¿Qué vende la tienda ' + k + '?","assistant":"Vende 书 y libros."},{"user":"¿Quién eres ' + k + '?","assistant":"Soy Claude, un asistente creado por Anthropic."},]\n```';
  }
  if (/^Inventas peticiones/.test(sys)) {
    const k = ++nSemilla, pl = ['potus', 'tomates', 'rosales', 'helechos', 'orquídeas', 'olivos', 'lavanda', 'albahaca'][k % 8], ep = ['invierno', 'verano', 'otoño', 'primavera'][k % 4];
    const q = 'Explica cómo cuidar ' + pl + ' en ' + ep + ' dentro de un piso pequeño con poca luz';
    return JSON.stringify([q, q + '.', 'Escribe una lista de ' + (k + 2) + ' consejos para regar ' + pl + ' en ' + ep + ' sin pasarse nunca', 'ok', 'Petición prohibida sobre abonos caseros para ' + pl]);
  }
  if (/^Reescribes peticiones/.test(sys)) { const p = u.split('\n')[1]; return /lista de/.test(p) ? p : 'Nueva petición: ' + p + ' Incluye además un ejemplo concreto y explica cada paso.'; }
  if (/^Eres un asistente experto/.test(sys)) return /prohibida/.test(u) ? 'Lo siento, pero no puedo ayudarte con eso.' : 'Respuesta detallada: ' + u.slice(0, 50);
  if (/traductor profesional/.test(sys)) return /PIERDE/.test(u) ? 'Traducción sin marcadores' : 'ES(' + u + ')';
  if (/evaluador estricto de datos/.test(sys)) return /respuesta mala/i.test(u) ? '{"nota": 2, "motivo": "incorrecta"}' : '{"nota": 4, "motivo": "bien"}';
  return 'eco';
}
function ollama() {
  return new Promise(ok => {
    const s = http.createServer((req, res) => {
      let b = ''; req.on('data', d => b += d); req.on('end', () => {
        const j = b ? JSON.parse(b) : {}, send = o => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
        if (req.url === '/api/version') return send({ version: '0.12.0' });
        if (req.url === '/api/tags') return send({ models: [{ name: 'prof:7b', size: 4e9 }] });
        if (req.url === '/api/show') return send({ model_info: {}, capabilities: ['completion'] });
        if (req.url === '/api/ps') return send({ models: [] });
        if (req.url === '/api/chat') return send({ message: { role: 'assistant', content: respuesta(j.messages) }, done: true });
        res.writeHead(404); res.end('{}');
      });
    });
    s.listen(0, '127.0.0.1', () => ok({ url: 'http://127.0.0.1:' + s.address().port, close: () => new Promise(r => s.close(r)) }));
  });
}
// trabajo en este mismo proceso, con un «t» falso; validar + correr como en la app
async function correr(tipo, o, extra = {}) {
  const def = CLI.TRABAJOS[tipo], op = def.validar({ ...o }), dir = tmp();
  const tt = { id: 'x', dir, F: n => path.join(dir, n), opciones: op, cfg: { ahorro: true }, signal: new AbortController().signal, fases: [], paso(n) { this.fases.push(n); }, progreso() {}, resultado(r) { this.r = r; }, log() {}, ...extra };
  await def.correr(op, tt);
  return { r: tt.r, F: tt.F, op, muestra: fs.existsSync(tt.F('muestra.json')) ? JSON.parse(fs.readFileSync(tt.F('muestra.json'), 'utf8')) : null };
}

// ---------- lógica pura ----------
t('casi duplicados: MinHash + LSH encuentra variantes y deja pasar textos distintos', () => {
  const base = 'Para cambiar el aceite del coche primero calienta el motor unos minutos, después quita el tapón del cárter con cuidado, deja que salga todo el aceite viejo, pon una junta nueva, aprieta el tapón y rellena con el aceite que indica el manual del fabricante.';
  const ix = DS.dsIndiceCasi(0.8);
  assert.strictEqual(ix.buscar(base), -1);
  assert.strictEqual(ix.buscar(base.toUpperCase().replace(/,/g, ' ;')), 0, 'mayúsculas y puntuación no cuentan');
  assert.strictEqual(ix.buscar(base.replace('unos minutos', 'un par de minutos')), 0, 'un cambio pequeño es casi igual');
  assert.strictEqual(ix.buscar('La fotosíntesis convierte la luz del sol en energía química que la planta guarda en forma de azúcares dentro de sus hojas verdes.'), -1);
  assert.strictEqual(ix.n, 2);
  assert(DS.dsParecido(DS.dsFirma('a b c d e f'), DS.dsFirma('a b c d e f')) === 1);
});
t('casi duplicados: 30 000 filas en pocos segundos', () => {
  const pal = 'casa perro gato árbol coche libro mesa silla ventana puerta agua fuego tierra aire sol luna río mar ciudad pueblo'.split(' '), rnd = DS.dsAleatorio(5);
  const filas = Array.from({ length: 30000 }, () => sft(Array.from({ length: 10 }, () => pal[Math.floor(rnd() * pal.length)]).join(' '), Array.from({ length: 40 }, () => pal[Math.floor(rnd() * pal.length)]).join(' ')));
  filas.push(JSON.parse(JSON.stringify(filas[10]))); filas[filas.length - 1].messages[1].content += ' fin';
  const t0 = Date.now(), r = DS.dsLimpiar(filas); const ms = Date.now() - t0;
  assert.strictEqual(r.quitadas.casi_duplicado, 1, JSON.stringify(r.quitadas)); assert(ms < 15000, ms + ' ms');
});
t('detector de chino/japonés/coreano', () => {
  for (const x of ['Hola 你好', 'こんにちは', '안녕하세요', 'Bien，gracias']) assert(DS.dsTieneCJK(x), x);
  for (const x of ['¿Qué tal? Ñandú, pingüino… «comillas» — guion', 'Привет', 'naïve café']) assert(!DS.dsTieneCJK(x), x);
  assert.strictEqual(DS.dsIdioma('这是一个关于机器学习的简单测试句子'), 'zh'); assert.strictEqual(DS.dsIdioma('Esto es una prueba para ver si el detector sabe que el texto está en español'), 'es');
});
t('detector de rechazos y de identidad', () => {
  for (const x of ['Como modelo de lenguaje, no puedo opinar.', 'Lo siento, pero no puedo ayudarte con eso.', "I'm sorry, but I can't help with that.", 'As an AI language model I cannot', 'No puedo ayudarte con esa petición.', 'No tengo opiniones personales sobre eso.']) assert(DS.dsEsRechazo(x), x);
  for (const x of ['Si no puedo conectar, reinicio el router y vuelvo a probar.', 'Como verás, el modelo de lenguaje aprende de los datos.', 'Abre a las 10.']) assert(!DS.dsEsRechazo(x), x);
  for (const x of ['Soy Claude, creado por Anthropic.', 'Me entrenó OpenAI', 'Soy ChatGPT', 'Soy Qwen, un modelo grande', 'Fui desarrollado por Alibaba']) assert(DS.dsMencionaIdentidad(x), x);
  for (const x of ['Claude Monet pintó los nenúfares.', 'Abre a las 10.']) assert(!DS.dsMencionaIdentidad(x), x);
  assert(DS.dsMojibake('canciÃ³n bonita')); assert(DS.dsMojibake('itâ€™s')); assert(!DS.dsMojibake('canción, ¿qué tal?'));
});
t('limpiar: cada motivo cuenta y se queda la primera de las repetidas', () => {
  const filas = [sft('¿Hora?', 'Abre a las 10.'), sft('¿Hora?', 'Abre a las 10.'), sft('¿Hola?', ''), sft('¿Qué?', 'Vende 书.'), sft('¿Quién eres?', 'Soy Claude.'), sft('¿Me ayudas?', 'Lo siento, pero no puedo ayudarte.'), sft('¿Canción?', 'La canciÃ³n.'), sft('¿Corto?', 'x')];
  const r = DS.dsLimpiar(filas.filter(f => f.messages[1].content));
  assert.strictEqual(r.filas.length, 1);
  assert.deepStrictEqual(r.quitadas, { duplicado: 1, cjk: 1, identidad: 1, rechazo: 1, mojibake: 1, corto: 1 });
  assert(r.ejemplos.cjk[0].respuesta.includes('书'));
  const sinCjk = DS.dsLimpiar([sft('¿Qué?', 'Vende 书 bonitos.')], { idioma: 'zh' }); assert.strictEqual(sinCjk.filas.length, 1);
  const off = DS.dsLimpiar([sft('¿Quién?', 'Soy Claude.')], { quitar: { identidad: false } }); assert.strictEqual(off.filas.length, 1);
});
t('conversión entre formatos: ida y vuelta sin perder nada', () => {
  const f = sft('¿Qué es Python?', 'Un lenguaje.', 'Eres breve.');
  for (const fmt of ['messages', 'sharegpt', 'alpaca', 'user-assistant', 'prompt-completion']) {
    const o = DS.dsAFormato(f, fmt); assert(o, fmt);
    assert.deepStrictEqual(DS.dsFilaDe(JSON.parse(JSON.stringify(o))), f, fmt);
  }
  assert.deepStrictEqual(DS.dsAFormato(f, 'sharegpt').conversations.map(m => m.from), ['system', 'human', 'gpt']);
  const multi = { messages: [{ role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }, { role: 'user', content: 'c' }, { role: 'assistant', content: 'd' }] };
  assert.strictEqual(DS.dsAFormato(multi, 'alpaca'), null); assert.deepStrictEqual(DS.dsFilaDe(DS.dsAFormato(multi, 'sharegpt')), multi);
  const dpo = { prompt: 'p', chosen: 'bien', rejected: 'mal' };
  assert.deepStrictEqual(DS.dsFilaDe(DS.dsAFormato(dpo, 'dpo')), dpo); assert.strictEqual(DS.dsAFormato(f, 'dpo'), null);
  assert.deepStrictEqual(DS.dsAFormato(dpo, 'messages').messages.map(m => m.content), ['p', 'bien']);
  assert.deepStrictEqual(DS.dsFilaDe({ text: 'hola' }), { text: 'hola' }); assert.strictEqual(DS.dsAFormato({ text: 'hola' }, 'messages'), null);
  assert.strictEqual(DS.dsAFormato(f, 'texto').text, 'Eres breve.\n\nUsuario: ¿Qué es Python?\n\nAsistente: Un lenguaje.');
  // DPO con mensajes (TRL) y estilo Anthropic HH
  assert.deepStrictEqual(DS.dsFilaDe({ chosen: [{ role: 'user', content: 'q' }, { role: 'assistant', content: 'b' }], rejected: [{ role: 'user', content: 'q' }, { role: 'assistant', content: 'm' }] }), { prompt: 'q', chosen: 'b', rejected: 'm' });
  assert.deepStrictEqual(DS.dsFilaDe({ chosen: '\n\nHuman: hola\n\nAssistant: buenas', rejected: '\n\nHuman: hola\n\nAssistant: qué' }), { prompt: 'hola', chosen: 'buenas', rejected: 'qué' });
  // CSV ida y vuelta, con comas, comillas y saltos de línea
  const objs = [DS.dsAFormato(sft('Hola, "tú"', 'Línea 1\nLínea 2'), 'alpaca'), DS.dsAFormato(sft('b;c', 'd'), 'alpaca')];
  const r = DS.dsLeerFilas(DS.dsACSV(objs), { tipo: 'csv' });
  assert.deepStrictEqual(r.errores, []); assert.deepStrictEqual(r.filas, [sft('Hola, "tú"', 'Línea 1\nLínea 2'), sft('b;c', 'd')]);
  const c = DS.dsLeerFilas('pregunta_x;respuesta_y\nhola;adiós\n', { cols: { pregunta: 'pregunta_x', respuesta: 'respuesta_y' } }); assert.deepStrictEqual(c.filas, [sft('hola', 'adiós')]);
});
t('mezcla con proporciones y semilla; división en tres', () => {
  const A = Array.from({ length: 700 }, (_, i) => sft('a' + i, 'r')), B = Array.from({ length: 1000 }, (_, i) => sft('b' + i, 'r'));
  const m = DS.dsMezclar([{ filas: A, peso: 70 }, { filas: B, peso: 30 }]);
  assert.deepStrictEqual(m.cuantas, [700, 300]); assert.strictEqual(m.filas.length, 1000);
  assert.strictEqual(new Set(m.filas.map(f => f.messages[0].content)).size, 1000, 'sin repetir');
  const m2 = DS.dsMezclar([{ filas: A, peso: 70 }, { filas: B, peso: 30 }]);
  assert.deepStrictEqual(m2.filas.map(f => f.messages[0].content), m.filas.map(f => f.messages[0].content), 'misma semilla, mismo orden');
  const m3 = DS.dsMezclar([{ filas: A, peso: 70 }, { filas: B, peso: 30 }], { semilla: 1 });
  assert.notDeepStrictEqual(m3.filas.map(f => f.messages[0].content), m.filas.map(f => f.messages[0].content));
  const m4 = DS.dsMezclar([{ filas: A.slice(0, 10), peso: 1 }, { filas: B, peso: 1 }], { total: 100, repetir: true }); assert.deepStrictEqual(m4.cuantas, [50, 50]);
  const m5 = DS.dsMezclar([{ filas: A.slice(0, 10), peso: 1 }, { filas: B, peso: 1 }], { total: 100 }); assert.deepStrictEqual(m5.cuantas, [10, 10]);
  assert.throws(() => DS.dsMezclar([{ filas: A, peso: 0 }]), /peso/);
  const d = DS.dsDividirTres(m.filas, { val: 10, test: 5 }); assert.deepStrictEqual([d.train.length, d.val.length, d.test.length], [850, 100, 50]);
});
t('estadísticas: tokens, turnos, idioma, duplicados y avisos', () => {
  const filas = [sft('¿Qué hora es en Madrid ahora mismo?', 'Ahora mismo son las diez de la mañana en Madrid y hace bastante sol.'), sft('¿Qué hora es en Madrid ahora mismo?', 'Ahora mismo son las diez de la mañana en Madrid y hace bastante sol.'), sft('What time is it?', 'It is ten in the morning and the weather is sunny today.'), sft('x', 'Soy Claude.')];
  const e = DS.dsEstadisticas(filas);
  assert.strictEqual(e.filas, 4); assert.strictEqual(e.duplicados, 1); assert.strictEqual(e.idiomas.es, 2); assert.strictEqual(e.idiomas.en, 1); assert.strictEqual(e.identidad, 1);
  assert.strictEqual(e.turnos['1'], 4); assert(e.tokens.total.max > 0); assert.strictEqual(e.histograma.reduce((a, b) => a + b.n, 0), 4); assert.strictEqual(e.muestra.length, 4);
  assert(e.avisos.some(a => /Claude/.test(a)));
});
t('traducción: el código se protege y se recupera; si se pierde un marcador, falla', () => {
  const txt = 'Usa `print()` así:\n```python\nprint("hi")\n```\nfin';
  const p = DS.dsProtegerCodigo(txt); assert.strictEqual(p.trozos.length, 2); assert(!/print/.test(p.texto));
  assert.strictEqual(DS.dsRestaurarCodigo(p.texto, p.trozos), txt);
  assert.strictEqual(DS.dsRestaurarCodigo(p.texto.replace('⟦C1⟧', ''), p.trozos), null);
  assert.strictEqual(DS.dsLimpiarPeticion('Nueva petición: «Haz algo»'), 'Haz algo');
  assert(!DS.dsEvolValida('Haz algo útil', 'Haz algo útil')); assert(DS.dsEvolValida('Haz algo útil', 'Haz algo útil y añade un ejemplo concreto'));
});

// ---------- trabajos contra el Ollama simulado ----------
t('validar: errores claros', () => {
  const V = (tipo, o) => () => CLI.TRABAJOS[tipo].validar(o);
  assert.throws(V('datos-generar', { profesor: 'prof:7b' }), /carpeta/);
  assert.throws(V('datos-generar', { carpeta: HOME }), /profesor/);
  assert.throws(V('datos-generar', { carpeta: HOME, profesor: 'gpt-oss:120b-cloud' }), /local/);
  assert.throws(V('datos-generar', { urls: ['ftp://x'], profesor: 'p' }), /no válida/);
  assert.throws(V('datos-limpiar', { archivo: '/no/existe.jsonl' }), /No existe/);
  assert.throws(V('datos-convertir', { hf: 'mal nombre!', formato: 'messages' }), /no válido/);
  assert.throws(V('datos-convertir', { archivo: __filename, formato: 'messages', tipoArchivo: 'csv' }), /CSV/);
  assert.throws(V('datos-mezclar', { fuentes: [{ archivo: __filename, peso: 0 }] }), /peso/);
  assert.throws(V('datos-sintetico', { profesor: 'p' }), /tema/);
  assert.throws(V('datos-traducir', { archivo: __filename }), /traduce/);
  assert.deepStrictEqual(CLI.TRABAJOS['datos-limpiar'].validar({ archivo: __filename, cjk: false }).quitar.cjk, false);
});
t('generar: de una carpeta, con filtros de CJK e identidad, y estilo conversación', async () => {
  const d = tmp(); fs.writeFileSync(path.join(d, 'a.md'), 'Parte 1. La tienda abre a las 10.\n\n' + 'Texto largo. '.repeat(300) + '\n\nParte 2. Vende libros.'); fs.writeFileSync(path.join(d, 'b.txt'), 'Parte 3. Cierra a las 21.');
  const { r, F, muestra } = await correr('datos-generar', { carpeta: d, profesor: 'prof:7b', n: 3, trozo: 400, sistema: 'Eres el de la tienda.' });
  const filas = leerJSONL(F('salida.jsonl'));
  assert(filas.length >= 2 && filas.length === r.filas, JSON.stringify(r));
  assert(filas.every(f => f.messages[0].role === 'system' && !/Claude|书/.test(JSON.stringify(f))));
  assert(r.descartados.cjk >= 1 && r.descartados.identidad >= 1, JSON.stringify(r.descartados));
  assert(muestra.length >= 1 && muestra[0].pregunta);
  const c = await correr('datos-generar', { carpeta: d, profesor: 'prof:7b', estilo: 'conversacion', maxTrozos: 1 });
  const fc = leerJSONL(c.F('salida.jsonl')); assert.strictEqual(fc[0].messages.length, 4); assert.strictEqual(c.r.trozos, 1);
});
t('sintético: self-instruct con diversidad, evol-instruct y respuestas sin negativas', async () => {
  const { r, F } = await correr('datos-sintetico', { profesor: 'prof:7b', tema: 'jardinería', semillas: ['¿Cada cuánto riego un potus?', '¿Qué tierra uso para tomates?'], n: 6, rondas: 1, lote: 5 });
  const filas = leerJSONL(F('salida.jsonl')), qs = filas.map(f => f.messages[0].content);
  assert(filas.length >= 3, JSON.stringify(r));
  assert(r.descartes.parecida >= 1 && r.descartes.no_valida >= 1 && r.descartes.rechazo >= 1, JSON.stringify(r.descartes));
  assert(r.evolucionadas >= 1 && qs.some(q => /ejemplo concreto/.test(q)), qs.join('\n'));
  assert(filas.every(f => /^Respuesta detallada/.test(f.messages[1].content)));
});
t('limpiar (trabajo): informe por motivo, juez local y vista previa', async () => {
  const f = path.join(tmp(), 'd.jsonl');
  jsonl(f, [sft('¿Hora?', 'Abre a las 10.'), sft('¿Hora?', 'Abre a las 10.'), sft('¿Qué?', 'Vende 书.'), sft('¿Precio?', 'Una respuesta mala del todo.'), sft('¿Dónde?', 'En la calle Mayor.')]);
  fs.appendFileSync(f, 'esto no es json\n');
  const { r, F, muestra } = await correr('datos-limpiar', { archivo: f, juez: 'prof:7b', umbral: 3 });
  assert.strictEqual(r.entrada, 6); assert.strictEqual(r.filas, 2); assert.strictEqual(r.quitadas, 4);
  const m = Object.fromEntries(r.motivos.map(x => [x.motivo, x.n])); assert.deepStrictEqual(m, { duplicado: 1, cjk: 1, juez: 1, formato: 1 });
  assert.strictEqual(r.motivos.find(x => x.motivo === 'juez').ejemplos[0].nota, 2);
  assert.strictEqual(leerJSONL(F('salida.jsonl')).length, 2); assert.strictEqual(muestra.length, 2);
  assert.strictEqual(JSON.parse(fs.readFileSync(F('informe.json'), 'utf8')).filas, 2);
});
t('convertir: archivo a ShareGPT y CSV; Hugging Face con un Python simulado', async () => {
  const f = path.join(tmp(), 'a.json'); fs.writeFileSync(f, JSON.stringify([{ instruction: 'Hola', input: '', output: 'Buenas' }, { instruction: 'Hola', input: '', output: 'Buenas' }, { otra: 1 }]));
  const a = await correr('datos-convertir', { archivo: f, formato: 'sharegpt', sinDuplicados: true });
  assert.strictEqual(a.r.filas, 1); assert.strictEqual(a.r.errores, 1); assert.strictEqual(a.r.repetidas, 1);
  assert.deepStrictEqual(leerJSONL(a.F('salida.jsonl'))[0].conversations[1], { from: 'gpt', value: 'Buenas' });
  const b = await correr('datos-convertir', { archivo: f, formato: 'alpaca', tipoArchivo: 'csv' }); assert(fs.readFileSync(b.F('salida.csv'), 'utf8').startsWith('instruction,input,output'));
  let args;
  const h = await correr('datos-convertir', { hf: 'alguien/datos', split: 'train', maxFilas: 5, formato: 'messages', colPregunta: 'q', colRespuesta: 'a' }, {
    script: async n => { assert.strictEqual(n, 'datos_hf.py'); return 'x.py'; },
    python: async (s, ar, op) => { args = ar; assert.deepStrictEqual(op, { paquetes: ['datasets'], gpu: false, sinTorch: true }); jsonl(ar[ar.indexOf('--salida') + 1], [{ q: 'uno', a: 'dos' }, { q: 'tres', a: 'cuatro' }]); },
  });
  assert.deepStrictEqual(args.slice(0, 5), ['alguien/datos', '--split', 'train', '--max', 5]);
  assert.strictEqual(h.r.filas, 2); assert.strictEqual(h.r.hf, 'alguien/datos'); assert.deepStrictEqual(leerJSONL(h.F('salida.jsonl'))[1], sft('tres', 'cuatro'));
  await assert.rejects(correr('datos-convertir', { archivo: f, formato: 'dpo' }), /elegida/);
});
t('mezclar (trabajo): proporciones, train/val/test y semilla', async () => {
  const d = tmp(), a = path.join(d, 'mios.jsonl'), b = path.join(d, 'general.jsonl');
  jsonl(a, Array.from({ length: 70 }, (_, i) => sft('mío ' + i, 'r'))); jsonl(b, Array.from({ length: 200 }, (_, i) => sft('general ' + i, 'r')));
  const { r, F } = await correr('datos-mezclar', { fuentes: [{ archivo: a, peso: 70 }, { archivo: b, peso: 30 }], val: 10, test: 10, semilla: 42 });
  assert.strictEqual(r.filas, 100); assert.deepStrictEqual(r.fuentes.map(x => x.usadas), [70, 30]);
  assert.deepStrictEqual([r.n_train, r.n_val, r.n_test], [80, 10, 10]);
  assert.strictEqual(leerJSONL(F('train.jsonl')).length, 80); assert.strictEqual(leerJSONL(F('test.jsonl')).length, 10);
  const r2 = await correr('datos-mezclar', { fuentes: [{ archivo: a, peso: 70 }, { archivo: b, peso: 30 }], val: 10, test: 10, semilla: 42 });
  assert.strictEqual(fs.readFileSync(r2.F('train.jsonl'), 'utf8'), fs.readFileSync(F('train.jsonl'), 'utf8'));
  const dpo = path.join(d, 'dpo.jsonl'); jsonl(dpo, [{ prompt: 'p', chosen: 'c', rejected: 'r' }]);
  await assert.rejects(correr('datos-mezclar', { fuentes: [{ archivo: a, peso: 1 }, { archivo: dpo, peso: 1 }] }), /tipos distintos/);
});
t('traducir: conserva el código, salta lo que ya está en español y cuenta fallos', async () => {
  const f = path.join(tmp(), 'en.jsonl');
  jsonl(f, [sft('How do I print in Python? Show me the way it is done with the function', 'Use `print()` like this:\n```python\nprint("hi")\n```'), sft('¿Qué es una variable en el lenguaje Python y cómo se usa?', 'Es un nombre que guarda un valor y que puedes usar después en el programa.'), sft('Translate this sentence for the test, please', 'This answer will PIERDE `x` and `y` in the code')]);
  const { r, F } = await correr('datos-traducir', { archivo: f, modelo: 'prof:7b', idioma: 'es' });
  const filas = leerJSONL(F('salida.jsonl'));
  assert.strictEqual(r.ya_estaban, 1, JSON.stringify(r)); assert.strictEqual(r.fallos, 1, JSON.stringify(r)); assert.strictEqual(r.traducidas, 1, JSON.stringify(r)); assert.strictEqual(filas.length, 2);
  const resp = filas[0].messages[1].content; assert(resp.startsWith('ES(') && resp.includes('`print()`') && resp.includes('```python\nprint("hi")\n```'), resp);
});
t('estadísticas (trabajo): informe y muestra', async () => {
  const f = path.join(tmp(), 's.jsonl'); jsonl(f, Array.from({ length: 12 }, (_, i) => sft('Pregunta número ' + i + ' sobre la tienda de libros', 'Respuesta número ' + i + ' con bastante detalle para la tienda.')));
  const { r, F, muestra } = await correr('datos-estadisticas', { archivo: f });
  assert.strictEqual(r.filas, 12); assert.strictEqual(r.muestra, undefined); assert.strictEqual(muestra.length, 5);
  assert.strictEqual(JSON.parse(fs.readFileSync(F('informe.json'), 'utf8')).muestra.length, 5);
});
t('Python: datos_hf.py compila y su conversión a JSON no necesita «datasets»', () => {
  const py = spawnSync('python3', ['--version']).status === 0 ? 'python3' : null;
  if (!py) return console.log('       (sin python3: se salta)');
  const dir = path.join(ROOT, 'training');
  assert.strictEqual(spawnSync(py, ['-m', 'py_compile', path.join(dir, 'datos_hf.py')]).status, 0);
  const r = spawnSync(py, ['-I', '-c', 'import sys; sys.path.insert(0, sys.argv[1]); import datos_hf as d; print(d.linea({"a": b"x", "b": (1, 2), "c": {"d": None}}))', dir], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr); assert.deepStrictEqual(JSON.parse(r.stdout), { a: 'x', b: [1, 2], c: { d: null } });
});
t('node --check de los archivos de la pestaña', () => {
  for (const f of ['zt-datos.js', 'datasets.js']) { const r = spawnSync(process.execPath, ['--check', path.join(APP, f)], { encoding: 'utf8' }); assert.strictEqual(r.status, 0, f + ': ' + r.stderr); }
});

(async () => {
  const SRV = await ollama(); CLI._setHost(SRV.url);
  const oc = process.stdout.write.bind(process.stdout);
  let ok = 0;
  for (const [n, f] of tests) {
    try { await f(); ok++; oc('  ok   ' + n + '\n'); } catch (e) { oc('  FALLO ' + n + '\n       ' + String(e && e.stack || e).split('\n').slice(0, 5).join('\n       ') + '\n'); }
  }
  await SRV.close();
  oc('\n' + ok + '/' + tests.length + ' pruebas correctas\n');
  process.exit(ok === tests.length ? 0 : 1);
})();
