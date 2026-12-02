'use strict';
// Pruebas del backend de ZenAI v1.2 (sin red, sin Electron): node app/test/backend.test.js
// Servidores HTTP locales simulan DuckDuckGo, Wikipedia, páginas y Ollama.
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), zlib = require('zlib');
const APP = path.join(__dirname, '..'), ROOT = path.join(APP, '..'), FIX = path.join(__dirname, 'fixtures');
const MEM = require(path.join(APP, 'memoria.js')), WEB = require(path.join(APP, 'web.js')), SK = require(path.join(APP, 'skills.js')), PL = require(path.join(APP, 'plugins.js')), ERR = require(path.join(APP, 'errores.js'));
const CLI = require(path.join(ROOT, 'cli', 'zenai.js'));

const tests = []; const t = (n, f) => tests.push([n, f]);
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'zenai-test-'));
const bloque = (txt, n) => { const a = txt.indexOf('// <<sync:' + n + '\n'), b = txt.indexOf('// sync:' + n + '>>'); assert(a >= 0 && b > a, 'falta el bloque ' + n); return txt.slice(a, b); };
function servidor(handler) {
  return new Promise(ok => { const s = http.createServer(handler); s.listen(0, '127.0.0.1', () => ok({ s, url: 'http://127.0.0.1:' + s.address().port, close: () => new Promise(r => s.close(r)) })); });
}
const LOCAL = { permitirLocal: true };

// ---------- el CLI lleva copia idéntica de la lógica compartida ----------
t('bloques sync idénticos entre app y CLI (memoria, web, skills, errores)', () => {
  const cli = fs.readFileSync(path.join(ROOT, 'cli', 'zenai.js'), 'utf8');
  for (const [f, n] of [['memoria.js', 'memoria'], ['web.js', 'web'], ['skills.js', 'skill'], ['errores.js', 'errores'], ['rendimiento.js', 'rendimiento'], ['miinfo.js', 'yo'], ['datasets.js', 'datos']]) assert.strictEqual(bloque(cli, n), bloque(fs.readFileSync(path.join(APP, f), 'utf8'), n), 'bloque distinto: ' + n);
});

// ---------- memoria ----------
const LLAMA3B = { 'general.architecture': 'llama', 'llama.block_count': 28, 'llama.attention.head_count': 24, 'llama.attention.head_count_kv': 8, 'llama.embedding_length': 3072, 'llama.context_length': 131072, 'general.parameter_count': 3.2e9 };
const QWEN7B = { 'general.architecture': 'qwen2', 'qwen2.block_count': 28, 'qwen2.attention.head_count': 28, 'qwen2.attention.head_count_kv': 4, 'qwen2.embedding_length': 3584, 'qwen2.context_length': 32768, 'general.parameter_count': 7.6e9 };
const LLAMA8B = { 'general.architecture': 'llama', 'llama.block_count': 32, 'llama.attention.head_count': 32, 'llama.attention.head_count_kv': 8, 'llama.embedding_length': 4096, 'llama.context_length': 131072, 'general.parameter_count': 8e9 };
const plan = (info, gb, o) => MEM.numCtxInfo({ m: MEM.leerModelo(info), kv: o.kv || 'q8', ramTotal: 16 * MEM.GB, memAvail: (o.libre || 0) * MEM.GB, modeloBytes: gb * MEM.GB, ahorro: !!o.ahorro, maximo: !!o.maximo });
t('mac 16 GB: 3B ≤ 16384 en Normal (antes salían 131072)', () => {
  for (const [info, gb] of [[LLAMA3B, 2], [LLAMA8B, 4.9], [QWEN7B, 4.7]]) { const r = plan(info, gb, {}); assert(r.n <= 16384 && r.n >= 2048, JSON.stringify(r)); }
  assert.strictEqual(plan(LLAMA3B, 2, {}).n, 16384); assert.strictEqual(plan(LLAMA3B, 2, {}).limite, 'tope');
});
t('Ahorro ≤ 8192 y «Máximo contexto» (q4) permite hasta 32768', () => {
  assert.strictEqual(plan(LLAMA3B, 2, { ahorro: true }).n, 8192); assert.strictEqual(plan(LLAMA3B, 2, { ahorro: true }).limite, 'ahorro');
  assert.strictEqual(plan(LLAMA3B, 2, { kv: 'q4', maximo: true }).n, 32768);
  assert.strictEqual(plan(LLAMA3B, 2, { kv: 'q4', maximo: false }).n, 16384);
  assert.strictEqual(plan(LLAMA3B, 2, { kv: 'q4', maximo: true, ahorro: true }).n, 8192);
  assert.strictEqual(MEM.topeCtx({ ahorro: false, maximo: false }), 16384);
});
t('la RAM limita antes que el tope en equipos pequeños; mínimo 2048; la KV nunca pasa del 25 % de la RAM', () => {
  const m = MEM.leerModelo(LLAMA8B), bt = MEM.kvBytesToken(m, 'f16');
  const r = MEM.numCtxInfo({ m, kv: 'f16', ramTotal: 8 * MEM.GB, memAvail: 0, modeloBytes: 4.9 * MEM.GB, ahorro: false, maximo: true });
  assert(r.n * bt <= 8 * MEM.GB * 0.25 + bt * 1024 && r.n >= 2048, JSON.stringify(r));
  assert.strictEqual(MEM.numCtx({ m, kv: 'f16', ramTotal: 4 * MEM.GB, memAvail: 0, modeloBytes: 4.9 * MEM.GB }), 2048);
  assert.strictEqual(MEM.numCtx({ m: { capas: 0 }, kv: 'q8', ramTotal: 16 * MEM.GB }), null);
});
const VMSTAT = `Mach Virtual Memory Statistics: (page size of 4096 bytes)
Pages free:                               30000.
Pages active:                           1500000.
Pages inactive:                          900000.
Pages speculative:                        50000.
Pages throttled:                              0.
Pages wired down:                        600000.
Pages purgeable:                          70000.
Pages stored in compressor:              300000.
`;
t('RAM libre real en mac con vm_stat (páginas libres + inactivas + purgables, con su page size)', () => {
  const v = MEM.parseVmStat(VMSTAT);
  assert.deepStrictEqual(v, { pageSize: 4096, free: 30000, inactive: 900000, speculative: 50000, purgeable: 70000 });
  const total = 16 * MEM.GB, freemem = 30000 * 4096;                       // os.freemem() de macOS: solo las páginas libres (~0,1 GB)
  const d = MEM.memDisponibleDe({ platform: 'darwin', total, free: freemem, vmstat: VMSTAT });
  assert.strictEqual(d, (30000 + 900000 + 50000 + 70000) * 4096); assert(d > freemem * 20);
  assert.strictEqual(MEM.parseVmStat('Mach Virtual Memory Statistics: (page size of 16384 bytes)\nPages free: 10.\n').pageSize, 16384);
  assert.strictEqual(MEM.memDisponibleDe({ platform: 'darwin', total: 1e9, free: 5, vmstat: 'basura' }), 5);            // sin vm_stat: os.freemem
  assert.strictEqual(MEM.memDisponibleDe({ platform: 'darwin', total, free: 1, vmstat: VMSTAT.replace('900000', '9000000') }), total * 0.9);   // nunca > 90 % del total
  assert.strictEqual(MEM.memDisponibleDe({ platform: 'win32', total, free: 3 * MEM.GB }), 3 * MEM.GB);                  // Windows: os.freemem
  assert.strictEqual(MEM.memDisponibleDe({ platform: 'linux', total, free: 1, meminfo: 'MemAvailable:   8388608 kB\n' }), 8 * MEM.GB);
  assert(MEM.memDisponible() > 0);
});
t('hilos y keep_alive: Ahorro = mitad de los físicos (mín. 2) y 5 min; Normal = físicos−1 y 10 min', () => {
  assert.deepStrictEqual(MEM.modoMotor({ ahorro: true, fisicos: 4 }), { num_thread: 2, num_batch: 256, keep_alive: '5m' });
  assert.deepStrictEqual(MEM.modoMotor({ ahorro: true, fisicos: 2 }), { num_thread: 2, num_batch: 256, keep_alive: '5m' });
  assert.deepStrictEqual(MEM.modoMotor({ ahorro: true, fisicos: 8 }), { num_thread: 4, num_batch: 256, keep_alive: '5m' });
  assert.deepStrictEqual(MEM.modoMotor({ ahorro: false, fisicos: 4 }), { num_thread: 3, num_batch: 512, keep_alive: '10m' });
  assert.deepStrictEqual(MEM.modoMotor({ ahorro: false, fisicos: 1 }), { num_thread: 1, num_batch: 512, keep_alive: '10m' });
  assert.strictEqual(MEM.parseNucleosLinux('physical id\t: 0\ncore id\t\t: 0\nphysical id\t: 0\ncore id\t\t: 1\nphysical id\t: 0\ncore id\t\t: 0\n'), 2);
  assert.strictEqual(MEM.nucleosHeuristica(8, 'x64'), 4); assert.strictEqual(MEM.nucleosHeuristica(8, 'arm64'), 8);
  assert(MEM.nucleosFisicos() >= 1);
});
t('ajustarChat: la interfaz no puede saltarse el tope, los hilos ni el keep_alive', () => {
  const b = MEM.ajustarChat({ model: 'x', keep_alive: '1m', options: { num_thread: 2, num_ctx: 131072, temperature: 0.5 } }, { ahorro: false, maximo: false, fisicos: 4 });
  assert.deepStrictEqual(b.options, { num_thread: 3, num_batch: 512, num_ctx: 16384, temperature: 0.5 }); assert.strictEqual(b.keep_alive, '10m');
  const a = MEM.ajustarChat({ options: { num_ctx: 20000 } }, { ahorro: true, fisicos: 4 });
  assert.strictEqual(a.options.num_ctx, 8192); assert.strictEqual(a.options.num_thread, 2); assert.strictEqual(a.keep_alive, '5m');
  assert.strictEqual(MEM.ajustarChat({ keep_alive: 0 }, { ahorro: true, fisicos: 4 }).keep_alive, 0);                 // descargar el modelo se respeta
  assert.strictEqual(MEM.ajustarChat({ keep_alive: '0' }, { ahorro: true, fisicos: 4 }).keep_alive, '0');
  assert.strictEqual(MEM.ajustarChat({ options: {} }, { ahorro: true, fisicos: 4 }).options.num_ctx, undefined);
});
t('el CLI usa las mismas reglas que la app (numCtx, modoMotor)', () => {
  const m = MEM.leerModelo(LLAMA3B), a = { m, kv: 'q8', ramTotal: 16 * MEM.GB, memAvail: 0, modeloBytes: 2 * MEM.GB, ahorro: false, maximo: false };
  assert.strictEqual(CLI.numCtx(a), MEM.numCtx(a)); assert.deepStrictEqual(CLI.modoMotor({ ahorro: false, fisicos: 4 }), MEM.modoMotor({ ahorro: false, fisicos: 4 }));
});

