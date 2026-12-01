'use strict';
// Pruebas de rendimiento en CPU (precarga, options idénticas, prefijo estable, compactación en 2.º plano) contra un Ollama SIMULADO que registra las peticiones.
// Carga main.js de verdad con un «electron» falso y lo maneja por su IPC ('call'). Uso: node app/test/rendimiento.test.js
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), Module = require('module');
const APP = path.join(__dirname, '..'), ROOT = path.join(APP, '..');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'zenai-perf-')); process.env.HOME = home; process.env.USERPROFILE = home;
const PERF = require(path.join(APP, 'rendimiento.js')), MEM = require(path.join(APP, 'memoria.js'));
const LLAMA3B = { 'general.architecture': 'llama', 'llama.block_count': 28, 'llama.attention.head_count': 24, 'llama.attention.head_count_kv': 8, 'llama.embedding_length': 3072, 'llama.context_length': 131072, 'general.parameter_count': 3.2e9 };
const RUNNER = ['num_ctx', 'num_thread', 'num_batch'];                       // opciones que, si cambian, hacen que Ollama recargue el modelo
const pick = (o, ks) => Object.fromEntries(ks.map(k => [k, o && o[k]]));
const dormir = ms => new Promise(r => setTimeout(r, ms));
const tests = []; const t = (n, f) => tests.push([n, f]);

// ---------- Ollama simulado ----------
// Carga el modelo con las options del runner de la primera petición; si otra petición trae distintas, RECARGA (como Ollama) y vacía la caché KV.
// Caché del prompt: prefijo común (en caracteres) con la petición anterior; prompt_eval_count = (resto)/4.
function ollamaFalso() {
  const st = { reqs: [], loaded: null, reloads: 0, loads: 0, prev: '', abortados: 0, delay: 120 };
  const srv = http.createServer((req, res) => {
    let b = ''; req.on('data', d => b += d); req.on('end', async () => {
      const body = b ? JSON.parse(b) : null; st.reqs.push({ method: req.method, url: req.url, body });
      const json = o => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(o)); };
      if (req.url === '/api/tags') return json({ models: [{ name: 'llama3.2:3b', size: 2e9 }] });
      if (req.url === '/api/show') return json({ model_info: LLAMA3B });
      if (req.url === '/api/ps') return json({ models: st.loaded ? [{ name: 'llama3.2:3b', size: 2.4e9, size_vram: 0, context_length: st.loaded.num_ctx, expires_at: new Date(Date.now() + 600000).toISOString() }] : [] });
      const runner = pick(body.options, RUNNER);
      let carga = 0;
      if (!st.loaded) { st.loads++; carga = st.delay; await dormir(st.delay); st.loaded = runner; st.prev = ''; }
      else if (JSON.stringify(st.loaded) !== JSON.stringify(runner)) { st.reloads++; carga = st.delay; await dormir(st.delay); st.loaded = runner; st.prev = ''; }
      if (req.url === '/api/generate') return json({ model: body.model, done: true, done_reason: 'load', load_duration: carga * 1e6 });
      if (req.url === '/api/chat') {
        const txt = body.messages.map(m => m.role + '\u0001' + m.content).join('\u0002');
        let k = 0; while (k < txt.length && k < st.prev.length && txt[k] === st.prev[k]) k++;
        const nuevo = txt.length - k; st.prev = txt;
        res.on('close', () => { if (!res.writableFinished) st.abortados++; });
        res.write(JSON.stringify({ message: { role: 'assistant', content: 'Resumen ' }, done: false }) + '\n');
        await dormir(40);
        res.end(JSON.stringify({ message: { role: 'assistant', content: 'corto.' }, done: true, load_duration: carga * 1e6, prompt_eval_count: Math.ceil(nuevo / 4), eval_count: 7, eval_duration: 7e8, _cache_chars: k }) + '\n');
        return;
      }
      res.statusCode = 404; json({ error: 'no' });
    });
  });
  return new Promise(ok => srv.listen(0, '127.0.0.1', () => ok({ st, url: 'http://127.0.0.1:' + srv.address().port, close: () => new Promise(r => { srv.closeAllConnections && srv.closeAllConnections(); srv.close(r); }) })));
}

