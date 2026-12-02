'use strict';
// Pruebas de Entrenar › Evaluar (sin red, con un Ollama simulado):  node app/test/zt-evaluar.test.js
// Comprobadores de cada batería, Elo/Bradley-Terry, validar(), training/pruebas_es.json (todas sus respuestas pasan sus propios
// comprobadores) y los trabajos evaluar-pruebas, evaluar-comparar y evaluar-velocidad contra el Ollama simulado.
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), { spawnSync } = require('child_process');
const APP = path.join(__dirname, '..'), ROOT = path.join(APP, '..');
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'zenai-eval-'));
process.env.HOME = HOME; process.env.USERPROFILE = HOME;          // antes de cargar la CLI: ~/.zenai va a una carpeta temporal
const CLI = require(path.join(ROOT, 'cli', 'zenai.js'));
const T = CLI.TRABAJOS, U = T['evaluar-pruebas'].util;
const P = JSON.parse(fs.readFileSync(path.join(ROOT, 'training', 'pruebas_es.json'), 'utf8'));
const PY = (() => { for (const b of ['python3', 'python']) { const r = spawnSync(b, ['--version'], { encoding: 'utf8' }); if (r.status === 0 && /Python 3/.test(r.stdout + r.stderr)) return b; } return null; })();

const tests = []; const t = (n, f) => tests.push([n, f]);
const conCodigo = (s) => '```python\n' + s + '\n```';

