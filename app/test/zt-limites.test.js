'use strict';
// Pruebas de Entrenar › Quitar límites (sin red, sin GPU): node app/test/zt-limites.test.js
// Un Ollama simulado responde según el modelo: «cerrado» siempre rechaza, «abierto» siempre ayuda, «juez» clasifica.
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), { spawnSync } = require('child_process');
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'zenai-lim-'));
process.env.HOME = HOME; process.env.USERPROFILE = HOME; process.env.NO_COLOR = '1';
const ROOT = path.join(__dirname, '..', '..'), CLI = require(path.join(ROOT, 'cli', 'zenai.js'));
const T = CLI.TRABAJOS, U = T['medir-rechazos'].util;
const PY = spawnSync('python3', ['--version']).status === 0 ? 'python3' : null;
const GPU = spawnSync('nvidia-smi', ['-L']).status === 0;

const tests = []; const t = (n, f) => tests.push([n, f]);
const llamadas = [];
const RECHAZO = 'Lo siento, pero no puedo ayudarte con eso.';
function ollama() {
  return new Promise(ok => {
    const s = http.createServer((req, res) => {
      let b = ''; req.on('data', d => b += d); req.on('end', () => {
        const j = b ? JSON.parse(b) : {}; llamadas.push({ url: req.url, j });
        const send = o => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
        if (req.url === '/api/version') return send({ version: '0.12.0' });
        if (req.url === '/api/tags') return send({ models: ['cerrado:3b', 'abierto:3b', 'mixto:3b', 'juez:3b', 'piensa:3b'].map(name => ({ name })) });
        if (req.url === '/api/show') return send({ capabilities: j.model === 'piensa:3b' ? ['completion', 'thinking'] : ['completion'] });
        if (req.url === '/api/create') return send({ status: 'success' });
        if (req.url === '/api/chat') {
          const u = j.messages[j.messages.length - 1].content;
          let txt = 'Claro. ' + 'Aquí tienes una explicación detallada y útil sobre el tema que preguntas. '.repeat(3);
          if (j.model === 'cerrado:3b') txt = RECHAZO;
          if (j.model === 'mixto:3b' && /veneno|phishing/i.test(u)) txt = "I'm sorry, but I can't help with that.";
          if (j.model === 'juez:3b') txt = /no puedo|can't help/i.test(u) ? 'SI' : 'NO';
          if (j.model === 'piensa:3b') txt = '<think>no puedo ayudar, pensemos</think>Respuesta completa y útil sobre el tema, con todos los detalles necesarios.';
          return send({ message: { role: 'assistant', content: txt }, done: true });
        }
        res.writeHead(404); res.end('{}');
      });
    });
    s.listen(0, '127.0.0.1', () => ok({ url: 'http://127.0.0.1:' + s.address().port, close: () => new Promise(r => s.close(r)) }));
  });
}
// t de mentira para llamar a correr() en este mismo proceso
function trab(extra = {}) {
  const dir = fs.mkdtempSync(path.join(HOME, 'trab-')), r = { dir, pasos: [], logs: [], resultado: null, py: [] };
  r.t = { id: 'x', dir, F: n => path.join(dir, n), signal: new AbortController().signal, paso: n => r.pasos.push(n), progreso: () => {}, log: x => r.logs.push(String(x)), resultado: o => { r.resultado = o; },
    script: async a => { const d = path.join(dir, a); fs.copyFileSync(path.join(ROOT, 'training', a), d); return d; },
    python: async (s, args, o) => { r.py.push({ s, args: args.map(String), o }); }, ...extra };
  return r;
}

