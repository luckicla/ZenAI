'use strict';
// Pruebas de Strata (sin red y sin Strata de verdad): node app/test/strata.test.js
// Se monta un paquete falso «strata-mcp» con su package.json y un dist/cli.js que habla MCP por stdio.
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
const { spawn, spawnSync } = require('child_process');
const APP = path.join(__dirname, '..');
const ST = require(path.join(APP, 'strata.js'));
const OC = require(path.join(APP, 'opencode.js'));
const tests = []; const t = (n, f) => tests.push([n, f]);
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'zenai-st-'));
const WIN = process.platform === 'win32';

// servidor MCP falso: responde initialize y tools/list, y en tools/call devuelve el valor de GEMINI_API_KEY que ve
const CLI = `#!/usr/bin/env node
let b='';process.stdin.on('data',d=>{b+=d;let i;while((i=b.indexOf('\\n'))>=0){const l=b.slice(0,i);b=b.slice(i+1);if(!l.trim())continue;const m=JSON.parse(l);
const r=x=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:m.id,result:x})+'\\n');
if(m.method==='initialize')r({protocolVersion:'2024-11-05',capabilities:{tools:{}},serverInfo:{name:'strata',version:'2.3.0'}});
else if(m.method==='tools/list')r({tools:[{name:'store_memory'},{name:'search_history'}]});
else if(m.method==='tools/call')r({content:[{type:'text',text:'gemini='+JSON.stringify(process.env.GEMINI_API_KEY)}]});}});
`;
function paquete(dir, version = '2.3.0', name = 'strata-mcp') {
  fs.mkdirSync(path.join(dir, 'dist'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name, version }));
  fs.writeFileSync(path.join(dir, 'dist', 'cli.js'), CLI, { mode: 0o755 });
  return dir;
}
// npm -g en Mac/Linux: <prefijo>/lib/node_modules/strata-mcp y <prefijo>/bin/strata → enlace a dist/cli.js
function instalacionUnix(prefijo, version) {
  const p = paquete(path.join(prefijo, 'lib', 'node_modules', 'strata-mcp'), version);
  fs.mkdirSync(path.join(prefijo, 'bin'), { recursive: true });
  const bin = path.join(prefijo, 'bin', 'strata');
  fs.symlinkSync(path.join(p, 'dist', 'cli.js'), bin);
  return { bin, p };
}
const nodeFalso = v => async () => ({ code: 0, out: v + '\n', err: '' });
const envCon = (...dirs) => ({ PATH: [...dirs, path.dirname(process.execPath)].join(path.delimiter) });

t('carpetaPaquete: enlace de npm -g, prefijo sin enlace y atajo .cmd de Windows', () => {
  const d = tmp();
  if (!WIN) {
    const { bin, p } = instalacionUnix(path.join(d, 'g'));
    assert.deepStrictEqual(ST.carpetaPaquete(bin, 'linux'), { dir: fs.realpathSync(p), version: '2.3.0' });
    // copia en vez de enlace (algunos gestores): se busca en <prefijo>/lib/node_modules
    const pre = path.join(d, 'c'); paquete(path.join(pre, 'lib', 'node_modules', 'strata-mcp'), '2.0.1');
    fs.mkdirSync(path.join(pre, 'bin')); fs.writeFileSync(path.join(pre, 'bin', 'strata'), '#!/bin/sh\n', { mode: 0o755 });
    assert.strictEqual(ST.carpetaPaquete(path.join(pre, 'bin', 'strata'), 'linux').version, '2.0.1');
  }
  const w = path.join(d, 'npm'); paquete(path.join(w, 'node_modules', 'strata-mcp'), '2.1.0'); fs.writeFileSync(path.join(w, 'strata.cmd'), '@echo off\n');
  assert.strictEqual(ST.carpetaPaquete(path.join(w, 'strata.cmd'), 'win32').version, '2.1.0');
  // otro paquete con el mismo comando: no vale
  const o = path.join(d, 'otro'); paquete(path.join(o, 'node_modules', 'strata-mcp'), '1.0.0', 'strata-otro'); fs.writeFileSync(path.join(o, 'strata.cmd'), '');
  assert.strictEqual(ST.carpetaPaquete(path.join(o, 'strata.cmd'), 'win32'), null);
});