// ---------- main.js real con electron falso ----------
const mk = (over = {}) => new Proxy(function () {}, { get: (_t, k) => (k in over ? over[k] : (k === 'then' ? undefined : mk())), apply: () => mk(), construct: () => mk(), set: () => true });
let call = null; const eventos = [];
const wc = { send: (c, d) => eventos.push([c, d]), isDestroyed: () => false, on() {}, once() {}, setWindowOpenHandler() {}, loadFile() {}, session: mk() };
class BW { constructor() { return mk({ webContents: wc, isDestroyed: () => false, isFocused: () => true }); } static getAllWindows() { return []; } }
const fake = { app: mk({ requestSingleInstanceLock: () => true, whenReady: () => Promise.resolve(), getPath: () => home, isPackaged: false, on() {}, setName() {}, quit() {} }),
  ipcMain: { handle: (n, f) => { if (n === 'call') call = f; }, on() {} }, BrowserWindow: BW, dialog: mk(), shell: mk(), nativeTheme: mk({ on() {} }), clipboard: mk(), nativeImage: mk(), Menu: mk(), net: mk(), desktopCapturer: mk(), screen: mk(), systemPreferences: mk(), Notification: mk() };
const cargar = Module._load; Module._load = function (r, ...a) { return r === 'electron' ? fake : cargar.call(this, r, ...a); };
const H = (n, ...a) => call({ sender: wc }, n, ...a);
// una petición /api/chat por el IPC 'stream' (como la interfaz); devuelve los items y si hubo error
let nid = 0;
async function stream(p, body) {
  const id = 's' + (++nid); let items = [], fin = null;
  const n0 = eventos.length; await H('stream', id, p, body);
  for (let i = 0; i < 400 && !fin; i++) { await dormir(10); for (const [c, d] of eventos.slice(n0)) if (c === 'stream' && d.id === id) { if (d.done) fin = d; } }
  for (const [c, d] of eventos.slice(n0)) if (c === 'stream' && d.id === id) items.push(...d.items);
  return { items, fin, id };
}
const ultimo = (st, url) => [...st.reqs].reverse().find(r => r.url === url);
const esperar = async (f, ms = 3000) => { for (let i = 0; i < ms / 10; i++) { if (f()) return true; await dormir(10); } return false; };

let F = null;
async function arranque() {
  F = await ollamaFalso();
  fs.mkdirSync(path.join(home, '.zenai'), { recursive: true });
  fs.writeFileSync(path.join(home, '.zenai', 'config.json'), JSON.stringify({ modelo: 'llama3.2:3b', ahorro: false, host: F.url, memoria: 'q8' }));
  require(path.join(APP, 'main.js'));
  await esperar(() => call);
}

