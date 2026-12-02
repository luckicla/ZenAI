'use strict';
// Pruebas de Entrenar › Fusionar y exportar (sin red, sin GPU, Ollama simulado):
//   node app/test/zt-fusionar.test.js
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), vm = require('vm'), crypto = require('crypto'), { spawnSync } = require('child_process');
const APP = path.join(__dirname, '..'), ROOT = path.join(APP, '..');
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'zenai-fz-'));
process.env.HOME = HOME; process.env.USERPROFILE = HOME;
const CLI = require(path.join(ROOT, 'cli', 'zenai.js'));
const T = CLI.TRABAJOS, FZ = T['fusionar-modelos'].util;
const PY = spawnSync('python3', ['--version']).status === 0 ? 'python3' : null;
const YAML_PY = PY && spawnSync(PY, ['-c', 'import yaml']).status === 0;

const tests = []; const t = (n, f) => tests.push([n, f]);
const tmp = () => fs.mkdtempSync(path.join(HOME, 'd-'));
const v = (tipo, o) => T[tipo].validar(JSON.parse(JSON.stringify(o)));
// carpeta de modelo falsa en formato Hugging Face
function modeloFalso(cfg = {}) {
  const d = tmp();
  fs.writeFileSync(path.join(d, 'config.json'), JSON.stringify({ architectures: ['Qwen2ForCausalLM'], num_hidden_layers: 36, hidden_size: 2048, vocab_size: 151936, ...cfg }));
  fs.writeFileSync(path.join(d, 'model.safetensors'), 'x');
  return d;
}
// t falso para correr un trabajo en este proceso
function tFalso() {
  const dir = tmp(), ctl = new AbortController(), r = { fases: [], logs: [], res: null, prog: [] };
  return Object.assign(r, { id: 'prueba-fz', dir, F: n => path.join(dir, n), signal: ctl.signal, opciones: {}, cfg: {},
    paso: n => r.fases.push(n), progreso: p => r.prog.push(p), resultado: x => { r.res = x; }, log: x => r.logs.push(String(x)) });
}

// ---------- YAML de mergekit ----------
const yamlComoObjeto = (y) => JSON.parse(spawnSync(PY, ['-c', 'import sys, yaml, json; print(json.dumps(yaml.safe_load(sys.stdin.read())))'], { input: y, encoding: 'utf8' }).stdout);
t('YAML de mergekit para cada método', () => {
  const ms = [{ modelo: 'org/a', peso: 0.7, densidad: 0.6 }, { modelo: '/ruta con espacios/b', peso: 0.3, densidad: 0.4 }];
  const y = {};
  for (const metodo of Object.keys(FZ.METODOS)) y[metodo] = FZ.yamlMergekit({ metodo, modelos: ms, base: 'org/base', t: 0.3, dtype: 'bfloat16' });
  assert(/^merge_method: linear$/m.test(y.linear) && !/base_model/.test(y.linear) && /weight: 0.7/.test(y.linear) && !/density/.test(y.linear) && /normalize: true/.test(y.linear));
  assert(/base_model: "org\/a"/.test(y.slerp) && /t: 0.3/.test(y.slerp) && !/weight/.test(y.slerp));
  assert(/base_model: "org\/base"/.test(y.ties) && /density: 0.6/.test(y.ties) && /int8_mask: true/.test(y.ties));
  assert(/merge_method: dare_ties/.test(y.dare_ties) && /density: 0.4/.test(y.dare_ties));
  assert(/weight: 0.3/.test(y.task_arithmetic) && !/density|normalize/.test(y.task_arithmetic));
  assert(!/parameters/.test(y.model_stock) && /base_model/.test(y.model_stock));
  // el base no se repite en la lista
  const z = FZ.yamlMergekit({ metodo: 'ties', modelos: [{ modelo: 'org/base' }, ...ms], base: 'org/base' });
  assert.strictEqual((z.match(/org\/base/g) || []).length, 1, z);
  if (YAML_PY) {
    const o = yamlComoObjeto(y.ties);
    assert.deepStrictEqual(o, { merge_method: 'ties', base_model: 'org/base', models: [{ model: 'org/a', parameters: { weight: 0.7, density: 0.6 } }, { model: '/ruta con espacios/b', parameters: { weight: 0.3, density: 0.4 } }], parameters: { normalize: true, int8_mask: true }, dtype: 'bfloat16' });
    const s = yamlComoObjeto(y.slerp); assert.deepStrictEqual(s.models, [{ model: 'org/a' }, { model: '/ruta con espacios/b' }]); assert.strictEqual(s.parameters.t, 0.3);
    for (const k in y) assert.strictEqual(yamlComoObjeto(y[k]).merge_method, k);
  }
});

