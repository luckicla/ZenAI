'use strict';
// Pruebas de OpenCode (sin red y sin OpenCode de verdad): node app/test/opencode.test.js
// Un binario falso (script de node) imita «opencode --version», «run --help» y «run --format json».
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
const APP = path.join(__dirname, '..');
const OC = require(path.join(APP, 'opencode.js'));
const tests = []; const t = (n, f) => tests.push([n, f]);
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'zenai-oc-'));
const MCP = { command: ['/app/zenai', '/app/cli/zenai.js', 'mcp'], environment: { ELECTRON_RUN_AS_NODE: '1' } };

// ---------- configuración ----------
t('config v1: proveedor Ollama, modelos, principal, pequeño, contexto y MCP de zenai', () => {
  const c = OC.construirConfig({ host: 'http://127.0.0.1:11434', modelos: ['qwen2.5-coder:14b-ctx32k', 'zen-yo:latest', 'nomic-embed-text:latest', 'llama3.2:3b'], principal: 'qwen2.5-coder:14b-ctx32k', pequeno: 'qwen2.5-coder:7b', contexto: 32768, mcp: MCP });
  assert.strictEqual(c.$schema, 'https://opencode.ai/config.json');
  const p = c.provider.ollama;
  assert.strictEqual(p.npm, '@ai-sdk/openai-compatible');
  assert.strictEqual(p.options.baseURL, 'http://127.0.0.1:11434/v1');
  assert.deepStrictEqual(Object.keys(p.models).sort(), ['llama3.2:3b', 'qwen2.5-coder:14b-ctx32k', 'qwen2.5-coder:7b', 'zen-yo:latest']);   // sin embeddings, con el pequeño aunque no venga en la lista
  assert.deepStrictEqual(p.models['qwen2.5-coder:14b-ctx32k'].limit, { context: 32768, output: 8192 });
  assert(!p.models['llama3.2:3b'].limit, 'solo principal y pequeño llevan límite');
  assert.strictEqual(c.model, 'ollama/qwen2.5-coder:14b-ctx32k');
  assert.strictEqual(c.small_model, 'ollama/qwen2.5-coder:7b');
  assert.deepStrictEqual(c.mcp.zenai, { type: 'local', command: MCP.command, environment: MCP.environment, enabled: true });
});
t('config v2: providers/settings, agents.title y mcp.servers', () => {
  const c = OC.construirConfig({ formato: 'v2', host: 'http://192.168.1.5:11434/', modelos: ['a:1b'], principal: 'a:1b', pequeno: 'a:1b', mcp: MCP });
  assert.strictEqual(c.providers.ollama.settings.baseURL, 'http://192.168.1.5:11434/v1');
  assert(!c.provider && !c.small_model);
  assert.strictEqual(c.agents.title.model, 'ollama/a:1b');
  assert.deepStrictEqual(c.mcp.servers.zenai, { type: 'local', command: MCP.command, environment: MCP.environment });
  assert.strictEqual(OC.baseURL('no es una url'), 'http://127.0.0.1:11434/v1');
});
t('fusión: objetos mezclados, listas sustituidas; permisos del chat encima de la configuración', () => {
  const base = OC.construirConfig({ modelos: ['x:1b'], principal: 'x:1b', pequeno: 'x:1b', mcp: MCP });
  const f = OC.fusionar(base, OC.permisos('v1', { editar: true }));
  assert.deepStrictEqual(f.permission, { edit: 'allow', bash: 'deny', webfetch: 'allow' });
  assert.strictEqual(f.provider.ollama.options.baseURL, base.provider.ollama.options.baseURL);
  assert.deepStrictEqual(OC.fusionar({ a: { b: 1, c: [1, 2] }, d: 1 }, { a: { c: [3] }, e: 2, d: undefined }), { a: { b: 1, c: [3] }, d: 1, e: 2 });
  assert.deepStrictEqual(OC.permisos('v1').permission.edit, 'deny');
  assert(OC.permisos('v2', { editar: false }).permissions.some(r => r.action === 'shell' && r.effect === 'deny'));
  const env = OC.entornoConfig({ archivo: '/h/.zenai/opencode.json', config: base, extra: OC.permisos('v1') });
  assert.strictEqual(env.OPENCODE_CONFIG, '/h/.zenai/opencode.json');
  assert.strictEqual(JSON.parse(env.OPENCODE_CONFIG_CONTENT).permission.edit, 'deny');
  assert(!base.permission, 'la configuración guardada no lleva los permisos del chat');
});
t('modelos: recomendación según el equipo y copias con contexto', () => {
  const rapido = { tps: 40, cabe: true }, lento = { tps: 4, cabe: true }, no = { tps: 1, cabe: false };
  assert.strictEqual(OC.recomendar({ estimaciones: { 'qwen3-coder:30b': rapido, 'qwen2.5-coder:14b': rapido, 'qwen2.5-coder:7b': rapido } }).principal, 'qwen3-coder:30b');
  const m = OC.recomendar({ estimaciones: { 'qwen3-coder:30b': no, 'qwen2.5-coder:14b': { tps: 15, cabe: true }, 'qwen2.5-coder:7b': rapido }, instalados: ['qwen2.5-coder:7b'] });
  assert.deepStrictEqual([m.principal, m.pequeno, m.faltan], ['qwen2.5-coder:14b', 'qwen2.5-coder:7b', ['qwen2.5-coder:14b']]);
  assert.strictEqual(OC.recomendar({}).principal, 'qwen2.5-coder:14b');   // sin datos del equipo
  const p = OC.recomendar({ estimaciones: { 'qwen3-coder:30b': no, 'qwen2.5-coder:14b': lento, 'qwen2.5-coder:7b': lento, 'qwen2.5-coder:3b': rapido } });
  assert.deepStrictEqual([p.principal, p.pequeno], ['qwen2.5-coder:14b', 'qwen2.5-coder:3b']);
  assert.strictEqual(OC.nombreContexto('qwen2.5-coder:14b', 32768), 'qwen2.5-coder:14b-ctx32k');
  assert.strictEqual(OC.nombreContexto('qwen2.5-coder:14b-ctx16k', 65536), 'qwen2.5-coder:14b-ctx64k');
  assert.strictEqual(OC.nombreContexto('zen-yo', 8192), 'zen-yo:latest-ctx8k');
  assert.strictEqual(OC.nombreContexto('huihui_ai/qwen3-coder-abliterated:30b', 16384), 'huihui_ai/qwen3-coder-abliterated:30b-ctx16k');
  assert(OC.esVarianteCtx('a:b-ctx8k') && !OC.esVarianteCtx('a:b'));
});

