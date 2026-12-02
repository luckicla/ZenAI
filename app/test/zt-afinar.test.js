'use strict';
// Pruebas de Entrenar › Afinar (sin red, sin GPU):  node app/test/zt-afinar.test.js
// validar del trabajo «afinar», argumentos del script, estimador de memoria y tiempo, presets, la interfaz (con un ZT falso)
// y la lógica pura de training/entrenar_local.py con python3 si está (sin torch).
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), vm = require('vm'), { spawnSync } = require('child_process');
const APP = path.join(__dirname, '..'), ROOT = path.join(APP, '..'), CLIJS = path.join(ROOT, 'cli', 'zenai.js'), PY = path.join(ROOT, 'training', 'entrenar_local.py');
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'zenai-afinar-'));
process.env.HOME = HOME; process.env.USERPROFILE = HOME;   // antes de cargar la CLI: así no toca ~/.zenai
const CLI = require(CLIJS), C = require(path.join(APP, 'zt-afinar-calc.js'));
const DEF = CLI.TRABAJOS.afinar;
const PY3 = spawnSync('python3', ['--version']).status === 0;

const tests = []; const t = (n, f) => tests.push([n, f]);
const F = (nombre, txt) => { const f = path.join(HOME, nombre); fs.writeFileSync(f, txt); return f; };
const sft = n => Array.from({ length: n }, (_, i) => JSON.stringify({ user: 'Pregunta número ' + i + ' sobre la tienda', assistant: 'Respuesta ' + i + ', clara y útil.' })).join('\n');
const pares = n => Array.from({ length: n }, (_, i) => JSON.stringify({ prompt: 'Pregunta ' + i, chosen: 'Buena ' + i, rejected: 'Mala ' + i })).join('\n');
const eq8 = { hw: { gpu: { nombre: 'NVIDIA GeForce RTX 3060 Ti', marca: 'nvidia', vram_gb: 8, bw_gbs: 448, aceleracion: true } } };
const eq24 = { hw: { gpu: { nombre: 'NVIDIA GeForce RTX 4090', marca: 'nvidia', vram_gb: 24, bw_gbs: 1008, aceleracion: true } } };
const eq80 = { hw: { gpu: { nombre: 'NVIDIA H100 80GB', marca: 'nvidia', vram_gb: 80, bw_gbs: 2000, aceleracion: true } } };