t('detectar: encuentra Strata en el PATH, comprueba Node y la versión', async () => {
  if (WIN) return;
  const d = tmp(), { bin } = instalacionUnix(path.join(d, 'g'));
  const env = envCon(path.join(d, 'g', 'bin'));
  const r = await ST.detectar({ home: d, env, plat: 'linux', ejecutar: nodeFalso('v20.11.1') });
  assert.strictEqual(r.bin, bin); assert.strictEqual(r.version, '2.3.0'); assert.strictEqual(r.major, 2);
  assert.strictEqual(r.cli, path.join(fs.realpathSync(path.join(d, 'g', 'lib', 'node_modules', 'strata-mcp')), 'dist', 'cli.js'));
  assert(r.node && r.nodeOk && r.compatible); assert(ST.usable(r)); assert.strictEqual(ST.problema(r), '');
  // Node viejo
  const viejo = await ST.detectar({ home: d, env, plat: 'linux', ejecutar: nodeFalso('v18.19.0') });
  assert(!ST.usable(viejo)); assert(/Node\.js 20/.test(ST.problema(viejo)) && /18\.19\.0/.test(ST.problema(viejo)));
  // versión mayor sin probar
  const d3 = tmp(); instalacionUnix(path.join(d3, 'g'), '3.0.0');
  const v3 = await ST.detectar({ home: d3, env: envCon(path.join(d3, 'g', 'bin')), plat: 'linux', ejecutar: nodeFalso('v22.1.0') });
  assert(!ST.usable(v3)); assert(/Reinstalar/.test(ST.problema(v3)));
  // sin instalar
  const vacio = tmp();
  assert.strictEqual(await ST.detectar({ home: vacio, env: { PATH: vacio }, plat: 'linux', ejecutar: nodeFalso('v20.0.0') }), null);
  assert(/no está instalado/.test(ST.problema(null)));
});

t('detectar: instalación en ~/.zenai/strata (npm sin permisos) aunque no esté en el PATH', async () => {
  if (WIN) return;
  const d = tmp(); instalacionUnix(path.join(d, '.zenai', 'strata'));
  const r = await ST.detectar({ home: d, env: envCon(), plat: 'linux', ejecutar: nodeFalso('v20.11.1') });
  assert(r && r.bin === path.join(d, '.zenai', 'strata', 'bin', 'strata'));
});

t('plan de instalación: npm -g con la versión mayor fijada y respaldo en ~/.zenai/strata', async () => {
  const p = ST.planInstalacion({ npm: '/usr/bin/npm', home: '/home/x' });
  assert.deepStrictEqual(p.map(x => x.args), [['install', '-g', 'strata-mcp@2'], ['install', '-g', '--prefix', path.join('/home/x', '.zenai', 'strata'), 'strata-mcp@2']]);
  assert.deepStrictEqual(ST.planInstalacion({ npm: null }), []);
  await assert.rejects(ST.instalar({ pasos: [] }), /Node\.js 20/);
});

const DET = { bin: '/g/bin/strata', dir: '/g/lib/node_modules/strata-mcp', cli: '/g/lib/node_modules/strata-mcp/dist/cli.js', version: '2.3.0', major: 2, node: '/usr/bin/node', nodeVersion: '20.11.1', nodeOk: true, compatible: true };
t('servidores MCP: Node del sistema + cli.js, sin clave de Gemini; nada si no se puede usar', () => {
  assert.deepStrictEqual(ST.servidorClaude(DET), { command: '/usr/bin/node', args: [DET.cli], env: { GEMINI_API_KEY: '', NO_COLOR: '1' } });
  assert.deepStrictEqual(ST.servidorOpenCode(DET), { type: 'local', command: ['/usr/bin/node', DET.cli], environment: { GEMINI_API_KEY: '', NO_COLOR: '1' }, enabled: true });
  assert.deepStrictEqual(ST.servidorOpenCode(DET, 'v2'), { type: 'local', command: ['/usr/bin/node', DET.cli], environment: { GEMINI_API_KEY: '', NO_COLOR: '1' } });
  assert.strictEqual(ST.servidorClaude({ ...DET, nodeOk: false }), null);
  assert.strictEqual(ST.servidorOpenCode(null), null);
});