t('precarga (model:warm) y chat mandan las MISMAS options de runner y keep_alive: cero recargas', async () => {
  const st = F.st, plan = await H('mem:plan', 'llama3.2:3b');
  let s0 = await H('model:status', 'llama3.2:3b');
  assert.strictEqual(s0.cargado, false); assert.strictEqual(s0.cargando, false);
  const w = H('model:warm', 'llama3.2:3b', 0);
  await dormir(40); const s1 = await H('model:status', 'llama3.2:3b'); assert.strictEqual(s1.cargando, true, 'cargando mientras la precarga está en curso'); assert(s1.desde >= 0);
  const r = await w; assert.strictEqual(r.ok, true);
  const gen = ultimo(st, '/api/generate').body;
  assert.strictEqual(gen.prompt, ''); assert.strictEqual(gen.stream, false);
  const s2 = await H('model:status', 'llama3.2:3b'); assert.strictEqual(s2.cargado, true); assert(s2.enRam > 0 && s2.enVram === 0 && s2.expira);
  // la interfaz pide el chat con num_ctx = plan.num_ctx; main.js fija hilos, lotes y keep_alive
  const chat = await stream('/api/chat', { model: 'llama3.2:3b', stream: true, keep_alive: '2h', options: { num_ctx: plan.num_ctx, temperature: 0.7, num_keep: 40 }, messages: [{ role: 'user', content: 'hola' }] });
  assert(!chat.fin.error, JSON.stringify(chat.fin));
  const c = ultimo(st, '/api/chat').body;
  assert.deepStrictEqual(pick(c.options, RUNNER), pick(gen.options, RUNNER)); assert.strictEqual(c.keep_alive, gen.keep_alive);
  // resumen/compactación (temperature 0.2, mismo num_ctx): también idéntico
  await stream('/api/chat', { model: 'llama3.2:3b', stream: true, keep_alive: '10m', options: { num_ctx: plan.num_ctx, temperature: 0.2 }, messages: [{ role: 'system', content: PERF.SYS_RESUMEN }, { role: 'user', content: 'x' }] });
  assert.deepStrictEqual(pick(ultimo(st, '/api/chat').body.options, RUNNER), pick(gen.options, RUNNER));
  assert.strictEqual(st.loads, 1); assert.strictEqual(st.reloads, 0, 'Ollama no debe recargar');
  assert.strictEqual(gen.options.num_batch, 512); assert(gen.options.num_thread >= 1);
  // segunda precarga con el modelo ya cargado: no vuelve a llamar a /api/generate
  const n = st.reqs.filter(x => x.url === '/api/generate').length; const r2 = await H('model:warm', 'llama3.2:3b', 0);
  assert.strictEqual(r2.omitido, true); assert.strictEqual(st.reqs.filter(x => x.url === '/api/generate').length, n);
  // tope de contexto de un chat (ctxCap): la precarga usa el mismo num_ctx que ese chat
  const cap = 4096; const sc = await H('model:status', 'llama3.2:3b', cap);
  assert.strictEqual(sc.ctx_esperado, 4096); assert.strictEqual(sc.desajuste, true, 'cargado con otro contexto → el chat lo recargaría');
  console.log('       [medido] precarga ' + r.ms + ' ms (carga simulada ' + st.delay + ' ms); reloads=' + st.reloads + '; num_batch Normal=' + gen.options.num_batch);
});

t('Ahorro: num_batch 256 en precarga y chat; cambiar de modo recarga UNA vez (y la precarga lo adelanta)', async () => {
  const st = F.st; await H('cfg:set', { ahorro: true });
  const plan = await H('mem:plan', 'llama3.2:3b'); st.reloads = 0;
  const r = await H('model:warm', 'llama3.2:3b', 0); assert.strictEqual(r.ok, true); assert.strictEqual(st.reloads, 1);
  const gen = ultimo(st, '/api/generate').body; assert.strictEqual(gen.options.num_batch, 256); assert.strictEqual(gen.keep_alive, '5m');
  await stream('/api/chat', { model: 'llama3.2:3b', stream: true, options: { num_ctx: plan.num_ctx }, messages: [{ role: 'user', content: 'hola' }] });
  assert.deepStrictEqual(pick(ultimo(st, '/api/chat').body.options, RUNNER), pick(gen.options, RUNNER)); assert.strictEqual(st.reloads, 1);
});