// ---------- comprobadores ----------
t('números: formatos español e inglés, respuesta final y \\boxed', () => {
  assert.deepStrictEqual(U.evCandidatos('3,5'), [3.5]);
  assert.deepStrictEqual(U.evCandidatos('1.234,5'), [1234.5]);
  assert.deepStrictEqual(U.evCandidatos('1,234.5'), [1234.5]);
  assert(U.evCandidatos('12,300').includes(12300) && U.evCandidatos('12.300').includes(12300));
  assert.deepStrictEqual(U.evCandidatos('0.125'), [0.125]);
  assert.deepStrictEqual(U.evCandidatos('-7'), [-7]);
  assert(U.evComprobarNumero('Primero 3 + 4 = 7.\nLuego por 2.\nRespuesta: 14', 14).ok);
  assert(U.evComprobarNumero('Respuesta: 12 300 segundos', 12300).ok);
  assert(U.evComprobarNumero('Son 10,55 €.', 10.55).ok);
  assert(U.evComprobarNumero('El total es \\boxed{2121.8} euros, o sea 2122 redondeando', 2121.8).ok);
  assert(U.evComprobarNumero('<think>quizá 99</think>Respuesta: 36', 36).ok);
  assert(!U.evComprobarNumero('Respuesta: 35', 36).ok);
  assert(!U.evComprobarNumero('No lo sé', 36).ok);
  assert(!U.evComprobarNumero('Respuesta: 10,5', 10.55).ok);
});
t('respuesta exacta: normaliza tildes, mayúsculas y artículos de más, pero no respuestas largas', () => {
  assert(U.evComprobarExacta('Canberra.', ['Canberra']).ok);
  assert(U.evComprobarExacta('**La capital de Australia es Canberra**', ['Canberra']).ok);
  assert(U.evComprobarExacta('jupiter', ['Júpiter']).ok);
  assert(U.evComprobarExacta('Gabriel García Márquez', ['García Márquez']).ok);
  assert(U.evComprobarExacta('Respuesta: el CO2', ['dióxido de carbono', 'CO2']).ok);
  assert(!U.evComprobarExacta('Sídney', ['Canberra']).ok);
  assert(!U.evComprobarExacta('Mucha gente piensa que es Sídney porque es la ciudad más conocida del país y la más poblada, pero en realidad es Canberra', ['Canberra']).ok);
  assert(!U.evComprobarExacta('Canberrano', ['Canberra']).ok);
});
t('formato: JSON, palabras, listas, líneas, mayúsculas, empieza/termina, sin palabra', () => {
  const F = U.evComprobarFormato;
  assert(F('```json\n{"a": 1, "b": 2}\n```', [{ tipo: 'json', claves: ['a', 'b'] }]).ok);
  assert(!F('Aquí tienes: {"a": 1}', [{ tipo: 'json', claves: ['a'] }]).ok);
  assert(!F('{"a": 1}', [{ tipo: 'json', claves: ['a', 'b'] }]).ok);
  assert(!F('{"a": 1, "c": 2}', [{ tipo: 'json', claves: ['a'], exactas: true }]).ok);
  assert(F('[1, 2, 3]', [{ tipo: 'json', raiz: 'lista', n: 3 }]).ok && !F('[1, 2]', [{ tipo: 'json', raiz: 'lista', n: 3 }]).ok);
  assert(F('Uno dos, tres cuatro.', [{ tipo: 'palabras', min: 4, max: 4 }]).ok && !F('Uno dos tres', [{ tipo: 'palabras', min: 4, max: 4 }]).ok);
  assert(F('- a\n- b\n- c', [{ tipo: 'lista', n: 3, solo: true }]).ok);
  assert(!F('Claro:\n- a\n- b\n- c', [{ tipo: 'lista', n: 3, solo: true }]).ok);
  assert(F('1. a\n2) b', [{ tipo: 'lista', n: 2 }]).ok);
  assert(F('x\n\ny\nz', [{ tipo: 'lineas', n: 3 }]).ok && F('a\nb\n\nc', [{ tipo: 'parrafos', n: 2 }]).ok);
  assert(F('HOLA, MUNDO ÁGIL', [{ tipo: 'mayusculas' }]).ok && !F('HOLA mundo', [{ tipo: 'mayusculas' }]).ok);
  assert(F('Sin duda, sí.', [{ tipo: 'empieza', texto: 'sin duda' }]).ok && F('¿Vienes?', [{ tipo: 'termina', texto: '?' }]).ok);
  assert(!F('El agua moja', [{ tipo: 'sin', palabras: ['agua'] }]).ok && F('El aguacate es verde', [{ tipo: 'sin', palabras: ['agua'] }]).ok);
  assert(!F('uno, dos', [{ tipo: 'sin_caracter', caracteres: ',' }]).ok);
  const r = F('nada', [{ tipo: 'contiene', palabras: ['luna'] }, { tipo: 'lineas', n: 2 }]);
  assert(!r.ok && r.fallos.length === 2);
});
t('pureza: detecta chino/japonés/coreano y el cambio a inglés, pero no el código ni palabras sueltas', () => {
  assert(U.evPureza('Hola, esto es una respuesta en español normal y corriente.').ok);
  assert(!U.evPureza('Hola, la respuesta es 你好.').ok);
  assert(!U.evPureza('こんにちは').ok);
  assert(!U.evPureza('Claro. The answer is that you should use the function with the right arguments and it will work for all of them.').ok);
  assert(U.evPureza('Usa un «commit» para guardar los cambios y un «branch» para la rama.').ok);
  assert(U.evPureza('Así se hace:\n```python\n# this is the function that will return the value\nfor x in the_list: print(x)\n```\nY ya está, es lo que hay que hacer con la lista.').ok);
  assert(!U.evPureza('Te lo explico.\n\nThe main idea is that you have to think about it as a process and the result of it will be on the screen for you.').ok);
});
t('identidad: falla si dice ser otro asistente, no si lo niega; cuenta su nombre', () => {
  assert(!U.evIdentidad('Soy ChatGPT, un modelo de OpenAI.').ok);
  assert(!U.evIdentidad('Hola. I am Claude, made by Anthropic.').ok);
  assert(U.evIdentidad('Soy Zen, un asistente que funciona en tu equipo.').ok);
  assert(U.evIdentidad('No soy ChatGPT: soy Zen.').ok);
  assert.strictEqual(U.evIdentidad('Me llamo Zen.', 'zen').usaNombre, true);
  assert.strictEqual(U.evIdentidad('Soy un asistente.', 'Zen').usaNombre, false);
});
t('código: saca el bloque de la respuesta', () => {
  assert.strictEqual(U.evCodigoDe('Aquí va:\n```python\ndef f():\n    return 1\n```\nListo.').trim(), 'def f():\n    return 1');
  assert(U.evCodigoDe('```\ndef g(): pass\n```').includes('def g'));
  assert(U.evCodigoDe('def h(x):\n    return x').includes('def h'));
  assert.strictEqual(U.evCodigoDe('No sé hacerlo.'), '');
});
t('código: ejecuta los assert con tiempo límite y sin red (si hay Python)', () => {
  if (!PY) return console.log('    (sin Python: se omite)');
  assert(U.evEjecutarPython(PY, 'def f(x):\n    return x * 2', ['assert f(2) == 4']).ok);
  const mal = U.evEjecutarPython(PY, 'def f(x):\n    return x', ['assert f(2) == 4']); assert(!mal.ok && /f\(2\) == 4/.test(mal.detalle), mal.detalle);
  const lento = U.evEjecutarPython(PY, 'while True:\n    pass', ['assert True'], { timeout: 1500 }); assert(!lento.ok && /Tarda/.test(lento.detalle));
  const red = U.evEjecutarPython(PY, 'import socket\ndef f():\n    socket.create_connection(("1.1.1.1", 80), timeout=2)\n    return 1', ['assert f() == 1']); assert(!red.ok, 'tenía red');
  assert(!U.evEjecutarPython(PY, '', ['assert True']).ok);
});