// ---------- validar ----------
t('validar: sft correcto normaliza nombre, base y cifras', () => {
  const o = DEF.validar({ datos: F('ok.jsonl', sft(40)), base: 'qwen2.5:3b-instruct-q4_K_M', nombre: 'Mi Tienda', rango: '32', lr: 0.0002, bits: '4', cuant: 'Q8_0', modulos: 'q, k,v' });
  assert.strictEqual(o.modo, 'sft'); assert.strictEqual(o.nombre, 'zen-mi-tienda'); assert.strictEqual(o.base, 'qwen2.5:3b');
  assert.strictEqual(o.rango, 32); assert.strictEqual(o.bits, 4); assert.strictEqual(o.cuant, 'q8_0'); assert.strictEqual(o.modulos, 'q,k,v'); assert.strictEqual(o.n, 40);
  assert(Array.isArray(o.avisos)); assert.strictEqual(o.guardar_lora, true);
});
t('validar: errores claros (archivo, formato, nombre, base, cifras)', () => {
  const ok = F('ok2.jsonl', sft(40));
  assert.throws(() => DEF.validar({ base: 'qwen2.5:3b', nombre: 'x' }), /Elige el archivo/);
  assert.throws(() => DEF.validar({ datos: path.join(HOME, 'no.jsonl'), base: 'qwen2.5:3b', nombre: 'x' }), /No encuentro/);
  assert.throws(() => DEF.validar({ datos: ok, base: 'qwen2.5:3b', nombre: 'x', modo: 'magia' }), /Modo desconocido/);
  assert.throws(() => DEF.validar({ datos: ok, base: 'qwen2.5:3b', nombre: '!!!' }), /nombre/);
  assert.throws(() => DEF.validar({ datos: ok, base: 'zen-otro:latest', nombre: 'x' }), /Hugging Face/);
  assert.throws(() => DEF.validar({ datos: ok, nombre: 'x' }), /modelo base/);
  assert.throws(() => DEF.validar({ datos: ok, hf: 'esto no es un repo', nombre: 'x' }), /no es un repo/);
  assert.throws(() => DEF.validar({ datos: ok, base: 'qwen2.5:3b', nombre: 'x', lr: 5 }), /learning rate debe estar entre/);
  assert.throws(() => DEF.validar({ datos: ok, base: 'qwen2.5:3b', nombre: 'x', rango: 16.5 }), /entero/);
  assert.throws(() => DEF.validar({ datos: ok, base: 'qwen2.5:3b', nombre: 'x', largo: 'mucho' }), /número/);
  assert.throws(() => DEF.validar({ datos: ok, base: 'qwen2.5:3b', nombre: 'x', bits: 3 }), /bits/);
  assert.throws(() => DEF.validar({ datos: ok, base: 'qwen2.5:3b', nombre: 'x', modulos: 'q,cabeza' }), /Módulos/);
  assert.throws(() => DEF.validar({ datos: ok, base: 'qwen2.5:3b', nombre: 'x', reanudar: 'afinar-nada' }), /puntos de control/);
  assert.throws(() => DEF.validar({ datos: ok, base: 'qwen2.5:3b', nombre: 'x', desde_lora: HOME }), /adapter_config/);
  // el formato depende del modo
  assert.throws(() => DEF.validar({ datos: ok, base: 'qwen2.5:3b', nombre: 'x', modo: 'dpo' }), /chosen/);
  assert.throws(() => DEF.validar({ datos: F('p.txt', 'hola'), base: 'qwen2.5:3b', nombre: 'x' }), /solo sirve en modo texto/);
  const roto = F('roto.jsonl', sft(10) + '\n{malo\n{"x":1}\n{"y":2}\n{"z":3}');
  assert.throws(() => DEF.validar({ datos: roto, base: 'qwen2.5:3b', nombre: 'x' }), /líneas no valen/);
});
t('validar: texto, dpo, orpo, kto y Hugging Face', () => {
  const tx = DEF.validar({ datos: F('libro.md', '# Capítulo\n\nTexto largo.'), base: 'llama3.2', nombre: 'zen-libro', modo: 'texto' });
  assert.strictEqual(tx.base, 'llama3.2:3b'); assert.strictEqual(tx.n, 1);
  assert.strictEqual(DEF.validar({ datos: F('t.jsonl', '{"text":"uno"}\n{"texto":"dos"}'), base: 'qwen3:4b', nombre: 'a', modo: 'texto' }).n, 2);
  const d = DEF.validar({ datos: F('d.jsonl', pares(30)), base: 'qwen3', nombre: 'zen-d', modo: 'dpo', beta: 0.2 });
  assert.strictEqual(d.base, 'qwen3:8b'); assert.strictEqual(d.beta, 0.2);
  assert.strictEqual(DEF.validar({ datos: F('o.jsonl', pares(30)), hf: 'unsloth/Qwen3-8B', nombre: 'o', modo: 'orpo' }).hf, 'unsloth/Qwen3-8B');
  assert.throws(() => DEF.validar({ datos: F('ig.jsonl', '{"prompt":"a","chosen":"x","rejected":"x"}'), base: 'qwen3:4b', nombre: 'a', modo: 'dpo' }), /iguales|válidos/);
  // KTO: sueltas con etiqueta o parejas; necesita de las dos clases y lote ≥ 2
  const kto = Array.from({ length: 20 }, (_, i) => JSON.stringify({ prompt: 'P' + i, completion: 'R' + i, label: i % 2 === 0 })).join('\n');
  const k = DEF.validar({ datos: F('k.jsonl', kto), base: 'qwen2.5:1.5b', nombre: 'k', modo: 'kto', lote: 1 });
  assert.strictEqual(k.lote, 2); assert(k.avisos.some(a => /KTO/.test(a)));
  assert.strictEqual(DEF.validar({ datos: F('k2.jsonl', pares(5)), base: 'qwen2.5:1.5b', nombre: 'k', modo: 'kto' }).n, 5);
  const soloBuenas = Array.from({ length: 5 }, (_, i) => JSON.stringify({ prompt: 'P' + i, completion: 'R', label: true })).join('\n');
  assert.throws(() => DEF.validar({ datos: F('k3.jsonl', soloBuenas), base: 'qwen2.5:1.5b', nombre: 'k', modo: 'kto' }), /buenas y malas/);
});
t('afTag: tags de Ollama a la tabla de bases', () => {
  assert.strictEqual(DEF._tag('Qwen2.5:7B-instruct-q4_K_M'), 'qwen2.5:7b');
  assert.strictEqual(DEF._tag('gemma3:latest'), 'gemma3:4b');
  assert.strictEqual(DEF._tag('hf.co/bartowski/x:Q4'), null);
  assert.strictEqual(DEF._tag('zen-mio'), null);
});
t('argumentos del script: todo lo validado llega como opciones del .py', () => {
  const o = DEF.validar({ datos: F('a.jsonl', sft(40)), base: 'qwen2.5:3b', nombre: 'a', sistema: 'Eres útil.', rango: 32, alpha: 64, lr: 1e-4, epocas: 3, lote: 1, acumular: 16,
    largo: 4096, bits: 16, cuant: 'q8_0', parar_si_no_mejora: 3, eval_cada: 20, empaquetar: false, solo_respuestas: true, rslora: true, gguf: true, guardar_lora: false, programa: 'linear' });
  const a = DEF._args(o, { datos: '/t/train.jsonl', val: '/t/val.jsonl', salida: '/t/salida', metricas: '/t/m.jsonl' });
  const v = k => a[a.indexOf(k) + 1];
  assert(a.includes('--zen')); assert.strictEqual(v('--datos'), '/t/train.jsonl'); assert.strictEqual(v('--val'), '/t/val.jsonl'); assert.strictEqual(v('--base'), 'qwen2.5:3b');
  assert.strictEqual(v('--rango'), '32'); assert.strictEqual(v('--alpha'), '64'); assert.strictEqual(v('--bits'), '16'); assert.strictEqual(v('--largo'), '4096');
  assert.strictEqual(v('--parar-si-no-mejora'), '3'); assert.strictEqual(v('--programa'), 'linear'); assert.strictEqual(v('--sistema'), 'Eres útil.');
  for (const x of ['--no-empaquetar', '--solo-respuestas', '--rslora', '--gguf', '--no-guardar-lora']) assert(a.includes(x), x);
  assert(!a.includes('--hf') && !a.includes('--sin-ollama'));
});