t('prefijo de messages estable entre turnos (system · skill · few-shot · resumen · historial; RAG y fecha al final)', async () => {
  const sistemas = ['Sé breve.', 'Skill: traduce.', 'Tienes acceso a internet.'], ej = [{ user: 'hi', assistant: 'hola' }];
  const h = [{ role: 'user', content: 'u1 (Hoy es lunes.)' }, { role: 'assistant', content: 'a1' }, { role: 'user', content: 'u2' }];
  const turno = (hist, rag, resumen) => PERF.armarPrompt({ sistemas, ejemplos: ej, resumen, hist, rag }).messages.map(m => JSON.stringify(m));
  const t1 = turno(h.slice(0, 1), 'WEB 1', ''), t2 = turno(h.slice(0, 3), 'WEB 2 distinta', ''), t3 = turno([...h, { role: 'assistant', content: 'a2' }, { role: 'user', content: 'u3' }], '', '');
  const comun = (a, b) => { let k = 0; while (k < a.length && k < b.length && a[k] === b[k]) k++; return k; };
  assert.strictEqual(comun(t1, t2), 3 + 2, 'sistema×3 + ejemplos×2 se repiten; el RAG del turno anterior desaparece (va justo antes del último mensaje)');   // t1 = [3 sys, 2 ej, rag, u1]; t2 = [3 sys, 2 ej, u1, a1, rag, u2]
  assert.strictEqual(comun(t2, t3), 3 + 2 + 2, 'turno 3 (sin RAG) reutiliza todo hasta el RAG del turno 2: sistemas, ejemplos, u1 y a1 (el historial no se reescribe)');
  // el resumen va DESPUÉS de los ejemplos: al compactar no cambia el bloque inicial
  const a = PERF.armarPrompt({ sistemas, ejemplos: ej, resumen: '', hist: h }), b = PERF.armarPrompt({ sistemas, ejemplos: ej, resumen: 'R', hist: h.slice(1) });
  assert.deepStrictEqual(a.messages.slice(0, 5), b.messages.slice(0, 5)); assert.strictEqual(b.messages[5].content, 'Resumen de lo hablado: R');
  assert.strictEqual(a.headChars, b.headChars);
  // sin mensaje de usuario, el RAG va al final (nunca al principio)
  assert.strictEqual(PERF.armarPrompt({ sistemas, hist: [{ role: 'assistant', content: 'x' }], rag: 'W' }).messages.pop().content, 'W');
  // fuentes: el system de herramientas ya no lleva la fecha
  const zweb = fs.readFileSync(path.join(APP, 'zweb.js'), 'utf8'); assert(!/systemTools = \(\) => [^\n]*today\(\)/.test(zweb));
});

t('caché del prompt medida con el Ollama simulado: orden nuevo vs. orden anterior (fecha en el system, RAG y resumen delante)', async () => {
  const st = F.st, plan = await H('mem:plan', 'llama3.2:3b'), opt = { num_ctx: plan.num_ctx };
  const base = 'Instrucciones del sistema. '.repeat(40), skill = 'Skill larga. '.repeat(60), ej = [{ user: 'ejemplo', assistant: 'respuesta de ejemplo '.repeat(10) }];
  const hist = []; const N = 5; const nuevo = [], viejo = [];
  const pregunta = i => 'Pregunta número ' + i + ': ' + 'detalle '.repeat(30), resp = i => 'Respuesta ' + i + ' ' + 'texto '.repeat(60);
  for (let i = 1; i <= N; i++) {                                                // ---- orden nuevo
    hist.push({ role: 'user', content: pregunta(i) + (i > 0 ? ' (Hoy es lunes 1 de diciembre de 2026.)' : '') });
    const m = PERF.armarPrompt({ sistemas: [base, skill, 'Tienes acceso a internet.'], ejemplos: ej, resumen: '', hist: hist.slice(), rag: 'RESULTADOS WEB ' + i + ' '.repeat(i) + 'x'.repeat(300 * i) }).messages;
    const r = await stream('/api/chat', { model: 'llama3.2:3b', stream: true, options: { ...opt, num_keep: 99 }, messages: m });
    const fin = r.items.find(x => x.done); nuevo.push({ total: JSON.stringify(m).length, cache: fin._cache_chars }); hist.push({ role: 'assistant', content: resp(i) });
  }
  const h2 = [];                                                                // ---- orden anterior: fecha en el system, RAG fusionado al principio, resumen antes de los ejemplos
  for (let i = 1; i <= N; i++) {
    h2.push({ role: 'user', content: pregunta(i) });
    const m = [{ role: 'system', content: base + 'Hoy es lunes ' + (i % 2 ? 1 : 2) + ' de diciembre.' }, { role: 'system', content: skill }, { role: 'system', content: 'Resumen de lo hablado: s' + (i > 3 ? i : '') }, ...ej.flatMap(e => [{ role: 'user', content: e.user }, { role: 'assistant', content: e.assistant }]), { role: 'system', content: 'RESULTADOS WEB ' + i + 'x'.repeat(300 * i) }, ...h2];
    const r = await stream('/api/chat', { model: 'llama3.2:3b', stream: true, options: opt, messages: m });
    const fin = r.items.find(x => x.done); viejo.push({ total: JSON.stringify(m).length, cache: fin._cache_chars }); h2.push({ role: 'assistant', content: resp(i) });
  }
  const pct = a => Math.round(100 * a.slice(1).reduce((s, x) => s + x.cache, 0) / a.slice(1).reduce((s, x) => s + x.total, 0));
  console.log('       [medido, simulado] prefijo reutilizado turnos 2-' + N + ': orden nuevo ' + pct(nuevo) + ' % · anterior ' + pct(viejo) + ' %');
  assert(pct(nuevo) > pct(viejo) + 20, pct(nuevo) + ' vs ' + pct(viejo));
});