// ---------- validar ----------
t('validar fusionar-modelos', () => {
  const a = modeloFalso(), b = modeloFalso(), base = modeloFalso();
  let o = v('fusionar-modelos', { metodo: 'ties', base, modelos: [{ modelo: a, peso: '0.6', densidad: '' }, { modelo: 'Org/Modelo-B' }, { modelo: '' }], nombre: 'Mi Mezcla' });
  assert.strictEqual(o.modelos.length, 2); assert.strictEqual(o.modelos[0].peso, 0.6); assert.strictEqual(o.modelos[0].densidad, 0.5);
  assert.strictEqual(o.nombre, 'zen-mi-mezcla'); assert.strictEqual(o.cuant, 'q4_K_M'); assert.strictEqual(o.dtype, 'bfloat16');
  o = v('fusionar-modelos', { metodo: 'slerp', modelos: [{ modelo: a }, { modelo: b }], t: 0.25, cuant: 'f16', base: 'x' });
  assert.strictEqual(o.t, 0.25); assert.strictEqual(o.cuant, ''); assert(!('base' in o));
  assert.throws(() => v('fusionar-modelos', { metodo: 'slerp', modelos: [{ modelo: a }, { modelo: b }, { modelo: 'o/c' }] }), /exactamente 2/);
  assert.throws(() => v('fusionar-modelos', { metodo: 'ties', modelos: [{ modelo: a }, { modelo: b }] }), /base/);
  assert.throws(() => v('fusionar-modelos', { metodo: 'ties', base, modelos: [{ modelo: a }] }), /al menos 2/);
  assert.throws(() => v('fusionar-modelos', { metodo: 'raro', modelos: [] }), /Método no válido/);
  assert.throws(() => v('fusionar-modelos', { metodo: 'linear', modelos: [{ modelo: 'qwen2.5:3b' }, { modelo: a }] }), /modelo de Ollama/);
  assert.throws(() => v('fusionar-modelos', { metodo: 'linear', modelos: [{ modelo: a }, { modelo: a }] }), /repetido/);
  assert.throws(() => v('fusionar-modelos', { metodo: 'dare_ties', base, modelos: [{ modelo: a, densidad: 2 }, { modelo: b }] }), /densidad/);
  assert.throws(() => v('fusionar-modelos', { metodo: 'linear', modelos: [{ modelo: a }, { modelo: path.join(HOME, 'no-existe') }] }), /No existe/);
  const lora = tmp(); fs.writeFileSync(path.join(lora, 'config.json'), '{}');
  assert.throws(() => v('fusionar-modelos', { metodo: 'linear', modelos: [{ modelo: a }, { modelo: lora }] }), /no tiene pesos/);
  // arquitecturas distintas, tamaños distintos
  const llama = modeloFalso({ architectures: ['LlamaForCausalLM'] }), grande = modeloFalso({ num_hidden_layers: 48, hidden_size: 5120 });
  assert.throws(() => v('fusionar-modelos', { metodo: 'linear', modelos: [{ modelo: a }, { modelo: llama }] }), /misma arquitectura/);
  assert.throws(() => v('fusionar-modelos', { metodo: 'task_arithmetic', base, modelos: [{ modelo: grande }] }), /distinto tamaño/);
  assert.strictEqual(FZ.compararConfigs([{ nombre: 'a', cfg: { architectures: ['X'], hidden_size: 1, num_hidden_layers: 2, vocab_size: 10 } }, { nombre: 'b', cfg: { architectures: ['X'], hidden_size: 1, num_hidden_layers: 2, vocab_size: 11 } }]).includes('vocabulario'), true);
});