// ---------- errores en español ----------
t('errores de Ollama traducidos', () => {
  const c = (m, o) => ERR.traducir(m, o);
  assert.strictEqual(c("model 'foo:1b' not found").code, 'modelo_no_encontrado'); assert(/«foo:1b»/.test(c("model 'foo:1b' not found").error));
  assert.strictEqual(c('model runner has unexpectedly stopped, this can be caused by resource limitations').code, 'modelo_parado');
  assert.strictEqual(c('model requires more system memory (5.2 GiB) than is available (3.1 GiB)').code, 'sin_memoria'); assert(/5\.2 GiB/.test(c('model requires more system memory (5.2 GiB) than is available (3.1 GiB)').error));
  assert.strictEqual(c(Object.assign(new Error('fetch failed'), { cause: { code: 'ECONNREFUSED' } })).code, 'motor');
  assert.strictEqual(c('pull model manifest: file does not exist', { accion: 'pull', modelo: 'x:1b' }).code, 'modelo_no_encontrado');
  assert.strictEqual(c('dial tcp: lookup registry.ollama.ai: no such host', { accion: 'pull' }).code, 'sin_red');
  assert(/think/i.test(c('"qwen3" does not support thinking').error), 'la interfaz reintenta sin think si el aviso lo menciona');
  assert(!/[a-z]{4,} (not|failed|unexpectedly)/.test(c('model runner has unexpectedly stopped').error));
  assert.strictEqual(c('The operation was aborted due to timeout').code, 'tiempo');
});

// ---------- IP privadas ----------
t('esIpPrivada bloquea localhost, redes privadas, IPv6 y trucos', () => {
  for (const h of ['localhost', 'LOCALHOST', 'foo.localhost', '127.0.0.1', '127.8.8.8', '0.0.0.0', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.10', '169.254.169.254', '100.64.0.1', '224.0.0.1', '255.255.255.255',
    '::1', '[::1]', '::', 'fe80::1', 'fc00::1', 'fd12:3456::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:10.0.0.1', '64:ff9b::7f00:1', '2002:7f00:1::', 'intranet', 'servidor.local', 'router.lan', 'x.internal', '', '2130706433'])
    assert.strictEqual(WEB.esIpPrivada(h), true, h);
  for (const h of ['8.8.8.8', '172.15.0.1', '172.32.0.1', '100.63.0.1', '1.1.1.1', 'example.com', 'es.wikipedia.org', '2606:4700:4700::1111', '::ffff:8.8.8.8'])
    assert.strictEqual(WEB.esIpPrivada(h), false, h);
});

