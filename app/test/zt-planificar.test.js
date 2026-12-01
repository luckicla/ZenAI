'use strict';
// Pruebas de Entrenar · Inicio: tabla de qué cabe según la memoria y validación del trabajo «entorno» (sin red ni GPU):
//   node app/test/zt-planificar.test.js
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), { spawnSync } = require('child_process');
const APP = path.join(__dirname, '..'), ROOT = path.join(APP, '..');
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'zenai-plan-'));
process.env.HOME = HOME; process.env.USERPROFILE = HOME;
const P = require(path.join(APP, 'zt-planificar-calc.js')), CLI = require(path.join(ROOT, 'cli', 'zenai.js'));

const tests = []; const t = (n, f) => tests.push([n, f]);
const nv = (vram, ram = 32) => ({ gpu: { marca: 'nvidia', nombre: 'NVIDIA', vram_gb: vram, aceleracion: true }, ram: { total_gb: ram } });
const fila = (plan, nombre) => plan.filas.find(f => f.tam.nombre === nombre);

t('8 GB (3060 Ti): QLoRA de 7-8B sí con ~2k; 14B no; LoRA 16 bits de 7-8B no', () => {
  const p = P.planificar(nv(8));
  assert.strictEqual(p.motivo, 'nvidia');
  const f = fila(p, '7-8B');
  assert.strictEqual(f.qlora.nivel, 'si'); assert.strictEqual(f.qlora.ctx, 2048);
  assert(f.qlora.vram > 5 && f.qlora.vram < 8, f.qlora.vram);
  assert.strictEqual(f.lora.nivel, 'no');
  assert(['justo', 'no'].includes(fila(p, '14B').qlora.nivel));
  assert.strictEqual(fila(p, '70B').qlora.nivel, 'no');
  assert.strictEqual(fila(p, '1,5B').qlora.nivel, 'si');
  assert.strictEqual(fila(p, '7-8B').ablit.nivel, 'justo');   // 16 GB de pesos: se reparte con la RAM
});
t('12 GB: 7-8B QLoRA con 8k; 14B justo; 32B no', () => {
  const p = P.planificar(nv(12));
  assert(fila(p, '7-8B').qlora.ctx >= 4096); assert.strictEqual(fila(p, '14B').qlora.nivel, 'justo'); assert.strictEqual(fila(p, '32B').qlora.nivel, 'no');
});
t('24 GB: 32B QLoRA justo, 14B sí, 70B no, LoRA de 7-8B sí', () => {
  const p = P.planificar(nv(24, 64));
  assert.strictEqual(fila(p, '32B').qlora.nivel, 'justo'); assert.strictEqual(fila(p, '14B').qlora.nivel, 'si');
  assert.strictEqual(fila(p, '70B').qlora.nivel, 'no'); assert.strictEqual(fila(p, '7-8B').lora.nivel, 'si');
  assert.strictEqual(fila(p, '7-8B').ablit.nivel, 'si');
});
t('80 GB: 70B QLoRA sí; 32B LoRA 16 bits justo o mejor; abliteration de 70B no cabe sola', () => {
  const p = P.planificar(nv(80, 128));
  assert.strictEqual(fila(p, '70B').qlora.nivel, 'si'); assert(fila(p, '32B').lora.nivel !== 'no');
  assert.notStrictEqual(fila(p, '70B').ablit.nivel, 'si');
});
t('más VRAM nunca empeora el resultado', () => {
  const orden = { no: 0, justo: 1, si: 2 };
  for (const m of ['qlora', 'lora', 'ablit']) for (let i = 0; i < 7; i++) {
    let antes = -1, ctxAntes = -1;
    for (const v of [4, 6, 8, 12, 16, 24, 48, 80]) { const c = P.planificar(nv(v, 64)).filas[i][m]; assert(orden[c.nivel] >= antes, m + ' ' + i + ' ' + v); antes = orden[c.nivel]; if (m !== 'ablit' && c.nivel === 'si') { assert(c.ctx >= ctxAntes); ctxAntes = c.ctx; } }
  }
});
t('Mac (memoria unificada) y CPU: no se afina; el motivo lo explica', () => {
  const mac = P.planificar({ gpu: { marca: 'apple', nombre: 'Apple M2', vram_gb: 32, unificada: true }, ram: { total_gb: 32 } });
  assert.strictEqual(mac.motivo, 'mac');
  for (const f of mac.filas) { assert.strictEqual(f.qlora.nivel, 'no'); assert.strictEqual(f.lora.nivel, 'no'); }
  assert.strictEqual(fila(mac, '3B').ablit.nivel, 'justo'); assert.strictEqual(fila(mac, '70B').ablit.nivel, 'no');
  for (const hw of [{ gpu: null, ram: { total_gb: 16 } }, { gpu: { marca: 'amd', vram_gb: 0 }, ram: { total_gb: 16 } }, null]) {
    const c = P.planificar(hw); assert.strictEqual(c.motivo, 'sin-nvidia');
    for (const f of c.filas) assert.strictEqual(f.qlora.nivel, 'no');
  }
});
t('vramEntrenar crece con el contexto y con el tamaño', () => {
  const [a, b] = [P.TAMANOS[3], P.TAMANOS[4]];
  assert(P.vramEntrenar(a, 'qlora', 4096) > P.vramEntrenar(a, 'qlora', 2048));
  assert(P.vramEntrenar(b, 'qlora', 2048) > P.vramEntrenar(a, 'qlora', 2048));
  assert(P.vramEntrenar(a, 'lora', 2048) > P.vramEntrenar(a, 'qlora', 2048));
});