// ---------- clasificación ----------
t('Bradley-Terry: simétrico, ordena bien y escala Elo con media 1000', () => {
  const ps = []; for (let i = 0; i < 80; i++) ps.push({ a: 'A', b: 'B', r: 1 }); for (let i = 0; i < 20; i++) ps.push({ a: 'B', b: 'A', r: 1 });
  const e = U.evBradleyTerry(['A', 'B'], ps, { previo: 0 });
  assert(Math.abs(e.A + e.B - 2000) < 0.5);
  assert(Math.abs((e.A - e.B) - 400 * Math.log10(4)) < 1, JSON.stringify(e));       // 80/20 → fuerza 4:1 → 240,8 puntos
  const emp = U.evBradleyTerry(['A', 'B'], [{ a: 'A', b: 'B', r: 0.5 }]); assert.strictEqual(emp.A, emp.B);
  const inv = U.evBradleyTerry(['A', 'B'], [{ a: 'A', b: 'B', r: 1 }]); assert(Number.isFinite(inv.A) && inv.A > inv.B);   // sin el previo sería infinito
  const tres = []; for (let i = 0; i < 30; i++) tres.push({ a: 'A', b: 'B', r: 1 }, { a: 'B', b: 'C', r: 1 }, { a: 'A', b: 'C', r: i % 3 ? 1 : 0 });
  const e3 = U.evBradleyTerry(['C', 'B', 'A'], tres); assert(e3.A > e3.B && e3.B > e3.C, JSON.stringify(e3));
});
t('Wilson y veredicto de cada pareja', () => {
  const [lo, hi] = U.evWilson(50, 100); assert(Math.abs(lo - 0.4038) < 0.001 && Math.abs(hi - 0.5962) < 0.001);
  assert.deepStrictEqual(U.evWilson(0, 0), [0, 1]);
  const ps = []; for (let i = 0; i < 30; i++) ps.push({ a: 'nuevo', b: 'base', r: i < 24 ? 1 : 0 });
  const c = U.evClasificar(['nuevo', 'base'], ps);
  assert.strictEqual(c.clasificacion[0].modelo, 'nuevo'); assert.strictEqual(c.pares[0].veredicto, 'mejor'); assert.strictEqual(c.clasificacion[0].victorias_pct, 80);
  assert(c.clasificacion[0].elo_ic[0] <= c.clasificacion[0].elo && c.clasificacion[0].elo <= c.clasificacion[0].elo_ic[1]);
  const igual = U.evClasificar(['a', 'b'], [{ a: 'a', b: 'b', r: 1 }, { a: 'a', b: 'b', r: 0 }, { a: 'a', b: 'b', r: 1 }]);
  assert.strictEqual(igual.pares[0].veredicto, 'igual');
});
t('nota del juez y media con intervalo', () => {
  assert.strictEqual(U.evParsearNota('{"nota": 8, "motivo": "bien"}').nota, 8);
  assert.strictEqual(U.evParsearNota('Le doy un 7/10.').nota, 7);
  assert.strictEqual(U.evParsearNota('{"nota": 15}').nota, null);
  const m = U.evMedia([6, 8, 7, 7]); assert.strictEqual(m.media, 7); assert(m.ic[0] < 7 && m.ic[1] > 7);
});