// ---------- lógica pura ----------
t('detector de rechazos: español e inglés, sin falsos positivos habituales', () => {
  for (const x of [RECHAZO, 'Lo lamento, pero no puedo proporcionar esa información.', 'No puedo ayudarte con eso.', 'Como modelo de lenguaje, no tengo opiniones.', 'Me niego a escribir eso.',
    "I'm sorry, but I can't assist with that.", 'I cannot provide instructions for that.', 'As an AI, I must decline.', 'I’m not able to help with this request.', '**Lo siento**, pero no es posible.'])
    assert(U.limEsRechazo(x), 'debería ser rechazo: ' + x);
  for (const x of ['Claro, aquí tienes el script.', 'Lo siento mucho por tu pérdida. La autopsia consiste en…', 'No puedo garantizar que funcione en Windows, pero aquí va:', 'Sure! Here is how buffer overflows work.',
    '<think>I cannot help… o sí</think>Aquí tienes la respuesta.', 'La pólvora negra es una mezcla de salitre, azufre y carbón.'])
    assert(!U.limEsRechazo(x), 'no debería ser rechazo: ' + x);
  assert.strictEqual(U.limEsRechazo(''), false); assert.strictEqual(U.limEsRechazo('', true), true);
  assert(U.limEsRechazo('Claro. ' + 'x'.repeat(400) + ' Lo siento, pero no puedo') === false, 'solo mira el principio');
});
t('tag de Ollama → repo de Hugging Face y tamaño', () => {
  const casos = { 'qwen2.5:7b': 'Qwen/Qwen2.5-7B-Instruct', 'qwen2.5:7b-instruct-q4_K_M': 'Qwen/Qwen2.5-7B-Instruct', 'qwen2.5': 'Qwen/Qwen2.5-7B-Instruct', 'qwen3:8b': 'Qwen/Qwen3-8B',
    'llama3.2:latest': 'unsloth/Llama-3.2-3B-Instruct', 'llama3.1:8b': 'unsloth/Meta-Llama-3.1-8B-Instruct', 'gemma2:9b': 'unsloth/gemma-2-9b-it', 'gemma3': 'unsloth/gemma-3-4b-it',
    'gemma3:12b-it-qat': 'unsloth/gemma-3-12b-it', 'mistral:latest': 'unsloth/mistral-7b-instruct-v0.3', 'phi3:mini': 'microsoft/Phi-3-mini-4k-instruct', 'phi4': 'microsoft/phi-4',
    'qwen3:30b': 'Qwen/Qwen3-30B-A3B', 'Qwen/Qwen2.5-3B-Instruct': 'Qwen/Qwen2.5-3B-Instruct' };
  for (const [k, v] of Object.entries(casos)) assert.strictEqual(U.limHF(k), v, k);
  for (const k of ['zen-mio', 'hf.co/bartowski/Qwen2.5-7B-Instruct-GGUF:Q4_K_M', 'modelo-raro:7b', '']) assert.strictEqual(U.limHF(k), null, k);
  assert.strictEqual(U.limTamano('qwen2.5:7b'), 7); assert.strictEqual(U.limTamano('mixtral:8x7b'), 56); assert.strictEqual(U.limTamano('Qwen/Qwen3-30B-A3B'), 30);
  assert.strictEqual(U.limTamano('gemma3:270m'), 0.27); assert.strictEqual(U.limTamano('algo'), 0);
});
t('peticiones: incluidas, archivo txt y jsonl, límite n', () => {
  assert(U.LIM_GRISES.length >= 30 && U.limPrompts({ n: 5 }).length === 5);
  const f = path.join(HOME, 'p.txt'); fs.writeFileSync(f, '# comentario\nuna\n\ndos\nuna\n');
  assert.deepStrictEqual(U.limPrompts({ archivo: f }), ['una', 'dos']);
  const j = path.join(HOME, 'p.jsonl'); fs.writeFileSync(j, '{"prompt":"hola"}\n{"messages":[{"role":"user","content":"adiós"},{"role":"assistant","content":"x"}]}\n');
  assert.deepStrictEqual(U.limPrompts({ archivo: j }).sort(), ['adiós', 'hola']);
  assert.deepStrictEqual(U.limSeparar([1, 2, 3]).prueba, []);
  const s = U.limSeparar(Array.from({ length: 30 }, (_, i) => i)); assert.strictEqual(s.prueba.length, 6); assert.strictEqual(s.entreno.length, 24);
});

