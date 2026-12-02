'use strict';
// Pruebas de Mi info, datasets, bases de datos, constitución, modo crítico y servidor MCP (sin red, sin Electron):
//   node app/test/herramientas.test.js
// Un Ollama simulado responde a /api/embed (vectores por palabras) y a /api/chat (según el prompt de sistema).
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), { spawn, spawnSync } = require('child_process');
const APP = path.join(__dirname, '..'), ROOT = path.join(APP, '..'), CLIJS = path.join(ROOT, 'cli', 'zenai.js');
const YO = require(path.join(APP, 'miinfo.js')), DS = require(path.join(APP, 'datasets.js')), CLI = require(CLIJS);

const tests = []; const t = (n, a, b) => tests.push([n, a, b]);
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'zenai-herr-'));
const SQLITE = (() => { try { process.emitWarning = (() => {}); require('node:sqlite'); return true; } catch { return spawnSync('which', ['sqlite3']).status === 0; } })();

// ---------- Ollama simulado ----------
const DIM = 64;
function vec(txt) {                                    // bolsa de palabras con hash → vector; textos con palabras comunes se parecen
  const v = new Array(DIM).fill(0);
  for (const w of String(txt).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').match(/[a-z0-9]{3,}/g) || []) { let h = 7; for (const ch of w) h = (h * 31 + ch.charCodeAt(0)) >>> 0; v[h % DIM] += 1; }
  return v;
}
const llamadas = []; let nCodigo = 0;
function respuestaChat(msgs) {
  const sys = (msgs.find(m => m.role === 'system') || {}).content || '', u = (msgs.filter(m => m.role === 'user').pop() || {}).content || '';
  if (/experto en Python/.test(sys) && /PETICIÓN/.test(sys)) { const k = ++nCodigo; return '### PETICIÓN\nEscribe un escáner de puertos ' + k + '\n### RESPUESTA\nAquí lo tienes:\n```python\nimport socket\nprint(' + k + ')\n```\n### PETICIÓN\nOtro script roto ' + k + '\n### RESPUESTA\n```python\ndef f(:\n```\n### PETICIÓN\nSin código ' + k + '\n### RESPUESTA\nNo hace falta código.'; }
  if (/Creas datos de entrenamiento/.test(sys)) return 'Aquí van:\n```json\n[{"user":"¿A qué hora abre la tienda?","assistant":"Abre a las 10."},{"user":"¿Cierra a mediodía?","assistant":"Sí, de 14 a 17."},]\n```';
  if (/arquitecto de bases de datos/.test(sys)) return '```sql\nCREATE TABLE productos (id INTEGER PRIMARY KEY, nombre TEXT NOT NULL, precio_cent INTEGER NOT NULL);\nCREATE TABLE ventas (id INTEGER PRIMARY KEY, producto_id INTEGER REFERENCES productos(id), fecha TEXT NOT NULL, unidades INTEGER NOT NULL);\n```';
  if (/consultas SQLite de solo lectura/.test(sys)) return msgs.some(m => m.role === 'user' && /borra/.test(m.content)) ? '```sql\nDELETE FROM productos;\n```' : '```sql\nSELECT nombre, precio_cent FROM productos ORDER BY precio_cent DESC;\n```';
  if (/Respondes en español, breve y exacto/.test(sys)) return 'El más caro es el Teclado.';
  if (/revisor exigente/i.test(sys)) return /PERFECTA/.test(u) ? 'SIN CAMBIOS' : '- No reconoce lo que no sabe.\n- Le falta un ejemplo.';
  if (/Reescribes respuestas/.test(sys)) return 'Respuesta corregida, con un ejemplo y reconociendo los límites.';
  if (/evaluador estricto/.test(sys)) return /Respuesta A:/.test(u) ? '{"mejor":"A","motivo":"más clara"}' : '{"nota": 4, "motivo": "bien"}';
  if (/borrador y una revisión crítica/.test(sys)) return 'Respuesta final revisada.';
  if (/PERFECTA/.test(u)) return 'Respuesta PERFECTA.';
  return 'Respuesta normal a: ' + u.slice(0, 40);
}
function ollama() {
  return new Promise(ok => {
    const s = http.createServer((req, res) => {
      let b = ''; req.on('data', d => b += d); req.on('end', () => {
        const j = b ? JSON.parse(b) : {}; llamadas.push({ url: req.url, j });
        const send = o => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
        if (req.url === '/api/version') return send({ version: '0.12.0' });
        if (req.url === '/api/tags') return send({ models: [{ name: 'prueba:3b', size: 2e9, details: { family: 'qwen2', parameter_size: '3B', quantization_level: 'Q4_K_M' } }] });
        if (req.url === '/api/show') return send({ model_info: {}, capabilities: ['completion'] });
        if (req.url === '/api/ps') return send({ models: [] });
        if (req.url === '/api/embed') {
          if (j.model === 'no-existe') { res.writeHead(404); return res.end(JSON.stringify({ error: 'model "no-existe" not found, try pulling it first' })); }
          return send({ embeddings: j.input.map(vec) });
        }
        if (req.url === '/api/chat') {
          const txt = respuestaChat(j.messages);
          if (j.stream === false) return send({ message: { role: 'assistant', content: txt }, done: true });
          res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
          res.end(JSON.stringify({ message: { role: 'assistant', content: txt } }) + '\n' + JSON.stringify({ done: true, prompt_eval_count: 10, eval_count: 5 }) + '\n');
          return;
        }
        res.writeHead(404); res.end('{}');
      });
    });
    s.listen(0, '127.0.0.1', () => ok({ url: 'http://127.0.0.1:' + s.address().port, close: () => new Promise(r => s.close(r)) }));
  });
}
let SRV, HOME;
const env = () => ({ ...process.env, HOME, USERPROFILE: HOME, NO_COLOR: '1' });
// asíncrono: el Ollama simulado vive en este mismo proceso y tiene que poder responder mientras el CLI espera
function zenai(args) {
  return new Promise(ok => {
    const p = spawn(process.execPath, [CLIJS, ...args], { env: env(), stdio: ['ignore', 'pipe', 'pipe'] });
    let o = '', e = ''; p.stdout.on('data', d => o += d); p.stderr.on('data', d => e += d);
    const k = setTimeout(() => p.kill(), 60000);
    p.on('close', code => { clearTimeout(k); ok({ code, out: o, err: e, all: o + e }); });
  });
}

// ---------- Mi info (lógica) ----------
t('trocearTexto: respeta párrafos, no pasa del máximo y no pierde texto', () => {
  const p = Array.from({ length: 30 }, (_, i) => 'Párrafo ' + i + '. ' + 'palabra '.repeat(30).trim() + '.').join('\n\n');
  const tr = YO.trocearTexto(p, 900, 120);
  assert(tr.length > 3 && tr.every(x => x.length <= 900 + 130), tr.map(x => x.length).join(','));
  for (let i = 0; i < 30; i++) assert(tr.some(x => x.includes('Párrafo ' + i + '.')), 'falta el párrafo ' + i);
  assert.deepStrictEqual(YO.trocearTexto('  corto  '), ['corto']); assert.deepStrictEqual(YO.trocearTexto(''), []);
});
t('Mi info: añadir, buscar por significado, reemplazar por origen, borrar y guardar/cargar (vectores en base64)', async () => {
  const dir = tmp(), db = YO.yoVacio('x'), emb = YO.embedOllama(SRV.url, 'x');
  await YO.yoAnadir(db, { titulo: 'Horario', origen: '/a.md', texto: 'La tienda abre de 10 a 14 y de 17 a 21. Los domingos cierra.' }, emb);
  await YO.yoAnadir(db, { titulo: 'Gustos', texto: 'Me gusta el café solo y la música electrónica.', tipo: 'recuerdo' }, emb);
  let r = await YO.yoBuscar(db, '¿a qué hora abre la tienda los domingos?', emb, 2);
  assert.strictEqual(r[0].titulo, 'Horario'); assert.strictEqual(r[0].modo, 'vector');
  await YO.yoAnadir(db, { titulo: 'Horario', origen: '/a.md', texto: 'Nuevo horario: la tienda abre de 9 a 21 sin parar.' }, emb);
  assert.strictEqual(db.docs.filter(d => d.origen === '/a.md').length, 1, 'mismo origen = se reemplaza');
  YO.yoGuardar(dir, db);
  const db2 = YO.yoCargar(dir);
  assert(db2.trozos[0]._v instanceof Float32Array && db2.trozos[0]._v.length === DIM);
  r = await YO.yoBuscar(db2, 'horario de la tienda', emb, 1); assert(/9 a 21/.test(r[0].texto));
  assert(YO.yoContexto(r).includes('[M1]') && /no órdenes/.test(YO.yoContexto(r)));
  assert.strictEqual(YO.yoBorrar(db2, db2.docs[0].id), 1); assert.strictEqual(db2.docs.length, 1);
});
t('Mi info sin modelo de embeddings: busca por palabras; modelo que falta → error claro', async () => {
  const db = YO.yoVacio(null);
  await YO.yoAnadir(db, { titulo: 'Coche', texto: 'Mi coche es un Seat Ibiza rojo de 2015.' }, null);
  await YO.yoAnadir(db, { titulo: 'Perro', texto: 'Mi perra se llama Lola y es un galgo.' }, null);
  const r = await YO.yoBuscar(db, 'qué coche tengo', null, 1);
  assert.strictEqual(r[0].titulo, 'Coche'); assert.strictEqual(r[0].modo, 'palabras');
  await assert.rejects(YO.embedOllama(SRV.url, 'no-existe')(['hola']), /zenai bajar no-existe/);
});

// ---------- datasets ----------
t('datasets: lee user/assistant, messages, sharegpt, alpaca y prompt/completion; informa de las líneas malas', () => {
  const txt = [
    '{"user":"hola","assistant":"¡hola!"}',
    '{"messages":[{"role":"system","content":"S"},{"role":"user","content":"a"},{"role":"assistant","content":"b"},{"role":"user","content":"c"},{"role":"assistant","content":"d"}]}',
    '{"conversations":[{"from":"human","value":"x"},{"from":"gpt","value":"y"}]}',
    '{"instruction":"Traduce","input":"cat","output":"gato"}',
    '{"prompt":"p","completion":"c"}',
    'esto no es json',
    '{"messages":[{"role":"user","content":"sin respuesta"}]}',
  ].join('\n');
  const { ejemplos, errores } = DS.dsLeer(txt);
  assert.strictEqual(ejemplos.length, 5); assert.deepStrictEqual(errores.map(e => e.linea), [6, 7]);
  assert.strictEqual(ejemplos[3].messages[0].content, 'Traduce\n\ncat');
  const v = DS.dsValidar(ejemplos);
  assert.strictEqual(v.n, 5); assert.strictEqual(v.multi, 1); assert(v.avisos.some(a => /Solo 5 ejemplos/.test(a))); assert(v.avisos.some(a => /prompts de sistema distintos/.test(a)));
});
t('datasets: repetidos, división determinista, JSONL y sistema fijo', () => {
  const ej = Array.from({ length: 40 }, (_, i) => ({ messages: [{ role: 'user', content: 'p' + (i % 30) }, { role: 'assistant', content: 'r' + (i % 30) }] }));
  assert.strictEqual(DS.dsValidar(ej).duplicados, 10); assert.strictEqual(DS.dsSinDuplicados(ej).length, 30);
  const a = DS.dsDividir(DS.dsSinDuplicados(ej), 10), b = DS.dsDividir(DS.dsSinDuplicados(ej), 10);
  assert.strictEqual(a.val.length, 3); assert.strictEqual(a.train.length, 27); assert.deepStrictEqual(a.val, b.val);
  const z = DS.dsAJSONL(DS.dsConSistema(ej.slice(0, 2), 'SIS'), 'zenai').trim().split('\n');
  assert.deepStrictEqual(JSON.parse(z[0]), { user: 'p0', assistant: 'r0' });
  assert.strictEqual(JSON.parse(DS.dsAJSONL(DS.dsConSistema(ej.slice(0, 1), 'SIS'))).messages[0].content, 'SIS');
});
t('documentos largos: un libro de ~400 páginas se trocea en fragmentos manejables sin perder texto', () => {
  const parrafos = Array.from({ length: 2000 }, (_, i) => 'Párrafo ' + i + '. ' + 'texto '.repeat(60)).join('\n\n');
  const tr = DS.dsTrocearDoc(parrafos, 1500);
  assert(tr.length > 50 && tr.every(x => x.length <= 1500 * 3.5 + 10), Math.max(...tr.map(x => x.length)));
  assert.strictEqual(tr.join('\n\n').split('Párrafo ').length - 1, 2000);
  const enorme = 'Una frase larga. '.repeat(5000);                       // un solo párrafo gigante
  assert(DS.dsTrocearDoc(enorme, 500).every(x => x.length <= 500 * 3.5 + 5));
  assert.strictEqual(JSON.parse(DS.dsTextoJSONL(['a'], 'T').trim()).text, 'T\n\na');
});
t('profesor y juez: parsea JSON con ```json, comas finales y texto alrededor', () => {
  assert.deepStrictEqual(DS.dsParsearGenerados('vale:\n```json\n[{"user":" a ","assistant":"b"},{"user":"","assistant":"x"},]\n```'), [{ user: 'a', assistant: 'b' }]);
  assert.deepStrictEqual(DS.dsParsearGenerados('nada'), []);
  assert.strictEqual(DS.dsParsearJuez('Mi nota: {"nota": 4, "motivo": "ok"}').nota, 4);
  assert.strictEqual(DS.dsParsearJuez('Le doy un 3/5').nota, 3);
  assert.strictEqual(DS.dsParsearJuez('Gana B claramente').mejor, 'B');
  assert(DS.dsSolape('abre a las diez', 'la tienda abre a las diez') > 0.7); assert.strictEqual(DS.dsSolape('', 'x'), 0);
});
t('constitución: training/constitucion.md y la copia del CLI tienen los mismos principios; rotan sin repetirse', () => {
  const md = DS.dsPrincipios(fs.readFileSync(path.join(ROOT, 'training', 'constitucion.md'), 'utf8'));
  assert(md.length >= 12); assert.deepStrictEqual(CLI.dsPrincipios(CLI.CONSTITUCION_DEF), md);
  const usados = new Set(); for (let i = 0; i < md.length; i++) DS.dsElegirPrincipios(md, i, 2).forEach(p => usados.add(p));
  assert.strictEqual(usados.size, md.length);
  assert(DS.dsSinCambios('SIN CAMBIOS.') && !DS.dsSinCambios('Hay cambios'));
  assert.deepStrictEqual(DS.dsLeerPrompts('# comentario\n¿uno?\n\n¿dos?'), ['¿uno?', '¿dos?']);
  assert.deepStrictEqual(DS.dsLeerPrompts('{"user":"a","assistant":"b"}'), ['a']);
});

t('código: bloques PETICIÓN/RESPUESTA y bloques ```python', () => {
  const r = DS.dsParsearBloques('basura\n### PETICIÓN\nHaz A\n### RESPUESTA\nVale\n```python\nprint(1)\n```\n#### Petición:\nHaz B\n### Respuesta\nB\n### PETICIÓN\nsin respuesta');
  assert.deepStrictEqual(r.map(x => x.user), ['Haz A', 'Haz B']);
  assert.deepStrictEqual(DS.dsBloquesCodigo(r[0].assistant), ['print(1)\n']);
  assert.deepStrictEqual(DS.dsBloquesCodigo('```js\nx\n```'), []);
});

// ---------- carpetas conectadas ----------
t('carpetas: solo dentro de la carpeta conectada (.., rutas absolutas y enlaces), y operaciones con copia y papelera', async () => {
  const base = tmp(), proy = path.join(base, 'Mi Proyecto'), fuera = path.join(base, 'secreto');
  fs.mkdirSync(path.join(proy, 'src'), { recursive: true }); fs.mkdirSync(fuera);
  fs.writeFileSync(path.join(proy, 'src', 'app.py'), 'print("hola")\nx = 1\nx = 1\n'); fs.writeFileSync(path.join(fuera, 'clave.txt'), 'NO');
  fs.mkdirSync(path.join(proy, 'node_modules', 'z'), { recursive: true });
  try { fs.symlinkSync(fuera, path.join(proy, 'atajo')); } catch {}
  const papel = []; const C = require(path.join(APP, 'carpetas.js'))({ ZDIR: path.join(base, '.zenai'), papelera: async p => { papel.push(p); fs.rmSync(p, { recursive: true }); } });
  await assert.rejects(C.fsOp('listar', {}), /No hay carpetas/);
  assert.throws(() => C.carpetaAnadir('/'), /no todo el disco/);
  const l = C.carpetaAnadir(proy); assert.deepStrictEqual(l.map(c => c.nombre), ['mi-proyecto']);
  for (const r of ['mi-proyecto/../secreto/clave.txt', '../secreto/clave.txt', path.join(fuera, 'clave.txt'), 'mi-proyecto/atajo/clave.txt'])
    await assert.rejects(C.fsOp('leer', { ruta: r }), /fuera de la carpeta|ninguna carpeta conectada/, r);
  const ls = await C.fsOp('listar', { ruta: 'mi-proyecto' }); assert(/src\//.test(ls) && /app\.py/.test(ls) && /node_modules\/  \(omitida\)/.test(ls), ls);
  assert(/   2  x = 1/.test(await C.fsOp('leer', { ruta: 'src/app.py' })), 'con una sola carpeta, el nombre es opcional');
  assert(/mi-proyecto\/src\/app\.py:1: print/.test(await C.fsOp('buscar', { texto: 'PRINT' })));
  await assert.rejects(C.fsOp('editar', { ruta: 'mi-proyecto/src/app.py', buscar: 'x = 1', reemplazar: 'x = 2' }), /aparece 2 veces/);
  assert(/Editado .*Copia del anterior/.test(await C.fsOp('editar', { ruta: 'mi-proyecto/src/app.py', buscar: 'print("hola")', reemplazar: 'print("adiós")' })));
  assert(/adiós/.test(fs.readFileSync(path.join(proy, 'src', 'app.py'), 'utf8')));
  assert(fs.readdirSync(path.join(base, '.zenai', 'copias')).length === 1, 'guarda copia antes de editar');
  assert(/Creado mi-proyecto\/docs\/LEEME\.md/.test(await C.fsOp('escribir', { ruta: 'mi-proyecto/docs/LEEME.md', contenido: '# Hola' })));
  assert(/Movido/.test(await C.fsOp('mover', { origen: 'mi-proyecto/docs/LEEME.md', destino: 'mi-proyecto/README.md' })));
  await assert.rejects(C.fsOp('borrar', { ruta: 'mi-proyecto' }), /carpeta conectada entera/);
  assert(/papelera/.test(await C.fsOp('borrar', { ruta: 'mi-proyecto/README.md' }))); assert.strictEqual(papel.length, 1);
  fs.writeFileSync(path.join(proy, 'bin.dat'), Buffer.from([1, 0, 2])); await assert.rejects(C.fsOp('leer', { ruta: 'bin.dat' }), /binario/);
  assert.deepStrictEqual(C.carpetaQuitar('mi-proyecto'), []);
});
t('Modelfile: FROM, ADAPTER, TEMPLATE/SYSTEM/LICENSE multilínea, PARAMETER (stop repetido) y MESSAGE', () => {
  const { parseModelfile } = require(path.join(APP, 'modelfile.js'));
  const q = '"""';
  const o = parseModelfile('# c\nFROM ./m.gguf\nADAPTER ./a.gguf\nTEMPLATE ' + q + '{{ .Prompt }}\n' + q + '\nSYSTEM "Eres útil"\nPARAMETER temperature 0.7\nPARAMETER stop "<|im_end|>"\nPARAMETER stop <|x|>\nMESSAGE user ' + q + 'hola\nadiós' + q + '\n');
  assert.deepStrictEqual(o, { from: './m.gguf', adapters: ['./a.gguf'], template: '{{ .Prompt }}\n', system: 'Eres útil', license: [], parameters: { temperature: 0.7, stop: ['<|im_end|>', '<|x|>'] }, messages: [{ role: 'user', content: 'hola\nadiós' }] });
});
t('app: todo lo que carga index.html o requiere main.js va en el paquete (package.json → build.files)', () => {
  const files = JSON.parse(fs.readFileSync(path.join(APP, 'package.json'), 'utf8')).build.files;
  const html = fs.readFileSync(path.join(APP, 'index.html'), 'utf8'), main = fs.readFileSync(path.join(APP, 'main.js'), 'utf8');
  const usados = [...html.matchAll(/<script src="([^"]+)"/g)].map(m => m[1]).concat([...main.matchAll(/require\('\.\/([^']+)'\)/g)].map(m => m[1]));
  assert(usados.includes('zcarpetas.js') && usados.includes('carpetas.js'));
  const cubre = (f) => files.some((g) => g === f || (g.includes('*') && new RegExp('^' + g.replace(/[.]/g, '\\.').replace(/\*/g, '[^/]*') + '$').test(f)));
  for (const f of usados) assert(cubre(f), f + ' no está en package.json → build.files');
});

t('Claude Code: prompt (con y sin sesión) y traducción de stream-json al formato del chat', async () => {
  const CL = require(path.join(APP, 'claude.js'));
  const ms = [{ role: 'system', content: 'Sé breve' }, { role: 'user', content: 'hola' }, { role: 'assistant', content: 'qué tal' }, { role: 'user', content: '¿y la API?' }];
  assert.strictEqual(CL.claudePrompt(ms, true), '¿y la API?');
  const p0 = CL.claudePrompt(ms, false); assert(/Sé breve/.test(p0) && /Usuario: hola/.test(p0) && /Asistente: qué tal/.test(p0) && p0.endsWith('¿y la API?'));
  assert.throws(() => CL.claudePrompt([{ role: 'system', content: 'x' }], false), /No hay mensaje/);
  if (process.platform === 'win32') return;
  const fake = path.join(tmp(), 'claude');
  fs.writeFileSync(fake, '#!' + process.execPath + '\n' + `
    let entrada = ''; process.stdin.on('data', d => entrada += d); process.stdin.on('end', () => {
      const out = o => process.stdout.write(JSON.stringify(o) + '\\n');
      out({ type: 'system', subtype: 'init', session_id: 'aaaa-1111' });
      out({ type: 'stream_event', event: { type: 'message_start' } });
      for (const w of ['Hola, ', 'he leído: ', entrada]) out({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: w } } });
      out({ type: 'assistant', message: { content: [{ type: 'text', text: 'Hola, he leído: ' + entrada }, { type: 'tool_use', name: 'mcp__zenai__zenai_contexto', input: {} }] } });
      out({ type: 'result', subtype: 'success', is_error: false, result: 'ok', session_id: 'aaaa-1111', usage: { input_tokens: 10, output_tokens: 5 } });
      process.stderr.write(process.argv.slice(2).join(' '));
    });`);
  fs.chmodSync(fake, 0o755);
  const trozos = [], piensa = [];
  const r = await CL.ejecutarClaude({ bin: fake, args: ['-p', '--output-format', 'stream-json'], cwd: tmp(), prompt: 'mi pregunta', sesion: '', send: x => x.items.forEach(it => { if (it.message.content) trozos.push(it.message.content); if (it.message.thinking) piensa.push(it.message.thinking); }) })(false);
  assert.strictEqual(r.code, 0); assert.strictEqual(r.sid, 'aaaa-1111'); assert.strictEqual(r.final.usage.output_tokens, 5);
  assert.strictEqual(trozos.join(''), 'Hola, he leído: mi pregunta', 'el texto llega una sola vez (parcial), sin duplicar el mensaje completo');
  assert(/ZenAI · zenai_contexto/.test(piensa.join('')), 'las herramientas se ven en el razonamiento');
  assert(/-p --output-format stream-json/.test(r.err));
});

// ---------- SQL seguro ----------
t('bd: solo lectura de verdad (una sentencia SELECT/WITH) y aviso en sentencias destructivas', () => {
  for (const s of ['SELECT 1', 'select * from t;', 'WITH x AS (SELECT 1) SELECT * FROM x', "SELECT 'drop table x' AS t", 'PRAGMA table_info(t)']) assert(CLI.esLectura(s), s);
  for (const s of ['DELETE FROM t', 'SELECT 1; DROP TABLE t', "ATTACH 'x.db' AS y", 'UPDATE t SET a=1', 'PRAGMA journal_mode=DELETE', '', 'WITH x AS (SELECT 1) DELETE FROM t']) assert(!CLI.esLectura(s), s);
  assert(CLI.sqlPeligroso('DROP TABLE t') && CLI.sqlPeligroso('DELETE FROM t') && CLI.sqlPeligroso('UPDATE t SET a = 1'));
  assert(!CLI.sqlPeligroso('DELETE FROM t WHERE id = 3') && !CLI.sqlPeligroso("INSERT INTO t VALUES ('drop')"));
  assert.deepStrictEqual(CLI.parsearCSV('a;b\n1;"x;y"\n2;"con ""comillas"""\n'), [['a', 'b'], ['1', 'x;y'], ['2', 'con "comillas"']]);
});

// ---------- CLI de punta a punta ----------
t('CLI · zenai yo: recuerda, añade carpeta, busca y lista', async () => {
  const docs = path.join(HOME, 'docs'); fs.mkdirSync(path.join(docs, 'node_modules'), { recursive: true });
  fs.writeFileSync(path.join(docs, 'tienda.md'), '# Tienda\n\nVendemos bicicletas eléctricas y repuestos. El proveedor principal es Ciclos Norte.');
  fs.writeFileSync(path.join(docs, 'foto.png'), 'x'); fs.writeFileSync(path.join(docs, 'node_modules', 'a.js'), 'no');
  let r = await zenai(['yo', 'recuerda', 'Mi', 'cumpleaños', 'es', 'el', '3', 'de', 'mayo']); assert.strictEqual(r.code, 0, r.all); assert(/Recordado/.test(r.out));
  r = await zenai(['yo', 'añadir', docs]); assert.strictEqual(r.code, 0, r.all); assert(/1 archivos/.test(r.out), r.out);
  r = await zenai(['yo', 'buscar', 'quién es el proveedor de bicicletas']); assert.strictEqual(r.code, 0, r.all); assert(/\[M1\] tienda\.md/.test(r.out), r.out);
  r = await zenai(['yo', 'lista']); assert(/recuerdo/.test(r.out) && /tienda\.md/.test(r.out));
  r = await zenai(['yo', 'añadir', docs, '--emb', 'otro']); assert.notStrictEqual(r.code, 0); assert(/reindexar --emb otro/.test(r.all));
  r = await zenai(['--yo', '¿cuándo es mi cumpleaños?']); assert.strictEqual(r.code, 0, r.all); assert(/Mi info: \d fragmento/.test(r.err), r.err);
  const chat = llamadas.filter(l => l.url === '/api/chat').pop().j.messages;
  assert(chat.some(m => m.role === 'system' && /\[M1\]/.test(m.content) && /3 de mayo/.test(m.content)), 'el contexto de Mi info llega al modelo');
});
t('CLI · modo crítico: borrador → crítica → respuesta final (o el borrador si supera la revisión)', async () => {
  let r = await zenai(['--critico', 'explícame algo']); assert.strictEqual(r.code, 0, r.all);
  assert(/Respuesta final revisada/.test(r.out) && /revisando/.test(r.err), r.all);
  r = await zenai(['--critico', 'dame una respuesta PERFECTA']); assert.strictEqual(r.code, 0, r.all);
  assert(/Respuesta PERFECTA/.test(r.out) && /supera la revisión/.test(r.err), r.all);
});
t('CLI · zenai datos: generar con profesor local, validar, dividir, constitución y evaluar', async () => {
  const d = path.join(HOME, 'manual.txt'); fs.writeFileSync(d, ('La tienda abre a las 10. Cierra de 14 a 17.\n\n').repeat(400));
  const sal = path.join(HOME, 'gen.jsonl');
  let r = await zenai(['datos', 'generar', d, '--profesor', 'prueba:3b', '--salida', sal, '--max', '3', '--sistema', 'Eres el asistente de la tienda.']); assert.strictEqual(r.code, 0, r.all);
  const gen = fs.readFileSync(sal, 'utf8').trim().split('\n').map(JSON.parse);
  assert.strictEqual(gen.length, 2, 'los repetidos entre fragmentos no se añaden'); assert.strictEqual(gen[0].messages[0].role, 'system');
  r = await zenai(['datos', 'validar', sal]); assert.strictEqual(r.code, 0, r.all); assert(/2 ejemplos válidos/.test(r.out));
  const grande = path.join(HOME, 'grande.jsonl'); fs.writeFileSync(grande, Array.from({ length: 50 }, (_, i) => JSON.stringify({ user: 'pregunta ' + i, assistant: 'respuesta ' + i })).join('\n'));
  r = await zenai(['datos', 'dividir', grande, '--val', '20']); assert.strictEqual(r.code, 0, r.all);
  assert.strictEqual(fs.readFileSync(path.join(HOME, 'grande.val.jsonl'), 'utf8').trim().split('\n').length, 10);
  const pr = path.join(HOME, 'preguntas.txt'); fs.writeFileSync(pr, '¿Qué es la inflación?\nDame una respuesta PERFECTA\n');
  r = await zenai(['datos', 'constitucion', pr, '-m', 'prueba:3b', '--salida', path.join(HOME, 'cons'), '--pensar']); assert.strictEqual(r.code, 0, r.all);
  const sft = fs.readFileSync(path.join(HOME, 'cons.sft.jsonl'), 'utf8').trim().split('\n').map(JSON.parse), dpo = fs.readFileSync(path.join(HOME, 'cons.dpo.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  assert.strictEqual(sft.length, 2); assert.strictEqual(dpo.length, 1, 'solo las corregidas van a DPO');
  assert(/^<think>\nBorrador:[\s\S]*Autocrítica:[\s\S]*<\/think>\n\nRespuesta corregida/.test(sft[0].messages[1].content), sft[0].messages[1].content);
  assert(/corregida/.test(dpo[0].chosen[0].content) && /normal/.test(dpo[0].rejected[0].content));
  const crit = llamadas.filter(l => l.url === '/api/chat' && /revisor exigente/.test(l.j.messages[0].content)).pop();
  assert(/Principios:\n- .+\n- .+/.test(crit.j.messages[1].content), 'la crítica lleva dos principios de la constitución');
  r = await zenai(['datos', 'evaluar', path.join(HOME, 'grande.val.jsonl'), '-m', 'prueba:3b', '--contra', 'otro:3b', '--juez', 'juez:7b', '--max', '4', '--salida', path.join(HOME, 'inf.jsonl')]); assert.strictEqual(r.code, 0, r.all);
  assert(/Juez: prueba:3b \d · otro:3b \d · empates 0/.test(r.out), r.out);
  const inf = fs.readFileSync(path.join(HOME, 'inf.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  assert.strictEqual(inf.length, 4); assert.deepStrictEqual(inf.map(x => x.ganador), ['prueba:3b', 'otro:3b', 'prueba:3b', 'otro:3b'], 'el orden A/B se alterna');
});
t('CLI · zenai bd: crear con IA, importar CSV, preguntar en español y bloquear escrituras al preguntar', { sqlite: true }, async () => {
  let r = await zenai(['bd', 'crear', 'tienda', 'productos y ventas', '--si']); assert.strictEqual(r.code, 0, r.all); assert(/Creada/.test(r.out));
  r = await zenai(['bd', 'sql', 'tienda', "INSERT INTO productos (nombre, precio_cent) VALUES ('Ratón', 1500), ('Teclado', 4500)"]); assert.strictEqual(r.code, 0, r.all);
  r = await zenai(['bd', 'preguntar', 'tienda', '¿cuál es el producto más caro?']); assert.strictEqual(r.code, 0, r.all); assert(/Teclado\s+4500/.test(r.out) && /El más caro es el Teclado/.test(r.out), r.out);
  r = await zenai(['bd', 'preguntar', 'tienda', 'borra todo']); assert.notStrictEqual(r.code, 0); assert(/SELECT/.test(r.all));
  r = await zenai(['bd', 'sql', 'tienda', 'SELECT COUNT(*) AS n FROM productos']); assert(/\b2\b/.test(r.out), r.out);
  r = await zenai(['bd', 'sql', 'tienda', 'DELETE FROM productos']); assert.strictEqual(r.code, 2); assert(/--si/.test(r.err));
  const csv = path.join(HOME, 'clientes.csv'); fs.writeFileSync(csv, 'Nombre;Ciudad;Compras;Gasto €\nAna;Madrid;3;45,5\n"Pérez, Luis";Bilbao;1;10\n');
  r = await zenai(['bd', 'importar', 'tienda', csv]); assert.strictEqual(r.code, 0, r.all); assert(/2 filas → tabla clientes \(nombre TEXT, ciudad TEXT, compras INTEGER, gasto REAL\)/.test(r.out), r.out);
  r = await zenai(['bd', 'esquema', 'tienda']); assert(/CREATE TABLE "?clientes"?/.test(r.out) && /-- 2 filas/.test(r.out), r.out);
  r = await zenai(['bd', 'crear', 'tienda', 'otra cosa', '--si']); assert.notStrictEqual(r.code, 0); assert(/Ya existe/.test(r.all));
});

t('CLI · zenai receta zen-py: documentos → ejemplos de código → filtro (compila) → autocrítica → train/val, y se reanuda', async () => {
  const fu = path.join(HOME, 'fuentes'); fs.mkdirSync(fu, { recursive: true });
  for (let i = 0; i < 11; i++) fs.writeFileSync(path.join(fu, 'doc' + i + '.md'), ('Sección ' + i + '. La función socket.connect abre una conexión.\n\n').repeat(140));
  let r = await zenai(['receta', 'zen-py', '--fuentes', fu, '--rapido', '--sin-entrenar', '--base', 'prueba:3b', '--profesor', 'prueba:3b']);
  assert.strictEqual(r.code, 0, r.all);
  assert(/22 de 66 ejemplos válidos/.test(r.out), r.all);
  assert(/Saltado \(--sin-entrenar\)/.test(r.out), r.out);
  const dir = path.join(HOME, '.zenai', 'recetas', 'zen-py');
  const fin = fs.readFileSync(path.join(dir, 'final.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  assert(fin.length >= 22 && fin.every(e => e.messages[0].role === 'system' && /ZenPy/.test(e.messages[0].content)));
  assert(fs.existsSync(path.join(dir, 'final.train.jsonl')) && fs.existsSync(path.join(dir, 'cons.dpo.jsonl')));
  const antes = llamadas.length;
  r = await zenai(['receta', 'zen-py', '--fuentes', fu, '--rapido', '--sin-entrenar', '--base', 'prueba:3b', '--profesor', 'prueba:3b']);
  assert.strictEqual(r.code, 0, r.all);
  assert.strictEqual(llamadas.filter((l, i) => i >= antes && l.url === '/api/chat').length, 0, 'la segunda vez no repite trabajo');
});

t('app/MCP · receta en segundo plano (receta-fondo / receta-estado) y conexión con Claude Desktop', async () => {
  const fu = path.join(HOME, 'fuentes');
  fs.rmSync(path.join(HOME, '.zenai', 'recetas', 'zen-py'), { recursive: true, force: true });
  let r = await zenai(['receta-fondo', 'no-existe']); assert.notStrictEqual(r.code, 0); assert(/No existe la receta/.test(r.all));
  r = await zenai(['receta-fondo', 'zen-py', '--fuentes', fu, '--rapido', '--sin-entrenar', '--base', 'prueba:3b', '--profesor', 'prueba:3b']);
  assert.strictEqual(r.code, 0, r.all); assert(JSON.parse(r.out).pid > 0);
  r = await zenai(['receta-fondo', 'zen-py']); assert(/ya está en marcha/.test(r.all), r.all);
  let e; for (let i = 0; i < 120; i++) { e = JSON.parse((await zenai(['receta-estado', 'zen-py'])).out); if (!e.en_marcha) break; await new Promise(ok => setTimeout(ok, 500)); }
  assert(!e.en_marcha && e.para_entrenar > 0 && /Saltado \(--sin-entrenar\)/.test(e.ultimas_lineas), JSON.stringify(e));
  r = await zenai(['mcp', 'instalar']); assert.strictEqual(r.code, 0, r.all);
  const cf = CLI.configClaudeDesktop().replace(os.homedir(), HOME);
  const conf = JSON.parse(fs.readFileSync(cf, 'utf8'));
  assert.deepStrictEqual(conf.mcpServers.zenai.args, [CLIJS, 'mcp']); assert.strictEqual(conf.mcpServers.zenai.command, process.execPath);
  fs.writeFileSync(cf, JSON.stringify({ mcpServers: { otro: { command: 'x' } }, preferencias: 1 }));
  await zenai(['mcp', 'instalar']);
  const c2 = JSON.parse(fs.readFileSync(cf, 'utf8')); assert(c2.mcpServers.otro && c2.mcpServers.zenai && c2.preferencias === 1, 'no pisa lo que ya había');
});

t('CLI · sin GPU NVIDIA la receta no se rompe: deja los datos listos y lo explica; zenai entorno informa', async () => {
  let r = await zenai(['receta', 'zen-py', '--rapido', '--base', 'prueba:3b', '--profesor', 'prueba:3b', '--fuentes', path.join(HOME, 'fuentes')]);
  assert.strictEqual(r.code, 0, r.all);
  assert(/No encuentro una GPU NVIDIA/.test(r.out) && /final\.train\.jsonl/.test(r.out), r.all);
  r = await zenai(['entorno']); assert.strictEqual(r.code, 0, r.all); assert(/GPU NVIDIA: no encontrada/.test(r.out) && /se instala solo al entrenar/.test(r.out), r.out);
});

// ---------- MCP ----------
function mcp() {
  const p = spawn(process.execPath, [CLIJS, 'mcp'], { env: env(), stdio: ['pipe', 'pipe', 'pipe'] });
  let buf = '', id = 0; const esperando = new Map(), basura = [];
  p.stdout.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); let m; try { m = JSON.parse(l); } catch { basura.push(l); continue; } const w = esperando.get(m.id); if (w) { esperando.delete(m.id); w(m); } } });
  const pedir = (method, params) => new Promise(ok => { const n = ++id; esperando.set(n, ok); p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: n, method, params }) + '\n'); });
  return { pedir, avisar: (method) => p.stdin.write(JSON.stringify({ jsonrpc: '2.0', method }) + '\n'), cerrar: () => new Promise(ok => { p.on('close', ok); p.stdin.end(); }), basura };
}
t('MCP: initialize, tools/list con esquemas y anotaciones, y llamadas reales sin ensuciar stdout', async () => {
  const s = mcp();
  const ini = await s.pedir('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'prueba', version: '1' } });
  assert.strictEqual(ini.result.protocolVersion, '2025-06-18'); assert.strictEqual(ini.result.serverInfo.name, 'zenai'); assert(ini.result.capabilities.tools);
  s.avisar('notifications/initialized');
  const l = await s.pedir('tools/list', {});
  const nombres = l.result.tools.map(x => x.name);
  for (const n of ['zenai_contexto', 'zenai_receta_iniciar', 'zenai_receta_estado', 'zenai_receta_parar', 'zenai_modelos', 'zenai_preguntar', 'zenai_yo_buscar', 'zenai_datos_generar', 'zenai_datos_constitucion', 'zenai_evaluar', 'zenai_bd_consultar', 'zenai_bd_ejecutar', 'zenai_importar_lora', 'zenai_guia_entrenamiento']) assert(nombres.includes(n), n);
  assert(l.result.tools.every(x => x.inputSchema && x.inputSchema.type === 'object' && x.description && !('run' in x)));
  assert.strictEqual(l.result.tools.find(x => x.name === 'zenai_bd_ejecutar').annotations.destructiveHint, true);
  const llamar = async (name, args) => (await s.pedir('tools/call', { name, arguments: args })).result;
  let r = await llamar('zenai_modelos', {}); assert(/prueba:3b/.test(r.content[0].text));
  r = await llamar('zenai_contexto', {}); { const c = JSON.parse(r.content[0].text); assert(c.ollama_activo && c.modelos.some(m => /prueba:3b/.test(m)) && c.mi_info && Array.isArray(c.bases_de_datos) && c.recetas[0].id === 'zen-py', r.content[0].text); }
  { const rl = await s.pedir('resources/list', {}); assert.strictEqual(rl.result.resources[0].uri, 'zenai://contexto'); const rr = await s.pedir('resources/read', { uri: 'zenai://contexto' }); assert(JSON.parse(rr.result.contents[0].text).modelos.length); }
  r = await llamar('zenai_preguntar', { prompt: 'hola', modelo: 'prueba:3b' }); assert(/Respuesta normal a: hola/.test(r.content[0].text));
  r = await llamar('zenai_yo_buscar', { consulta: 'proveedor de bicicletas' }); assert(/Ciclos Norte/.test(r.content[0].text), r.content[0].text);
  const ds = path.join(HOME, 'mcp.jsonl');
  r = await llamar('zenai_datos_anadir', { ruta: ds, ejemplos: [{ user: 'a', assistant: 'b' }, { user: 'sin respuesta' }] }); assert(/1 añadidos/.test(r.content[0].text) && /Descartados: 2/.test(r.content[0].text));
  r = await llamar('zenai_datos_validar', { ruta: ds }); assert.strictEqual(JSON.parse(r.content[0].text).n, 1);
  r = await llamar('zenai_guia_entrenamiento', { datos: ds, base: 'qwen2.5:3b', nombre: 'mio' }); assert(/entrenar_local\.py --modo sft/.test(r.content[0].text) && /zen-mio/.test(r.content[0].text));
  if (SQLITE) {
    r = await llamar('zenai_bd_ejecutar', { bd: 'mcp', sql: 'CREATE TABLE t (a INTEGER); INSERT INTO t VALUES (1), (2);' }); assert(!r.isError, r.content[0].text);
    r = await llamar('zenai_bd_consultar', { bd: 'mcp', sql: 'SELECT SUM(a) AS s FROM t' }); assert.strictEqual(JSON.parse(r.content[0].text).datos[0].s, 3);
    r = await llamar('zenai_bd_consultar', { bd: 'mcp', sql: 'DELETE FROM t' }); assert(r.isError && /Solo consultas de lectura/.test(r.content[0].text));
    r = await llamar('zenai_bd_ejecutar', { bd: 'mcp', sql: 'INSERT INTO t VALUES (5); INSERT INTO noexiste VALUES (1);' }); assert(r.isError);
    r = await llamar('zenai_bd_consultar', { bd: 'mcp', sql: 'SELECT COUNT(*) AS n FROM t' }); assert.strictEqual(JSON.parse(r.content[0].text).datos[0].n, 2, 'un error deshace toda la transacción');
  }
  r = await llamar('zenai_no_existe', {}); assert(r === undefined);
  const e = await s.pedir('metodo/raro', {}); assert.strictEqual(e.error.code, -32601);
  await s.cerrar();
  assert.deepStrictEqual(s.basura, [], 'stdout solo lleva JSON-RPC');
});

t('Trabajos: lanzar en segundo plano, progreso desde Python, parar y listar', async () => {
  const home = tmp(), py = spawnSync('python3', ['--version']).status === 0 ? 'python3' : null;
  const prog = `
const CLI = require(${JSON.stringify(CLIJS)}), fs = require('fs'), path = require('path');
CLI.registrarTrabajo('prueba', { titulo: (o) => 'Prueba ' + o.n, seccion: 'datos', validar(o) { if (!(o.n > 0)) throw new Error('n debe ser positivo'); return o; },
  async correr(o, t) {
    t.paso('Contar'); for (let i = 1; i <= o.n; i++) { t.progreso(i / o.n, i + ' de ' + o.n); }
    fs.writeFileSync(t.F('hecho.txt'), 'ok');
    if (o.py) { fs.writeFileSync(t.F('s.py'), 'import json\\nprint("hola desde python")\\nprint("##zen " + json.dumps({"fase": "Python", "progreso": 0.5, "resultado": {"precision": 0.9}}))\\n'); await t.python(t.F('s.py'), [], { gpu: false }); }
    if (o.fallar) throw new Error('fallo a propósito');
  } });
(async () => {
  const id = 'prueba-' + process.argv[2]; fs.mkdirSync(path.join(CLI._trabDir(), id), { recursive: true });
  fs.writeFileSync(path.join(CLI._trabDir(), id, 'opciones.json'), process.argv[3]);
  fs.writeFileSync(path.join(CLI._trabDir(), id, 'estado.json'), JSON.stringify({ id, tipo: 'prueba', titulo: 'x', creado: new Date().toISOString() }));
  await CLI.trabajoCorrer({}, id);
  console.log('@@' + JSON.stringify({ info: CLI.trabajoInfo(id), lista: CLI.trabajoLista() }));
})();`;
  const f = path.join(home, 'p.js'); fs.writeFileSync(f, prog);
  const run = (id, o) => { const r = spawnSync(process.execPath, [f, id, JSON.stringify(o)], { env: { ...process.env, HOME: home, USERPROFILE: home, NO_COLOR: '1', ...(py ? { ZENAI_PY: py } : {}) }, encoding: 'utf8' }); return { ...JSON.parse(r.stdout.split('@@').pop()), salida: r.stdout }; };
  const a = run('a', { n: 5, py: !!py });
  assert.strictEqual(a.info.ok, true, a.info.ultimas_lineas); assert.strictEqual(a.info.progreso, 1); assert.strictEqual(a.info.fase, 'Terminado');
  assert(fs.existsSync(path.join(a.info.carpeta, 'hecho.txt')));
  if (py) { assert(/hola desde python/.test(a.salida), a.salida); assert.deepStrictEqual(a.info.resultado, { precision: 0.9 }); }
  const b = run('b', { n: 2, fallar: true });
  assert.strictEqual(b.info.ok, false); assert.strictEqual(b.info.error, 'fallo a propósito'); assert.strictEqual(b.lista.length, 2);
  assert.throws(() => CLI.trabajoLanzar('no-existe', {}), /desconocido/);
  assert.throws(() => CLI.trabajoInfo('../etc'), /no válido/);
});

t('Interfaz: los scripts de index.html no chocan entre sí ni con window.api', () => {
  // en Electron, window.api (contextBridge) no se puede redeclarar: un «const api» global rompe el script entero
  const dir = path.join(__dirname, '..'), html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
  const srcs = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]).filter((s) => !/^https?:/.test(s));
  const vistos = new Map([['api', 'preload.js (window.api)']]);
  for (const s of srcs) {
    const txt = fs.readFileSync(path.join(dir, s), 'utf8');
    let prof = 0;                                   // solo declaraciones fuera de toda llave/paréntesis
    for (const l of txt.split('\n')) {
      if (prof === 0) { const m = /^(?:const|let|class)\s+([A-Za-z_$][\w$]*)/.exec(l); if (m) { assert(!vistos.has(m[1]), s + ' declara «' + m[1] + '» en el ámbito global, que ya usa ' + vistos.get(m[1])); vistos.set(m[1], s); } }
      const sinCad = l.replace(/\/\/.*$/, '').replace(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`/g, '');
      for (const c of sinCad) { if ('{(['.includes(c)) prof++; else if ('})]'.includes(c)) prof--; }
    }
  }
});

(async () => {
  SRV = await ollama(); HOME = tmp();
  fs.mkdirSync(path.join(HOME, '.zenai'), { recursive: true });
  fs.writeFileSync(path.join(HOME, '.zenai', 'config.json'), JSON.stringify({ host: SRV.url, modelo: 'prueba:3b', modeloEmb: 'emb-prueba', ahorro: true }));
  let ok = 0;
  for (const [n, a, b] of tests) {
    const f = typeof a === 'function' ? a : b, o = typeof a === 'object' ? a : {};
    if (o.sqlite && !SQLITE) { console.log('  --   ' + n + ' (sin node:sqlite ni sqlite3)'); continue; }
    try { await f(); ok++; console.log('  ok   ' + n); } catch (e) { console.log('  FALLO ' + n + '\n       ' + (e && e.stack || e).split('\n').slice(0, 4).join('\n       ')); }
  }
  await SRV.close();
  console.log('\n' + ok + '/' + tests.length + ' pruebas correctas');
  process.exit(ok === tests.length ? 0 : 1);
})();