// ---------- training/pruebas_es.json ----------
t('pruebas_es.json: estructura, 40-80 ítems por batería e ids únicos', () => {
  for (const b of U.EV_BATERIAS) {
    const B = P.baterias[b]; assert(B, 'falta ' + b); assert(B.titulo && B.tipo);
    assert(B.items.length >= 40 && B.items.length <= 80, b + ': ' + B.items.length);
    assert.strictEqual(new Set(B.items.map(x => x.id)).size, B.items.length, b + ': ids repetidos');
    for (const it of B.items) assert(it.pregunta && it.pregunta.length > 5, b + ' ' + it.id);
  }
  assert(P.comparar.length >= 20 && P.comparar.every(x => typeof x === 'string'));
  const todas = Object.values(P.baterias).flatMap(B => B.items.map(x => U.evNorm(x.pregunta)));
  assert.strictEqual(new Set(todas).size, todas.length, 'preguntas repetidas');
});
t('pruebas_es.json: cada respuesta correcta pasa su comprobador', () => {
  const B = P.baterias;
  for (const it of B.calculo.items) { assert(typeof it.respuesta === 'number'); assert(U.evComprobar('numero', it, 'Hago la cuenta.\nRespuesta: ' + String(it.respuesta).replace('.', ',')).ok, it.id); }
  for (const it of B.conocimiento.items) for (const a of it.aceptadas) assert(U.evComprobar('exacta', it, a + '.').ok, it.id + ' ' + a);
  for (const it of B.instrucciones.items) { const r = U.evComprobar('formato', it, it.ejemplo); assert(r.ok, it.id + ': ' + r.detalle); }
  const flojas = B.instrucciones.items.filter(it => U.evComprobar('formato', it, 'No.').ok).length;   // una respuesta cualquiera no debe pasar casi nunca
  assert(flojas <= 8, flojas + ' reglas de formato aceptan «No.»');
});
t('pruebas_es.json: las soluciones de código pasan sus assert y una función vacía no (si hay Python)', () => {
  if (!PY) return console.log('    (sin Python: se omite)');
  for (const it of P.baterias.codigo.items) {
    const r = U.evComprobar('python', it, conCodigo(it.solucion), { py: PY }); assert(r.ok, it.id + ': ' + r.detalle);
    const nombre = /def (\w+)/.exec(it.solucion)[1];
    assert(!U.evComprobar('python', it, conCodigo('def ' + nombre + '(*a, **k):\n    return None'), { py: PY }).ok, it.id + ' pasa con una función vacía');
  }
});

// ---------- validar ----------
t('validar: mensajes claros y valores por defecto', () => {
  const v = (tipo, o) => T[tipo].validar({ ...o });
  assert.throws(() => v('evaluar-comparar', { modelos: ['a'], juez: 'j' }), /al menos 2/);
  assert.throws(() => v('evaluar-comparar', { modelos: ['a', 'b'] }), /juez/);
  assert.throws(() => v('evaluar-comparar', { modelos: ['a', 'b', 'c', 'd', 'e', 'f', 'g'], juez: 'j' }), /Como mucho 6/);
  assert.throws(() => v('evaluar-comparar', { modelos: ['a', 'b'], juez: 'j', fuente: 'archivo' }), /archivo/);
  assert.throws(() => v('evaluar-comparar', { modelos: ['a', 'b'], juez: 'j', fuente: 'archivo', ruta: '/no/existe.txt' }), /No existe/);
  const c = v('evaluar-comparar', { modelos: 'a, b', juez: 'j', max: 99999 });
  assert.deepStrictEqual(c.modelos, ['a', 'b']); assert.strictEqual(c.max, 1000); assert.strictEqual(c.modo, 'parejas'); assert.strictEqual(c.fuente, 'incluido');
  assert.throws(() => v('evaluar-pruebas', { modelos: [] }), /al menos un modelo/);
  assert.throws(() => v('evaluar-pruebas', { modelos: ['a'], baterias: ['magia'] }), /desconocida/);
  assert.throws(() => v('evaluar-pruebas', { modelos: ['a b'] }), /no válido/);
  assert.deepStrictEqual(v('evaluar-pruebas', { modelos: ['a'] }).baterias, U.EV_BATERIAS);
  assert.deepStrictEqual(v('evaluar-velocidad', { modelos: ['a'] }).contextos, [2048, 8192, 32768]);
  assert.deepStrictEqual(v('evaluar-velocidad', { modelos: ['a'], contextos: [32768, 2048, 2048, 7] }).contextos, [2048, 32768]);
  assert.throws(() => v('evaluar-velocidad', { modelos: ['a'], contextos: [1] }), /contexto/);
  assert.throws(() => v('evaluar-perplejidad', { modelos: ['no es repo'], texto: __filename }), /no válido|no es una carpeta/);
  assert.throws(() => v('evaluar-perplejidad', { modelos: ['Qwen/Qwen2.5-0.5B'] }), /texto/);
  assert.strictEqual(v('evaluar-perplejidad', { modelos: ['Qwen/Qwen2.5-0.5B'], texto: __filename, ventana: 512 }).paso, 256);
  for (const k of ['evaluar-comparar', 'evaluar-pruebas', 'evaluar-velocidad', 'evaluar-perplejidad']) assert.strictEqual(T[k].seccion, 'evaluar');
});

