'use strict';
// Afinar: cuentas sin dependencias (memoria de entrenamiento, tiempo, valores por defecto). Lo usan app/zt-afinar.js y las pruebas.
// Son estimaciones: dan un rango y dicen «justo» cuando no está claro. La realidad depende de la versión de Unsloth, del driver y de lo que tenga abierto la GPU.
(function (raiz, fabrica) {
  const api = fabrica();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else raiz.ZTAfinarCalc = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const GiB = 1073741824;

  // tag de Ollama → repo de Unsloth y arquitectura: p (miles de millones de parámetros), L capas, h oculto, i intermedio (MLP), kv (dimensión de k/v), v vocabulario, atado (embeddings compartidos con la salida)
  // Debe coincidir con BASES de training/entrenar_local.py (hay una prueba que lo comprueba).
  const A = (hf, plantilla, p, L, h, i, kv, v, atado) => ({ hf, plantilla, p, L, h, i, kv, v, atado });
  const BASES = {
    'llama3.2:1b': A('unsloth/Llama-3.2-1B-Instruct', 'llama-3.1', 1.24, 16, 2048, 8192, 512, 128256, true),
    'llama3.2:3b': A('unsloth/Llama-3.2-3B-Instruct', 'llama-3.1', 3.21, 28, 3072, 8192, 1024, 128256, true),
    'llama3.1:8b': A('unsloth/Meta-Llama-3.1-8B-Instruct', 'llama-3.1', 8.03, 32, 4096, 14336, 1024, 128256, false),
    'llama3.3:70b': A('unsloth/Llama-3.3-70B-Instruct', 'llama-3.1', 70.6, 80, 8192, 28672, 1024, 128256, false),
    'qwen2.5:0.5b': A('unsloth/Qwen2.5-0.5B-Instruct', 'qwen-2.5', 0.49, 24, 896, 4864, 128, 151936, true),
    'qwen2.5:1.5b': A('unsloth/Qwen2.5-1.5B-Instruct', 'qwen-2.5', 1.54, 28, 1536, 8960, 256, 151936, true),
    'qwen2.5:3b': A('unsloth/Qwen2.5-3B-Instruct', 'qwen-2.5', 3.09, 36, 2048, 11008, 256, 151936, true),
    'qwen2.5:7b': A('unsloth/Qwen2.5-7B-Instruct', 'qwen-2.5', 7.62, 28, 3584, 18944, 512, 152064, false),
    'qwen2.5:14b': A('unsloth/Qwen2.5-14B-Instruct', 'qwen-2.5', 14.7, 48, 5120, 13824, 1024, 152064, false),
    'qwen2.5:32b': A('unsloth/Qwen2.5-32B-Instruct', 'qwen-2.5', 32.8, 64, 5120, 27648, 1024, 152064, false),
    'qwen2.5-coder:1.5b': A('unsloth/Qwen2.5-Coder-1.5B-Instruct', 'qwen-2.5', 1.54, 28, 1536, 8960, 256, 151936, true),
    'qwen2.5-coder:3b': A('unsloth/Qwen2.5-Coder-3B-Instruct', 'qwen-2.5', 3.09, 36, 2048, 11008, 256, 151936, true),
    'qwen2.5-coder:7b': A('unsloth/Qwen2.5-Coder-7B-Instruct', 'qwen-2.5', 7.62, 28, 3584, 18944, 512, 152064, false),
    'qwen2.5-coder:14b': A('unsloth/Qwen2.5-Coder-14B-Instruct', 'qwen-2.5', 14.7, 48, 5120, 13824, 1024, 152064, false),
    'qwen2.5-coder:32b': A('unsloth/Qwen2.5-Coder-32B-Instruct', 'qwen-2.5', 32.8, 64, 5120, 27648, 1024, 152064, false),
    'qwen3:0.6b': A('unsloth/Qwen3-0.6B', 'qwen-3', 0.6, 28, 1024, 3072, 1024, 151936, true),
    'qwen3:1.7b': A('unsloth/Qwen3-1.7B', 'qwen-3', 1.7, 28, 2048, 6144, 1024, 151936, true),
    'qwen3:4b': A('unsloth/Qwen3-4B', 'qwen-3', 4.0, 36, 2560, 9728, 1024, 151936, true),
    'qwen3:8b': A('unsloth/Qwen3-8B', 'qwen-3', 8.2, 36, 4096, 12288, 1024, 151936, false),
    'qwen3:14b': A('unsloth/Qwen3-14B', 'qwen-3', 14.8, 40, 5120, 17408, 1024, 151936, false),
    'qwen3:32b': A('unsloth/Qwen3-32B', 'qwen-3', 32.8, 64, 5120, 25600, 1024, 151936, false),
    'gemma2:2b': A('unsloth/gemma-2-2b-it', 'gemma2', 2.6, 26, 2304, 9216, 1024, 256000, true),
    'gemma2:9b': A('unsloth/gemma-2-9b-it', 'gemma2', 9.2, 42, 3584, 14336, 2048, 256000, true),
    'gemma2:27b': A('unsloth/gemma-2-27b-it', 'gemma2', 27.2, 46, 4608, 36864, 2048, 256000, true),
    'gemma3:1b': A('unsloth/gemma-3-1b-it', 'gemma-3', 1.0, 26, 1152, 6912, 256, 262144, true),
    'gemma3:4b': A('unsloth/gemma-3-4b-it', 'gemma-3', 4.3, 34, 2560, 10240, 1024, 262144, true),
    'gemma3:12b': A('unsloth/gemma-3-12b-it', 'gemma-3', 12.2, 48, 3840, 15360, 2048, 262144, true),
    'gemma3:27b': A('unsloth/gemma-3-27b-it', 'gemma-3', 27.4, 62, 5376, 21504, 2048, 262144, true),
    'mistral:7b': A('unsloth/mistral-7b-instruct-v0.3', 'mistral', 7.25, 32, 4096, 14336, 1024, 32768, false),
    'mistral-nemo:12b': A('unsloth/Mistral-Nemo-Instruct-2407', 'mistral', 12.2, 40, 5120, 14336, 1024, 131072, false),
    'phi3.5:3.8b': A('unsloth/Phi-3.5-mini-instruct', 'phi-3', 3.82, 32, 3072, 8192, 3072, 32064, false),
    'phi4-mini:3.8b': A('unsloth/Phi-4-mini-instruct', 'phi-4', 3.84, 32, 3072, 8192, 1024, 200064, true),
    'phi4:14b': A('unsloth/phi-4', 'phi-4', 14.7, 40, 5120, 17920, 1280, 100352, false),
  };
  const ALIAS = { 'llama3.2': 'llama3.2:3b', 'llama3.1': 'llama3.1:8b', 'llama3.3': 'llama3.3:70b', 'qwen2.5': 'qwen2.5:7b', 'qwen2.5-coder': 'qwen2.5-coder:7b',
    qwen3: 'qwen3:8b', gemma2: 'gemma2:9b', gemma3: 'gemma3:4b', mistral: 'mistral:7b', 'mistral-nemo': 'mistral-nemo:12b', 'phi3.5': 'phi3.5:3.8b', 'phi4-mini': 'phi4-mini:3.8b', phi4: 'phi4:14b' };

  // «qwen2.5:3b-instruct-q4_K_M» → «qwen2.5:3b»; «qwen3» → «qwen3:8b»; null si no la conocemos
  function normalizarTag(tag) {
    const t = String(tag || '').trim().toLowerCase();
    if (!t || /^(hf\.co|huggingface\.co)\//.test(t)) return null;
    if (BASES[t]) return t;
    const [nombre, tam = ''] = t.split(':');
    if (!tam || tam === 'latest') return ALIAS[nombre] || null;
    const k = nombre + ':' + tam.split('-')[0];
    return BASES[k] ? k : null;
  }
  // tamaño en B a partir de un texto («8B», «Qwen3-14B», «unsloth/gemma-3-4b-it», «770M»)
  function paramsDeTexto(s) {
    const m = String(s || '').toLowerCase().match(/(\d+(?:[.,]\d+)?)\s*([bm])(?![a-z])/);
    if (!m) return 0;
    const n = parseFloat(m[1].replace(',', '.'));
    return m[2] === 'm' ? n / 1000 : n;
  }
  // arquitectura aproximada para modelos que no están en la tabla (solo sabemos el tamaño)
  function arquitectura(base, params) {
    const k = normalizarTag(base); if (k) return { ...BASES[k], tag: k, conocida: true };
    const hf = Object.keys(BASES).find(t => BASES[t].hf.toLowerCase() === String(base || '').toLowerCase());
    if (hf) return { ...BASES[hf], tag: hf, conocida: true };
    const p = Number(params) || paramsDeTexto(base) || 7;
    const h = Math.round(2048 * Math.pow(p / 3, 0.4) / 128) * 128, L = Math.max(16, Math.round(p * 1e9 / (12 * h * h) / 2) * 2);
    return { hf: base, plantilla: null, p, L, h, i: Math.round(h * 3.5), kv: Math.max(256, Math.round(h / 4)), v: 151936, atado: p < 5, conocida: false };
  }

  // ---------- modos ----------
  const MODOS = {
    sft: { titulo: 'Preguntas y respuestas (SFT)', desc: 'Lo normal: el modelo aprende a responder como en tus ejemplos de conversación.', formato: '{"user": "...", "assistant": "..."} o {"messages": [...]}', epocas: 2, lr: 2e-4 },
    texto: { titulo: 'Texto (preentrenamiento continuo)', desc: 'Documentos sueltos (manuales, apuntes, libros): aprende vocabulario y estilo, no a seguir órdenes.', formato: '{"text": "..."} por línea, o un .txt / .md', epocas: 1, lr: 1e-4 },
    dpo: { titulo: 'Preferencias (DPO)', desc: 'Parejas de respuesta buena y mala para pulir un modelo que ya responde bien (mejor tras un SFT).', formato: '{"prompt": "...", "chosen": "...", "rejected": "..."}', epocas: 1, lr: 5e-6, beta: 0.1 },
    orpo: { titulo: 'Preferencias sin referencia (ORPO)', desc: 'Parejas buena/mala, pero enseña y corrige a la vez: no necesita un SFT antes y gasta menos que DPO.', formato: '{"prompt": "...", "chosen": "...", "rejected": "..."}', epocas: 1, lr: 8e-6, beta: 0.1 },
    kto: { titulo: 'Buenas y malas sueltas (KTO)', desc: 'Respuestas sin emparejar marcadas como buenas o malas, como un pulgar arriba o abajo.', formato: '{"prompt": "...", "completion": "...", "label": true}', epocas: 1, lr: 5e-6, beta: 0.1 },
  };
  const PREFERENCIAS = ['dpo', 'orpo', 'kto'];

  // ---------- memoria ----------
  const MOD = { q: 1, k: 1, v: 1, o: 1, gate: 1, up: 1, down: 1 };
  function modulos(s) {
    const t = String(s || 'todos').toLowerCase().trim();
    if (!t || t === 'todos' || t === 'all') return Object.keys(MOD);
    return [...new Set(t.split(/[,\s]+/).filter(Boolean).map(x => x.replace(/_proj$/, '')))].filter(x => MOD[x]);
  }
  // o = { base, params, bits (4/8/16), rango, modulos, largo, lote, checkpointing ('unsloth'|'si'|'no'), optim, modo }
  // → { gb, min, max, partes: { pesos, lora, activaciones, logits, fijo } } en GiB
  function memoria(o = {}) {
    const a = arquitectura(o.base, o.params), bits = +o.bits || 4, r = +o.rango || 16, largo = +o.largo || 2048, lote = +o.lote || 1;
    const gc = o.checkpointing || 'unsloth', mods = modulos(o.modulos), pref = PREFERENCIAS.includes(o.modo);
    const P = a.p * 1e9, E = a.v * a.h * (a.atado ? 1 : 2), Pq = Math.max(0, P - E);
    // pesos: en 4 y 8 bits los embeddings y la capa de salida siguen en 16 bits
    const pesos = bits === 16 ? P * 2 : Pq * (bits === 4 ? 0.5625 : 1.06) + E * 2;
    // LoRA: r × (entrada + salida) de cada capa adaptada; peso y gradiente en 32 bits + estado del optimizador
    const dims = { q: a.h + a.h, k: a.h + a.kv, v: a.h + a.kv, o: a.h + a.h, gate: a.h + a.i, up: a.h + a.i, down: a.i + a.h };
    const nLora = r * a.L * mods.reduce((s, m) => s + dims[m], 0);
    const bOpt = /8bit/.test(o.optim || 'adamw_8bit') ? 2 : 8;
    const lora = nLora * (4 + 4 + bOpt);
    // activaciones: tokens por paso × capa (≈34·h bytes por token y capa en 16 bits, sin la matriz de atención gracias a flash attention)
    const T = largo * lote * (pref ? 2 : 1);   // DPO/ORPO/KTO pasan dos secuencias (buena y mala, o la del KL)
    const capa = T * 34 * a.h;
    const activaciones = gc === 'no' ? capa * a.L : capa + T * a.h * 2 * a.L * (gc === 'unsloth' ? 0.1 : 1);   // «unsloth» manda los puntos de control a la RAM
    const logits = T * a.v * (gc === 'no' ? 4 : 1);   // Unsloth calcula la pérdida por trozos
    const fijo = 0.7 * GiB;   // contexto de CUDA, cuBLAS y demás
    const total = (pesos + lora + activaciones + logits + fijo) * 1.05;
    const g = x => Math.round(x / GiB * 100) / 100;
    return { gb: g(total), min: g(total * 0.88), max: g(total * 1.15), partes: { pesos: g(pesos), lora: g(lora), activaciones: g(activaciones), logits: g(logits), fijo: g(fijo) }, nLora: Math.round(nLora), arquitectura: a };
  }
  // ¿cabe en esta VRAM? → { estado: 'cabe' | 'justo' | 'no', libre }
  function cabe(est, vramGb) {
    const v = Number(vramGb) || 0;
    if (!v) return { estado: 'desconocido', libre: 0 };
    const util = v * 0.95 - 0.3;   // la pantalla y el propio driver también usan algo
    return { estado: est.max <= util ? 'cabe' : est.gb <= util ? 'justo' : 'no', libre: Math.round((util - est.gb) * 10) / 10 };
  }
  const gbTxt = x => (Math.round(x * 10) / 10).toFixed(1).replace('.', ',') + ' GB';

  // propone cambios hasta que quepa: 4 bits → checkpointing → lote 1 (más acumulación) → largo → rango. → { o, cambios[] , estado }
  function ajustar(o, vramGb) {
    const x = { ...o }, cambios = [];
    const ok = () => cabe(memoria(x), vramGb).estado !== 'no';
    if (!vramGb || ok()) return { o: x, cambios, estado: cabe(memoria(x), vramGb).estado };
    const pasos = [
      [() => (+x.bits || 4) > 4, () => { x.bits = 4; cambios.push('usa 4 bits'); }],
      [() => (x.checkpointing || 'unsloth') !== 'unsloth', () => { x.checkpointing = 'unsloth'; cambios.push('activa el checkpointing de Unsloth'); }],
      [() => (+x.lote || 1) > 1, () => { const acc = (+x.acumular || 1) * (+x.lote || 1); x.lote = Math.max(1, Math.floor(x.lote / 2)); x.acumular = Math.ceil(acc / x.lote); cambios.push('lote ' + x.lote + ' con acumulación ' + x.acumular); }],
      [() => (+x.largo || 2048) > 1024, () => { x.largo = Math.max(1024, Math.floor(x.largo / 2)); cambios.push('baja el largo a ' + x.largo); }],
      [() => (+x.rango || 16) > 8, () => { x.rango = Math.max(8, Math.floor(x.rango / 2)); x.alpha = x.rango; cambios.push('rango ' + x.rango); }],
    ];
    for (let vuelta = 0; vuelta < 12 && !ok(); vuelta++) {
      const p = pasos.find(([puede]) => puede()); if (!p) break;
      p[1]();
    }
    return { o: x, cambios, estado: cabe(memoria(x), vramGb).estado };
  }
  // el modelo más grande de la tabla que cabe con lo mínimo (4 bits, lote 1, largo 1024)
  function maxParams(vramGb) {
    let mejor = 0;
    for (const k in BASES) if (cabe(memoria({ base: k, bits: 4, lote: 1, largo: 1024, rango: 8 }), vramGb).estado !== 'no') mejor = Math.max(mejor, BASES[k].p);
    return mejor;
  }

  // ---------- tiempo ----------
  // TFLOPs densos en bf16/fp16 (acumulando en fp32) por familia de GPU, aproximados
  const TFLOPS = [
    [/5090/, 210], [/5080/, 113], [/5070 ?ti/, 88], [/5070/, 62], [/5060 ?ti/, 47], [/5060/, 38],
    [/4090/, 165], [/4080 ?super/, 104], [/4080/, 97], [/4070 ?ti ?super/, 88], [/4070 ?ti/, 80], [/4070 ?super/, 71], [/4070/, 58], [/4060 ?ti/, 44], [/4060/, 30], [/4050/, 22],
    [/3090 ?ti/, 80], [/3090/, 71], [/3080 ?ti/, 68], [/3080/, 59], [/3070 ?ti/, 43], [/3070/, 40], [/3060 ?ti/, 32], [/3060/, 25], [/3050/, 18],
    [/2080 ?ti/, 54], [/2080 ?super/, 45], [/2080/, 40], [/2070 ?super/, 36], [/2070/, 30], [/2060 ?super/, 29], [/2060/, 26],
    [/h200|h100/, 750], [/a100/, 312], [/l40s/, 362], [/6000 ada/, 365], [/a6000/, 155], [/a5000/, 111], [/a4000/, 77], [/l4\b/, 121], [/t4\b/, 65], [/v100/, 112],
    [/1660|1650|1080|1070|1060|titan x/, 10],
  ];
  function tflops(nombre) {
    const n = String(nombre || '').toLowerCase(), f = TFLOPS.find(([re]) => re.test(n));
    let t = f ? f[1] : 20;
    if (/max-q/.test(n)) t *= 0.55; else if (/laptop|mobile|notebook/.test(n)) t *= 0.7;
    return Math.round(t * 10) / 10;
  }
  // ¿puede entrenar con Unsloth? (GPU NVIDIA de la serie 20 o más nueva)
  function compatible(gpu) {
    if (!gpu || !gpu.nombre) return { ok: false, motivo: 'No veo ninguna gráfica. Para entrenar hace falta una NVIDIA con CUDA (o usar el cuaderno de Google Colab).' };
    const n = gpu.nombre.toLowerCase();
    if (gpu.unificada || gpu.marca === 'apple') return { ok: false, motivo: 'En Mac no hay Unsloth: usa el cuaderno de Google Colab (o MLX por tu cuenta). Aquí puedes preparar los datos.' };
    if (gpu.marca && gpu.marca !== 'nvidia') return { ok: false, motivo: 'Unsloth necesita una gráfica NVIDIA. Usa el cuaderno de Google Colab.' };
    if (/gtx (10|9)\d\d|titan x/.test(n)) return { ok: false, motivo: 'Tu gráfica es anterior a la serie 20 y Unsloth no la admite. Usa el cuaderno de Google Colab.' };
    return { ok: true, motivo: '' };
  }
  // o = { base, params, bits, checkpointing, modo, lote, largo, epocas, pasosMax, acumular, empaquetar, ejemplos, tokMedia, tokTotal } · gpu = { nombre, bw_gbs }
  // → { seg, min, max, tokens } (segundos)
  function tiempo(o = {}, gpu = {}) {
    const a = arquitectura(o.base, o.params), P = a.p * 1e9, n = Math.max(1, +o.ejemplos || 1), largo = +o.largo || 2048, lote = +o.lote || 1;
    const tokMedia = Math.min(largo, +o.tokMedia || (o.tokTotal ? o.tokTotal / n : 400));
    const pref = PREFERENCIAS.includes(o.modo), epocas = +o.epocas || 1;
    // con empaquetado no hay relleno; sin él, cada lote se rellena hasta el más largo
    let tokEpoca = o.empaquetar ? n * tokMedia : n * Math.min(largo, tokMedia * (lote > 1 ? 1.35 : 1));
    if (pref) tokEpoca *= 2;
    let microPasos = Math.ceil(n / lote) * epocas, tokens = tokEpoca * epocas;
    if (+o.pasosMax > 0) { const k = Math.min(1, (+o.pasosMax * lote * (+o.acumular || 1)) / (n * epocas)); microPasos *= k; tokens *= k; }
    const gc = (o.checkpointing || 'unsloth') !== 'no';
    const flopsTok = (gc ? 6 : 4) * P + (o.modo === 'dpo' || o.modo === 'kto' ? 2 * P : 0);   // DPO y KTO pasan también por la referencia
    const sobrecoste = { 4: 1.25, 8: 1.6, 16: 1 }[+o.bits || 4] || 1.25;
    const efectivos = tflops(gpu.nombre) * 1e12 * 0.4;
    const tCalc = tokens * flopsTok * sobrecoste / efectivos;
    const bytesPesos = memoria(o).partes.pesos * GiB, bw = (+gpu.bw_gbs || 300) * 1e9;
    const tMem = microPasos * 3 * bytesPesos / bw;   // con lotes pequeños manda leer los pesos (ida, recálculo y vuelta)
    const seg = Math.max(tCalc, tMem) + microPasos * 0.04;
    return { seg: Math.round(seg), min: Math.round(seg * 0.6), max: Math.round(seg * 1.8), tokens: Math.round(tokens) };
  }
  function durTxt(s) {
    s = Math.round(s);
    if (s < 90) return s + ' s';
    if (s < 5400) return Math.round(s / 60) + ' min';
    const h = s / 3600; return (h < 10 ? (Math.round(h * 2) / 2) : Math.round(h)).toString().replace('.', ',') + ' h';
  }

  // ---------- valores por defecto según el equipo ----------
  const vramDe = eq => { const g = eq && eq.hw && eq.hw.gpu; return g && g.vram_gb ? +g.vram_gb : 0; };
  function baseSugerida(vram) {
    if (!vram || vram < 6) return 'qwen2.5:1.5b';
    if (vram < 10) return 'qwen2.5:3b';
    if (vram < 16) return 'qwen3:8b';
    if (vram < 32) return 'qwen3:14b';
    return 'qwen3:32b';
  }
  function lrDe(modo, nivel) {
    const b = (MODOS[modo] || MODOS.sft).lr;
    return nivel === 'calidad' && (modo === 'sft' || modo === 'texto') ? b / 2 : b;
  }
  // nivel: 'rapido' | 'equilibrado' | 'calidad' → hiperparámetros pensados para la VRAM del equipo y, si se da, ajustados para que quepa la base
  function preset(nivel, equipo, { modo = 'sft', base } = {}) {
    const v = vramDe(equipo) || 8, m = MODOS[modo] || MODOS.sft;
    let o;
    if (nivel === 'rapido') o = { rango: v <= 8 ? 8 : 16, largo: 1024, lote: 2, acumular: 4, epocas: 1, pasos_max: 60, eval_cada: 20, bits: 4, cuant: 'q4_k_m' };
    else if (nivel === 'calidad') {
      o = v <= 8 ? { rango: 32, largo: 2048, lote: 1, acumular: 16 }
        : v <= 12 ? { rango: 32, largo: 4096, lote: 1, acumular: 16 }
        : v <= 16 ? { rango: 64, largo: 4096, lote: 2, acumular: 8 }
        : v < 40 ? { rango: 64, largo: 8192, lote: 2, acumular: 8, rslora: true }
        : { rango: 128, largo: 8192, lote: 4, acumular: 4, rslora: true, bits: 16 };
      o = { bits: 4, epocas: modo === 'sft' ? 3 : modo === 'texto' ? 2 : 1, pasos_max: 0, parar_si_no_mejora: 3, cuant: 'q8_0', ...o };
    } else {
      o = v <= 8 ? { rango: 16, largo: 2048, lote: 1, acumular: 8 }
        : v <= 12 ? { rango: 16, largo: 2048, lote: 2, acumular: 4 }
        : v <= 16 ? { rango: 32, largo: 4096, lote: 2, acumular: 4 }
        : v < 40 ? { rango: 32, largo: 4096, lote: 4, acumular: 2 }
        : { rango: 64, largo: 4096, lote: 4, acumular: 2 };
      o = { bits: 4, epocas: m.epocas, pasos_max: 0, parar_si_no_mejora: 0, cuant: 'q4_k_m', ...o };
    }
    o = { alpha: o.rango, dropout: 0, modulos: 'todos', rslora: false, lr: lrDe(modo, nivel), calentamiento: 0.05, programa: 'cosine', peso_decay: 0.01,
      optim: 'adamw_8bit', checkpointing: 'unsloth', neftune: 0, beta: m.beta || 0.1, eval_cada: 0, semilla: 3407, ...o };
    if (modo === 'kto' && o.lote < 2) { o.acumular = Math.max(1, Math.round(o.acumular / 2)); o.lote = 2; }
    if (modo === 'texto') o.empaquetar = true;
    if (PREFERENCIAS.includes(modo) && nivel === 'calidad') o.epocas = 2;
    if (base && v) { const aj = ajustar({ ...o, base, modo }, vramDe(equipo)); delete aj.o.base; delete aj.o.modo; return { ...aj.o, _cambios: aj.cambios }; }
    return o;
  }
  const NIVELES = { rapido: 'Rápido para probar', equilibrado: 'Equilibrado', calidad: 'Máxima calidad' };

  return { BASES, ALIAS, MODOS, PREFERENCIAS, NIVELES, normalizarTag, paramsDeTexto, arquitectura, modulos, memoria, cabe, ajustar, maxParams, tflops, compatible, tiempo, durTxt, gbTxt, baseSugerida, preset, vramDe };
});