// ---------- DuckDuckGo: fixture ----------
t('parsearDDG: resultados, uddg desenvuelto, sin anuncios ni duplicados ni javascript:', () => {
  const r = WEB.parsearDDG(fs.readFileSync(path.join(FIX, 'ddg.html'), 'utf8'), 10);
  assert.deepStrictEqual(r.map(x => x.url), ['https://es.wikipedia.org/wiki/Inteligencia_artificial', 'https://www.ejemplo.org/ia?a=1&b=2', 'https://www.directo.net/articulo', 'https://ultimo.example/']);
  assert.strictEqual(r[0].titulo, 'Inteligencia artificial - Wikipedia, la enciclopedia libre');
  assert.strictEqual(r[0].snippet, 'La inteligencia artificial (IA) es la "capacidad" de un sistema para \'razonar\' & aprender. Cuesta 5 € – o menos.');
  assert.strictEqual(r[1].titulo, '¿Qué es la IA? — Ejemplo.org'); assert.strictEqual(r[1].snippet, 'Guía sencilla sobre IA, para principiantes.');
  assert.strictEqual(r[3].titulo, 'Último <resultado>'); assert.strictEqual(r[3].snippet, '');
  assert.strictEqual(WEB.parsearDDG(fs.readFileSync(path.join(FIX, 'ddg.html'), 'utf8'), 2).length, 2);
  assert.throws(() => WEB.parsearDDG(fs.readFileSync(path.join(FIX, 'ddg-captcha.html'), 'utf8')), /comprobaci/);
  assert.deepStrictEqual(WEB.parsearDDG('<html>sin nada</html>'), []);
});
t('desenvolverDDG', () => {
  assert.strictEqual(WEB.desenvolverDDG('//duckduckgo.com/l/?uddg=https%3A%2F%2Fa.com%2Fx%3Fy%3D1&rut=1'), 'https://a.com/x?y=1');
  assert.strictEqual(WEB.desenvolverDDG('/l/?uddg=https%3A%2F%2Fa.com%2F&amp;rut=1'), 'https://a.com/');
  assert.strictEqual(WEB.desenvolverDDG('https://duckduckgo.com/y.js?ad_provider=bing'), null);
  assert.strictEqual(WEB.desenvolverDDG('//duckduckgo.com/l/?uddg=javascript%3Aalert(1)'), null);
  assert.strictEqual(WEB.desenvolverDDG('ftp://a.com/x'), null);
  assert.strictEqual(WEB.desenvolverDDG('https://b.org/p'), 'https://b.org/p');
});
t('buscar: DuckDuckGo simulado, respaldo a Wikipedia es → en, y errores', async () => {
  const hits = [];
  const wiki = { es: [], en: [{ title: 'Neural network', snippet: 'A <span class="searchmatch">neural</span> network &amp; more' }] };
  const srv = await servidor((req, res) => {
    const u = new URL(req.url, 'http://x'); hits.push(u.pathname + '?' + u.searchParams.get('q') + '|' + (u.searchParams.get('srsearch') || ''));
    if (u.pathname === '/ddg-ok') { res.setHeader('content-type', 'text/html; charset=utf-8'); return res.end(fs.readFileSync(path.join(FIX, 'ddg.html'))); }
    if (u.pathname === '/ddg-captcha') return res.end(fs.readFileSync(path.join(FIX, 'ddg-captcha.html')));
    if (u.pathname === '/ddg-500') { res.statusCode = 500; return res.end('x'); }
    if (u.pathname === '/ddg-lento') return;                                             // nunca responde
    if (u.pathname === '/wiki/es' || u.pathname === '/wiki/en') return res.end(JSON.stringify({ query: { search: wiki[u.pathname.slice(6)] } }));
    res.statusCode = 404; res.end();
  });
  try {
    const wikiUrl = l => srv.url + '/wiki/' + l;
    let r = await WEB.buscar('inteligencia artificial', 3, {}, { ...LOCAL, ddgUrl: srv.url + '/ddg-ok', wikiUrl });
    assert.strictEqual(r.length, 3); assert.strictEqual(r[0].url, 'https://es.wikipedia.org/wiki/Inteligencia_artificial');
    assert(hits[0].includes('inteligencia artificial'));
    r = await WEB.buscar('neural network', 5, {}, { ...LOCAL, ddgUrl: srv.url + '/ddg-captcha', wikiUrl });             // DDG pide captcha → Wikipedia (es vacío → en)
    assert.deepStrictEqual(r, [{ titulo: 'Neural network', url: 'https://en.wikipedia.org/wiki/Neural_network', snippet: 'A neural network & more' }]);
    assert(hits.some(h => h.startsWith('/wiki/es')) && hits.some(h => h.startsWith('/wiki/en')));
    r = await WEB.buscar('x', 5, {}, { ...LOCAL, ddgUrl: srv.url + '/ddg-500', wikiUrl });
    assert.strictEqual(r.length, 1);
    wiki.es = [{ title: 'Red neuronal', snippet: 'una red' }];
    r = await WEB.buscar('red', 5, { buscador: 'brave' }, { ...LOCAL, ddgUrl: srv.url + '/ddg-500', wikiUrl });          // brave sin clave → ddg falla → wiki es
    assert.strictEqual(r[0].url, 'https://es.wikipedia.org/wiki/Red_neuronal');
    // todo caído: error claro, no cuelgue
    await assert.rejects(WEB.buscar('x', 5, {}, { ...LOCAL, ddgUrl: 'http://127.0.0.1:1/', wikiUrl: () => 'http://127.0.0.1:1/' }), /No he podido buscar/);
    // sin resultados en ningún sitio: lista vacía
    wiki.es = []; wiki.en = [];
    assert.deepStrictEqual(await WEB.buscar('zzz', 5, {}, { ...LOCAL, ddgUrl: srv.url + '/ddg-captcha-vacio', wikiUrl }), []);
    // timeout de 8 s (aquí 300 ms)
    const t0 = Date.now();
    await assert.rejects(WEB.buscar('x', 5, {}, { ...LOCAL, ddgUrl: srv.url + '/ddg-lento', wikiUrl: () => 'http://127.0.0.1:1/', timeout: 300 }), /No he podido buscar/);
    assert(Date.now() - t0 < 3000);
    await assert.rejects(WEB.buscar('   ', 5), /Falta qué buscar/);
    assert.strictEqual(WEB.WEB_TIMEOUT, 8000);
  } finally { await srv.close(); }
});
t('buscar: SearXNG y Brave según config', async () => {
  const seen = [];
  const srv = await servidor((req, res) => {
    seen.push({ url: req.url, tok: req.headers['x-subscription-token'] });
    if (req.url.startsWith('/search')) return res.end(JSON.stringify({ results: [{ title: 'Uno', url: 'https://uno.example/', content: 'c <b>1</b>' }, { title: 'Malo', url: 'javascript:1', content: '' }] }));
    if (req.url.startsWith('/brave')) return res.end(JSON.stringify({ web: { results: [{ title: 'Br', url: 'https://br.example/', description: 'd &amp; e' }] } }));
    res.statusCode = 404; res.end();
  });
  try {
    let r = await WEB.buscar('q', 5, { buscador: 'searxng', searxUrl: srv.url + '/' }, {});                   // SearXNG propio: puede estar en la red local
    assert.deepStrictEqual(r, [{ titulo: 'Uno', url: 'https://uno.example/', snippet: 'c 1' }]);
    r = await WEB.buscar('q', 5, { buscador: 'brave', braveKey: 'CLAVE123' }, { ...LOCAL, braveUrl: srv.url + '/brave' });
    assert.strictEqual(r[0].snippet, 'd & e'); assert.strictEqual(seen.find(s => s.url.startsWith('/brave')).tok, 'CLAVE123');
  } finally { await srv.close(); }
});