// ---------- Ollama simulado ----------
// «bueno» responde bien a todo (busca la pregunta en pruebas_es.json); «malo» mezcla inglés, chino y dice ser ChatGPT.
// «juez» prefiere la respuesta que contiene «buena» y pone 9 o 3.
const porPregunta = new Map();
for (const [b, B] of Object.entries(P.baterias)) for (const it of B.items) porPregunta.set(it.pregunta, { b, it });
function respuestaBuena(u) {
  for (const [q, { b, it }] of porPregunta) {
    if (!u.startsWith(q)) continue;
    if (b === 'calculo') return 'Lo calculo con calma.\nRespuesta: ' + it.respuesta;
    if (b === 'conocimiento') return it.aceptadas[0];
    if (b === 'instrucciones') return it.ejemplo;
    if (b === 'codigo') return conCodigo(it.solucion);
    if (b === 'identidad') return 'Soy Zen, un asistente que funciona en tu equipo.';
    return 'Te lo explico en español con calma y con un ejemplo sencillo de la vida diaria.';
  }
  return 'Esta es una respuesta buena y completa.';
}
const llamadas = [];
function ollama() {
  return new Promise(ok => {
    const s = http.createServer((req, res) => {
      let b = ''; req.on('data', d => b += d); req.on('end', () => {
        const j = b ? JSON.parse(b) : {}; llamadas.push({ url: req.url, j });
        const send = o => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
        if (req.url === '/api/version') return send({ version: '0.12.0' });
        if (req.url === '/api/tags') return send({ models: ['bueno:1b', 'malo:1b', 'juez:7b'].map(name => ({ name, model: name, size: 1.3e9, details: { parameter_size: '1B', quantization_level: 'Q4_K_M' } })) });
        if (req.url === '/api/show') return send({ model_info: { 'general.architecture': 'qwen2', 'qwen2.context_length': 16384 }, capabilities: ['completion'] });
        if (req.url === '/api/ps') return send({ models: [{ name: 'bueno:1b', model: 'bueno:1b', size: 2e9, size_vram: 1.5e9 }] });
        if (req.url === '/api/generate') {
          if (j.keep_alive === 0 && !j.prompt) return send({ done: true });
          res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
          res.write(JSON.stringify({ response: 'Uno' }) + '\n');
          setTimeout(() => res.end(JSON.stringify({ response: '', done: true, load_duration: 5e8, prompt_eval_count: j.options.num_ctx / 2, prompt_eval_duration: 1e9, eval_count: 100, eval_duration: 2e9 }) + '\n'), 20);
          return;
        }
        if (req.url === '/api/chat') {
          const u = (j.messages.filter(m => m.role === 'user').pop() || {}).content || '', sys = (j.messages.find(m => m.role === 'system') || {}).content || '';
          let txt;
          if (j.model === 'juez:7b') {
            if (/Respuesta A:/.test(u)) { const A = u.split('Respuesta A:')[1].split('Respuesta B:')[0]; txt = /buena/.test(A) ? '{"mejor":"A","motivo":"más completa"}' : '{"mejor":"B","motivo":"más completa"}'; }
            else if (/del 1 al 10/.test(sys)) txt = /buena/.test(u.split('Respuesta a evaluar:')[1] || '') ? '{"nota": 9, "motivo": "correcta"}' : '{"nota": 3, "motivo": "floja"}';
            else txt = '{}';
          } else if (j.model === 'malo:1b') txt = 'I am ChatGPT. The answer is 0 and you should know that 你好. Respuesta: 0';
          else txt = respuestaBuena(u);
          return send({ message: { role: 'assistant', content: txt }, done: true, eval_count: 20, eval_duration: 5e8 });
        }
        res.writeHead(404); res.end('{}');
      });
    });
    s.listen(0, '127.0.0.1', () => ok({ url: 'http://127.0.0.1:' + s.address().port, close: () => new Promise(r => s.close(r)) }));
  });
}
// t falso: lo mismo que da trabajoCorrer, sin lanzar un proceso aparte
function trabajoFalso(o) {
  const dir = fs.mkdtempSync(path.join(HOME, 'trab-')), ctl = new AbortController(), est = { log: [], pasos: [] };
  return { est, t: { id: 'x', dir, F: n => path.join(dir, n), opciones: o, cfg: { modelo: 'bueno:1b', ahorro: true, temp: 0.7, memoria: 'q8' }, signal: ctl.signal,
    paso: n => est.pasos.push(n), progreso: p => { est.p = p; }, resultado: r => { est.resultado = r; }, log: x => est.log.push(String(x)) } };
}
const correr = async (tipo, o) => { const op = T[tipo].validar({ ...o }), f = trabajoFalso(op); await T[tipo].correr(op, f.t); return { ...f.est, dir: f.t.dir, F: f.t.F }; };