t('validar cuantizar', () => {
  let o = v('cuantizar', { origen: 'ollama', modelo: 'llama3.2:3b-instruct-fp16', cuants: ['q4_k_m', 'q8_0', 'q4_K_M'] });
  assert.deepStrictEqual(o.cuants, ['q4_K_M', 'q8_0']); assert.deepStrictEqual(o.nombres, ['llama3.2:3b-instruct-q4_k_m', 'llama3.2:3b-instruct-q8_0']);
  o = v('cuantizar', { origen: 'ollama', modelo: 'qwen3:4b', cuants: ['q4_K_S'], prefijo: 'mio' });
  assert.deepStrictEqual(o.nombres, ['zen-mio:q4_k_s']);
  assert.throws(() => v('cuantizar', { origen: 'ollama', modelo: 'x', cuants: [] }), /al menos una/);
  assert.throws(() => v('cuantizar', { origen: 'ollama', modelo: 'x', cuants: ['q3_K_L'] }), /no válida/);
  assert.throws(() => v('cuantizar', { origen: 'ollama', modelo: '', cuants: ['q8_0'] }), /Elige el modelo/);
  const g = path.join(tmp(), 'modelo-Q4_K_M.gguf'); fs.writeFileSync(g, 'GGUF');
  assert.throws(() => v('cuantizar', { origen: 'gguf', ruta: g, cuants: ['q8_0'] }), /ya parece cuantizado/);
  const g16 = path.join(tmp(), 'Modelo-F16.gguf'); fs.writeFileSync(g16, 'GGUF');
  o = v('cuantizar', { origen: 'gguf', ruta: g16, cuants: ['q4_K_M'] }); assert.deepStrictEqual(o.nombres, ['zen-modelo-f16:q4_k_m']);
  o = v('cuantizar', { origen: 'carpeta', ruta: modeloFalso(), cuants: ['q8_0'] }); assert(!('modelo' in o));
  assert.throws(() => v('cuantizar', { origen: 'carpeta', ruta: tmp(), cuants: ['q8_0'] }), /config.json/);
  assert.strictEqual(FZ.nombreVariante('hf.co/org/repo:F16', 'q8_0'), 'hf.co/org/repo:q8_0');
  assert.strictEqual(FZ.nombreVariante('gemma3', 'q4_K_M'), 'gemma3:q4_k_m');
  assert.strictEqual(FZ.esCuantizado('Q4_K_M'), true); assert.strictEqual(FZ.esCuantizado('F16'), false); assert.strictEqual(FZ.esCuantizado('BF16'), false);
});

t('validar lora-a-modelo y escala', () => {
  const d = tmp(), lora = path.join(d, 'lora'); fs.mkdirSync(lora);
  fs.writeFileSync(path.join(lora, 'adapter_config.json'), JSON.stringify({ r: 16, lora_alpha: 32, alpha_pattern: { q_proj: 8 }, base_model_name_or_path: 'unsloth/Qwen2.5-3B-Instruct' }));
  fs.writeFileSync(path.join(lora, 'adapter_model.safetensors'), 'x');
  let o = v('lora-a-modelo', { adaptador: lora, base: 'qwen2.5:3b', escala: 0.5 });
  assert.strictEqual(o.formato, 'peft'); assert.strictEqual(o.nombre, 'zen-' + path.basename(d).toLowerCase()); assert.strictEqual(o.escala, 0.5);
  const g = path.join(d, 'a.gguf'); fs.writeFileSync(g, 'GGUF');
  o = v('lora-a-modelo', { adaptador: g, base: 'qwen2.5:3b', nombre: 'x' }); assert.strictEqual(o.formato, 'gguf'); assert.strictEqual(o.escala, 1);
  assert.throws(() => v('lora-a-modelo', { adaptador: g, base: 'qwen2.5:3b', escala: 2 }), /escala/);
  assert.throws(() => v('lora-a-modelo', { adaptador: d, base: 'qwen2.5:3b' }), /adapter_config/);
  assert.throws(() => v('lora-a-modelo', { adaptador: lora, base: '' }), /modelo base/);
  assert.throws(() => v('lora-a-modelo', { adaptador: lora, base: 'q', escala: 9 }), /escala/);
  const e = FZ.escalarLora({ lora_alpha: 32, alpha_pattern: { q_proj: 8 } }, 0.5);
  assert.strictEqual(e.lora_alpha, 16); assert.strictEqual(e.alpha_pattern.q_proj, 4);
  assert.throws(() => FZ.escalarLora({}, 1), /lora_alpha/);
  fs.writeFileSync(path.join(d, 'zenai.json'), JSON.stringify({ base: 'qwen2.5:3b', sistema: 'Eres Zen.' }));
  assert.strictEqual(FZ.infoEntreno(lora).sistema, 'Eres Zen.');
});