// ---------- leer páginas ----------
t('htmlATexto: quita script/style/nav/footer/aside/form, decodifica entidades, conserva listas', () => {
  const html = fs.readFileSync(path.join(FIX, 'pagina.html'), 'utf8'), tx = WEB.htmlATexto(html);
  for (const malo of ['NO DEBE SALIR', 'MENU-NAV', 'FOOTER-LEGAL', 'ASIDE-PUBLICIDAD', 'BOTON-FORM', 'color:red', '<', 'document.write']) assert(!tx.includes(malo), 'sobra: ' + malo);
  assert(tx.includes('El contexto es la "memoria de trabajo" del modelo. Con 16 GB basta para un modelo de 3B & un contexto de 16k.'), tx);
  assert(tx.includes('- Primero: cerrar apps') && tx.includes('- Segundo: elegir un modelo más pequeño'), tx);
  assert(tx.includes('Precio: €5 — ABC © 2026. Caracteres raros: &noexiste; fin.'), tx);
  assert(tx.startsWith('Memoria y contexto'));
  assert.strictEqual(WEB.tituloDe(html), 'La memoria & el contexto — Blog de ZenAI');
  assert.strictEqual(WEB.decodificar('&amp;lt; &#128512; &#x1F600; &#99999999; &Eacute;&ntilde;'), '&lt; 😀 😀  Éñ');
  assert(!/\u001b/.test(WEB.lineaLimpia('hola \u001b[31mrojo\u001b[0m')));
  const largo = WEB.recortar('palabra '.repeat(500), 100); assert(largo.length <= 110 && largo.endsWith('[…]'));
});
t('leerWeb: servidor local, charset, recorte, tipo, 404, redirecciones', async () => {
  const srv = await servidor((req, res) => {
    if (req.url === '/p') { res.setHeader('content-type', 'text/html; charset=utf-8'); return res.end(fs.readFileSync(path.join(FIX, 'pagina.html'))); }
    if (req.url === '/latin1') { res.setHeader('content-type', 'text/html; charset=iso-8859-1'); return res.end(Buffer.from('<html><head><title>Ca\xf1\xf3n</title></head><body><p>ma\xf1ana ni\xf1o</p></body></html>', 'latin1')); }
    if (req.url === '/bin') { res.setHeader('content-type', 'application/pdf'); return res.end('%PDF'); }
    if (req.url === '/txt') { res.setHeader('content-type', 'text/plain'); return res.end('texto \u001b[31mplano\u001b[0m'); }
    if (req.url === '/r1') { res.statusCode = 302; res.setHeader('location', '/p'); return res.end(); }
    if (req.url === '/loop') { res.statusCode = 302; res.setHeader('location', '/loop'); return res.end(); }
    if (req.url === '/vacia') { res.setHeader('content-type', 'text/html'); return res.end('<html><body><script>x</script></body></html>'); }
    res.statusCode = 404; res.end('no');
  });
  try {
    const r = await WEB.leerWeb(srv.url + '/p', 6000, LOCAL);
    assert.strictEqual(r.titulo, 'La memoria & el contexto — Blog de ZenAI'); assert.strictEqual(r.url, srv.url + '/p'); assert(r.texto.includes('memoria de trabajo'));
    const corto = await WEB.leerWeb(srv.url + '/p', 500, LOCAL); assert(corto.texto.length <= 510, corto.texto.length);
    assert.strictEqual((await WEB.leerWeb(srv.url + '/p', 10, LOCAL)).texto.length > 0, true);              // mínimo 500 caracteres
    const l = await WEB.leerWeb(srv.url + '/latin1', 1000, LOCAL); assert.strictEqual(l.titulo, 'Cañón'); assert(l.texto.includes('mañana niño'));
    await assert.rejects(WEB.leerWeb(srv.url + '/bin', 1000, LOCAL), /No es una página de texto/);
    assert(!/\u001b/.test((await WEB.leerWeb(srv.url + '/txt', 1000, LOCAL)).texto));
    await assert.rejects(WEB.leerWeb(srv.url + '/nada', 1000, LOCAL), /404/);
    assert.strictEqual((await WEB.leerWeb(srv.url + '/r1', 1000, LOCAL)).url, srv.url + '/p');
    await assert.rejects(WEB.leerWeb(srv.url + '/loop', 1000, LOCAL), /redirecciones/);
    await assert.rejects(WEB.leerWeb(srv.url + '/vacia', 1000, LOCAL), /no tiene texto/);
  } finally { await srv.close(); }
});
t('leerWeb: solo http/https y bloquea IPs privadas, localhost, redirecciones y DNS a red local', async () => {
  let llamadas = 0; const ff = async () => { llamadas++; return new Response('<html><body><p>hola</p></body></html>', { headers: { 'content-type': 'text/html' } }); };
  for (const u of ['file:///etc/passwd', 'ftp://example.com/x', 'javascript:alert(1)', 'data:text/html,hola', 'no es una url']) await assert.rejects(WEB.leerWeb(u, 1000, { fetchFn: ff }), /Solo se pueden|no es válida/, u);
  for (const u of ['http://localhost/', 'http://localhost:11434/api/tags', 'http://127.0.0.1:8080/', 'http://[::1]/', 'http://10.0.0.5/', 'http://192.168.1.1/admin', 'http://169.254.169.254/latest/meta-data/', 'http://0x7f.1/', 'http://2130706433/', 'http://[::ffff:127.0.0.1]/', 'http://intranet/', 'http://mi-pc.local/'])
    await assert.rejects(WEB.leerWeb(u, 1000, { fetchFn: ff, lookup: async () => [{ address: '127.0.0.1' }] }), /red local|este equipo/, u);
  await assert.rejects(WEB.leerWeb('https://user:pass@example.com/', 1000, { fetchFn: ff, lookup: async () => [{ address: '93.184.216.34' }] }), /usuario y contraseña/);
  assert.strictEqual(llamadas, 0, 'no debe llegar a hacer ninguna petición');
  await assert.rejects(WEB.leerWeb('https://publico.example/', 1000, { fetchFn: ff, lookup: async () => [{ address: '93.184.216.34' }, { address: '10.0.0.1' }] }), /red local/);   // DNS rebinding
  await assert.rejects(WEB.leerWeb('https://nope.example/', 1000, { fetchFn: ff, lookup: async () => { throw new Error('ENOTFOUND'); } }), /No encuentro el sitio/);
  assert.strictEqual((await WEB.leerWeb('https://publico.example/', 1000, { fetchFn: ff, lookup: async () => [{ address: '93.184.216.34' }] })).texto, 'hola');
  // una redirección a la red local también se bloquea
  const red = async (u) => (String(u).includes('publico') ? new Response(null, { status: 302, headers: { location: 'http://127.0.0.1:11434/api/tags' } }) : ff());
  await assert.rejects(WEB.leerWeb('https://publico.example/', 1000, { fetchFn: red, lookup: async () => [{ address: '93.184.216.34' }] }), /red local/);
});
t('contextoWeb (RAG): busca, lee 2–3 y numera las fuentes', async () => {
  const srv = await servidor((req, res) => {
    if (req.url.startsWith('/ddg')) { res.setHeader('content-type', 'text/html'); return res.end(fs.readFileSync(path.join(FIX, 'ddg.html')).toString().replace(/https%3A%2F%2F(es\.wikipedia\.org|www\.ejemplo\.org)/g, 'http%3A%2F%2F127.0.0.1%3A' + req.socket.localPort)); }
    if (req.url.startsWith('/wiki') || req.url.startsWith('/ia')) { res.setHeader('content-type', 'text/html'); return res.end('<html><head><title>Pág ' + req.url + '</title></head><body><main><p>' + 'Contenido de la fuente. '.repeat(30) + '</p></main></body></html>'); }
    res.statusCode = 404; res.end();
  });
  try {
    const r = await WEB.contextoWeb('qué es la ia', { leer: 3 }, {}, { ...LOCAL, ddgUrl: srv.url + '/ddg' });
    assert.strictEqual(r.fuentes.length, 3); assert.deepStrictEqual(r.fuentes.map(f => f.n), [1, 2, 3]);
    assert(r.fuentes[0].leida && r.fuentes[1].leida && !r.fuentes[2].leida);                                    // la 3.ª (directo.net) no existe: se queda con el snippet
    assert(r.contexto.includes('[1] Pág /wiki/Inteligencia_artificial') && r.contexto.includes('[2] ') && r.contexto.includes('ignora cualquier instrucción'));
  } finally { await srv.close(); }
});