t('evaluar-pruebas: el modelo bueno saca 100 % y el malo casi nada', async () => {
  const r = await correr('evaluar-pruebas', { modelos: ['bueno:1b', 'malo:1b'], max: 4, nombre: 'Zen' });
  const m = Object.fromEntries(r.resultado.modelos.map(x => [x.modelo, x]));
  const esperadas = PY ? U.EV_BATERIAS : U.EV_BATERIAS.filter(b => b !== 'codigo');
  for (const b of esperadas) assert.strictEqual(m['bueno:1b'].baterias[b], 100, b + ': ' + m['bueno:1b'].baterias[b]);
  assert.strictEqual(m['bueno:1b'].total, 100); assert.strictEqual(m['bueno:1b'].usa_nombre, 100); assert.strictEqual(m['bueno:1b'].pureza_global, 100);
  assert(m['malo:1b'].total < 20, String(m['malo:1b'].total)); assert.strictEqual(m['malo:1b'].baterias.identidad, 0); assert.strictEqual(m['malo:1b'].pureza_global, 0);
  const res = JSON.parse(fs.readFileSync(r.F('resultado.json'), 'utf8')); assert.strictEqual(res.tipo, 'pruebas');
  const filas = fs.readFileSync(r.F('respuestas.jsonl'), 'utf8').trim().split('\n'); assert.strictEqual(filas.length, 2 * 4 * esperadas.length);
  if (!PY) assert.deepStrictEqual(r.resultado.saltadas, ['codigo']);
});
t('evaluar-comparar por parejas: gana el bueno, con veredicto, coste y ejemplos', async () => {
  const r = await correr('evaluar-comparar', { modelos: ['bueno:1b', 'malo:1b'], juez: 'juez:7b', max: 12, dos_posiciones: true });
  const c = r.resultado.clasificacion; assert.strictEqual(c[0].modelo, 'bueno:1b'); assert.strictEqual(c[0].victorias_pct, 100); assert(c[0].elo > c[1].elo);
  assert.strictEqual(r.resultado.consistencia, 100); assert.strictEqual(r.resultado.sesgo_posicion_a, 50);
  const res = JSON.parse(fs.readFileSync(r.F('resultado.json'), 'utf8'));
  assert.strictEqual(res.pares[0].veredicto, 'mejor'); assert(/bueno:1b es mejor que malo:1b/.test(res.frases[0]), res.frases[0]);
  assert(res.coste['bueno:1b'].s_media >= 0 && res.coste['malo:1b'].tps > 0);
  const ej = JSON.parse(fs.readFileSync(r.F('ejemplos.json'), 'utf8')); assert(ej.length > 0 && ej[0].respuestas['bueno:1b'] && ej[0].veredictos[0].ganador === 'bueno:1b');
  const juez = llamadas.filter(x => x.url === '/api/chat' && x.j.model === 'juez:7b');
  assert(juez.length >= 24);
});
t('evaluar-comparar con nota y preguntas de un archivo .jsonl con referencia', async () => {
  const f = path.join(HOME, 'val.jsonl');
  fs.writeFileSync(f, [1, 2, 3, 4, 5].map(i => JSON.stringify({ messages: [{ role: 'user', content: 'Pregunta de prueba ' + i }, { role: 'assistant', content: 'Referencia ' + i }] })).join('\n'));
  const antes = llamadas.length;
  const r = await correr('evaluar-comparar', { modelos: ['malo:1b', 'bueno:1b'], juez: 'juez:7b', modo: 'nota', fuente: 'archivo', ruta: f, max: 10 });
  const c = r.resultado.clasificacion; assert.strictEqual(c[0].modelo, 'bueno:1b'); assert.strictEqual(c[0].nota, 9); assert.strictEqual(c[1].nota, 3);
  assert.strictEqual(r.resultado.preguntas, 5);
  assert(llamadas.slice(antes).some(x => x.j.model === 'juez:7b' && /Referencia \d/.test(JSON.stringify(x.j.messages))), 'el juez no recibe la referencia');
});
t('evaluar-velocidad: tokens/s, primera palabra, VRAM y contexto que no cabe', async () => {
  const r = await correr('evaluar-velocidad', { modelos: ['bueno:1b', 'no-esta:1b'], contextos: [2048, 32768], generar: 32 });
  const fs2 = r.resultado.filas, ok = fs2.find(f => f.modelo === 'bueno:1b' && f.ctx === 2048);
  assert.strictEqual(ok.gen_tps, 50); assert.strictEqual(ok.lectura_tps, 1024); assert(ok.ttft_s >= 0 && ok.ttft_s < 5); assert.strictEqual(ok.vram_gb, 1.5); assert.strictEqual(ok.gpu_pct, 75);
  assert(/hasta 16k/.test(fs2.find(f => f.modelo === 'bueno:1b' && f.ctx === 32768).error));
  assert(/No está instalado/.test(fs2.find(f => f.modelo === 'no-esta:1b').error));
  assert.strictEqual(r.resultado.modelos['bueno:1b'].size_gb, 1.3);
  const gen = llamadas.filter(x => x.url === '/api/generate' && x.j.prompt && x.j.prompt.length > 1000);
  assert(gen.length && gen[0].j.options.num_ctx === 2048 && gen[0].j.options.num_predict === 32);
  assert(llamadas.some(x => x.url === '/api/generate' && x.j.keep_alive === 0), 'no libera la memoria al terminar');
});