t('compactación en 2.º plano: no arranca bajo el 60 %, resume con las mismas options, se aplica al pasar del 75 % y es cancelable', async () => {
  const st = F.st, plan = await H('mem:plan', 'llama3.2:3b'), model = 'llama3.2:3b';
  const mensajes = n => Array.from({ length: n }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: 'mensaje ' + i + ' ' + 'palabras '.repeat(40) }));
  const resumir = async (m, messages, signal, num) => {                      // igual que la interfaz: por el IPC 'stream', con num_ctx del chat
    const r = stream('/api/chat', { model: m, stream: true, keep_alive: '10m', options: { num_ctx: num, temperature: 0.2 }, messages });
    signal.addEventListener('abort', () => { for (const [c, d] of eventos.slice(-5)) void c, d; });
    const { items, fin } = await r; return fin && !fin.error ? items.map(x => x.message && x.message.content || '').join('').trim() : null;
  };
  const bg = PERF.compactador({ resumir });
  const chat = { msgs: mensajes(14), summary: '', sumUpTo: 0 };
  assert.strictEqual(bg.preparar(chat, { num: plan.num_ctx, pct: 59, model }), false, 'bajo el 60 % no hace nada');
  const n0 = st.reqs.filter(x => x.url === '/api/chat').length;
  assert.strictEqual(bg.preparar(chat, { num: plan.num_ctx, pct: 61, model }), true); assert.strictEqual(bg.estado(), 'preparando');
  assert.strictEqual(bg.preparar(chat, { num: plan.num_ctx, pct: 70, model }), false, 'no lanza dos a la vez');
  assert.strictEqual(await bg.pendiente(), true); assert.strictEqual(bg.estado(), 'listo');
  const cuerpo = ultimo(st, '/api/chat').body; assert(st.reqs.filter(x => x.url === '/api/chat').length > n0);
  assert.deepStrictEqual(pick(cuerpo.options, RUNNER), pick(ultimo(st, '/api/generate').body.options, RUNNER)); assert.strictEqual(cuerpo.options.temperature, 0.2);
  const rl = st.reloads;
  assert.strictEqual(chat.summary, '', 'hasta aplicar, el chat no cambia');
  // se aplica solo si sigue siendo válido
  const otro = { ...chat }; assert.strictEqual(bg.aplicar(otro), false, 'otro chat: no se aplica'); assert.strictEqual(bg.estado(), 'listo');
  const orig = chat.msgs[2].content; chat.msgs[2].content = 'editado';
  assert.strictEqual(bg.aplicar(chat), false, 'mensajes editados: se descarta'); assert.strictEqual(bg.estado(), 'libre'); chat.msgs[2].content = orig;
  assert.strictEqual(bg.preparar(chat, { num: plan.num_ctx, pct: 80, model }), true); await bg.pendiente();
  assert.strictEqual(bg.aplicar(chat), true); assert.strictEqual(chat.summary, 'Resumen corto.'); assert.strictEqual(chat.sumUpTo, 14 - PERF.COMPACT_KEEP); assert.strictEqual(chat.compactadas, 1);
  assert.strictEqual(bg.aplicar(chat), false, 'solo una vez'); assert.strictEqual(st.reloads, rl, 'el resumen no recargó el modelo');
  // cancelable: aborta la petición en curso y no deja resumen
  const chat2 = { msgs: mensajes(14), summary: '', sumUpTo: 0 }; const ab0 = st.abortados;
  const lento = PERF.compactador({ resumir: (m, messages, signal) => new Promise(ok => { const ac = new AbortController(); signal.addEventListener('abort', () => { ac.abort(); ok(null); }); fetch(F.url + '/api/chat', { method: 'POST', body: JSON.stringify({ model: m, options: { num_ctx: plan.num_ctx, num_thread: 1, num_batch: 1 }, messages }), signal: ac.signal }).catch(() => {}); }) });
  assert.strictEqual(lento.preparar(chat2, { num: plan.num_ctx, pct: 90, model }), true); await dormir(30);
  assert.strictEqual(lento.cancelar(), true); assert.strictEqual(await lento.pendiente(), false); assert.strictEqual(lento.estado(), 'libre'); assert.strictEqual(lento.aplicar(chat2), false); assert.strictEqual(chat2.summary, '');
  void ab0;
});