t('validar exportar-gguf y exportar-hf (el token no va a disco)', () => {
  const d = tmp();
  assert.strictEqual(v('exportar-gguf', { modelo: 'qwen2.5:3b', carpeta: d }).carpeta, d);
  assert.throws(() => v('exportar-gguf', { modelo: 'qwen2.5:3b', carpeta: 'relativa' }), /carpeta/);
  assert.throws(() => v('exportar-gguf', { modelo: '../x', carpeta: d }), /Elige el modelo/);
  const m = modeloFalso();
  delete process.env.HF_TOKEN;
  const o = v('exportar-hf', { carpeta: m, repo: 'ana/mi-modelo', token: 'hf_' + 'a'.repeat(30) });
  assert(!('token' in o)); assert.strictEqual(process.env.HF_TOKEN, 'hf_' + 'a'.repeat(30)); assert.strictEqual(o.privado, true);
  assert(!JSON.stringify(o).includes('hf_'));
  assert.throws(() => v('exportar-hf', { carpeta: m, repo: 'ana/x', token: 'mal' }), /token/);
  assert.throws(() => v('exportar-hf', { carpeta: m, repo: 'sin-barra', token: 'hf_' + 'a'.repeat(30) }), /usuario\/nombre/);
  assert.throws(() => v('exportar-hf', { carpeta: tmp(), repo: 'ana/x', token: 'hf_' + 'a'.repeat(30) }), /no hay pesos/);
  const card = FZ.tarjetaModelo({ repo: 'ana/mi-modelo', info: { hf: 'Qwen/Qwen2.5-3B-Instruct', modo: 'sft', sistema: 'Eres Zen.' }, archivos: ['model.safetensors'] });
  assert(/^---\nlanguage:\n- es\nbase_model: Qwen\/Qwen2.5-3B-Instruct/.test(card), card); assert(/Eres Zen\./.test(card) && /AutoModelForCausalLM/.test(card));
  assert(/ollama run hf.co\/ana\/g/.test(FZ.tarjetaModelo({ repo: 'ana/g', archivos: ['m.gguf'] })));
  delete process.env.HF_TOKEN;
});