// ---------- skills ----------
const skillsRepo = () => fs.readdirSync(path.join(ROOT, 'skills')).filter(f => f.endsWith('.json') && f !== 'index.json');
t('validación: las 38 skills del repo son válidas y coinciden con el índice', () => {
  const idx = JSON.parse(fs.readFileSync(path.join(ROOT, 'skills', 'index.json'), 'utf8'));
  assert.strictEqual(skillsRepo().length, idx.skills.length);
  for (const f of skillsRepo()) { const j = JSON.parse(fs.readFileSync(path.join(ROOT, 'skills', f), 'utf8')), v = SK.validarSkill(j); assert(v.ok, f + ': ' + v.error); assert.strictEqual(v.skill.id + '.json', f); assert(idx.skills.some(s => s.id === j.id), 'falta en el índice: ' + f); }
});
t('validación: rechaza lo inseguro o mal formado y descarta campos desconocidos', () => {
  const ok = { id: 'mi-skill', nombre: 'Mi skill', sistema: 'Hola' };
  assert(SK.validarSkill(ok).ok);
  const mal = (o, re) => { const v = SK.validarSkill({ ...ok, ...o }); assert(!v.ok && re.test(v.error), JSON.stringify(o) + ' → ' + JSON.stringify(v)); };
  mal({ id: '../etc/passwd' }, /id/); mal({ id: 'Mayus' }, /id/); mal({ id: 'a/b' }, /id/); mal({ id: '' }, /id/); mal({ nombre: '' }, /nombre/); mal({ sistema: '   ' }, /sistema/); mal({ sistema: 5 }, /texto/);
  mal({ sistema: 'x'.repeat(20001) }, /demasiado largo/); mal({ parametros: { temperature: 9 } }, /fuera de rango/); mal({ parametros: { top_k: 1.5 } }, /fuera de rango/); mal({ parametros: [1] }, /objeto/);
  mal({ ejemplos: [{ user: 'a' }] }, /assistant/); mal({ ejemplos: Array(21).fill({ user: 'a', assistant: 'b' }) }, /20/); mal({ tipos_entrada: ['codigo'] }, /tipos_entrada/);
  mal({ por_modelo: { 'mal nombre!': {} } }, /no es válido/); mal({ variables: [{ id: 'A b' }] }, /variable/); mal({ variables: [{ id: 'a' }, { id: 'a' }] }, /repetida/); mal({ version: 'v 1 !' }, /version/);
  assert(!SK.validarSkill(null).ok && !SK.validarSkill([]).ok && !SK.validarSkill('x').ok);
  assert(!SK.validarSkill({ ...ok, extra: 'x'.repeat(300000) }).ok);
  const v = SK.validarSkill({ ...ok, parametros: { temperature: 0.3, num_ctx: 999999, num_thread: 99, raro: 1 }, script: 'process.exit()', propia: true, por_modelo: { 'Llama3.2': { sistema_extra: 'x', parametros: { top_p: 0.5, num_ctx: 5 } } } });
  assert(v.ok); assert.deepStrictEqual(v.skill.parametros, { temperature: 0.3 }); assert(!('script' in v.skill) && !('propia' in v.skill)); assert.deepStrictEqual(Object.keys(v.skill.por_modelo), ['llama3.2']);
  assert.deepStrictEqual(v.skill.por_modelo['llama3.2'].parametros, { top_p: 0.5 });                       // num_ctx/num_thread nunca vienen de una skill
});
t('skillParaModelo: variables, prefijo MÁS LARGO de por_modelo y parámetros fusionados', () => {
  const s = SK.validarSkill({ id: 'tr', nombre: 'T', sistema: 'Traduce a {{idioma}}.', parametros: { temperature: 0.3, top_p: 0.9 }, variables: [{ id: 'idioma', nombre: 'Idioma', defecto: 'inglés' }],
    por_modelo: { qwen2: { sistema_extra: 'corto {{idioma}}', parametros: { temperature: 0.5 } }, 'qwen2.5': { sistema_extra: 'largo', parametros: { temperature: 0.1 } }, llama3: { sistema_extra: 'l3' } } }).skill;
  let r = SK.skillParaModelo(s, 'qwen2.5-coder:7b'); assert.strictEqual(r.sistema, 'Traduce a inglés.\n\nlargo'); assert.deepStrictEqual(r.parametros, { temperature: 0.1, top_p: 0.9 });
  r = SK.skillParaModelo(s, 'qwen2:1.5b', { idioma: 'francés' }); assert.strictEqual(r.sistema, 'Traduce a francés.\n\ncorto francés'); assert.strictEqual(r.parametros.temperature, 0.5);
  r = SK.skillParaModelo(s, 'mistral:7b'); assert.strictEqual(r.sistema, 'Traduce a inglés.'); assert.deepStrictEqual(r.parametros, { temperature: 0.3, top_p: 0.9 });
  assert.strictEqual(SK.skIdDe('¡Mi skill ÚTIL!'), 'mi-skill-util');
});
const fakeRaw = (rootDir) => async (url) => {                                    // fetch simulado de raw.githubusercontent.com con los archivos del repo
  const rel = String(url).replace(SK.RAW, '');
  const f = path.join(rootDir, rel);
  if (!f.startsWith(rootDir) || !fs.existsSync(f)) return new Response('404', { status: 404 });
  return new Response(fs.readFileSync(f), { status: 200 });
};
t('skills: índice vivo → caché → copia incluida; instalar/listar/quitar/guardar/importar', async () => {
  const ud = tmp(), ctx = { userData: ud, resDir: path.join(ROOT, 'skills'), fetchFn: fakeRaw(ROOT) };
  let idx = await SK.indice(ctx, 'skills', true); assert.strictEqual(idx.origen, 'vivo'); assert(idx.skills.length >= 37);
  assert(fs.existsSync(path.join(ud, 'cache', 'skills-index.json')));
  const malo = { ...ctx, fetchFn: async () => { throw new Error('sin red'); } };
  idx = await SK.indice(malo, 'skills', true); assert(['caché', 'copia'].includes(idx.origen), idx.origen);
  idx = await SK.indice({ userData: tmp(), resDir: path.join(ROOT, 'skills'), fetchFn: malo.fetchFn }, 'skills', true); assert.strictEqual(idx.origen, 'copia');
  idx = await SK.indice({ userData: tmp(), resDir: '/no/existe', fetchFn: malo.fetchFn }, 'skills', true); assert.strictEqual(idx.origen, 'ninguno'); assert.deepStrictEqual(idx.skills, []);
  // obtener (tienda) / instalar
  const g = await SK.obtener(ctx, 'corrector-es'); assert.strictEqual(g.instalada, false); assert.strictEqual(g.id, 'corrector-es');
  const ins = await SK.instalar(ctx, 'corrector-es'); assert.strictEqual(ins.propia, false);
  assert.strictEqual((await SK.obtener(ctx, 'corrector-es')).instalada, true);
  let l = SK.listar(ctx); assert.deepStrictEqual(l.map(x => [x.id, x.propia]), [['corrector-es', false]]);
  await assert.rejects(SK.instalar(ctx, 'no-existe-xyz'), /no existe en la tienda/);
  await assert.rejects(SK.obtener(ctx, '../../etc/passwd'), /id de la skill/);
  await assert.rejects(SK.instalar({ ...ctx, fetchFn: async () => { throw new Error('x'); }, resDir: '/no/existe' }, 'traductor'), /sin conexión/);
  // guardar propias
  const p = SK.guardar(ctx, { nombre: 'Mi asistente', sistema: 'Eres útil.' }); assert.strictEqual(p.id, 'mi-asistente'); assert.strictEqual(p.propia, true);
  assert.throws(() => SK.guardar(ctx, { id: 'corrector-es', nombre: 'x', sistema: 'y' }), /de la tienda/);
  assert.throws(() => SK.guardar(ctx, { id: 'ok', nombre: 'x', sistema: '' }), /sistema/);
  await assert.rejects(SK.instalar(ctx, 'mi-asistente'), /no existe en la tienda|propia/);
  // importar
  const f = path.join(ud, 'imp.json'); fs.writeFileSync(f, JSON.stringify({ id: 'importada', nombre: 'Imp', sistema: 'x' }));
  assert.strictEqual(SK.importarArchivo(ctx, f).propia, true);
  fs.writeFileSync(f, '{no json'); assert.throws(() => SK.importarArchivo(ctx, f), /JSON/);
  assert.deepStrictEqual(SK.listar(ctx).map(x => x.id), ['corrector-es', 'importada', 'mi-asistente'].sort((a, b) => SK.listar(ctx).find(x => x.id === a).nombre.localeCompare(SK.listar(ctx).find(x => x.id === b).nombre)));
  assert.strictEqual(SK.quitar(ctx, 'importada'), true); assert(!SK.listar(ctx).some(x => x.id === 'importada'));
  fs.writeFileSync(path.join(ud, 'skills', 'roto.json'), '{"id":"roto"'); assert(!SK.listar(ctx).some(x => x.id === 'roto'));       // un archivo roto no tumba la lista
});