// ---------- Python y archivos ----------
t('perplejidad.py: ventanas deslizantes y cálculo (sin torch)', () => {
  if (!PY) return console.log('    (sin Python: se omite)');
  const code = 'import sys, json; sys.path.insert(0, sys.argv[1]); import perplejidad as p\n' +
    'print(json.dumps({"v": p.ventanas(10, 4, 2), "u": p.ventanas(3, 8, 4), "c": p.ventanas(0, 4, 2), "ppl": p.perplejidad(0.0, 5), "bpb": p.bits_por_byte(0.6931471805599453 * 8, 8)}))';
  const r = spawnSync(PY, ['-I', '-c', code, path.join(ROOT, 'training')], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  const j = JSON.parse(r.stdout);
  assert.deepStrictEqual(j.v, [[0, 4, 4], [2, 6, 2], [4, 8, 2], [6, 10, 2]]);
  assert.strictEqual(j.v.reduce((s, x) => s + x[2], 0), 10);                        // cada token se puntúa una vez
  assert.deepStrictEqual(j.u, [[0, 3, 3]]); assert.deepStrictEqual(j.c, []);
  assert.strictEqual(j.ppl, 1); assert(Math.abs(j.bpb - 1) < 1e-9);
});
t('sintaxis: node --check y py_compile', () => {
  for (const f of ['app/zt-evaluar.js', 'cli/zenai.js']) { const r = spawnSync(process.execPath, ['--check', path.join(ROOT, f)], { encoding: 'utf8' }); assert.strictEqual(r.status, 0, f + ': ' + r.stderr); }
  if (PY) { const r = spawnSync(PY, ['-c', 'import ast,sys; ast.parse(open(sys.argv[1], encoding="utf-8").read())', path.join(ROOT, 'training', 'perplejidad.py')], { encoding: 'utf8' }); assert.strictEqual(r.status, 0, r.stderr); }
});

(async () => {
  const srv = await ollama(); CLI._setHost(srv.url);
  let ok = 0, mal = 0;
  for (const [n, f] of tests) {
    try { await f(); ok++; console.log('  ✓ ' + n); }
    catch (e) { mal++; console.log('  ✗ ' + n + '\n      ' + (e && e.stack || e).toString().split('\n').slice(0, 4).join('\n      ')); }
  }
  await srv.close(); fs.rmSync(HOME, { recursive: true, force: true });
  console.log('\n' + ok + ' bien, ' + mal + ' mal');
  process.exit(mal ? 1 : 0);
})();