// ---------- exportar a GGUF desde un directorio de modelos falso ----------
function ollamaFalso() {
  const dir = tmp(), blobs = path.join(dir, 'blobs'); fs.mkdirSync(blobs, { recursive: true });
  const blob = (contenido, tipo) => { const b = Buffer.from(contenido), h = 'sha256:' + crypto.createHash('sha256').update(b).digest('hex'); fs.writeFileSync(path.join(blobs, h.replace(':', '-')), b); return { mediaType: 'application/vnd.ollama.image.' + tipo, digest: h, size: b.length }; };
  const capas = [blob('GGUF' + 'x'.repeat(5000), 'model'), blob('GGUFlora', 'adapter'), blob('{{ .Prompt }}', 'template'), blob('Eres "Zen".', 'system'), blob(JSON.stringify({ temperature: 0.6, stop: ['<|im_end|>', 'fin de turno'] }), 'params'), blob('MIT', 'license')];
  const man = (ps, layers) => { const f = path.join(dir, 'manifests', ...ps); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify({ schemaVersion: 2, layers })); };
  man(['registry.ollama.ai', 'library', 'qwen2.5', '3b'], capas);
  man(['registry.ollama.ai', 'ana', 'zen', 'latest'], [capas[0]]);
  man(['hf.co', 'org', 'repo', 'Q4_K_M'], [capas[0]]);
  return dir;
}
t('leer manifiestos de Ollama', () => {
  const dir = ollamaFalso();
  assert.deepStrictEqual(FZ.partesNombre('qwen2.5:3b'), ['registry.ollama.ai', 'library', 'qwen2.5', '3b']);
  assert.deepStrictEqual(FZ.partesNombre('ana/zen'), ['registry.ollama.ai', 'ana', 'zen', 'latest']);
  assert.throws(() => FZ.partesNombre('../../etc:passwd'), /no válido/);
  const r = FZ.leerManifiesto('qwen2.5:3b', [dir]);
  assert(r.modelo.endsWith(fs.readdirSync(path.join(dir, 'blobs')).find(f => fs.readFileSync(path.join(dir, 'blobs', f), 'utf8').length > 5000)));
  assert.strictEqual(r.adaptadores.length, 1); assert.strictEqual(r.system, 'Eres "Zen".'); assert.strictEqual(r.params.temperature, 0.6);
  assert(FZ.leerManifiesto('ana/zen', [dir])); assert(FZ.leerManifiesto('hf.co/org/repo:Q4_K_M', [dir]));
  assert.strictEqual(FZ.leerManifiesto('no-esta:1b', [dir]), null);
  const mf = FZ.modelfileExport('qwen2.5:3b', r, { modelo: 'q.gguf', adaptadores: ['q-adaptador-1.gguf'] });
  assert(/^FROM \.\/q\.gguf$/m.test(mf) && /^ADAPTER \.\/q-adaptador-1\.gguf$/m.test(mf) && /^PARAMETER stop "fin de turno"$/m.test(mf) && /^PARAMETER temperature 0.6$/m.test(mf) && /^LICENSE """MIT"""$/m.test(mf));
});
t('exportar-gguf copia el blob con nombre legible y escribe el Modelfile', async () => {
  process.env.OLLAMA_MODELS = ollamaFalso();
  const dest = tmp(), tt = tFalso();
  await T['exportar-gguf'].correr(v('exportar-gguf', { modelo: 'qwen2.5:3b', carpeta: dest }), tt);
  const d = path.join(dest, 'qwen2.5-3b');
  assert.deepStrictEqual(fs.readdirSync(d).sort(), ['Modelfile', 'qwen2.5-3b-adaptador-1.gguf', 'qwen2.5-3b.gguf']);
  assert.strictEqual(fs.statSync(path.join(d, 'qwen2.5-3b.gguf')).size, 5004);
  assert(/FROM \.\/qwen2\.5-3b\.gguf/.test(fs.readFileSync(path.join(d, 'Modelfile'), 'utf8')));
  assert.strictEqual(tt.res.carpeta, d);
  await assert.rejects(T['exportar-gguf'].correr(v('exportar-gguf', { modelo: 'qwen2.5:3b', carpeta: dest }), tFalso()), /Ya existe/);
  delete process.env.OLLAMA_MODELS;
});