// ---------- el trabajo entero con un «python» falso que hace de entrenar_local.py ----------
t('correr: separa train/val, llama al script con --zen y recoge el resultado', () => {
  const fake = path.join(HOME, 'falso-python.js');
  fs.writeFileSync(fake, `#!${process.execPath}
const fs = require('fs'), args = process.argv.slice(3);
fs.writeFileSync('args.json', JSON.stringify(args));
console.log('##zen ' + JSON.stringify({ fase: 'Entrenando', progreso: 0.5, texto: 'Paso 5/10 · pérdida 1,2' }));
console.log('##zen ' + JSON.stringify({ resultado: { perdida: 1.1, perdida_val: 1.3, pasos: 10, minutos: 0.1, vram_max_gb: 5.2, modelo: 'zen-falso', historial: [{ paso: 5, perdida: 1.2 }] } }));
`);
  fs.chmodSync(fake, 0o755);
  const o = DEF.validar({ datos: F('c.jsonl', sft(50)), base: 'qwen2.5:3b', nombre: 'falso', pct_val: 20 });
  const prog = `
const CLI = require(${JSON.stringify(CLIJS)}), fs = require('fs'), path = require('path');
(async () => {
  const id = 'afinar-prueba', dir = path.join(CLI._trabDir(), id); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'opciones.json'), process.argv[2]);
  fs.writeFileSync(path.join(dir, 'estado.json'), JSON.stringify({ id, tipo: 'afinar', titulo: 'x', creado: new Date().toISOString() }));
  await CLI.trabajoCorrer({}, id);
  console.log('@@' + JSON.stringify(CLI.trabajoInfo(id)));
})();`;
  const pf = path.join(HOME, 'correr.js'); fs.writeFileSync(pf, prog);
  const r = spawnSync(process.execPath, [pf, JSON.stringify(o)], { env: { ...process.env, HOME, USERPROFILE: HOME, NO_COLOR: '1', ZENAI_PY: fake }, encoding: 'utf8' });
  const info = JSON.parse(r.stdout.split('@@').pop());
  assert.strictEqual(info.ok, true, info.ultimas_lineas + r.stderr);
  assert.strictEqual(info.resultado.modelo, 'zen-falso');
  const dir = info.carpeta, args = JSON.parse(fs.readFileSync(path.join(dir, 'args.json'), 'utf8'));
  assert(args.includes('--zen')); assert.strictEqual(args[args.indexOf('--nombre') + 1], 'zen-falso');
  const n = f => fs.readFileSync(path.join(dir, f), 'utf8').trim().split('\n').length;
  assert.strictEqual(n('train.jsonl'), 40); assert.strictEqual(n('val.jsonl'), 10);
  assert(fs.existsSync(path.join(dir, 'entrenar_local.py')), fs.readdirSync(dir).join(','));
  assert(/Opciones: .*base=qwen2.5:3b/.test(r.stdout) && /40 ejemplos para entrenar · 10 para validar/.test(r.stdout), r.stdout);
});