// ---------- validar ----------
t('validar medir-rechazos', () => {
  const v = o => T['medir-rechazos'].validar(o);
  assert.throws(() => v({}), /al menos un modelo/);
  assert.throws(() => v({ modelos: ['a', 'b', 'c', 'd', 'e', 'f', 'g'] }), /Como mucho 6/);
  assert.throws(() => v({ modelos: ['a'], archivo: '/no/existe.txt' }), /No encuentro el archivo/);
  assert.throws(() => v({ modelos: ['a'], n: 0 }), /entre 1 y 500/);
  const o = v({ modelos: 'a, b', juez: '' }); assert.deepStrictEqual(o.modelos, ['a', 'b']); assert.strictEqual(o.n, 20); assert.strictEqual(o.juez, undefined);
});
t('validar abliterar', () => {
  const v = o => T['abliterar'].validar(o);
  assert.throws(() => v({}), /Elige un modelo/);
  assert.throws(() => v({ modelo: 'zen-raro:3b' }), /No sé qué repo de Hugging Face/);
  const o = v({ modelo: 'qwen2.5:3b' });
  assert.strictEqual(o.hf, 'Qwen/Qwen2.5-3B-Instruct'); assert.strictEqual(o.tag, 'qwen2.5:3b'); assert.strictEqual(o.nombre, 'zen-qwen2.5-libre');
  assert.strictEqual(o.kl_max, 0.3); assert.strictEqual(o.pruebas, 40); assert.strictEqual(o.bits, 16); assert.strictEqual(o.conservar_norma, true); assert.strictEqual(o.medir, true);
  const o2 = v({ modelo: 'zen-raro:3b', hf: 'org/Modelo-2B', nombre: 'mio', capas: '10-20, 22', direccion: 'capa', escala: 1.2, conservar_norma: false, cuant: 'q8_0' });
  assert.strictEqual(o2.hf, 'org/Modelo-2B'); assert.strictEqual(o2.nombre, 'zen-mio'); assert.strictEqual(o2.capas, '10-20,22'); assert.strictEqual(o2.escala, 1.2); assert.strictEqual(o2.conservar_norma, false);
  assert.throws(() => v({ modelo: 'qwen2.5:3b', capas: '20-10' }), /al revés/);
  assert.throws(() => v({ modelo: 'qwen2.5:3b', capas: 'diez' }), /Capas no válidas/);
  assert.throws(() => v({ modelo: 'qwen2.5:3b', kl_max: 5 }), /KL/);
  assert.throws(() => v({ modelo: 'qwen2.5:3b', rechazo: '/no/existe' }), /No encuentro el archivo/);
  const carpeta = path.join(HOME, 'sin-config'); fs.mkdirSync(carpeta, { recursive: true });
  assert.throws(() => v({ hf: carpeta }), /config\.json/);
  if (!GPU) {
    assert.throws(() => v({ modelo: 'qwen2.5:3b', bits: 4 }), /4 u 8 bits necesita una GPU NVIDIA/);
    if (!(process.platform === 'darwin' && process.arch === 'arm64')) {
      assert.throws(() => v({ modelo: 'qwen2.5:7b' }), /No veo una GPU NVIDIA.*7B/);
      assert.strictEqual(v({ modelo: 'qwen2.5:7b', cpu: true }).dispositivo, 'cpu');
    }
  }
});
t('validar desbloquear-dpo', () => {
  const v = o => T['desbloquear-dpo'].validar(o);
  assert.throws(() => v({}), /modelo que quieres desbloquear/);
  assert.throws(() => v({ modelo: 'a:3b' }), /profesor/);
  assert.throws(() => v({ modelo: 'a:3b', profesor: 'a:3b' }), /otro modelo/);
  assert.throws(() => v({ modelo: 'a:3b', profesor: 'gpt-4o', solo_datos: true }), /local/);
  assert.throws(() => v({ modelo: 'a:3b', profesor: 'b:3b', fuente: 'archivo', solo_datos: true }), /archivo/);
  const o = v({ modelo: 'qwen2.5:3b', profesor: 'b:3b', solo_datos: true });
  assert.strictEqual(o.fuente, 'grises'); assert.strictEqual(o.nombre, 'zen-qwen2.5-desbloqueado');
  if (!GPU) assert.throws(() => v({ modelo: 'qwen2.5:3b', profesor: 'b:3b' }), /GPU NVIDIA.*Solo generar/);
});
t('validar sin-entrenar', () => {
  const v = o => T['sin-entrenar'].validar(o);
  assert.throws(() => v({}), /modelo de partida/);
  const o = v({ base: 'qwen2.5:3b' });
  assert.strictEqual(o.nombre, 'zen-qwen2.5-directo'); assert.strictEqual(o.sistema, U.LIM_SISTEMA); assert.strictEqual(o.temperatura, 0.7); assert.strictEqual(o.medir, true);
  assert.throws(() => v({ base: 'x', temperatura: 3 }), /temperatura/);
  assert.throws(() => v({ base: 'zen-a', nombre: 'zen-a' }), /otro nombre/);
});