// ---------- cuantizar contra Ollama simulado ----------
function servidor() {
  const creados = [];
  return new Promise(ok => {
    const s = http.createServer((req, res) => {
      let b = ''; req.on('data', d => b += d); req.on('end', () => {
        const j = b ? JSON.parse(b) : {}, send = o => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
        if (req.url === '/api/show') {
          if (j.model === 'fp16:3b') return send({ details: { quantization_level: 'F16', parameter_size: '3.1B' }, model_info: { 'general.parameter_count': 3.1e9 } });
          if (j.model === 'q4:3b') return send({ details: { quantization_level: 'Q4_K_M' } });
          res.writeHead(404); return res.end('{"error":"not found"}');
        }
        if (req.url === '/api/create') {
          creados.push(j); res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
          if (j.quantize === 'q6_K') return res.end(JSON.stringify({ error: 'quantization is only supported for F16 and F32 models' }) + '\n');
          return res.end([{ status: 'quantizing F16 model to ' + j.quantize, total: 100, completed: 50 }, { status: 'quantizing F16 model to ' + j.quantize, total: 100, completed: 100 }, { status: 'success' }].map(x => JSON.stringify(x)).join('\n') + '\n');
        }
        if (req.url === '/api/tags') return send({ models: creados.map(c => ({ name: c.model, size: c.quantize === 'q8_0' ? 3.3e9 : 1.9e9 })) });
        res.writeHead(404); res.end('{}');
      });
    });
    s.listen(0, '127.0.0.1', () => ok({ url: 'http://127.0.0.1:' + s.address().port, creados, close: () => new Promise(r => s.close(r)) }));
  });
}
t('cuantizar crea las variantes con /api/create y rechaza modelos ya cuantizados', async () => {
  const srv = await servidor(); CLI._setHost(srv.url);
  try {
    const tt = tFalso();
    await T.cuantizar.correr(v('cuantizar', { origen: 'ollama', modelo: 'fp16:3b', cuants: ['q4_K_M', 'q8_0'] }), tt);
    assert.deepStrictEqual(srv.creados.map(c => [c.model, c.from, c.quantize]), [['fp16:3b-q4_k_m', 'fp16:3b', 'q4_K_M'], ['fp16:3b-q8_0', 'fp16:3b', 'q8_0']]);
    assert.deepStrictEqual(tt.res.variantes, [{ nombre: 'fp16:3b-q4_k_m', cuant: 'q4_K_M', tam_gb: 1.9 }, { nombre: 'fp16:3b-q8_0', cuant: 'q8_0', tam_gb: 3.3 }]);
    assert(tt.prog.some(p => p > 0 && p < 1));
    await assert.rejects(T.cuantizar.correr(v('cuantizar', { origen: 'ollama', modelo: 'q4:3b', cuants: ['q8_0'] }), tFalso()), /ya está cuantizado \(Q4_K_M\)/);
    await assert.rejects(T.cuantizar.correr(v('cuantizar', { origen: 'ollama', modelo: 'fp16:3b', cuants: ['q6_K'] }), tFalso()), /q4_K_M, q4_K_S o q8_0/);
    await assert.rejects(T.cuantizar.correr(v('cuantizar', { origen: 'ollama', modelo: 'nada:1b', cuants: ['q8_0'] }), tFalso()), /No encuentro/);
  } finally { CLI._setHost('http://127.0.0.1:11434'); await srv.close(); }
});

t('fusionar-modelos escribe config.yml y llama a fusionar.py', async () => {
  const a = modeloFalso(), b = modeloFalso(), tt = tFalso(); let llamada = null;
  tt.script = async (f) => { assert.strictEqual(f, 'fusionar.py'); assert(fs.existsSync(path.join(ROOT, 'training', f))); return tt.F(f); };
  tt.python = async (s, args, o) => { llamada = { s, args, o }; };
  await T['fusionar-modelos'].correr(v('fusionar-modelos', { metodo: 'slerp', modelos: [{ modelo: a }, { modelo: b }], nombre: 'mezcla' }), tt);
  assert(/merge_method: slerp/.test(fs.readFileSync(tt.F('config.yml'), 'utf8')));
  assert.deepStrictEqual(llamada.o, { paquetes: ['mergekit'], gpu: false });
  assert.strictEqual(llamada.args[llamada.args.indexOf('--nombre') + 1], 'zen-mezcla');
  assert.deepStrictEqual(JSON.parse(llamada.args[llamada.args.indexOf('--modelos') + 1]), [a, b]);
  assert.strictEqual(tt.res.modelo, 'zen-mezcla');
});