// ---------- eventos de «run --format json» ----------
const ev = (type, part, extra) => JSON.stringify({ type, timestamp: 1, sessionID: 'ses_abc123', part, ...extra });
t('eventos: texto, herramientas, pasos, sesión y tokens', () => {
  const T = OC.crearTraductor(), a = [];
  for (const l of [
    ev('step_start', { id: 'p1', type: 'step-start', snapshot: 'x' }),
    ev('tool_use', { id: 'p2', type: 'tool', callID: 'c1', tool: 'read', state: { status: 'completed', input: { filePath: '/p/app.js' }, output: 'contenido', title: 'app.js', time: { start: 10, end: 1260 } } }),
    ev('tool_use', { id: 'p3', type: 'tool', callID: 'c2', tool: 'zenai_mi_info', state: { status: 'error', input: { consulta: 'nombre' }, error: 'falló' } }),
    ev('step_finish', { id: 'p4', type: 'step-finish', reason: 'tool-calls', tokens: { input: 100, output: 20, reasoning: 5, cache: { read: 50, write: 0 } } }),
    ev('text', { id: 'p5', type: 'text', text: 'Hola, ' }),
    ev('text', { id: 'p5', type: 'text', text: 'Hola, mundo' }),          // el mismo trozo, completo: solo lo nuevo
    ev('reasoning', { id: 'p6', type: 'reasoning', text: 'pienso' }),
    ev('step_finish', { id: 'p7', type: 'step-finish', reason: 'stop', tokens: { input: 30, output: 10 } }),
  ]) a.push(...T.linea(l));
  assert.deepStrictEqual(a.filter(x => x.tipo === 'sesion'), [{ tipo: 'sesion', id: 'ses_abc123' }]);
  assert.strictEqual(a.filter(x => x.tipo === 'texto').map(x => x.texto).join(''), 'Hola, mundo');
  assert.strictEqual(a.find(x => x.tipo === 'pensando').texto, 'pienso');
  const h = a.filter(x => x.tipo === 'herramienta');
  assert.deepStrictEqual(h.map(x => [x.nombre, x.estado, x.ms]), [['read', 'ok', 1250], ['zenai_mi_info', 'err', 0]]);
  assert.strictEqual(h[1].salida, 'falló');
  assert.strictEqual(OC.etiqueta('read', { filePath: '/p/app.js' }), 'Leer: /p/app.js');
  assert.strictEqual(OC.etiqueta('zenai_mi_info', { consulta: 'nombre' }), 'ZenAI · mi_info: nombre');
  assert.deepStrictEqual(T.estado.tokens, { input: 130, output: 35, cache: 50 });
  assert.strictEqual(T.estado.razon, 'stop');
  const it = OC.aTrozo(h[0]);
  assert.strictEqual(it.message.ztool.key, 'c1'); assert.strictEqual(it.message.ztool.oc, true); assert.strictEqual(it.message.ztool.status, 'ok');
  assert.strictEqual(OC.aTrozo(h[1]).message.ztool.err, 'falló');
});
t('eventos: basura, JSON raro, errores y formato del servidor (message.part.updated)', () => {
  const T = OC.crearTraductor();
  assert.deepStrictEqual(T.linea(''), []);
  assert.deepStrictEqual(T.linea('\x1b[32mINFO\x1b[0m arrancando'), [{ tipo: 'bruto', texto: 'INFO arrancando' }]);
  assert.strictEqual(T.linea('{roto')[0].tipo, 'bruto');
  assert.strictEqual(T.linea('[1,2]')[0].tipo, 'bruto');
  assert.strictEqual(T.linea('null')[0].tipo, 'bruto');
  assert.strictEqual(T.linea('{"type":"cosa_nueva","x":1}')[0].tipo, 'otro');
  assert.strictEqual(T.linea('{"type":"text","part":{"type":"text"}}').length, 0);   // sin texto: nada
  assert.strictEqual(T.linea('{"type":"tool_use","part":{"type":"tool","tool":"bash","state":"raro"}}')[0].estado, 'ok');
  const e = T.linea(JSON.stringify({ type: 'error', sessionID: 'ses_zz99', error: { name: 'ProviderModelNotFoundError', data: { message: 'Model not found: ollama/x' } } }));
  assert.deepStrictEqual(e.map(x => x.tipo), ['sesion', 'error']);
  assert.strictEqual(T.estado.error, 'Model not found: ollama/x');
  const s = T.linea(JSON.stringify({ type: 'message.part.updated', properties: { part: { id: 'q1', sessionID: 'ses_zz99', type: 'text', text: 'desde el servidor' } } }));
  assert.deepStrictEqual(s, [{ tipo: 'texto', texto: 'desde el servidor' }]);
  assert.deepStrictEqual(T.linea('{"type":"text","sessionID":"../../etc","text":"hola"}'), [{ tipo: 'texto', texto: 'hola' }]);   // id de sesión raro: se ignora
  assert(/Ajustes › OpenCode/.test(OC.errorAmable('ProviderModelNotFoundError: x')));
  assert(/Ollama/.test(OC.errorAmable('connect ECONNREFUSED 127.0.0.1:11434')));
});
t('argumentos de run y lanzamiento en Windows', () => {
  assert.deepStrictEqual(OC.argsRun({ prompt: 'hola', modelo: 'q:7b', sesion: 'ses_1234' }), ['run', '--format', 'json', '--model', 'ollama/q:7b', '--session', 'ses_1234', 'hola']);
  assert.deepStrictEqual(OC.argsRun({ prompt: '-v ¿qué?' }).slice(-1), [' -v ¿qué?']);
  assert.deepStrictEqual(OC.argsRun({ prompt: 'x', sesion: 's_123', cap: { json: true, sesion: false, modelo: true } }), ['run', '--format', 'json', 'x']);
  const w = OC.prepararSpawn('C:\\npm\\opencode.cmd', ['run', 'hola\n"mundo" & x'], 'win32');
  assert.strictEqual(w.shell, true); assert.strictEqual(w.args[1], '"hola mundo   x"');
  assert.deepStrictEqual(OC.prepararSpawn('/usr/bin/opencode', ['run', 'a\nb'], 'linux'), { cmd: '/usr/bin/opencode', args: ['run', 'a\nb'], shell: false });
  const cap = OC.capacidades('opencode run [message..]\n  --continue\n  -s, --session\n  -m, --model\n  --format  format: default | json');
  assert.deepStrictEqual(cap, { json: true, sesion: true, continuar: true, modelo: true, dir: false });
  assert.strictEqual(OC.capacidades('opencode run [message..]').json, false);
});
t('terminal: script y órdenes por sistema', () => {
  const sh = OC.scriptTerminal({ plat: 'linux', bin: '/h/.opencode/bin/opencode', dir: "/h/mi proyecto'", env: { OPENCODE_CONFIG: '/h/.zenai/opencode.json', OPENCODE_CONFIG_CONTENT: '{"a":"b\'c"}' } });
  assert(sh.includes("cd '/h/mi proyecto'\\'''"));
  assert(sh.includes("export OPENCODE_CONFIG_CONTENT='{\"a\":\"b'\\''c\"}'"));
  const cmd = OC.scriptTerminal({ plat: 'win32', bin: 'C:\\x\\opencode.exe', dir: 'C:\\p 100%', env: { OPENCODE_CONFIG: 'C:\\h\\opencode.json' } });
  assert(cmd.includes('cd /d "C:\\p 100%%"') && cmd.includes('set "OPENCODE_CONFIG=C:\\h\\opencode.json"'));
  assert.strictEqual(OC.comandoTerminal({ plat: 'win32', script: 'C:\\a.cmd', dir: 'C:\\p' })[0].args.join(' '), '/c start "OpenCode" cmd.exe /k "C:\\a.cmd"');
  assert(/do script "sh " & quoted form of "\/h\/a\.sh"/.test(OC.comandoTerminal({ plat: 'darwin', script: '/h/a.sh' })[0].args[1]));
  const lx = OC.comandoTerminal({ plat: 'linux', script: '/h/a.sh', dir: '/p' }).map(x => x.cmd);
  assert.deepStrictEqual(lx.slice(0, 3), ['x-terminal-emulator', 'gnome-terminal', 'konsole']);
});
t('instalación: npm primero (con plan B sin permisos), si no el script oficial o scoop', () => {
  const a = OC.planInstalacion({ plat: 'darwin', npm: '/usr/local/bin/npm', curl: '/usr/bin/curl', bash: '/bin/bash', home: '/h' });
  assert.deepStrictEqual(a.map(x => x.texto), ['npm install -g opencode-ai', 'npm install -g --prefix /h/.zenai/opencode opencode-ai', 'curl -fsSL https://opencode.ai/install | bash']);
  assert.deepStrictEqual(OC.planInstalacion({ plat: 'linux', curl: '/c', bash: '/b' }).map(x => x.cmd), ['/b']);
  assert.deepStrictEqual(OC.planInstalacion({ plat: 'win32', scoop: 'C:\\s.cmd', curl: '/c', bash: '/b' }).map(x => x.texto), ['scoop install opencode']);
  assert.deepStrictEqual(OC.planInstalacion({ plat: 'win32' }), []);
  return OC.instalar({ pasos: [] }).then(() => assert.fail('debía fallar'), e => assert(/Node\.js/.test(e.message)));
});