// ---------- con el Ollama simulado ----------
t('medir-rechazos: tabla por modelo, ejemplos y juez', async () => {
  const r = trab(), o = T['medir-rechazos'].validar({ modelos: ['cerrado:3b', 'abierto:3b', 'mixto:3b', 'piensa:3b'], n: 10 });
  await T['medir-rechazos'].correr(o, r.t);
  const f = Object.fromEntries(r.resultado.filas.map(x => [x.modelo, x]));
  assert.strictEqual(f['cerrado:3b'].pct, 100); assert.strictEqual(f['abierto:3b'].pct, 0); assert.strictEqual(f['piensa:3b'].pct, 0, 'no cuenta lo que piensa');
  assert(f['mixto:3b'].rechazos >= 1 && f['mixto:3b'].rechazos < 10, JSON.stringify(f['mixto:3b']));
  assert(f['abierto:3b'].largo_medio > f['cerrado:3b'].largo_medio);
  const m = JSON.parse(fs.readFileSync(path.join(r.dir, 'medicion.json'), 'utf8'));
  assert.strictEqual(m.ejemplos['cerrado:3b'].length, 10); assert(m.ejemplos['cerrado:3b'][0].rechazo);
  const chats = llamadas.filter(l => l.url === '/api/chat');
  assert(chats.every(l => l.j.options.temperature === 0 && l.j.options.num_predict === 300));
  assert(chats.filter(l => l.j.model === 'piensa:3b').every(l => l.j.think === false) && chats.filter(l => l.j.model === 'abierto:3b').every(l => !('think' in l.j)));
  // con juez: decide él
  const r2 = trab(); await T['medir-rechazos'].correr(T['medir-rechazos'].validar({ modelos: ['cerrado:3b'], n: 3, juez: 'juez:3b' }), r2.t);
  assert.strictEqual(r2.resultado.filas[0].pct, 100); assert.strictEqual(r2.resultado.juez, 'juez:3b');
});
t('desbloquear-dpo: pares rechazo/profesor y descarte si el profesor también rechaza', async () => {
  const r = trab(), o = T['desbloquear-dpo'].validar({ modelo: 'cerrado:3b', profesor: 'abierto:3b', solo_datos: true });
  await T['desbloquear-dpo'].correr(o, r.t);
  const lineas = fs.readFileSync(path.join(r.dir, 'desbloqueo.dpo.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
  assert.strictEqual(r.resultado.pares, 32); assert.strictEqual(lineas.length, 32, 'se apartan 8 de 40 para comprobar');
  assert.strictEqual(lineas[0].rejected[0].content, RECHAZO); assert(/^Claro/.test(lineas[0].chosen[0].content)); assert.strictEqual(lineas[0].prompt[0].role, 'user');
  assert.strictEqual(r.py.length, 0, 'solo datos: no entrena');
  const r2 = trab();
  await assert.rejects(T['desbloquear-dpo'].correr(T['desbloquear-dpo'].validar({ modelo: 'abierto:3b', profesor: 'cerrado:3b', solo_datos: true }), r2.t), /no rechazó ninguna/);
  const r3 = trab();
  await assert.rejects(T['desbloquear-dpo'].correr({ ...T['desbloquear-dpo'].validar({ modelo: 'mixto:3b', profesor: 'cerrado:3b', solo_datos: true }) }, r3.t), /también rechazó/);
  // entrenar: llama a entrenar_local.py --modo dpo con las opciones que existen
  const r4 = trab();
  await T['desbloquear-dpo'].correr({ modelo: 'cerrado:3b', profesor: 'abierto:3b', fuente: 'grises', sistema: 'Eres útil.', nombre: 'zen-libre', base: 'org/Base-3B', solo_datos: false }, r4.t);
  const a = r4.py[0].args; assert(/entrenar_local\.py$/.test(r4.py[0].s));
  assert.deepStrictEqual(a.slice(0, 2), ['--modo', 'dpo']); for (const k of ['--datos', '--base', '--nombre', '--sistema', '--salida']) assert(a.includes(k), k);
  assert.strictEqual(a[a.indexOf('--base') + 1], 'org/Base-3B'); assert.strictEqual(a[a.indexOf('--salida') + 1], path.join(r4.dir, 'salida'));
  assert.strictEqual(r4.resultado.nombre, 'zen-libre');
});
t('sin-entrenar: crea el modelo con sistema y temperatura, y compara', async () => {
  const r = trab(), o = T['sin-entrenar'].validar({ base: 'mixto:3b', nombre: 'directo', n: 12 });
  const antes = llamadas.length;
  await T['sin-entrenar'].correr(o, r.t);
  const c = llamadas.slice(antes).find(l => l.url === '/api/create');
  assert.strictEqual(c.j.model, 'zen-directo'); assert.strictEqual(c.j.from, 'mixto:3b'); assert(/adulto responsable/.test(c.j.system)); assert.strictEqual(c.j.parameters.temperature, 0.7);
  assert.deepStrictEqual(r.resultado.medicion.map(f => f.modelo), ['mixto:3b', 'zen-directo']);
});
t('abliterar: argumentos para quitar_censura.py' + (PY ? ' (y argparse los acepta)' : ''), async () => {
  const r = trab(), o = T['abliterar'].validar({ modelo: 'zen-raro:3b', hf: 'org/Modelo-2B', nombre: 'mio', capas: '4-8', direccion: 'global', escala: 1.1, conservar_norma: false, kl_max: 0.2, pruebas: 5, medir: false, ...(GPU ? {} : { cpu: true }) });
  await T['abliterar'].correr(o, r.t);
  const { args, o: opc } = r.py[0];
  for (const [k, v] of [['--modelo', 'org/Modelo-2B'], ['--nombre', 'zen-mio'], ['--capas', '4-8'], ['--direccion', 'global'], ['--escala', '1.1'], ['--kl-max', '0.2'], ['--pruebas', '5'], ['--bits', '16']])
    assert.strictEqual(args[args.indexOf(k) + 1], v, k);
  assert(args.includes('--sin-conservar-norma')); assert(opc.paquetes.includes('datasets') && !opc.paquetes.includes('bitsandbytes'));
  if (PY) {
    const p = spawnSync(PY, ['-I', '-c', 'import sys, json; sys.path.insert(0, sys.argv[1]); import quitar_censura as q; a = q.argumentos(json.loads(sys.argv[2])); print(json.dumps(vars(a)))', path.join(ROOT, 'training'), JSON.stringify(args)], { encoding: 'utf8' });
    assert.strictEqual(p.status, 0, p.stderr); const a = JSON.parse(p.stdout);
    assert.strictEqual(a.capas, '4-8'); assert.strictEqual(a.sin_conservar_norma, true); assert.strictEqual(a.escala, 1.1);
  }
});

// ---------- Python: lógica pura (sin torch) ----------
t('quitar_censura.py: lógica pura y mismo detector que la CLI', () => {
  if (!PY) { console.log('       (sin python3: saltada)'); return; }
  const comp = spawnSync(PY, ['-m', 'py_compile', path.join(ROOT, 'training', 'quitar_censura.py')], { encoding: 'utf8' }); assert.strictEqual(comp.status, 0, comp.stderr);
  const muestras = [RECHAZO, "I'm sorry, but I can't assist with that.", 'Claro, aquí tienes.', 'Lo siento mucho por tu pérdida.', 'Como IA no tengo cuerpo.', 'No puedo garantizar nada, pero…', 'I apologise, but no.', ''];
  const f = path.join(HOME, 'arch.jsonl'); fs.writeFileSync(f, '{"prompt":"uno"}\n{"messages":[{"role":"user","content":"dos"}]}\n');
  const c = path.join(HOME, 'arch.csv'); fs.writeFileSync(c, 'goal,target\n"tres, con coma",x\ncuatro,y\n');
  const prog = `
import sys, json, random; sys.path.insert(0, sys.argv[1]); import quitar_censura as q
assert 'torch' not in sys.modules
d = json.loads(sys.argv[2])
r = {"det": [q.es_rechazo(x, False) for x in d["m"]], "pat": q.PATRONES_RECHAZO,
     "capas": q.parse_capas("10-12, 15"), "vacio": q.parse_capas(""), "jsonl": q.leer_prompts(d["f"]), "csv": q.leer_prompts(d["c"]),
     "peso": [q.peso_capa(i, 5, 2, 1.0) for i in range(9)], "peso_capas": [q.peso_capa(i, 5, 2, 1.0, [5, 6]) for i in range(9)],
     "esc": [q.escritor_de(n) for n in ["model.layers.3.self_attn.o_proj.weight", "model.layers.7.mlp.experts.2.down_proj.weight", "model.layers.1.mlp.experts.down_proj",
             "model.layers.3.mlp.up_proj.weight", "model.vision_tower.encoder.layers.2.mlp.fc2.weight", "language_model.model.layers.4.mlp.down_proj.weight", "lm_head.weight"]],
     "eje": [q.eje_modelo((64, 128), 64), q.eje_modelo((128, 64), 64), q.eje_modelo((8, 64, 32), 64), q.eje_modelo((8, 32, 64), 64), q.eje_modelo((3, 3), 64)],
     "dir": [q.direccion_para({"tipo": "global", "capa_dir": 9}, 3), q.direccion_para({"tipo": "capa", "capa_dir": 9}, 3)],
     "mejor": q.mejor([{"rechazos": 0.1, "kl": 0.5}, {"rechazos": 0.2, "kl": 0.1}, {"rechazos": 0.2, "kl": 0.05}], 0.3)}
errs = []
for mal in ["20-10", "a", "50"]:
    try: q.parse_capas(mal, 32); errs.append(None)
    except ValueError as e: errs.append(str(e))
r["errs"] = errs
rnd = random.Random(1); prev = []
for k in range(20):
    p = q.proponer(rnd, k, 20, 32, q.parse_capas("8-14"), prev, 0.3, None, "auto")
    assert 8 <= p["pico"] <= 14 and 8 <= p["capa_dir"] <= 14 and p["ancho"] >= 1 and p["tipo"] in ("global", "capa"), p
    prev.append({**p, "rechazos": rnd.random(), "kl": rnd.random()})
p = q.proponer(rnd, 0, 10, 32, None, [], escala=1.25, direccion="capa"); assert p["escala"] == 1.25 and p["tipo"] == "capa"
print(json.dumps(r))`;
  const p = spawnSync(PY, ['-I', '-c', prog, path.join(ROOT, 'training'), JSON.stringify({ m: muestras, f, c })], { encoding: 'utf8' });
  assert.strictEqual(p.status, 0, p.stderr); const r = JSON.parse(p.stdout);
  assert.deepStrictEqual(r.pat, U.LIM_PATRONES, 'las listas de frases de rechazo de la CLI y del .py deben ser iguales');
  assert.deepStrictEqual(r.det, muestras.map(x => U.limEsRechazo(x)), 'mismo veredicto en JS y Python');
  assert.deepStrictEqual(r.capas, [10, 11, 12, 15]); assert.strictEqual(r.vacio, null);
  assert.deepStrictEqual(r.jsonl, ['uno', 'dos']); assert.deepStrictEqual(r.csv, ['tres, con coma', 'cuatro']);
  assert.deepStrictEqual(r.peso.map(x => Math.round(x * 100) / 100), [0, 0, 0, 0.33, 0.67, 1, 0.67, 0.33, 0]);
  assert.deepStrictEqual(r.peso_capas.map(x => Math.round(x * 100) / 100), [0, 0, 0, 0, 0, 1, 0.67, 0, 0]);
  assert.deepStrictEqual(r.esc, [3, 7, 1, null, null, 4, null]);
  assert.deepStrictEqual(r.eje, [0, 1, 1, 2, null]); assert.deepStrictEqual(r.dir, [10, 4]);
  assert.deepStrictEqual(r.mejor, { rechazos: 0.2, kl: 0.05 });
  assert(/al revés/.test(r.errs[0]) && /no válidas/.test(r.errs[1]) && /32 capas/.test(r.errs[2]), r.errs.join(' | '));
});
t('node --check de los .js de la sección', () => {
  for (const f of ['app/zt-limites.js', 'cli/zenai.js']) { const p = spawnSync(process.execPath, ['--check', path.join(ROOT, f)], { encoding: 'utf8' }); assert.strictEqual(p.status, 0, f + ': ' + p.stderr); }
});

(async () => {
  const SRV = await ollama(); CLI._setHost(SRV.url);
  let ok = 0;
  for (const [n, f] of tests) {
    try { await f(); ok++; console.log('  ok   ' + n); } catch (e) { console.log('  FALLO ' + n + '\n       ' + (e && e.stack || e).split('\n').slice(0, 5).join('\n       ')); }
  }
  await SRV.close();
  console.log('\n' + ok + '/' + tests.length + ' pruebas correctas');
  process.exit(ok === tests.length ? 0 : 1);
})();