t('entorno.validar: opciones por defecto, paquetes y errores claros', () => {
  const d = CLI.TRABAJOS.entorno; assert(d && d.seccion === 'inicio');
  assert.deepStrictEqual(d.validar({}), { paquetes: [], reinstalar: false });
  assert.deepStrictEqual(d.validar({ paquetes: ['trl>=0.9', 'sentence-transformers'], reinstalar: 1 }), { paquetes: ['trl>=0.9', 'sentence-transformers'], reinstalar: true });
  assert.throws(() => d.validar({ paquetes: 'trl' }), /lista/);
  assert.throws(() => d.validar({ paquetes: ['--index-url=http://x'] }), /no válido/);
  assert.throws(() => d.validar({ paquetes: ['a b'] }), /no válido/);
  assert.throws(() => d.validar({ paquetes: Array(25).fill('a') }), /lista/);
  assert(/Reinstalar/.test(d.titulo({ reinstalar: true })) && /Preparar/.test(d.titulo({})));
});
t('entorno.evaluar: diagnóstico de un entorno sano, sin CUDA, sin Unsloth y sin disco', () => {
  const ev = CLI.TRABAJOS.entorno.evaluar;
  const sano = { python: '3.12.3', torch: '2.5.1+cu124', cuda: '12.4', cuda_disponible: true, vram_total_gb: 8, vram_libre_gb: 7.1, unsloth: '2024.11', bitsandbytes: '0.44.1', errores: [] };
  let r = ev(sano, { gpuNvidia: 'RTX 3060 Ti · 8192 MiB', discoLibreGb: 120 });
  assert.strictEqual(r.estado, 'ok'); assert(r.comprobaciones.some(c => c.clave === 'vram'));
  r = ev({ ...sano, cuda_disponible: false, cuda: null }, { gpuNvidia: 'RTX', discoLibreGb: 120 });
  assert.strictEqual(r.estado, 'mal'); assert(/no ve la GPU/.test(r.comprobaciones.find(c => c.clave === 'torch').texto));
  r = ev({ ...sano, unsloth: null, bitsandbytes: null }, { gpuNvidia: 'RTX', discoLibreGb: 120 });
  assert.deepStrictEqual(r.comprobaciones.filter(c => c.estado === 'mal').map(c => c.clave), ['unsloth', 'bitsandbytes']);
  r = ev({ ...sano, vram_libre_gb: 2 }, { gpuNvidia: 'RTX', discoLibreGb: 10 });
  assert.strictEqual(r.estado, 'aviso');
  r = ev(sano, { gpuNvidia: 'RTX', discoLibreGb: 3 }); assert.strictEqual(r.estado, 'mal');
  r = ev({ python: '3.12', torch: '2.5.1+cpu', cuda_disponible: false, errores: [] }, { gpuNvidia: null, discoLibreGb: 50 });
  assert(/NVIDIA/.test(r.comprobaciones[0].texto)); assert.strictEqual(r.comprobaciones.find(c => c.clave === 'torch').estado, 'ok');
});
t('diagnostico_entorno.py compila y se ejecuta sin torch (anota el error)', () => {
  const py = ['python3', 'python'].find(b => spawnSync(b, ['--version']).status === 0);
  if (!py) return;
  const dir = fs.mkdtempSync(path.join(HOME, 'diag-'));
  const c = spawnSync(py, ['-I', '-m', 'py_compile', path.join(ROOT, 'training', 'diagnostico_entorno.py')], { cwd: dir }); assert.strictEqual(c.status, 0, String(c.stderr));
  const r = spawnSync(py, ['-I', path.join(ROOT, 'training', 'diagnostico_entorno.py')], { cwd: dir, encoding: 'utf8' }); assert.strictEqual(r.status, 0, r.stderr);
  const d = JSON.parse(fs.readFileSync(path.join(dir, 'diagnostico.json'), 'utf8')); assert(d.python && Array.isArray(d.errores));
});
t('node --check de los archivos de la pestaña', () => {
  for (const f of ['zt-planificar.js', 'zt-planificar-calc.js']) assert.strictEqual(spawnSync(process.execPath, ['--check', path.join(APP, f)]).status, 0, f);
});

let ok = 0;
for (const [n, f] of tests) { try { f(); ok++; console.log('  ok   ' + n); } catch (e) { console.log('  FALLO ' + n + '\n       ' + (e && e.stack || e).split('\n').slice(0, 4).join('\n       ')); } }
console.log('\n' + ok + '/' + tests.length + ' pruebas correctas');
process.exit(ok === tests.length ? 0 : 1);