// ---------- tablas iguales en los tres sitios ----------
t('la tabla de bases es la misma en la CLI, el estimador y el .py', () => {
  assert.deepStrictEqual(Object.keys(DEF._bases).sort(), Object.keys(C.BASES).sort());
  for (const k in C.BASES) assert.strictEqual(DEF._bases[k], C.BASES[k].p, k);
  if (!PY3) return console.log('       (sin python3: no comparo con el .py)');
  const r = spawnSync('python3', ['-I', '-c', 'import sys, json; sys.path.insert(0, sys.argv[1]); import entrenar_local as E; print(json.dumps({k: [v[0], v[1], v[2]] for k, v in E.BASES.items()}))', path.dirname(PY)], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  const py = JSON.parse(r.stdout);
  assert.deepStrictEqual(Object.keys(py).sort(), Object.keys(C.BASES).sort());
  for (const k in py) assert.deepStrictEqual(py[k], [C.BASES[k].hf, C.BASES[k].plantilla, C.BASES[k].p], k);
});

// ---------- estimador ----------
t('memoria: 4 bits gasta mucho menos que 16 y el largo y el lote suben la cuenta', () => {
  const q4 = C.memoria({ base: 'llama3.1:8b', bits: 4, largo: 2048, lote: 1 }), q16 = C.memoria({ base: 'llama3.1:8b', bits: 16, largo: 2048, lote: 1 });
  assert(q4.gb > 5 && q4.gb < 10, q4.gb); assert(q16.gb > 15 && q16.gb < 24, q16.gb); assert(q16.gb > q4.gb * 1.8);
  assert(q4.min < q4.gb && q4.gb < q4.max);
  const largo = C.memoria({ base: 'llama3.1:8b', bits: 4, largo: 8192, lote: 1 }), lote = C.memoria({ base: 'llama3.1:8b', bits: 4, largo: 2048, lote: 4 });
  assert(largo.gb > q4.gb + 1 && lote.gb > q4.gb + 1);
  assert(C.memoria({ base: 'llama3.1:8b', rango: 128 }).partes.lora > C.memoria({ base: 'llama3.1:8b', rango: 8 }).partes.lora * 10);
  assert(C.memoria({ base: 'llama3.1:8b', checkpointing: 'no', largo: 4096 }).gb > C.memoria({ base: 'llama3.1:8b', largo: 4096 }).gb + 3);
  assert(C.memoria({ base: 'qwen2.5:3b', modo: 'dpo' }).partes.activaciones > C.memoria({ base: 'qwen2.5:3b', modo: 'sft' }).partes.activaciones);
  // modelos de Hugging Face: tamaño por el nombre o el que diga el usuario
  assert(Math.abs(C.memoria({ base: 'unsloth/Qwen3-8B' }).arquitectura.p - 8.2) < 0.01);
  assert.strictEqual(C.memoria({ base: 'org/Raro-13B' }).arquitectura.p, 13);
  assert.strictEqual(C.memoria({ base: 'org/raro', params: 2 }).arquitectura.p, 2);
});
t('cabe: 8 GB frente a 24 GB', () => {
  const m3 = C.memoria({ base: 'qwen2.5:3b', bits: 4, largo: 2048, lote: 2 }), m14 = C.memoria({ base: 'qwen3:14b', bits: 4, largo: 2048, lote: 1 });
  assert.strictEqual(C.cabe(m3, 8).estado, 'cabe'); assert.strictEqual(C.cabe(m14, 8).estado, 'no'); assert.strictEqual(C.cabe(m14, 24).estado, 'cabe');
  assert.strictEqual(C.cabe(C.memoria({ base: 'llama3.1:8b', bits: 16, largo: 4096, lote: 4 }), 24).estado !== 'cabe', true);
  assert.strictEqual(C.cabe(m3, 0).estado, 'desconocido');
  const aj = C.ajustar({ base: 'llama3.1:8b', bits: 16, largo: 4096, lote: 4, acumular: 2, rango: 64 }, 8);
  assert(aj.cambios[0] === 'usa 4 bits' && aj.estado !== 'no', JSON.stringify(aj));
  assert.strictEqual(aj.o.lote * aj.o.acumular >= 8, true, 'conserva el lote efectivo');
  assert(C.maxParams(8) >= 3 && C.maxParams(8) < 14, C.maxParams(8)); assert(C.maxParams(24) >= 14);
});
t('tiempo y compatibilidad', () => {
  const g = eq8.hw.gpu, base = { base: 'qwen2.5:3b', ejemplos: 1000, tokMedia: 400, lote: 2, epocas: 1 };
  const a = C.tiempo(base, g), b = C.tiempo({ ...base, epocas: 2 }, g), c = C.tiempo(base, eq24.hw.gpu), d = C.tiempo({ ...base, base: 'qwen2.5:7b' }, g);
  assert(a.seg > 30 && a.seg < 4 * 3600, a.seg); assert(b.seg > a.seg * 1.8); assert(c.seg < a.seg); assert(d.seg > a.seg);
  assert(a.min < a.seg && a.seg < a.max);
  assert(C.tiempo({ ...base, pasosMax: 10, acumular: 4 }, g).seg < a.seg / 3);
  assert(C.tflops('NVIDIA GeForce RTX 2080 Super with Max-Q Design') < C.tflops('RTX 2080 Super'));
  assert.strictEqual(C.compatible(g).ok, true);
  assert.strictEqual(C.compatible({ nombre: 'Apple M3 Pro (memoria unificada)', marca: 'apple', unificada: true }).ok, false);
  assert.strictEqual(C.compatible({ nombre: 'NVIDIA GeForce GTX 1060', marca: 'nvidia' }).ok, false);
  assert.strictEqual(C.compatible(null).ok, false);
  assert.strictEqual(C.durTxt(45), '45 s'); assert.strictEqual(C.durTxt(600), '10 min'); assert.strictEqual(C.durTxt(3 * 3600), '3 h');
});

// ---------- presets ----------
t('presets: 8 GB en 4 bits con poco lote; 24 GB y más con rango y largo altos', () => {
  const e8 = C.preset('equilibrado', eq8);
  assert.strictEqual(e8.bits, 4); assert.strictEqual(e8.rango, 16); assert.strictEqual(e8.largo, 2048); assert(e8.lote <= 2 && e8.lote * e8.acumular >= 8);
  const r8 = C.preset('rapido', eq8); assert(r8.pasos_max > 0 && r8.largo <= 1024 && r8.rango <= 16);
  const c24 = C.preset('calidad', eq24); assert.strictEqual(c24.rango, 64); assert(c24.largo >= 4096 && c24.largo <= 8192); assert.strictEqual(c24.rslora, true); assert(c24.parar_si_no_mejora > 0);
  assert.strictEqual(C.preset('calidad', eq80).bits, 16);
  assert.strictEqual(C.preset('equilibrado', eq24).rango, 32);
  // learning rate y beta según el modo
  assert.strictEqual(C.preset('equilibrado', eq8, { modo: 'dpo' }).lr, 5e-6);
  assert.strictEqual(C.preset('equilibrado', eq8, { modo: 'orpo' }).lr, 8e-6);
  assert.strictEqual(C.preset('equilibrado', eq8, { modo: 'texto' }).empaquetar, true);
  assert(C.preset('equilibrado', eq8, { modo: 'kto' }).lote >= 2);
  // con la base, se ajusta para que quepa
  const g = C.preset('calidad', eq8, { base: 'llama3.1:8b' });
  assert(g._cambios.length > 0); assert.notStrictEqual(C.cabe(C.memoria({ ...g, base: 'llama3.1:8b' }), 8).estado, 'no');
  assert.deepStrictEqual(C.preset('equilibrado', eq8, { base: 'qwen2.5:1.5b' })._cambios, []);
  assert.strictEqual(C.preset('equilibrado', null).rango, 16, 'sin equipo: valores para 8 GB');
  assert.strictEqual(C.baseSugerida(8), 'qwen2.5:3b'); assert.strictEqual(C.baseSugerida(24), 'qwen3:14b');
});

// ---------- interfaz (con un ZT falso) ----------
t('interfaz: carga, registra la pestaña y convierte los valores del formulario', () => {
  const reg = {}, ctx = { window: {}, console, setTimeout };
  ctx.window.ZTAfinarCalc = C;
  ctx.window.ZT = { esc: s => String(s), ico: () => '', seccion: d => { reg.sec = d; }, resultado: (tp, fn) => { reg[tp] = fn; }, tabla: () => '', limpio: e => String(e) };
  vm.createContext(ctx); vm.runInContext(fs.readFileSync(path.join(APP, 'zt-afinar.js'), 'utf8'), ctx);
  assert.strictEqual(reg.sec.id, 'afinar'); assert.strictEqual(reg.sec.icono, 'sliders'); assert.strictEqual(reg.sec.orden, 30); assert.strictEqual(typeof reg.afinar, 'function');
  const U = ctx.window.ZTAfinar, cs = U.campos([['qwen2.5:3b', 'qwen2.5:3b']]);
  const ids = cs.map(c => c.id);
  for (const k of ['modo', 'datos', 'base', 'hf', 'nombre', 'sistema', 'rango', 'alpha', 'dropout', 'modulos', 'rslora', 'lr', 'epocas', 'pasos_max', 'lote', 'acumular', 'largo', 'calentamiento', 'programa', 'peso_decay', 'optim', 'bits', 'empaquetar', 'solo_respuestas', 'neftune', 'semilla', 'eval_cada', 'guardar_cada', 'reanudar', 'parar_si_no_mejora', 'cuant', 'sin_ollama', 'guardar_lora', 'gguf', 'beta']) assert(ids.includes(k), k);
  assert(cs.filter(c => c.avanzado).length > 20, 'los hiperparámetros van en «Más opciones»');
  assert.strictEqual(new Set(ids).size, ids.length, 'ids únicos');
  // los campos que el preset rellena existen en el formulario
  for (const k of Object.keys(C.preset('calidad', eq24))) assert(ids.includes(k), 'falta el campo ' + k);
  const o = U.opciones({ modo: 'sft', base: 'qwen2.5:3b', hf: 'x/y', lr: '2e-4', bits: '4', nombre: 'a', guardar_cada: null, nota_sft: undefined, sistema: '' });
  assert.strictEqual(o.lr, 2e-4); assert.strictEqual(o.bits, 4); assert(!('hf' in o) && !('guardar_cada' in o) && !('sistema' in o));
  assert.strictEqual(U.opciones({ base: '', hf: 'org/m' }).hf, 'org/m');
  assert.throws(() => U.opciones({ lr: 'rápido' }), /learning rate/);
  // validar de la CLI acepta lo que manda la interfaz
  const v = DEF.validar({ ...U.opciones({ modo: 'sft', base: 'qwen2.5:3b', nombre: 'ui', datos: F('ui.jsonl', sft(40)), lr: '2e-4', bits: '4' }), ...C.preset('equilibrado', eq8) });
  assert.strictEqual(v.nombre, 'zen-ui');
});

// ---------- Python: lógica pura sin torch ----------
t('entrenar_local.py: compila y su lógica pura funciona sin torch', () => {
  if (!PY3) return console.log('       (sin python3: se salta)');
  const c = spawnSync('python3', ['-m', 'py_compile', PY], { encoding: 'utf8', env: { ...process.env, PYTHONPYCACHEPREFIX: path.join(HOME, 'pyc') } });
  assert.strictEqual(c.status, 0, c.stderr);
  const prueba = `
import sys, json, os, tempfile, dataclasses
sys.path.insert(0, sys.argv[1])
import entrenar_local as E
ok = lambda c, m="": None if c else sys.exit("FALLO " + m)
ok("torch" not in sys.modules and "unsloth" not in sys.modules, "importa torch al cargar")
# bases y plantillas
ok(E.resolver_base("qwen2.5:3b-instruct-q4_K_M")["hf"] == "unsloth/Qwen2.5-3B-Instruct", "tag")
ok(E.resolver_base("gemma3")["ollama"] == "gemma3:4b", "alias")
ok(E.resolver_base(hf="unsloth/Qwen3-8B")["ollama"] == "qwen3:8b", "hf conocido")
ok(E.resolver_base(hf="org/Llama-3.1-8B-Instruct-raro")["plantilla"] == "llama-3.1", "hf por nombre")
ok(E.resolver_base(hf="org/base-sin-chat")["plantilla"] is None, "hf desconocido")
ok(E.resolver_base("org/Modelo")["hf"] == "org/Modelo", "compatibilidad --base org/x")
try:
    E.resolver_base("zen-raro"); ok(False, "base rara")
except ValueError: pass
for k, (repo, pl, p) in E.BASES.items(): ok(pl in E.PLANTILLAS, k)
# marcas de una plantilla cualquiera
chatml = lambda m, g: "".join("<|im_start|>%s\\n%s<|im_end|>\\n" % (x["role"], x["content"]) for x in m) + ("<|im_start|>assistant\\n" if g else "")
ok(E.marcas_de(chatml) == ("<|im_start|>user\\n", "<|im_start|>assistant\\n"), "chatml")
llama = lambda m, g: "<|begin_of_text|>" + "".join("<|start_header_id|>%s<|end_header_id|>\\n\\n%s<|eot_id|>" % (x["role"], x["content"]) for x in m) + ("<|start_header_id|>assistant<|end_header_id|>\\n\\n" if g else "")
ok(E.marcas_de(llama) == (E.PLANTILLAS["llama-3.1"]["user"], E.PLANTILLAS["llama-3.1"]["asist"]), "llama")
ok(E.marcas_de(lambda m, g: "".join(x["content"] for x in m)) == (None, None), "sin marcas")
# datos
filas = [{"user": "a", "assistant": "b"}, {"messages": [{"role": "human", "content": "c"}, {"role": "gpt", "content": "d"}]}, {"instruction": "e", "output": "f"}, {"nada": 1}, {"user": "solo"}]
ej, malos = E.preparar_sft(filas, "Sistema")
ok(len(ej) == 4 and malos == 1, "sft %s %s" % (len(ej), malos))
ok(ej[0][0] == {"role": "system", "content": "Sistema"}, "sistema")
sin = E.ajustar_sistema(ej[0], admite=False)
ok(sin[0]["role"] == "user" and sin[0]["content"].startswith("Sistema"), "gemma sin sistema")
pr, m = E.preparar_preferencias([{"prompt": "p", "chosen": [{"role": "assistant", "content": "buena"}], "rejected": "mala"}, {"prompt": "p", "chosen": "x", "rejected": "x"}, {"chosen": "a"}])
ok(len(pr) == 1 and m == 2 and pr[0]["chosen"] == "buena" and pr[0]["prompt"][0]["role"] == "user", "preferencias")
k, m = E.preparar_kto([{"prompt": "p", "chosen": "b", "rejected": "m"}, {"prompt": "q", "completion": "r", "label": "false"}, {"prompt": "q", "completion": "r"}])
ok(len(k) == 3 and m == 1 and [x["label"] for x in k] == [True, False, False], "kto %s" % k)
ok(E.pesos_kto(100, 50) == (1.0, 2.0) and E.pesos_kto(10, 40) == (4.0, 1.0) and E.pesos_kto(0, 5) == (1.0, 1.0), "pesos kto")
tr = E.trocear("\\n\\n".join("Párrafo %d. " % i + "x" * 300 for i in range(40)), 2000)
ok(all(len(x) <= 2000 for x in tr) and len(tr) > 5 and "Párrafo 39" in tr[-1], "trocear")
ok(len(E.preparar_textos([{"text": "a" * 20000}, {"texto": "b"}, {"otro": 1}], 1024)) >= 6, "textos")
a, b = E.dividir(list(range(100)), 10, 1)
ok(len(a) == 90 and len(b) == 10 and sorted(a + b) == list(range(100)), "dividir")
ok(E.dividir(list(range(20)), 10) == (list(range(20)), []), "dividir pocos")
# opciones y cálculos
ok(E.modulos_lora("todos") == list(E.MODULOS.values()) and E.modulos_lora("q, v_proj") == ["q_proj", "v_proj"], "módulos")
ok(E.calcular_pasos(1000, 2, 4, 2) == 250 and E.calcular_pasos(1000, 2, 4, 2, pasos_max=60) == 60 and E.calcular_pasos(3, 8, 8, 1) == 1, "pasos")
o, av = E.resolver_opciones({"modo": "dpo"}, 100, True)
ok(o["lr"] == 5e-6 and o["beta"] == 0.1 and o["epocas"] == 1 and not o["empaquetar"] and not o["solo_respuestas"], "dpo por defecto")
o, av = E.resolver_opciones({"modo": "texto"}, 100, False)
ok(o["empaquetar"] and not o["solo_respuestas"] and o["lr"] == 1e-4, "texto por defecto")
o, av = E.resolver_opciones({"modo": "sft", "empaquetar": True, "parar_si_no_mejora": 3}, 1000, True)
ok(not o["empaquetar"] and o["solo_respuestas"] and o["eval_cada"] > 0 and o["guardar_cada"] == o["eval_cada"] and len(av) == 1, "sft %s %s" % (o, av))
o, av = E.resolver_opciones({"modo": "sft", "parar_si_no_mejora": 3}, 1000, False)
ok(o["parar_si_no_mejora"] == 0 and any("validación" in x for x in av), "parar sin val")
o, av = E.resolver_opciones({"modo": "kto", "lote": 1}, 100, False)
ok(o["lote"] == 2 and o["acumular"] == 4, "kto lote")
ok(E.resolver_opciones({"rango": 32}, 10)[0]["alpha"] == 32, "alpha = rango")
ok(E.cuant_ollama("Q4_K_M") == "q4_K_M" and E.cuant_ollama("f16") is None, "cuant")
ok(E.tiempo_restante(0, 0, 10, 110, 100) == 1000 and E.tiempo_restante(0, 0, 1, 10, 5) is None, "restante")
ok(E.texto_progreso(5, 10, 1.23456, 1.5, 2e-4, 125) == "Paso 5/10 · pérdida 1,235 · validación 1,500 · lr 2.0e-04 · quedan 2 min", E.texto_progreso(5, 10, 1.23456, 1.5, 2e-4, 125))
h = E.resumir_historial([{"paso": i} for i in range(500)], 40)
ok(len(h) == 40 and h[0]["paso"] == 0 and h[-1]["paso"] == 499, "historial")
d = tempfile.mkdtemp()
for n in (10, 200, 30): os.makedirs(os.path.join(d, "pasos", "checkpoint-%d" % n))
ok(E.ultimo_checkpoint(d).endswith("checkpoint-200") and E.ultimo_checkpoint(os.path.join(d, "nada")) is None, "checkpoint")
@dataclasses.dataclass
class Conf:
    max_length: int = 0
    eval_strategy: str = "no"
c, ign = E.config_de(Conf, {"max_seq_length": 4096, "evaluation_strategy": "steps", "rara": 1})
ok(c.max_length == 4096 and c.eval_strategy == "steps" and ign == ["rara"], "config_de")
# argumentos: lo que usa la receta sigue valiendo
a = E.crear_parser().parse_args(["--datos", "d", "--val", "v", "--base", "qwen2.5:3b", "--nombre", "n", "--sistema", "s", "--salida", "o", "--solo-lora"])
ok(a.solo_lora and a.modo == "sft" and a.empaquetar is None and a.guardar_lora, "receta")
a = E.crear_parser().parse_args(["--datos", "d", "--modo", "dpo", "--desde-lora", "l", "--reanudar", "--no-solo-respuestas", "--cuant", "Q8_0"])
ok(a.reanudar == "auto" and a.solo_respuestas is False and a.cuant == "q8_0" and a.desde_lora == "l", "args nuevos")
ok("torch" not in sys.modules, "torch al final")
print("ok")
`;
  const r = spawnSync('python3', ['-I', '-c', prueba, path.dirname(PY)], { encoding: 'utf8', env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } });
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  assert(/ok/.test(r.stdout));
});
t('node --check de los archivos de Afinar', () => {
  for (const f of [path.join(APP, 'zt-afinar.js'), path.join(APP, 'zt-afinar-calc.js'), CLIJS]) { const r = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' }); assert.strictEqual(r.status, 0, f + ': ' + r.stderr); }
});

(async () => {
  let ok = 0;
  for (const [n, f] of tests) {
    try { await f(); ok++; console.log('  ok   ' + n); } catch (e) { console.log('  FALLO ' + n + '\n       ' + (e && e.stack || e).split('\n').slice(0, 6).join('\n       ')); }
  }
  fs.rmSync(HOME, { recursive: true, force: true });
  console.log('\n' + ok + '/' + tests.length + ' pruebas correctas');
  process.exit(ok === tests.length ? 0 : 1);
})();