// ---------- binario falso ----------
const FALSO = `#!/usr/bin/env node
const a = process.argv.slice(2);
if (a[0] === '--version') { console.log('1.4.2'); process.exit(0); }
if (a[0] === 'run' && a.includes('--help')) { console.log('opencode run [message..]\\n  -s, --session\\n  -m, --model\\n  --format'); process.exit(0); }
if (a[0] === 'run') {
  const msg = a[a.length - 1], ses = a.includes('--session') ? a[a.indexOf('--session') + 1] : 'ses_nueva01';
  if (msg === 'rompe') { console.error('Error: algo fue mal'); process.exit(3); }
  if (!a.includes('--format')) { console.log('Respuesta en texto plano'); process.exit(0); }
  const e = (type, part) => console.log(JSON.stringify({ type, timestamp: Date.now(), sessionID: ses, part }));
  console.log('aviso: esto no es JSON');
  e('step_start', { id: 'a', type: 'step-start' });
  e('tool_use', { id: 'b', type: 'tool', callID: 'k1', tool: 'list', state: { status: 'completed', input: { path: process.cwd() }, output: 'x.js', time: { start: 1, end: 2 } } });
  process.stdout.write(JSON.stringify({ type: 'text', sessionID: ses, part: { id: 't', type: 'text', text: 'Recibido: ' + msg + ' · ' + (process.env.OPENCODE_CONFIG_CONTENT ? 'con config' : 'sin config') } }));
  setTimeout(() => { console.log('\\n' + JSON.stringify({ type: 'step_finish', sessionID: ses, part: { type: 'step-finish', reason: 'stop', tokens: { input: 7, output: 3 } } })); }, 30);
  return;
}
process.exit(1);
`;
function binFalso() {
  const d = tmp(), bin = path.join(d, 'bin'); fs.mkdirSync(bin);
  const f = path.join(bin, 'opencode'); fs.writeFileSync(f, FALSO, { mode: 0o755 });
  return { d, bin, f };
}
const unix = process.platform !== 'win32';
t('detección con un binario falso en el PATH y en ~/.opencode/bin', async () => {
  if (!unix) return;
  const { d, bin, f } = binFalso();
  const env = { PATH: bin + ':' + path.dirname(process.execPath) + ':/usr/bin:/bin' };
  assert.strictEqual(OC.buscarEnPath('opencode', env), f);
  assert.deepStrictEqual(await OC.detectar({ home: d, env, plat: 'linux' }), { bin: f, version: '1.4.2', major: 1 });
  const home = tmp(); fs.mkdirSync(path.join(home, '.opencode', 'bin'), { recursive: true }); fs.copyFileSync(f, path.join(home, '.opencode', 'bin', 'opencode')); fs.chmodSync(path.join(home, '.opencode', 'bin', 'opencode'), 0o755);
  const envSin = { PATH: path.dirname(process.execPath) + ':/usr/bin:/bin' };
  assert.strictEqual((await OC.detectar({ home, env: envSin, plat: 'linux' })).bin, path.join(home, '.opencode', 'bin', 'opencode'));
  assert.strictEqual(await OC.detectar({ home: tmp(), env: envSin, plat: 'linux' }), null);
  const amp = OC.entorno({ PATH: '/usr/bin' }, { home: '/h', plat: 'darwin' }).PATH.split(':');
  assert(amp[0] === '/usr/bin' && amp.includes('/h/.opencode/bin') && amp.includes('/opt/homebrew/bin'));
  const h = await OC.ejecutarSimple(f, ['run', '--help'], { env });
  assert.strictEqual(OC.capacidades(h.out).json, true);
});
t('chat con el binario falso: streaming, herramienta, sesión, tokens y salida en bruto', async () => {
  if (!unix) return;
  const { f } = binFalso(), cwd = tmp();
  const env = { PATH: path.dirname(process.execPath) + ':/usr/bin:/bin', ...OC.entornoConfig({ config: { a: 1 } }) };
  const trozos = [], send = x => trozos.push(...x.items);
  const r = await OC.ejecutarOpenCode({ bin: f, args: OC.argsRun({ prompt: 'hola', modelo: 'q:7b' }), cwd, env, send });
  assert.strictEqual(r.code, 0); assert.strictEqual(r.sid, 'ses_nueva01'); assert.deepStrictEqual(r.tokens, { input: 7, output: 3, cache: 0 });
  assert.strictEqual(trozos.map(x => x.message.content).join(''), 'Recibido: hola · con config');
  const tool = trozos.find(x => x.message.ztool).message.ztool;
  assert.strictEqual(tool.name, 'list'); assert.strictEqual(fs.realpathSync(tool.args.path), fs.realpathSync(cwd));
  assert(r.bruto.includes('aviso: esto no es JSON'));
  // sigue la sesión
  const t2 = []; const r2 = await OC.ejecutarOpenCode({ bin: f, args: OC.argsRun({ prompt: 'otra', sesion: r.sid }), cwd, env, send: x => t2.push(...x.items) });
  assert.strictEqual(r2.sid, 'ses_nueva01');
  // sin --format: la respuesta llega en texto plano y se muestra tal cual
  const t3 = []; const r3 = await OC.ejecutarOpenCode({ bin: f, args: ['run', 'hola'], cwd, env, send: x => t3.push(...x.items) });
  assert.strictEqual(r3.reconocidos, 0); assert.strictEqual(t3[0].message.content, 'Respuesta en texto plano');
  // error: código distinto de 0 y stderr
  const r4 = await OC.ejecutarOpenCode({ bin: f, args: OC.argsRun({ prompt: 'rompe' }), cwd, env, send: () => {} });
  assert.strictEqual(r4.code, 3); assert(/algo fue mal/.test(OC.errorAmable(r4.err)));
  // cancelar
  const ac = new AbortController(); const p5 = OC.ejecutarOpenCode({ bin: process.execPath, args: ['-e', 'setTimeout(()=>{},10000)'], cwd, env, send: () => {}, signal: ac.signal });
  setTimeout(() => ac.abort(), 50); const r5 = await p5; assert.notStrictEqual(r5.code, 0);
  // binario que no existe
  const r6 = await OC.ejecutarOpenCode({ bin: path.join(cwd, 'no-existe'), args: ['run'], cwd, env, send: () => {} });
  assert.strictEqual(r6.code, -1);
});
t('instalar: ejecuta pasos con registro y pasa al siguiente si uno falla', async () => {
  const lineas = [];
  const r = await OC.instalar({ pasos: [{ cmd: process.execPath, args: ['-e', 'console.log("primero");process.exit(2)'], texto: 'uno' }, { cmd: process.execPath, args: ['-e', 'console.error("segundo ok")'], texto: 'dos' }], env: process.env, log: l => lineas.push(l) });
  assert.strictEqual(r.ok, true); assert.strictEqual(r.paso.texto, 'dos');
  assert.deepStrictEqual(lineas, ['$ uno', 'primero', '(terminó con código 2)', '$ dos', 'segundo ok']);
});
t('app: opencode.js y zopencode.js en el paquete; node --check', () => {
  const files = JSON.parse(fs.readFileSync(path.join(APP, 'package.json'), 'utf8')).build.files;
  assert(files.includes('opencode.js') && files.includes('zopencode.js'));
  const { spawnSync } = require('child_process');
  for (const f of ['opencode.js', 'zopencode.js', 'main.js', 'app.js', 'zweb.js']) { const p = spawnSync(process.execPath, ['--check', path.join(APP, f)], { encoding: 'utf8' }); assert.strictEqual(p.status, 0, f + ': ' + p.stderr); }
});

(async () => {
  let ok = 0;
  for (const [n, f] of tests) {
    try { await f(); ok++; console.log('  ok   ' + n); } catch (e) { console.log('  FALLO ' + n + '\n       ' + (e && e.stack || e).split('\n').slice(0, 6).join('\n       ')); }
  }
  console.log('\n' + ok + '/' + tests.length + ' pruebas correctas');
  process.exit(ok === tests.length ? 0 : 1);
})();