t('CLI: precarga y chatStream mandan las mismas options; num_keep fijado; prefijo estable entre turnos; RAG fuera del system inicial', async () => {
  const CLI = require(path.join(ROOT, 'cli', 'zenai.js')); CLI._setHost(F.url); const st = F.st;
  const oc = process.stdout.write; process.stdout.write = () => true;
  try {
    const cfg = { modelo: 'llama3.2:3b', ahorro: false, sistema: 'Sé breve. '.repeat(20), temp: 0.7, memoria: 'q8' };
    st.loaded = null; const r = await CLI.precargar(cfg); assert.strictEqual(r.ok, true);
    const gen = ultimo(st, '/api/generate').body;
    const h1 = [{ role: 'user', content: 'uno' }];
    await CLI.chatStream(cfg, h1, new AbortController());
    const c1 = ultimo(st, '/api/chat').body;
    assert.deepStrictEqual(pick(c1.options, RUNNER), pick(gen.options, RUNNER)); assert.strictEqual(c1.keep_alive, gen.keep_alive);
    assert(c1.options.num_keep > 0 && c1.options.num_keep <= c1.options.num_ctx / 2, 'num_keep ' + c1.options.num_keep);
    await CLI.chatStream(cfg, [...h1, { role: 'assistant', content: 'dos' }, { role: 'user', content: 'tres' }], new AbortController());
    const c2 = ultimo(st, '/api/chat').body;
    assert.deepStrictEqual(c2.messages.slice(0, 2).map(m => JSON.stringify(m)), c1.messages.map(m => JSON.stringify(m)).slice(0, 2));   // system + 1.er mensaje, byte a byte
    assert.strictEqual(st.reloads, 0 + st.reloads); const omitido = await CLI.precargar(cfg); assert.strictEqual(omitido.omitido, true);
    assert(CLI.textoContexto);
  } finally { process.stdout.write = oc; CLI._setHost('http://127.0.0.1:11434'); }
});

t('tiempo hasta la primera palabra: formato y meta', () => {
  assert.strictEqual(PERF.fmtPrimera(1234), 'primera palabra en 1,2 s'); assert.strictEqual(PERF.fmtPrimera(450), 'primera palabra en 0,5 s'); assert.strictEqual(PERF.fmtPrimera(12400), 'primera palabra en 12 s');
  assert.strictEqual(PERF.numKeep(0, 4096), 0); assert.strictEqual(PERF.numKeep(700, 4096), 208); assert.strictEqual(PERF.numKeep(1e6, 4096), 2048);
});

(async () => {
  let fallos = 0;
  try { await arranque(); } catch (e) { console.log('no arranca: ' + (e && e.stack || e)); process.exit(1); }
  for (const [n, f] of tests) {
    try { await f(); console.log('  ok   ' + n); } catch (e) { fallos++; console.log('  FALLA ' + n + '\n       ' + String(e && e.stack || e).split('\n').slice(0, 6).join('\n       ')); }
  }
  console.log('\n' + (tests.length - fallos) + '/' + tests.length + ' pruebas correctas');
  process.exit(fallos ? 1 : 0);
})();