// ---------- Python (sin mergekit ni torch) ----------
t('fusionar.py: arquitecturas, progreso de mergekit y opciones', () => {
  if (!PY) return console.log('       (sin python3: se salta)');
  const prog = `
import sys, json; sys.path.insert(0, ${JSON.stringify(path.join(ROOT, 'training'))})
import fusionar as F
q = {"architectures": ["Qwen2ForCausalLM"], "num_hidden_layers": 36, "hidden_size": 2048, "vocab_size": 10}
print(json.dumps({
  "igual": F.comprobar_arquitecturas([("a", q), ("b", dict(q)), ("c", None)]),
  "arq": F.comprobar_arquitecturas([("a", q), ("b", {**q, "architectures": ["LlamaForCausalLM"]})]),
  "capas": F.comprobar_arquitecturas([("a", q), ("b", {**q, "num_hidden_layers": 28})]),
  "p": F.progreso_de_linea("Executing graph:  45%|####5     | 123/270 [00:10<00:12]"),
  "nada": F.progreso_de_linea("Loading tensors"),
  "op": F.opciones_mergekit("  --copy-tokenizer / --no-copy-tokenizer\\n  --lazy-unpickle\\n  --cuda\\n  --low-cpu-memory\\n  --out-shard-size SIZE", False),
  "opc": F.opciones_mergekit("--cuda --low-cpu-memory", True),
  "mf": F.modelfile("/tmp/x", 'Di """hola"""'),
}))`;
  const r = spawnSync(PY, ['-B', '-c', prog], { encoding: 'utf8' }); assert.strictEqual(r.status, 0, r.stderr);
  const j = JSON.parse(r.stdout);
  assert.strictEqual(j.igual, ''); assert(/misma arquitectura/.test(j.arq)); assert(/distinto tamaño/.test(j.capas));
  assert.strictEqual(j.p, 0.45); assert.strictEqual(j.nada, null);
  assert.deepStrictEqual(j.op, ['--copy-tokenizer', '--lazy-unpickle', '--out-shard-size', '2B']); assert.deepStrictEqual(j.opc, ['--cuda', '--low-cpu-memory']);
  assert.strictEqual(j.mf, 'FROM /tmp/x\nSYSTEM """Di "hola""""\nPARAMETER temperature 0.7\n');
  for (const f of ['fusionar.py', 'subir_hf.py']) { const ruta = path.join(ROOT, 'training', f); assert.strictEqual(spawnSync(PY, ['-B', '-c', 'import sys; compile(open(sys.argv[1], encoding="utf-8").read(), sys.argv[1], "exec")', ruta]).status, 0, f); }
});

// ---------- interfaz: lógica pura y sintaxis ----------
t('interfaz: tamaños de cuantización y resumen de velocidad', () => {
  const js = path.join(APP, 'zt-fusionar.js');
  assert.strictEqual(spawnSync(process.execPath, ['--check', js]).status, 0);
  const ctx = { window: {} }; vm.runInNewContext(fs.readFileSync(js, 'utf8'), ctx);
  const U = ctx.window.ZTFusionar;
  assert.strictEqual(U.paramsDe({ model_info: { 'general.parameter_count': 7.6e9 } }), 7.6);
  assert.strictEqual(U.paramsDe({ details: { parameter_size: '500M' } }), 0.5);
  assert.strictEqual(U.paramsDe({}), 0);
  assert.strictEqual(U.tamQuant(8, 'q4_K_M'), 4.95); assert.strictEqual(U.tamQuant(8, 'q8_0'), 8.6); assert.strictEqual(U.tamQuant(0, 'q8_0'), 0);
  assert(U.tamQuant(3, 'q4_K_S') < U.tamQuant(3, 'q5_K_M') && U.tamQuant(3, 'q6_K') < U.tamQuant(3, 'q8_0'));
  assert.strictEqual(U.yaCuantizado('Q8_0'), true); assert.strictEqual(U.yaCuantizado('F16'), false);
  assert.strictEqual(U.resumenVelocidad([{ q: 'q4_K_M', tps: 57.4 }, { q: 'q8_0', tps: 31 }, { q: 'q6_K', tps: 0 }, { q: 'x', tps: 4.5 }]), 'q4_K_M ≈ 57 tok/s · q8_0 ≈ 31 tok/s · x ≈ 4,5 tok/s');
  assert.deepStrictEqual(Object.keys(U.USA).sort(), Object.keys(FZ.METODOS).sort());
  for (const m of U.METODOS) assert(m[2].length > 20 && !/\n/.test(m[2]));
});

(async () => {
  let ok = 0;
  for (const [n, f] of tests) {
    try { await f(); ok++; console.log('  ok   ' + n); } catch (e) { console.log('  FALLO ' + n + '\n       ' + (e && e.stack || e).split('\n').slice(0, 5).join('\n       ')); }
  }
  fs.rmSync(HOME, { recursive: true, force: true });
  console.log('\n' + ok + '/' + tests.length + ' pruebas correctas');
  process.exit(ok === tests.length ? 0 : 1);
})();