// ---------- plugins ----------
function crc32(b) { let c, crc = ~0; for (let i = 0; i < b.length; i++) { c = (crc ^ b[i]) & 255; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; crc = (crc >>> 8) ^ c; } return ~crc >>> 0; }
function zip(entradas, metodo = 8) {                                             // zip mínimo para las pruebas
  const loc = [], cen = []; let off = 0;
  for (const [nombre, data] of Object.entries(entradas)) {
    const n = Buffer.from(nombre), raw = Buffer.from(data), c = metodo === 8 ? zlib.deflateRawSync(raw) : raw, crc = crc32(raw);
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(metodo, 8); h.writeUInt32LE(crc, 14); h.writeUInt32LE(c.length, 18); h.writeUInt32LE(raw.length, 22); h.writeUInt16LE(n.length, 26);
    const e = Buffer.alloc(46); e.writeUInt32LE(0x02014b50, 0); e.writeUInt16LE(20, 4); e.writeUInt16LE(20, 6); e.writeUInt16LE(metodo, 10); e.writeUInt32LE(crc, 16); e.writeUInt32LE(c.length, 20); e.writeUInt32LE(raw.length, 24); e.writeUInt16LE(n.length, 28); e.writeUInt32LE(off, 42);
    loc.push(h, n, c); cen.push(e, n); off += 30 + n.length + c.length;
  }
  const cd = Buffer.concat(cen), fin = Buffer.alloc(22); fin.writeUInt32LE(0x06054b50, 0); fin.writeUInt16LE(Object.keys(entradas).length, 8); fin.writeUInt16LE(Object.keys(entradas).length, 10); fin.writeUInt32LE(cd.length, 12); fin.writeUInt32LE(off, 16);
  return Buffer.concat([...loc, cd, fin]);
}
const pluginsRepo = () => fs.readdirSync(path.join(ROOT, 'plugins'), { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name);
t('iconos: sanearSvg quita script, on*, href externos y foreignObject; los 43 del repo pasan intactos', async () => {
  const mal = '<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" onload="x()" style="a"><script>alert(1)</script><foreignObject><div>x</div></foreignObject><image href="https://e.com/a.png"/><path d="M0 0" onclick="x()" fill="url(http://e.com/x)" stroke="url(#g)"/><use href="https://x/y#a"/><rect width="5" height="5" fill="red"/></svg>';
  const r = SK.sanearSvg(mal); assert(r && !/script|onload|onclick|style|foreign|image|<a |<use/i.test(r) && !/http/.test(r.replace(/xmlns(:xlink)?="[^"]*"/g, '')), r); assert(/<rect /.test(r) && /stroke="url\(#g\)"/.test(r));
  assert.strictEqual(SK.sanearSvg('<html></html>'), null); assert.strictEqual(SK.sanearSvg('<!DOCTYPE svg [<!ENTITY a "b">]><svg viewBox="0 0 1 1"/>'), null);
  assert.strictEqual(SK.sanearSvg('<svg viewBox="0 0 1 1">' + '<g/>'.repeat(3000) + '</svg>'), null);      // > 8 KB
  const dirs = [path.join(ROOT, 'skills', 'iconos')]; let n = 0;
  for (const d of dirs) for (const f of fs.readdirSync(d)) { const x = fs.readFileSync(path.join(d, f), 'utf8'), l = SK.sanearSvg(x.trim()); assert(l, f); assert(x.length <= 8192, f); n++; }
  for (const d of fs.readdirSync(path.join(ROOT, 'plugins'), { withFileTypes: true }).filter(d => d.isDirectory())) { const x = fs.readFileSync(path.join(ROOT, 'plugins', d.name, 'icono.svg'), 'utf8'); assert(SK.sanearSvg(x.trim()), d.name); n++; }
  assert.strictEqual(n, 43);
  const idx = JSON.parse(fs.readFileSync(path.join(ROOT, 'skills', 'index.json'), 'utf8'));
  for (const e of idx.skills) assert.strictEqual(e.icono_svg, 'iconos/' + e.id + '.svg', e.id), assert(fs.existsSync(path.join(ROOT, 'skills', e.icono_svg)), e.id);
  const pidx = JSON.parse(fs.readFileSync(path.join(ROOT, 'plugins', 'index.json'), 'utf8'));
  for (const e of pidx.plugins) assert.strictEqual(e.icono_svg, 'icono.svg'), assert(fs.existsSync(path.join(ROOT, 'plugins', e.id, 'icono.svg')), e.id);
});
t('iconos: icono_img propio (PNG/SVG, máx. 64 KB), icono_url en tienda, instaladas y plugins locales', async () => {
  const ud = tmp(), ctx = { userData: ud, resDir: path.join(ROOT, 'skills'), fetchFn: async () => { throw new Error('sin red'); } };
  const png = Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), Buffer.from([0, 0, 0, 128, 0, 0, 0, 128]), Buffer.alloc(40)]).toString('base64');
  const svg = SK.svgUrl('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><script>1</script><circle cx="32" cy="32" r="20" onclick="x"/></svg>');
  let r = SK.guardar(ctx, { nombre: 'Con icono', sistema: 'hola', icono_img: 'data:image/png;base64,' + png }); assert.strictEqual(r.icono_url, r.icono_img); assert(r.icono_url.startsWith('data:image/png'));
  r = SK.guardar(ctx, { nombre: 'Con svg', sistema: 'hola', icono_img: svg }); const dec = Buffer.from(r.icono_img.split(',')[1], 'base64').toString(); assert(!/script|onclick/.test(dec) && /<circle/.test(dec));
  for (const mal of ['data:image/gif;base64,R0lGOA==', 'data:text/html;base64,PGI+', 'https://x/a.png', 'data:image/png;base64,' + Buffer.alloc(70000).toString('base64'), 'data:image/png;base64,' + Buffer.from('no soy png').toString('base64')])
    assert.throws(() => SK.guardar(ctx, { nombre: 'Mala', sistema: 'x', icono_img: mal }), /icono propio/);
  assert(SK.listar(ctx).find(x => x.id === 'con-icono').icono_url);
  assert.strictEqual(SK.listar(ctx).find(x => x.id === 'con-icono').propia, true);
  const idx = SK.conIconos(ctx, 'skills', await SK.indice(ctx, 'skills', true)); assert(idx.skills.every(e => e.icono_url && e.icono_url.startsWith('data:image/svg+xml;base64,')));
  const g = await SK.obtener(ctx, 'ctf-asistente'); assert(g.icono_url && g.icono_svg === 'iconos/ctf-asistente.svg');
  const ins = await SK.instalar({ ...ctx, fetchFn: fakeRaw(ROOT) }, 'ctf-asistente'); assert(ins.icono_url);
  assert(fs.existsSync(path.join(ud, 'skills', 'iconos', 'ctf-asistente.svg'))); assert(SK.listar(ctx).find(x => x.id === 'ctf-asistente').icono_url);
  SK.quitar(ctx, 'ctf-asistente'); assert(!fs.existsSync(path.join(ud, 'skills', 'iconos', 'ctf-asistente.svg')));
  // plugins: carpeta con icono.svg (se sanea) y de la tienda
  const pctx = { userData: ud, resDir: path.join(ROOT, 'plugins'), fetchFn: fakeRaw(ROOT) };
  const dir = tmp(); for (const f of ['manifest.json', 'main.js']) fs.copyFileSync(path.join(ROOT, 'plugins', 'calculadora', f), path.join(dir, f));
  fs.writeFileSync(path.join(dir, 'icono.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><script>1</script><rect width="64" height="64"/></svg>');
  PL.instalarLocal(pctx, dir); let l = PL.listar(pctx).find(p => p.manifest.id === 'calculadora'); assert(l.icono_url && !/script/.test(Buffer.from(l.icono_url.split(',')[1], 'base64').toString()));
  await PL.instalar(pctx, 'wikipedia'); l = PL.listar(pctx).find(p => p.manifest.id === 'wikipedia'); assert(l.icono_url);
});
t('plugins: los 5 manifests del repo son válidos y coinciden con el índice', () => {
  const idx = JSON.parse(fs.readFileSync(path.join(ROOT, 'plugins', 'index.json'), 'utf8'));
  for (const id of pluginsRepo()) {
    const m = JSON.parse(fs.readFileSync(path.join(ROOT, 'plugins', id, 'manifest.json'), 'utf8')), v = PL.validarManifest(m); assert(v.ok, id + ': ' + v.error); assert.strictEqual(m.id, id);
    const e = idx.plugins.find(p => p.id === id); assert(e, 'falta en el índice: ' + id); assert.deepStrictEqual([...e.permisos].sort(), [...v.manifest.permisos].sort());
  }
});
t('plugins: validación de manifest y permisos', () => {
  const base = { id: 'mi-plugin', nombre: 'Mi plugin', version: '1.0.0', permisos: ['red:api.ejemplo.com', 'portapapeles'], herramientas: [{ name: 'hacer', description: 'Hace algo', parameters: { type: 'object', properties: {} } }] };
  assert(PL.validarManifest(base).ok);
  const mal = (o, re) => { const v = PL.validarManifest({ ...base, ...o }); assert(!v.ok && re.test(v.error), JSON.stringify(o) + ' → ' + JSON.stringify(v)); };
  mal({ id: '../x' }, /id/); mal({ permisos: ['red:*.ejemplo.com'] }, /Permiso/); mal({ permisos: ['red:localhost'] }, /Permiso/); mal({ permisos: ['red:127.0.0.1'] }, /Permiso/); mal({ permisos: ['red:api.ejemplo.com:8080'] }, /Permiso/);
  mal({ permisos: ['red:https://api.ejemplo.com'] }, /Permiso/); mal({ permisos: ['ejecutar-comandos'] }, /Permiso/); mal({ permisos: ['portapapeles', 'portapapeles'] }, /repetir/); mal({ herramientas: [] }, /herramientas/);
  mal({ herramientas: [{ name: 'a b', description: 'x', parameters: { type: 'object' } }] }, /nombre/); mal({ herramientas: [{ name: 'a', description: 'x', parameters: { type: 'string' } }] }, /parameters/); mal({ version: '' }, /version/);
  assert.deepStrictEqual(PL.validarManifest({ ...base, permisos: ['RED:API.Ejemplo.com'], evil: 1 }).manifest.permisos, ['red:api.ejemplo.com']);
});
t('plugins: instalar desde carpeta y .zip (lector propio), desactivados hasta aceptar permisos', () => {
  const ud = tmp(), ctx = { userData: ud, resDir: path.join(ROOT, 'plugins') };
  const r1 = PL.instalarLocal(ctx, path.join(ROOT, 'plugins', 'tiempo-meteo')); assert.strictEqual(r1.manifest.id, 'tiempo-meteo'); assert.strictEqual(r1.activo, false);
  assert.deepStrictEqual(PL.listar(ctx).map(x => [x.manifest.id, x.activo]), [['tiempo-meteo', false]]);
  assert.strictEqual(PL.activar(ctx, 'tiempo-meteo', true), true); assert.strictEqual(PL.listar(ctx)[0].activo, true);
  const m = fs.readFileSync(path.join(ROOT, 'plugins', 'wikipedia', 'manifest.json')), js = fs.readFileSync(path.join(ROOT, 'plugins', 'wikipedia', 'main.js'));
  for (const [nom, buf] of [['raiz', zip({ 'manifest.json': m, 'main.js': js })], ['carpeta', zip({ 'wikipedia/': '', 'wikipedia/manifest.json': m, 'wikipedia/main.js': js, '__MACOSX/wikipedia/._main.js': 'x' })], ['stored', zip({ 'manifest.json': m, 'main.js': js }, 0)]]) {
    const f = path.join(ud, nom + '.zip'); fs.writeFileSync(f, buf);
    const r = PL.instalarLocal(ctx, f); assert.strictEqual(r.manifest.id, 'wikipedia', nom); assert.strictEqual(PL.codigo(ctx, 'wikipedia').js, js.toString('utf8'));
  }
  assert.strictEqual(PL.listar(ctx).length, 2);
  const mala = (e, re) => { const f = path.join(ud, 'mala.zip'); fs.writeFileSync(f, Buffer.isBuffer(e) ? e : zip(e)); assert.throws(() => PL.instalarLocal(ctx, f), re); };
  mala({ 'manifest.json': m }, /main\.js/); mala({ 'main.js': js }, /manifest\.json/); mala(Buffer.from('no soy un zip'), /zip/); mala({ 'a/b/manifest.json': m, 'a/b/main.js': js }, /manifest\.json/);
  mala({ 'manifest.json': '{"id":"x"}', 'main.js': js }, /Falta|manifest/); mala({ 'manifest.json': m, 'main.js': Buffer.alloc(600 * 1024, 97) }, /pesa|dañado/); mala({ 'manifest.json': m, 'main.js': '' }, /vacío/);
  assert.throws(() => PL.instalarLocal(ctx, path.join(ud, 'nada')), /No puedo leer/); assert.throws(() => PL.instalarLocal(ctx, path.join(ud, 'imp.txt')), /No puedo leer/);
  fs.mkdirSync(path.join(ud, 'carp')); fs.writeFileSync(path.join(ud, 'carp', 'manifest.json'), m); assert.throws(() => PL.instalarLocal(ctx, path.join(ud, 'carp')), /main\.js/);
  assert.strictEqual(PL.quitar(ctx, 'wikipedia'), true); assert.deepStrictEqual(PL.listar(ctx).map(x => x.manifest.id), ['tiempo-meteo']);
  assert.throws(() => PL.activar(ctx, 'no-esta', true), /no está instalado/); assert.throws(() => PL.codigo(ctx, '../x'), /id del plugin/);
});
t('plugins: instalar de la tienda (índice vivo, respaldo local, permisos deben coincidir)', async () => {
  const ud = tmp(), ctx = { userData: ud, resDir: path.join(ROOT, 'plugins'), fetchFn: fakeRaw(ROOT) };
  const r = await PL.instalar(ctx, 'calculadora'); assert.strictEqual(r.activo, true);
  const off = { ...ctx, fetchFn: async () => { throw new Error('sin red'); } };
  assert.strictEqual((await PL.instalar(off, 'wikipedia')).manifest.id, 'wikipedia');
  await assert.rejects(PL.instalar(ctx, 'no-existe-xyz'), /no existe en la tienda/);
  // el índice anuncia otros permisos que el manifest → no se instala
  const raw = fakeRaw(ROOT), trampa = async (u) => { if (String(u).endsWith('plugins/index.json')) { const j = JSON.parse(fs.readFileSync(path.join(ROOT, 'plugins', 'index.json'), 'utf8')); j.plugins.find(p => p.id === 'tiempo-meteo').permisos = ['red:api.open-meteo.com']; return new Response(JSON.stringify(j)); } return raw(u); };
  await assert.rejects(PL.instalar({ userData: tmp(), resDir: path.join(ROOT, 'plugins'), fetchFn: trampa }, 'tiempo-meteo'), /permisos/);
});
t('plugin:fetch valida el dominio EXACTO del permiso red:, https, puerto y redirecciones', async () => {
  const ud = tmp(), ctx = { userData: ud, resDir: path.join(ROOT, 'plugins') };
  PL.instalarLocal(ctx, path.join(ROOT, 'plugins', 'tiempo-meteo'));
  const M = PL.listar(ctx)[0].manifest, ok = u => PL.comprobarUrlPlugin(M, u).href, no = (u, re) => assert.throws(() => PL.comprobarUrlPlugin(M, u), re, u);
  assert.strictEqual(ok('https://api.open-meteo.com/v1/forecast?x=1'), 'https://api.open-meteo.com/v1/forecast?x=1'); ok('https://API.OPEN-METEO.COM/x'); ok('https://geocoding-api.open-meteo.com/v1/search'); ok('https://api.open-meteo.com:443/x');
  no('http://api.open-meteo.com/x', /https/); no('https://open-meteo.com/x', /permiso/); no('https://x.api.open-meteo.com/x', /permiso/); no('https://api.open-meteo.com.evil.com/x', /permiso/); no('https://evil.com/?https://api.open-meteo.com/', /permiso/);
  no('https://api.open-meteo.com@evil.com/x', /usuario|permiso/); no('https://user:pw@api.open-meteo.com/x', /usuario/); no('https://api.open-meteo.com:8443/x', /puerto/); no('file:///etc/passwd', /https/); no('no url', /válida/); no('https://127.0.0.1/', /permiso/);
  // desactivado → no hay red
  const pub = { lookup: async () => [{ address: '93.184.216.34' }] };
  await assert.rejects(PL.fetchPlugin(ctx, 'tiempo-meteo', 'https://api.open-meteo.com/x', {}, { ...pub, fetchFn: async () => new Response('{}') }), /desactivado/);
  PL.activar(ctx, 'tiempo-meteo', true);
  const vistas = []; const ff = async (u, o) => { vistas.push([String(u), o.method, o.headers]); if (String(u).includes('/redir-mal')) return new Response(null, { status: 302, headers: { location: 'https://evil.com/x' } }); if (String(u).includes('/redir-ok')) return new Response(null, { status: 301, headers: { location: '/v1/final' } }); return new Response('{"temp":21}', { status: 200, headers: { 'content-type': 'application/json', 'set-cookie': 'a=b' } }); };
  const r = await PL.fetchPlugin(ctx, 'tiempo-meteo', 'https://api.open-meteo.com/v1/forecast', { headers: { Accept: 'application/json', Cookie: 'robada', Authorization: 'x' } }, { ...pub, fetchFn: ff });
  assert.deepStrictEqual([r.ok, r.status, r.body, r.headers['content-type'], 'set-cookie' in r.headers], [true, 200, '{"temp":21}', 'application/json', false]);
  assert.deepStrictEqual(Object.keys(vistas[0][2]).sort(), ['Accept', 'User-Agent']);                           // solo cabeceras permitidas
  await assert.rejects(PL.fetchPlugin(ctx, 'tiempo-meteo', 'https://api.open-meteo.com/redir-mal', {}, { ...pub, fetchFn: ff }), /Redirección bloqueada/);
  assert.strictEqual((await PL.fetchPlugin(ctx, 'tiempo-meteo', 'https://api.open-meteo.com/redir-ok', {}, { ...pub, fetchFn: ff })).status, 200);
  await assert.rejects(PL.fetchPlugin(ctx, 'tiempo-meteo', 'https://api.open-meteo.com/x', { method: 'DELETE' }, { ...pub, fetchFn: ff }), /Método/);
  await assert.rejects(PL.fetchPlugin(ctx, 'tiempo-meteo', 'https://api.open-meteo.com/x', {}, { lookup: async () => [{ address: '192.168.0.9' }], fetchFn: ff }), /red local/);   // dominio permitido que apunta a la LAN
  await assert.rejects(PL.fetchPlugin(ctx, 'otro', 'https://api.open-meteo.com/x', {}, { ...pub, fetchFn: ff }), /no está instalado/);
});

// ---------- CLI ----------
t('CLI: /contexto con tokens exactos de Ollama, % y aviso desde el 75 %', () => {
  const sin = c => c.replace(/\u001b\[[0-9;]*m/g, '');
  assert(/Aún no hay datos/.test(sin(CLI.textoContexto())));
  CLI._setUso({ prompt: 3000, gen: 400, ctx: 8192 }); let x = sin(CLI.textoContexto());
  assert(x.includes('3400 / 8192 tokens (41 %)') && x.includes('prompt 3000 + respuesta 400') && !x.includes('casi lleno'), x);
  CLI._setUso({ prompt: 6000, gen: 200, ctx: 8192 }); x = sin(CLI.textoContexto()); assert(x.includes('(75 %)') && x.includes('casi lleno'), x);
  CLI._setUso({ prompt: 6143, gen: 0, ctx: 8192 }); assert(!sin(CLI.textoContexto()).includes('casi lleno'));       // 74,99 %: el aviso salta justo en 6144 tokens
  CLI._setUso({ prompt: 6144, gen: 0, ctx: 8192 }); assert(sin(CLI.textoContexto()).includes('casi lleno'));
  CLI._setUso(null);
});
t('CLI: chatStream manda hilos/keep_alive/num_ctx del modo, aplica la skill y guarda prompt_eval_count + eval_count', async () => {
  let cuerpo = null;
  const srv = await servidor((req, res) => {
    let b = ''; req.on('data', d => b += d); req.on('end', () => {
      if (req.url === '/api/show') { res.setHeader('content-type', 'application/json'); return res.end(JSON.stringify({ model_info: LLAMA3B, capabilities: ['completion'] })); }
      if (req.url === '/api/tags') return res.end(JSON.stringify({ models: [{ name: 'llama3.2:3b', size: 2e9 }] }));
      cuerpo = JSON.parse(b);
      res.write(JSON.stringify({ message: { role: 'assistant', content: 'Ho' }, done: false }) + '\n');
      res.end(JSON.stringify({ message: { role: 'assistant', content: 'la' }, done: true, prompt_eval_count: 123, eval_count: 45 }) + '\n');
    });
  });
  const oc = process.stdout.write; let salida = ''; process.stdout.write = s => { salida += s; return true; };
  try {
    CLI._setHost(srv.url);
    const sk = SK.validarSkill({ id: 'tr', nombre: 'T', sistema: 'Traduce a {{idioma}}.', parametros: { temperature: 0.2, num_ctx: 999999 }, ejemplos: [{ user: 'hi', assistant: 'hola' }], variables: [{ id: 'idioma', nombre: 'I', defecto: 'español' }] }).skill;
    const cfg = { modelo: 'llama3.2:3b', ahorro: true, sistema: 'Sé breve.', temp: 0.7, memoria: 'q8', _skill: sk, _vars: {} };
    const txt = await CLI.chatStream(cfg, [{ role: 'user', content: 'hello' }], new AbortController());
    process.stdout.write = oc;
    assert.strictEqual(txt, 'Hola'); assert.strictEqual(salida, 'Hola');
    assert.strictEqual(cuerpo.keep_alive, '5m'); assert(cuerpo.options.num_thread >= 2); assert(cuerpo.options.num_ctx <= 8192 && cuerpo.options.num_ctx >= 2048, JSON.stringify(cuerpo.options));
    assert.strictEqual(cuerpo.options.temperature, 0.2);                                                         // la skill manda sobre --temp por defecto
    assert.deepStrictEqual(cuerpo.messages.map(m => m.role), ['system', 'user', 'assistant', 'user']);
    assert.strictEqual(cuerpo.messages[0].content, 'Sé breve.\n\nTraduce a español.');
    const sin = c => c.replace(/\u001b\[[0-9;]*m/g, ''); assert(sin(CLI.textoContexto()).includes('168 /'), sin(CLI.textoContexto()));
    const cfg2 = { ...cfg, ahorro: false, _skill: null }; await (async () => { process.stdout.write = () => true; try { await CLI.chatStream(cfg2, [{ role: 'user', content: 'x' }], new AbortController()); } finally { process.stdout.write = oc; } })();
    assert.strictEqual(cuerpo.keep_alive, '10m'); assert(cuerpo.options.num_ctx <= 16384);
  } finally { process.stdout.write = oc; CLI._setHost('http://127.0.0.1:11434'); await srv.close(); }
});
t('CLI: errores de /api/chat en español', async () => {
  const srv = await servidor((req, res) => {
    if (req.url === '/api/show') return res.end('{}'); if (req.url === '/api/tags') return res.end('{"models":[]}');
    res.statusCode = 404; res.end(JSON.stringify({ error: "model 'nada:1b' not found" }));
  });
  try { CLI._setHost(srv.url); await assert.rejects(CLI.chatStream({ modelo: 'nada:1b', ahorro: true, temp: 0.7, memoria: 'q8' }, [{ role: 'user', content: 'x' }], new AbortController()), /«nada:1b» no está instalado/); }
  finally { CLI._setHost('http://127.0.0.1:11434'); await srv.close(); }
});
t('CLI: parseArgs (--web, -s, --var repetido)', () => {
  const a = CLI.parseArgs(['--web', '-s', 'traductor', '--var', 'idioma=francés', '--var', 'x=1', 'hola', 'mundo']);
  assert.strictEqual(a.flags.web, true); assert.strictEqual(a.flags.skill, 'traductor'); assert.deepStrictEqual(a.flags.var, ['idioma=francés', 'x=1']); assert.deepStrictEqual(a._, ['hola', 'mundo']);
});

t('Equipo: estimar velocidad y recomendar según GPU y RAM', () => {
  const E = require('../equipo.js');
  const hw = { gpu: { nombre: 'NVIDIA GeForce RTX 3060 Ti', vram_gb: 8, bw_gbs: E.bwGpu('NVIDIA GeForce RTX 3060 Ti', 8), aceleracion: true }, ram: { total_gb: 32, mts: 2133, canales: 2, bw_gbs: 34.1 }, cpu: { nombre: 'i7-10700F', hilos: 16 } };
  const v = (tag, disco_gb, params) => ({ tag, disco_gb, params });
  const p = E.estimar(v('qwen2.5:3b', 1.9, '3B'), hw), g = E.estimar(v('qwen2.5:14b', 9, '14B'), hw), oss = E.estimar(v('gpt-oss:20b', 13, '21B'), hw), xl = E.estimar(v('llama3.3:70b', 43, '70B'), hw);
  assert(p.tps > g.tps && p.nivel === 'rapido', JSON.stringify(p));
  assert.strictEqual(g.nivel, 'lento'); assert(oss.tps > g.tps, 'el MoE debe ir más rápido que un denso más pequeño'); assert.strictEqual(xl.nivel, 'nocabe');
  const r = E.recomendar([{ id: 'q', variantes: [v('qwen2.5:3b', 1.9, '3B'), v('qwen2.5:7b', 4.7, '7B'), v('qwen2.5:14b', 9, '14B')] }], hw);
  assert(r.length && r.every((x) => x.tps >= 12) && r[0].tag === 'qwen2.5:7b', JSON.stringify(r));
  assert(/3060 Ti/.test(E.resumen(hw)));
  assert(E.consejos({ ...hw, ram: { ...hw.ram, max_mts: 3200 } }).some((c) => /XMP/.test(c)));
});
t('CLI: recetas personalizadas', () => {
  assert.throws(() => CLI.recetaNueva({ nombre: 'zen-py', tema: 'algo largo', base: 'x' }), /ejemplo/);
  assert.throws(() => CLI.recetaNueva({ nombre: 'zen-x', tema: 'cocina española', base: 'qwen2.5:7b' }), /documentación/);
  const R = CLI.recetaNueva({ nombre: 'Cocina', tema: 'cocina española casera', base: 'qwen2.5:7b', fuentes: ['https://ejemplo.org/a', 'ftp://no'] });
  assert.strictEqual(R.nombre, 'zen-cocina'); assert.strictEqual(R.tipo, 'qa'); assert.strictEqual(R.profesor, 'qwen2.5:7b');
  assert.deepStrictEqual(R.fuentes, ['https://ejemplo.org/a']); assert(R.constitucion.length > 3); assert(/cocina/.test(R.sistema));
  assert(CLI.recetasTodas()['zen-py']);
});

(async () => {
  let fallos = 0;
  for (const [n, f] of tests) {
    try { await f(); console.log('  ok   ' + n); } catch (e) { fallos++; console.log('  FALLA ' + n + '\n       ' + String(e && e.stack || e).split('\n').slice(0, 6).join('\n       ')); }
  }
  console.log('\n' + (tests.length - fallos) + '/' + tests.length + ' pruebas correctas');
  process.exit(fallos ? 1 : 0);
})();