t('OpenCode: Strata junto al MCP de zenai en v1 y v2; sin él, igual que antes', () => {
  const MCP = { command: ['/app/zenai', '/app/cli/zenai.js', 'mcp'], environment: { ELECTRON_RUN_AS_NODE: '1' } };
  const v1 = OC.construirConfig({ modelos: ['a:1b'], principal: 'a:1b', pequeno: 'a:1b', mcp: MCP, mcpExtra: { strata: ST.servidorOpenCode(DET) } });
  assert(v1.mcp.zenai && v1.mcp.zenai.enabled); assert.deepStrictEqual(v1.mcp.strata, ST.servidorOpenCode(DET));
  const v2 = OC.construirConfig({ formato: 'v2', modelos: ['a:1b'], principal: 'a:1b', pequeno: 'a:1b', mcp: MCP, mcpExtra: { strata: ST.servidorOpenCode(DET, 'v2') } });
  assert(v2.mcp.servers.zenai); assert.deepStrictEqual(v2.mcp.servers.strata, ST.servidorOpenCode(DET, 'v2'));
  const sin = OC.construirConfig({ modelos: ['a:1b'], principal: 'a:1b', pequeno: 'a:1b', mcp: MCP, mcpExtra: null });
  assert.deepStrictEqual(Object.keys(sin.mcp), ['zenai']);
  // no puede pisar el de zenai
  const pisa = OC.construirConfig({ modelos: ['a:1b'], principal: 'a:1b', pequeno: 'a:1b', mcp: MCP, mcpExtra: { zenai: { type: 'local', command: ['x'] } } });
  assert.deepStrictEqual(pisa.mcp.zenai.command, MCP.command);
});

t('ajustes: apagado por defecto y con archivos raros', () => {
  const d = tmp(), f = path.join(d, 'strata.json');
  assert.deepStrictEqual(ST.leerAjustes(f), { activo: false });
  fs.writeFileSync(f, '{roto'); assert.deepStrictEqual(ST.leerAjustes(f), { activo: false });
  fs.writeFileSync(f, JSON.stringify({ activo: 'si' })); assert.deepStrictEqual(ST.leerAjustes(f), { activo: false });
  fs.writeFileSync(f, JSON.stringify({ activo: true })); assert.deepStrictEqual(ST.leerAjustes(f), { activo: true });
});

t('de punta a punta: el servidor que se escribe en la configuración arranca, lista herramientas y no ve la clave de Gemini', async () => {
  if (WIN) return;
  const d = tmp(); instalacionUnix(path.join(d, 'g'));
  const det = await ST.detectar({ home: d, env: envCon(path.join(d, 'g', 'bin')), plat: 'linux' });   // Node de verdad
  assert(ST.usable(det), ST.problema(det));
  const s = ST.servidorClaude(det);
  const p = spawn(s.command, s.args, { env: { ...process.env, GEMINI_API_KEY: 'clave-secreta', ...s.env }, stdio: ['pipe', 'pipe', 'inherit'] });
  const resp = []; let b = '';
  const fin = new Promise((res, rej) => {
    const to = setTimeout(() => { p.kill(); rej(new Error('sin respuesta')); }, 8000);
    p.stdout.on('data', x => { b += x; let i; while ((i = b.indexOf('\n')) >= 0) { resp.push(JSON.parse(b.slice(0, i))); b = b.slice(i + 1); if (resp.length === 3) { clearTimeout(to); p.kill(); res(); } } });
  });
  for (const [id, method, params] of [[1, 'initialize', {}], [2, 'tools/list', {}], [3, 'tools/call', { name: 'search_history', arguments: { query: 'x' } }]]) p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  await fin;
  assert.strictEqual(resp[0].result.serverInfo.name, 'strata');
  assert.deepStrictEqual(resp[1].result.tools.map(x => x.name), ['store_memory', 'search_history']);
  assert.strictEqual(resp[2].result.content[0].text, 'gemini=""');
});

t('app: strata.js y zstrata.js en el paquete y cargados; node --check', () => {
  const files = JSON.parse(fs.readFileSync(path.join(APP, 'package.json'), 'utf8')).build.files;
  assert(files.includes('strata.js') && files.includes('zstrata.js'));
  assert(fs.readFileSync(path.join(APP, 'index.html'), 'utf8').includes('<script src="zstrata.js"></script>'));
  const main = fs.readFileSync(path.join(APP, 'main.js'), 'utf8');
  for (const h of ["'strata:estado'", "'strata:activar'", "'strata:instalar'"]) assert(main.includes(h), h);
  for (const f of ['strata.js', 'zstrata.js', 'main.js', 'app.js']) { const p = spawnSync(process.execPath, ['--check', path.join(APP, f)], { encoding: 'utf8' }); assert.strictEqual(p.status, 0, f + ': ' + p.stderr); }
});

(async () => {
  let ok = 0;
  for (const [n, f] of tests) {
    try { await f(); ok++; console.log('  ok   ' + n); } catch (e) { console.log('  FALLO ' + n + '\n       ' + (e && e.stack || e).split('\n').slice(0, 6).join('\n       ')); }
  }
  console.log('\n' + ok + '/' + tests.length + ' pruebas correctas');
  process.exit(ok === tests.length ? 0 : 1);
})();
