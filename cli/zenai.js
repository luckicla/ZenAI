#!/usr/bin/env node
// ZenAI CLI — IA local y privada sobre Ollama. Sin dependencias (Node >= 18).
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const readline = require('readline');
const { spawn, spawnSync, execFileSync } = require('child_process');

const VERSION = '__ZENAI_VERSION__';   // lo sustituye el flujo de publicación
const VERSION_TXT = VERSION.startsWith('__ZENAI') ? 'desarrollo' : VERSION;
const VERSION_V = VERSION_TXT === 'desarrollo' ? 'desarrollo' : 'v' + VERSION_TXT;
const HOST_DEF = 'http://127.0.0.1:11434';
const CONFIG_DIR = path.join(os.homedir(), '.zenai');
const CONFIG_FILE = path.join(CONFIG_DIR, 'config.json');
const DEF = { modelo: 'llama3.2:3b', ahorro: true, sistema: '', temp: 0.7, host: HOST_DEF, memoria: 'q8', sinCensuraPrimero: true };
const SUGERIDOS = ['llama3.2:3b', 'qwen2.5:3b', 'qwen2.5:7b', 'llama3.1:8b', 'qwen2.5-coder:7b', 'dolphin-mistral:7b', 'dolphin-llama3:8b'];

// ---------- colores (menta / violeta) ----------
const ansiWin = () => process.platform !== 'win32' || !!(process.env.WT_SESSION || process.env.ConEmuANSI === 'ON' || process.env.ANSICON || /xterm|ansi|cygwin/i.test(process.env.TERM || '') || process.env.TERM_PROGRAM) || (parseInt(os.release().split('.')[2], 10) || 0) >= 10586;
const tty = process.stdout.isTTY && !process.env.NO_COLOR && ansiWin();
const c = (code, s) => (tty ? `\x1b[${code}m${s}\x1b[0m` : String(s));
const menta = (s) => c('38;2;124;255;196', s);
const violeta = (s) => c('38;2;139;92;255', s);
const dim = (s) => c('2', s);
const neg = (s) => c('1', s);
const rojo = (s) => c('38;2;255;120;120', s);

process.stdout.on('error', (e) => { if (e.code === 'EPIPE') process.exit(0); });
const out = (s = '') => process.stdout.write(s + '\n');
const err = (s) => process.stderr.write(rojo('✗ ') + s + '\n');
const info = (s) => out(dim('· ') + s);

// ---------- config ----------
function leerConfig() {
  try {
    return Object.assign({}, DEF, JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')));
  } catch (_) {
    return Object.assign({}, DEF);
  }
}
function guardarConfig(cfg) {
  try {
    fs.mkdirSync(CONFIG_DIR, { recursive: true });
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2));
  } catch (e) {
    err('No se pudo guardar ' + CONFIG_FILE + ': ' + e.message);
  }
}

// ---------- args ----------
function parseArgs(argv) {
  const a = { _: [], flags: {} };
  const conValor = new Set(['-m', '--modelo', '--model', '--host', '--datos', '--base', '--nombre', '--sistema', '--temp', '--tipo']);
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i];
    if (t === '-h' || t === '--help' || t === '--ayuda') a.flags.ayuda = true;
    else if (t === '-v' || t === '--version') a.flags.version = true;
    else if (t === '--catalogo' || t === '--sin-censura') a.flags[t.slice(2)] = true;
    else if (conValor.has(t)) {
      const v = argv[++i];
      if (v === undefined) { err(`Falta el valor de ${t}`); process.exit(2); }
      const k = t.replace(/^-+/, '');
      a.flags[k === 'm' || k === 'model' ? 'modelo' : k] = v;
    } else if (t.startsWith('--') && t.includes('=')) {
      const [k, ...r] = t.slice(2).split('=');
      a.flags[k === 'model' ? 'modelo' : k] = r.join('=');
    } else a._.push(t);
  }
  return a;
}

function normalizarHost(h) {
  let s = String(h).trim();
  if (!/^https?:\/\//i.test(s)) s = 'http://' + s;
  s = s.replace(/\/+$/, '');
  if (!/:\d+$/.test(s.replace(/^https?:\/\//i, '')) && !/^https:/i.test(s)) s += ':11434';
  return s;
}

// ---------- API ----------
let HOST = HOST_DEF;

class MotorApagado extends Error {}

async function api(ruta, opts = {}) {
  try {
    return await fetch(HOST + ruta, opts);
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    throw new MotorApagado(
      `No se puede conectar con el motor en ${HOST}.\n` +
        (esLocal() ? `  Enciéndelo con:  ${menta('zenai encender')}` : '  Comprueba que el otro equipo está encendido, en la misma red y con OLLAMA_HOST=0.0.0.0.')
    );
  }
}
const esLocal = () => /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:|$)/i.test(HOST);

async function leerNDJSON(res, onObj) {
  const dec = new TextDecoder();
  let buf = '';
  for await (const chunk of res.body) {
    buf += dec.decode(chunk, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const linea = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (linea) {
        let o;
        try { o = JSON.parse(linea); } catch (_) { continue; }
        onObj(o);
      }
    }
  }
  if (buf.trim()) { try { onObj(JSON.parse(buf)); } catch (_) {} }
}

async function motorActivo() {
  try {
    const r = await fetch(HOST + '/api/version', { signal: AbortSignal.timeout(2500) });
    return r.ok;
  } catch (_) { return false; }
}

async function listarModelos() {
  const r = await api('/api/tags');
  if (!r.ok) throw new Error('El motor respondió ' + r.status);
  return (await r.json()).models || [];
}

const gb = (n) => (n >= 1e9 ? (n / 1e9).toFixed(1) + ' GB' : (n / 1e6).toFixed(0) + ' MB');

// Ollama devuelve errores como {"error": "..."} en JSON o en el stream
async function errorDe(res) {
  try { const j = await res.json(); return j.error || JSON.stringify(j); } catch (_) { return 'HTTP ' + res.status; }
}

// ---------- memoria (RAM): contexto dinámico; mismas reglas que app/memoria.js ----------
const GB = 1024 ** 3;
const KV_B = { f16: 2, q8: 1, q4: 0.5 };
const KV_ENV = { f16: 'f16', q8: 'q8_0', q4: 'q4_0' };
const kvOk = (k) => (k === 'q4' || k === 'f16' ? k : 'q8');
const MOTOR_FILE = path.join(CONFIG_DIR, 'motor.json');   // con qué caché KV arrancó ZenAI el motor (app o CLI)
function memAvailable() {
  if (process.platform !== 'linux') return 0;
  try { const m = /MemAvailable:\s+(\d+)\s*kB/.exec(fs.readFileSync('/proc/meminfo', 'utf8')); return m ? +m[1] * 1024 : 0; } catch (_) { return 0; }
}
function leerModelo(info) {
  info = info || {};
  const arch = info['general.architecture'];
  const get = (suf) => {
    if (arch && info[arch + '.' + suf] != null) return info[arch + '.' + suf];
    const k = Object.keys(info).find((x) => x.endsWith('.' + suf));
    return k ? info[k] : undefined;
  };
  const num = (v) => (Array.isArray(v) ? Math.max(...v.map(Number).filter(Number.isFinite), 0) : Number(v)) || 0;
  const capas = num(get('block_count')), heads = num(get('attention.head_count'));
  const kvHeads = num(get('attention.head_count_kv')) || heads, emb = num(get('embedding_length'));
  const kl = num(get('attention.key_length')), vl = num(get('attention.value_length'));
  const hd = emb && heads ? emb / heads : 0;
  return { capas, heads, kvHeads, emb, ctxMax: num(get('context_length')), kLen: kl || hd, vLen: vl || kl || hd, params: Number(info['general.parameter_count']) || 0 };
}
// bytes de KV por token = 2·capas·kv_heads·(emb/heads)·B
function kvBytesToken(m, kv) {
  if (!m.capas || !m.kvHeads || !m.kLen) return 0;
  return m.capas * m.kvHeads * (m.kLen + m.vLen) * KV_B[kvOk(kv)];
}
// RAM útil = total·0.8 (o MemAvailable si es mayor) − 1.5 GB de margen del sistema
const ramUtil = (ramTotal, memAvail) => Math.max(ramTotal * 0.8, memAvail || 0) - 1.5 * GB;
// num_ctx = min(context_length, disponible/bytes_por_token) a múltiplo de 1024, mínimo 2048; Ahorro: tope 8192
function calcNumCtx({ m, kv, ramTotal, memAvail, modeloBytes, ahorro }) {
  const bt = kvBytesToken(m, kv);
  if (!bt) return null;
  let n = Math.floor(Math.min(m.ctxMax || 4096, (ramUtil(ramTotal, memAvail) - (modeloBytes || 0)) / bt) / 1024) * 1024;
  n = Math.max(2048, n);
  return ahorro ? Math.min(n, 8192) : n;
}
// «Cabe / Justo / No cabe» (ram_gb = RAM aprox. con contexto 4k en q4)
function encaja(ramGb, ramTotal, memAvail) {
  const u = ramUtil(ramTotal, memAvail) / GB;
  if (!(ramGb > 0)) return 'justo';
  return ramGb <= u * 0.75 ? 'cabe' : ramGb <= u ? 'justo' : 'nocabe';
}
// caché KV con la que corre de verdad el motor: motor.json con pid vivo, el entorno, o f16 (lo seguro)
function kvEfectivo() {
  if (!esLocal()) return 'f16';
  try {
    const m = JSON.parse(fs.readFileSync(MOTOR_FILE, 'utf8'));
    if (m && m.pid) { process.kill(m.pid, 0); return kvOk(m.kv); }
  } catch (_) {}
  const e = process.env;
  if (e.OLLAMA_FLASH_ATTENTION === '1' && /^(q8_0|q4_0)$/.test(e.OLLAMA_KV_CACHE_TYPE || '')) return e.OLLAMA_KV_CACHE_TYPE === 'q4_0' ? 'q4' : 'q8';
  return 'f16';
}
const planCache = new Map();
// {num_ctx, ctx_max, kvBytesToken, ramTotal (GB), modeloGB, kv}; si no se puede calcular, los valores de siempre (2048 / 4096)
async function planCtx(cfg) {
  const key = [HOST, cfg.modelo, cfg.ahorro, cfg.memoria].join('|'), c = planCache.get(key);
  if (c && Date.now() - c.t < 30000) return c.p;
  const kv = kvEfectivo(), ramTotal = os.totalmem();
  const p = { num_ctx: cfg.ahorro ? 2048 : 4096, ctx_max: null, kvBytesToken: null, ramTotal: +(ramTotal / GB).toFixed(2), modeloGB: null, kv };
  try {
    const rs = await api('/api/show', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: cfg.modelo }), signal: AbortSignal.timeout(8000) });
    if (rs.ok) {
      const m = leerModelo((await rs.json()).model_info);
      const t = (await listarModelos().catch(() => [])).find((x) => x.name === cfg.modelo || x.model === cfg.modelo);
      const bytes = t ? t.size : (m.params ? m.params * 0.6 : 0);
      p.ctx_max = m.ctxMax || null; p.modeloGB = bytes ? +(bytes / GB).toFixed(2) : null; p.kvBytesToken = kvBytesToken(m, kv) || null;
      if (!esLocal()) p.num_ctx = Math.min(cfg.ahorro ? 4096 : 8192, Math.floor((m.ctxMax || 8192) / 1024) * 1024 || 4096);   // RAM remota desconocida
      else { const n = calcNumCtx({ m, kv, ramTotal, memAvail: memAvailable(), modeloBytes: bytes, ahorro: cfg.ahorro }); if (n) p.num_ctx = n; }
    }
  } catch (_) {}
  planCache.set(key, { t: Date.now(), p });
  return p;
}
const ctxK = (n) => (n >= 1024 ? Math.round(n / 1024) + 'k' : String(n));

// ---------- compactación de conversaciones largas ----------
const COMPACT_KEEP = 6;
const estTok = (n) => Math.ceil(n / 3.5);
const clipMsg = (c) => (c.length > 3000 ? c.slice(0, 2000) + ' […] ' + c.slice(-800) : c);
async function resumirTexto(cfg, plan, previo, lineas, ctl) {
  const SYS = 'Resumes conversaciones para que otra IA pueda continuarlas. Escribe en español un resumen fiel y compacto (máximo 200 palabras, en viñetas o frases cortas): datos y cifras concretos, decisiones, preferencias del usuario, nombres, código o comandos clave y lo que quedó pendiente. No saludes ni añadas nada que no esté en la conversación.';
  const modo = opcionesModo(cfg, plan);
  const res = await api('/api/chat', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: ctl.signal,
    body: JSON.stringify({ model: cfg.modelo, stream: true, keep_alive: modo.keep_alive, options: { ...modo.options, temperature: 0.2 }, messages: [{ role: 'system', content: SYS },
      { role: 'user', content: (previo ? 'Resumen anterior:\n' + previo + '\n\n' : '') + 'Mensajes a incorporar:\n' + lineas.join('\n\n') + '\n\nEscribe el resumen actualizado.' }] }),
  });
  if (!res.ok) throw new Error(await errorDe(res));
  let t = '';
  await leerNDJSON(res, (o) => { if (o.error) throw new Error(o.error); if (o.message && o.message.content) t += o.message.content; });
  return t.trim();
}
// est = {resumen, desde}: lo anterior a «desde» ya está resumido. Devuelve null o, si el resumen falla, los últimos 10 mensajes.
async function compactar(cfg, est, hist, ctl) {
  const plan = await planCtx(cfg), num = plan.num_ctx, vivo = hist.slice(est.desde);
  const chars = vivo.reduce((n, m) => n + m.content.length, 0) + est.resumen.length + (cfg.sistema || '').length;
  if (estTok(chars) <= num * 0.75 || vivo.length <= COMPACT_KEEP + 1) return null;
  const viejos = vivo.slice(0, vivo.length - COMPACT_KEEP);
  info('Compactando la conversación…');
  const lineas = viejos.map((m) => (m.role === 'user' ? 'Usuario: ' : 'Asistente: ') + clipMsg(m.content));
  const presup = Math.floor(num * 0.5 * 3.5), trozos = []; let act = [], n = 0;
  for (const l of lineas) { if (n + l.length > presup && act.length) { trozos.push(act); act = []; n = 0; } act.push(l); n += l.length; }
  if (act.length) trozos.push(act);
  let sum = est.resumen;
  try {
    for (const t of trozos.slice(0, 8)) { sum = await resumirTexto(cfg, plan, sum, t, ctl); if (!sum) throw new Error('resumen vacío'); }
  } catch (e) {
    if (ctl.signal.aborted) throw e;
    err('No pude compactar (' + e.message + '). Envío solo lo reciente.');
    return vivo.slice(-10);
  }
  est.resumen = sum; est.desde += viejos.length;
  out(dim('· conversación compactada (' + viejos.length + ' mensajes resumidos)'));
  return null;
}

function opcionesModo(cfg, plan) {
  const ctx = (plan && plan.num_ctx) || (cfg.ahorro ? 2048 : 4096);
  return cfg.ahorro
    ? { options: { num_thread: 2, num_ctx: ctx, temperature: cfg.temp }, keep_alive: '1m' }
    : { options: { num_thread: 4, num_ctx: ctx, temperature: cfg.temp }, keep_alive: '5m' };
}

// Envía el historial y pinta la respuesta en streaming. Devuelve el texto (parcial si se corta).
async function chatStream(cfg, mensajes, ctl, resumen) {
  const modo = opcionesModo(cfg, await planCtx(cfg));
  let msgs = mensajes;
  if (resumen) msgs = [{ role: 'system', content: 'Resumen de lo hablado: ' + resumen }, ...msgs];
  if (cfg.sistema) msgs = [{ role: 'system', content: cfg.sistema }, ...msgs];
  const res = await api('/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: cfg.modelo, messages: msgs, stream: true, options: modo.options, keep_alive: modo.keep_alive }),
    signal: ctl.signal,
  });
  if (!res.ok) {
    const m = await errorDe(res);
    if (/not found/i.test(m)) throw new Error(`El modelo «${cfg.modelo}» no está instalado. Bájalo con:  zenai bajar ${cfg.modelo}`);
    throw new Error(m);
  }
  let texto = '';
  try {
    await leerNDJSON(res, (o) => {
      if (o.error) throw new Error(o.error);
      const t = o.message && o.message.content;
      if (t) { texto += t; process.stdout.write(t); }
    });
  } catch (e) {
    if (e.name !== 'AbortError') throw e;
  }
  return texto;
}

// ---------- comandos ----------
async function cmdModelos(cfg) {
  const ms = await listarModelos();
  if (!ms.length) {
    const cat = await cargarCatalogo().catch(() => null);
    out('No hay modelos instalados. Prueba:  ' + menta('zenai bajar ' + ((cat && limpio(cat.modelo_inicial)) || 'llama3.2:3b')) + dim('   (catálogo: zenai modelos --catalogo)'));
    return;
  }
  out(neg('Modelos instalados') + dim(`  (en uso: ${cfg.modelo})`));
  for (const m of ms) {
    const marca = m.name === cfg.modelo ? menta('●') : ' ';
    out(` ${marca} ${m.name.padEnd(32)} ${dim(gb(m.size))}`);
  }
  const faltan = SUGERIDOS.filter((s) => !ms.some((m) => m.name === s || m.name === s + ':latest'));
  if (faltan.length) out('\n' + dim('Sugeridos: ' + faltan.join(', ')));
}

// ---------- catálogo de modelos (URL viva → ~/.zenai/modelos.json → ../catalog/modelos.json) ----------
const CAT_URL = 'https://raw.githubusercontent.com/luckicla/ZenAI/main/catalog/modelos.json';
const CAT_CACHE = path.join(CONFIG_DIR, 'modelos.json');
const CAT_COPIA = path.join(__dirname, '..', 'catalog', 'modelos.json');
const limpio = (s) => String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f-\u009f]/g, '');   // el catálogo viene de internet: sin secuencias de control
const normTxt = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
async function cargarCatalogo() {
  const valido = (j) => (j && Array.isArray(j.modelos) && j.modelos.length ? j : null);
  let j = null, origen = '';
  try {
    const r = await fetch(CAT_URL, { headers: { 'User-Agent': 'zenai-cli/' + VERSION_TXT }, signal: AbortSignal.timeout(4000) });
    if (r.ok) {
      j = valido(await r.json());
      if (j) { origen = 'en línea'; try { fs.mkdirSync(CONFIG_DIR, { recursive: true }); fs.writeFileSync(CAT_CACHE, JSON.stringify(j)); } catch (_) {} }
    }
  } catch (_) {}
  if (!j) {                                   // la más reciente entre la caché y la copia junto al script
    const leer = (f, o) => { try { const x = valido(JSON.parse(fs.readFileSync(f, 'utf8'))); return x ? [x, o] : null; } catch (_) { return null; } };
    const c = [leer(CAT_CACHE, 'copia guardada'), leer(CAT_COPIA, 'copia incluida')].filter(Boolean);
    c.sort((a, b) => String(b[0].actualizado || '').localeCompare(String(a[0].actualizado || '')));
    if (c[0]) { j = c[0][0]; origen = c[0][1]; }
  }
  if (!j) return null;
  j.modelos = j.modelos.filter((m) => m && typeof m.id === 'string' && Array.isArray(m.variantes) && m.variantes.length);
  j.origen = origen;
  return j;
}
// orden: «prioridad» (mayor primero) o, si falta, sin censura y luego portátil; con sinCensuraPrimero=false solo portátil
function ordenarCatalogo(lista, cfg, ram) {
  const primero = cfg.sinCensuraPrimero !== false, rec = (m) => (m.recomendado_portatil ? 1 : 0);
  const pri = (m) => (typeof m.prioridad === 'number' ? m.prioridad : (m.sin_censura ? 2 : 0) + rec(m));
  const R = { cabe: 0, justo: 1, nocabe: 2 };
  const fr = (m) => { const r = Math.min(...m.variantes.map((v) => v.ram_gb || Infinity)); return ram && isFinite(r) ? R[encaja(r, ram.total, ram.disp)] : 1; };
  return lista.slice().sort((a, b) => (primero ? pri(b) - pri(a) : rec(b) - rec(a)) || fr(a) - fr(b) || String(a.nombre).localeCompare(String(b.nombre)));
}
async function cmdCatalogo(cfg, flags, resto) {
  const cat = await cargarCatalogo();
  if (!cat) { err('No pude leer el catálogo (sin internet y sin copia local).'); process.exit(1); }
  const local = esLocal(), ram = local ? { total: os.totalmem(), disp: memAvailable() } : null;
  let instalados = [];
  try { instalados = (await listarModelos()).map((m) => m.name); } catch (_) {}
  const esInst = (tag) => instalados.some((n) => n === tag || n === tag + ':latest' || n.replace(/:latest$/, '') === tag);
  const tipo = flags.tipo ? normTxt(flags.tipo) : '', toks = normTxt(resto.join(' ')).split(/\s+/).filter(Boolean);
  const lista = ordenarCatalogo(cat.modelos.filter((m) => (!flags['sin-censura'] || m.sin_censura) && (!tipo || (m.tipos || []).some((t) => normTxt(t) === tipo)) &&
    toks.every((t) => normTxt([m.nombre, m.id, m.autor, m.desc, (m.tipos || []).join(' '), m.sin_censura ? 'sin censura' : '', m.variantes.map((v) => v.tag).join(' ')].join(' ')).includes(t))), cfg, ram);
  out(neg('Catálogo de modelos') + dim(`  (${limpio(cat.actualizado || 's/f')} · ${cat.origen}${ram ? ' · tu RAM: ' + (ram.total / GB).toFixed(0) + ' GB' : ' · equipo remoto: sin cabe/justo'})`));
  if (!lista.length) { out(dim('Ningún modelo coincide.')); return; }
  const col = { cabe: menta, justo: (s) => c('38;2;255;181;71', s), nocabe: rojo }, txt = { cabe: 'cabe', justo: 'justo', nocabe: 'no cabe' };
  for (const m of lista) {
    out('\n' + neg(limpio(m.nombre)) + (m.sin_censura ? ' ' + c('38;2;255;181;71', '⚠ sin censura') : '') + (m.recomendado_portatil ? dim(' · portátil') : '') + dim(' · ' + (m.tipos || []).map(limpio).join(', ')));
    if (m.desc) out('  ' + dim(limpio(m.desc)));
    if (m.sin_censura && m.nota_censura) out('  ' + c('38;2;255;181;71', limpio(m.nota_censura)));
    for (const v of m.variantes.slice().sort((a, b) => (a.ram_gb || a.disco_gb || 0) - (b.ram_gb || b.disco_gb || 0))) {
      const f = ram && v.ram_gb ? encaja(v.ram_gb, ram.total, ram.disp) : null;
      out(`  ${esInst(v.tag) ? menta('✓') : ' '} ${limpio(v.tag).padEnd(30)} ${limpio(v.params).padEnd(5)} ${(v.disco_gb ? v.disco_gb + ' GB' : '').padStart(7)} disco  ${(v.ram_gb ? '~' + v.ram_gb + ' GB' : '').padStart(8)} RAM  ${f ? col[f](txt[f]) : ''}`);
    }
  }
  out('\n' + dim('Bajar: zenai bajar <etiqueta>   ·   Filtros: --sin-censura  --tipo codigo|chat|vision|razonamiento|herramientas|embeddings  ·  texto libre para buscar'));
}

function cmdMemoria(cfg, val) {
  const NOM = { q8: 'Equilibrado (q8)', q4: 'Máximo contexto (q4)', f16: 'Máxima calidad (f16)' };
  if (!val) {
    out('Memoria: ' + menta(NOM[kvOk(cfg.memoria)]) + dim('   (zenai memoria q8|q4|f16)'));
    return;
  }
  const v = val.toLowerCase();
  if (!KV_B[v]) { err('Usa: zenai memoria q8|q4|f16'); process.exit(2); }
  cfg.memoria = v;
  guardarConfig(cfg);
  out(menta('✓ ') + 'Memoria: ' + NOM[v] + '. Se aplica al encender el motor: zenai apagar && zenai encender.');
}

async function cmdBajar(nombre) {
  if (!nombre) { err('Falta el modelo. Ej: zenai bajar qwen2.5:7b'); process.exit(2); }
  const res = await api('/api/pull', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: nombre, stream: true }) });
  if (!res.ok) throw new Error(await errorDe(res));
  let ultimo = '';
  await leerNDJSON(res, (o) => {
    if (o.error) throw new Error(o.error);
    let linea = o.status || '';
    if (o.total && o.completed) linea += ` ${Math.floor((o.completed / o.total) * 100)}% (${gb(o.completed)} / ${gb(o.total)})`;
    if (linea !== ultimo) {
      if (tty) process.stdout.write('\r\x1b[2K' + violeta(linea));
      else out(linea);
      ultimo = linea;
    }
  });
  if (tty) process.stdout.write('\n');
  out(menta('✓ ') + `Modelo ${nombre} listo.`);
}

async function cmdBorrar(nombre) {
  if (!nombre) { err('Falta el modelo. Ej: zenai borrar zen-tienda'); process.exit(2); }
  const res = await api('/api/delete', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: nombre }) });
  if (!res.ok) throw new Error((await errorDe(res)).replace(/model '.*' not found/i, `el modelo «${nombre}» no existe`));
  out(menta('✓ ') + `Modelo ${nombre} borrado.`);
}

function preguntar(rl, texto, def) {
  return new Promise((ok) => rl.question(texto + (def ? dim(` [${def}]`) : '') + ' ', (r) => ok(r.trim() || def || '')));
}

function leerJSONL(ruta) {
  let txt;
  try { txt = fs.readFileSync(ruta, 'utf8'); } catch (e) { throw new Error(`No se puede leer ${ruta}: ${e.message}`); }
  const msgs = [];
  txt.split(/\r?\n/).forEach((l, i) => {
    l = l.trim();
    if (!l) return;
    let o;
    try { o = JSON.parse(l); } catch (_) { throw new Error(`${ruta}, línea ${i + 1}: JSON no válido.`); }
    if (typeof o.user !== 'string' || typeof o.assistant !== 'string') throw new Error(`${ruta}, línea ${i + 1}: falta "user" o "assistant".`);
    msgs.push({ role: 'user', content: o.user }, { role: 'assistant', content: o.assistant });
  });
  if (!msgs.length) throw new Error(`${ruta} no tiene ejemplos.`);
  return msgs;
}

function nombreZen(n) {
  n = String(n).trim().toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  if (!n) return '';
  return n.startsWith('zen-') ? n : 'zen-' + n;
}

async function crearModelo({ nombre, base, sistema, temp, mensajes }) {
  const body = { model: nombre, from: base, stream: true };
  if (sistema) body.system = sistema;
  if (temp !== undefined && temp !== '') body.parameters = { temperature: Number(temp) };
  if (mensajes && mensajes.length) body.messages = mensajes;
  const res = await api('/api/create', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error((await errorDe(res)));
  await leerNDJSON(res, (o) => {
    if (o.error) throw new Error(o.error);
    if (o.status) info(o.status);
  });
  out(menta('✓ ') + `Modelo ${neg(nombre)} creado. Úsalo con:  zenai -m ${nombre}`);
}

async function cmdEntrenar(cfg, flags) {
  let { datos, base, nombre, sistema, temp } = flags;
  const interactivo = !datos && !nombre;
  if (interactivo) {
    out(violeta(neg('Crear modelo personalizado')) + dim('  (Ctrl+C para cancelar)'));
    out(dim('Esto no re-entrena el modelo: le da personalidad (system) y ejemplos de cómo responder.\n'));
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    try {
      nombre = await preguntar(rl, 'Nombre del modelo (se añade el prefijo zen-):', 'tienda');
      base = base || (await preguntar(rl, 'Modelo base:', cfg.modelo));
      sistema = await preguntar(rl, 'Instrucciones / personalidad (system):', cfg.sistema || '');
      temp = await preguntar(rl, 'Temperatura (0 = literal, 1 = creativo):', String(cfg.temp));
      datos = await preguntar(rl, 'Archivo JSONL con ejemplos (Enter = a mano):', '');
    } finally { rl.close(); }
  }
  nombre = nombreZen(nombre || '');
  if (!nombre) { err('Falta el nombre. Usa --nombre zen-tienda'); process.exit(2); }
  base = base || cfg.modelo;
  sistema = sistema !== undefined ? sistema : cfg.sistema;
  temp = temp !== undefined && temp !== '' ? temp : cfg.temp;
  if (Number.isNaN(Number(temp))) { err('La temperatura debe ser un número.'); process.exit(2); }

  let mensajes = [];
  if (datos) mensajes = leerJSONL(datos);
  else if (interactivo) {
    out(dim('\nEjemplos a mano. Pregunta vacía para terminar.'));
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    try {
      for (let n = 1; ; n++) {
        const u = await preguntar(rl, menta(`Ejemplo ${n} · usuario:`));
        if (!u) break;
        const a = await preguntar(rl, violeta(`Ejemplo ${n} · respuesta ideal:`));
        if (!a) break;
        mensajes.push({ role: 'user', content: u }, { role: 'assistant', content: a });
      }
    } finally { rl.close(); }
  }
  info(`Creando ${nombre} desde ${base} con ${mensajes.length / 2} ejemplos...`);
  await crearModelo({ nombre, base, sistema, temp, mensajes });
  const cfg2 = leerConfig();
  cfg2.modelo = nombre;
  guardarConfig(cfg2);
  info(`Modelo activo ahora: ${nombre}`);
}

function binarioOllama() {
  const home = os.homedir();
  const win = process.platform === 'win32';
  const cands = win ? [
    path.join(process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'Programs', 'Ollama', 'ollama.exe'),
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Ollama', 'ollama.exe'),
  ] : process.platform === 'linux' ? [
    '/usr/local/bin/ollama',
    '/usr/bin/ollama',
    path.join(home, '.local', 'bin', 'ollama'),
  ] : [
    '/Applications/Ollama.app/Contents/Resources/ollama',
    path.join(home, 'Applications/Ollama.app/Contents/Resources/ollama'),
    '/usr/local/bin/ollama',
    '/opt/homebrew/bin/ollama',
  ];
  for (const p of cands) { try { fs.accessSync(p, win ? fs.constants.F_OK : fs.constants.X_OK); return p; } catch (_) {} }
  const r = spawnSync(win ? 'where' : 'which', ['ollama'], { encoding: 'utf8', windowsHide: true });
  if (r.status === 0) return r.stdout.split(/\r?\n/)[0].trim() || null;
  return null;
}

function exigirOllama() {
  const b = binarioOllama();
  if (!b) {
    err('No encuentro Ollama. Instálalo con el instalador de ZenAI («Instalar ZenAI.command» en Mac, «Instalar ZenAI (Windows).bat» en Windows, «instalar-linux.sh» en Linux) o desde https://ollama.com/download');
    process.exit(1);
  }
  return b;
}

async function cmdLora(cfg, flags, ruta) {
  if (!ruta) { err('Falta el adaptador. Ej: zenai lora adaptador.gguf --base llama3.2:3b --nombre zen-lora'); process.exit(2); }
  const abs = path.resolve(ruta);
  if (!fs.existsSync(abs)) { err('No existe el archivo ' + abs); process.exit(1); }
  const base = flags.base || cfg.modelo;
  const nombre = nombreZen(flags.nombre || 'lora');
  const bin = exigirOllama();
  if (!(await motorActivo())) throw new MotorApagado(`El motor está apagado. Enciéndelo con:  ${menta('zenai encender')}`);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zenai-'));
  const mf = path.join(dir, 'Modelfile');
  fs.writeFileSync(mf, `FROM ${base}\nADAPTER ${abs}\n`);
  info(`Importando LoRA sobre ${base} como ${nombre}...`);
  const r = spawnSync(bin, ['create', nombre, '-f', mf], { stdio: 'inherit', env: Object.assign({}, process.env, { OLLAMA_HOST: HOST }) });
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {}
  if (r.status !== 0) {
    err('ollama create falló. El adaptador debe ser GGUF y haberse entrenado sobre el MISMO modelo base (' + base + ').');
    process.exit(1);
  }
  out(menta('✓ ') + `Modelo ${neg(nombre)} creado. Úsalo con:  zenai -m ${nombre}`);
}

function cmdAhorro(cfg, val) {
  if (!val) { out('Modo Ahorro: ' + (cfg.ahorro ? menta('ON') : 'OFF')); return; }
  const v = val.toLowerCase();
  if (!['on', 'off'].includes(v)) { err('Usa: zenai ahorro on|off'); process.exit(2); }
  cfg.ahorro = v === 'on';
  guardarConfig(cfg);
  out(menta('✓ ') + 'Modo Ahorro ' + (cfg.ahorro ? 'activado (2 hilos, contexto 2048, descarga el modelo a 1 min).' : 'desactivado (4 hilos, contexto 4096, descarga a 5 min).'));
}

async function cmdEncender() {
  if (!esLocal()) { err('«encender» solo funciona en este equipo. Quita --host.'); process.exit(2); }
  if (await motorActivo()) { out(menta('✓ ') + 'El motor ya está encendido.'); return; }
  const bin = exigirOllama();
  const kv = kvOk(leerConfig().memoria);
  const env = Object.assign({}, process.env, { OLLAMA_ORIGINS: '*', OLLAMA_KEEP_ALIVE: '2m', OLLAMA_NUM_PARALLEL: '1', OLLAMA_MAX_LOADED_MODELS: '1', OLLAMA_FLASH_ATTENTION: '1', OLLAMA_KV_CACHE_TYPE: KV_ENV[kv] });
  info('Encendiendo el motor...');
  const p = spawn(bin, ['serve'], { detached: true, stdio: 'ignore', env, windowsHide: true });
  p.on('error', (e) => err('No se pudo lanzar Ollama: ' + e.message));
  try { fs.mkdirSync(CONFIG_DIR, { recursive: true }); fs.writeFileSync(MOTOR_FILE, JSON.stringify({ kv, pid: p.pid, by: 'cli', ts: Date.now() })); } catch (_) {}
  p.unref();
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    if (await motorActivo()) { out(menta('✓ ') + 'Motor encendido.'); return; }
  }
  err('El motor no respondió en 30 s.');
  process.exit(1);
}

function cmdApagar() {
  if (!esLocal()) { err('«apagar» solo funciona en este equipo. Quita --host.'); process.exit(2); }
  const q = (cmd, args) => { try { spawnSync(cmd, args, { stdio: 'ignore', windowsHide: true }); } catch (_) {} };
  if (process.platform === 'win32') { q('taskkill', ['/IM', 'ollama app.exe', '/F']); q('taskkill', ['/IM', 'ollama.exe', '/F']); }
  else {
    if (process.platform === 'darwin') q('osascript', ['-e', 'quit app "Ollama"']);
    if (process.platform === 'linux') {      // con el servicio de systemd, pkill no basta: se reinicia solo
      const act = spawnSync('systemctl', ['is-active', '--quiet', 'ollama'], { stdio: 'ignore' });
      if (act.status === 0) {
        const r = spawnSync(process.getuid && process.getuid() === 0 ? 'systemctl' : 'sudo', process.getuid && process.getuid() === 0 ? ['stop', 'ollama'] : ['systemctl', 'stop', 'ollama'], { stdio: 'inherit' });
        if (r.status !== 0) err('No pude parar el servicio. Prueba:  sudo systemctl stop ollama');
      }
    }
    q('pkill', ['-f', 'ollama serve']);
    q('pkill', ['-f', 'ollama runner']);
  }
  out(menta('✓ ') + 'Motor apagado. Ya no gasta batería.');
}

// ---------- chat ----------
async function cmdPregunta(cfg, texto) {
  const ctl = new AbortController();
  process.on('SIGINT', () => ctl.abort());
  const t = await chatStream(cfg, [{ role: 'user', content: texto }], ctl);
  if (t && !t.endsWith('\n')) out();
}

async function cmdChat(cfg) {
  if (!(await motorActivo())) throw new MotorApagado(`El motor está apagado (${HOST}).\n  Enciéndelo con:  ${menta('zenai encender')}`);
  const ctx0 = await planCtx(cfg);
  out(`${violeta(neg('ZenAI'))} ${dim(VERSION_V)}  ${dim('modelo')} ${menta(cfg.modelo)}  ${dim('ahorro')} ${cfg.ahorro ? menta('ON') : 'OFF'}  ${dim('contexto')} ${menta(ctxK(ctx0.num_ctx))}`);
  out(dim('/modelo  /nuevo  /ahorro  /sistema  /salir   ·   Ctrl+C corta la respuesta'));
  out();
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: menta('› ') });
  let hist = [];
  const est = { resumen: '', desde: 0 };         // compactación: lo anterior a «desde» ya está resumido
  let ctl = null;
  let ocupado = false;
  let avisado = false;

  rl.on('SIGINT', () => {
    if (ctl) { ctl.abort(); return; }
    if (avisado) { rl.close(); return; }
    avisado = true;
    out(dim('\n(Ctrl+C otra vez o /salir para salir)'));
    rl.prompt();
  });
  rl.on('close', () => { out(dim('\nHasta luego.')); process.exit(0); });

  const cola = [];
  let procesando = false;
  async function procesar(linea) {
    linea = linea.trim();
    avisado = false;
    if (!linea) return;
    if (linea.startsWith('/')) {
      const [cmd, ...r] = linea.split(/\s+/);
      const arg = r.join(' ').trim();
      switch (cmd) {
        case '/salir': case '/exit': case '/q': rl.close(); return;
        case '/nuevo': hist = []; est.resumen = ''; est.desde = 0; out(dim('Conversación nueva.')); return;
        case '/ahorro': {
          if (arg === 'on' || arg === 'off') cfg.ahorro = arg === 'on'; else cfg.ahorro = !cfg.ahorro;
          guardarConfig(cfg); out('Modo Ahorro: ' + (cfg.ahorro ? menta('ON') : 'OFF')); return;
        }
        case '/sistema': {
          if (arg) { cfg.sistema = arg === '-' ? '' : arg; guardarConfig(cfg); out(dim(cfg.sistema ? 'Instrucciones guardadas.' : 'Instrucciones borradas.')); }
          else out(cfg.sistema ? dim('Sistema: ') + cfg.sistema : dim('Sin instrucciones. Usa /sistema <texto> (o /sistema - para borrar).'));
          return;
        }
        case '/modelo': {
          if (arg) { cfg.modelo = arg; guardarConfig(cfg); hist = []; est.resumen = ''; est.desde = 0; out(dim('Modelo: ') + menta(arg)); return; }
          try {
            const ms = await listarModelos();
            ms.forEach((m, i) => out(` ${dim(String(i + 1) + '.')} ${m.name}${m.name === cfg.modelo ? menta(' ●') : ''}`));
            const n = await new Promise((ok) => rl.question(dim('Número o nombre (Enter = no cambiar): '), ok));
            const sel = n.trim();
            if (!sel) return;
            const m = ms[Number(sel) - 1];
            cfg.modelo = m ? m.name : sel;
            guardarConfig(cfg); hist = []; est.resumen = ''; est.desde = 0; out(dim('Modelo: ') + menta(cfg.modelo));
          } catch (e) { err(e.message); }
          return;
        }
        default: out(dim('Comando desconocido. Prueba /modelo /nuevo /ahorro /sistema /salir')); return;
      }
    }
    hist.push({ role: 'user', content: linea });
    ctl = new AbortController();
    ocupado = true;
    try {
      const reciente = await compactar(cfg, est, hist, ctl);
      const t = await chatStream(cfg, reciente || hist.slice(est.desde), ctl, reciente ? '' : est.resumen);
      if (ctl.signal.aborted) out(dim('\n[cortado]')); else out();
      if (t) hist.push({ role: 'assistant', content: t }); else hist.pop();
    } catch (e) {
      hist.pop();
      out();
      if (ctl && ctl.signal.aborted) out(dim('[cortado]')); else err(e.message);
    } finally { ctl = null; ocupado = false; }
  }
  async function bombear() {
    if (procesando) return;
    procesando = true;
    while (cola.length) await procesar(cola.shift());
    procesando = false;
    rl.prompt();
  }
  rl.on('line', (l) => { cola.push(l); bombear(); });
  rl.prompt();
  void ocupado;
}

// ---------- ayuda ----------
function ayuda() {
  const h = (a, b) => `  ${menta(a.padEnd(46))}${b}`;
  out(`${violeta(neg('ZenAI'))} ${dim(VERSION_V)} — Tu IA. En tu Mac. Sin nube.\n`);
  out(neg('Uso'));
  [
    ['zenai', 'chat interactivo (streaming)'],
    ['zenai "pregunta"', 'respuesta rápida'],
    ['zenai -m qwen2.5:7b', 'elegir modelo'],
    ['zenai modelos', 'listar instalados'],
    ['zenai modelos --catalogo [--sin-censura] [--tipo T]', 'catálogo con «cabe / justo / no cabe» según tu RAM'],
    ['zenai bajar <modelo>', 'descargar'],
    ['zenai borrar <modelo>', 'borrar'],
    ['zenai entrenar', 'asistente para crear modelo personalizado (zen-…)'],
    ['zenai entrenar --datos x.jsonl --base M --nombre N', 'crear desde un JSONL {"user","assistant"}'],
    ['zenai lora adaptador.gguf --base M --nombre N', 'importar un LoRA entrenado fuera'],
    ['zenai ahorro on|off', 'modo ahorro (menos CPU y batería)'],
    ['zenai memoria q8|q4|f16', 'RAM del contexto: equilibrado, máximo contexto, máxima calidad'],
    ['zenai encender | apagar', 'motor (Ollama)'],
    ['zenai --host http://IP:11434', 'conectarse a otro equipo (o "host" en config.json)'],
  ].forEach(([a, b]) => out(h(a, b)));
  out('\n' + neg('Dentro del chat'));
  out('  /modelo  /nuevo  /ahorro  /sistema  /salir     Ctrl+C corta la respuesta sin salir');
  out('\n' + dim(`Config: ${CONFIG_FILE}`));
}

// ---------- main ----------
async function main() {
  const args = parseArgs(process.argv.slice(2));
  const f = args.flags;
  const [cmd, ...resto] = args._;
  if (f.version) { out('zenai ' + VERSION_TXT); return; }
  if (f.ayuda || cmd === 'ayuda' || cmd === 'help') { ayuda(); return; }

  const cfg = leerConfig();
  if (f.host) cfg.host = normalizarHost(f.host); // solo para esta ejecución
  HOST = normalizarHost(cfg.host || HOST_DEF);
  if (f.modelo) { cfg.modelo = f.modelo; }
  if (f.sistema) cfg.sistema = f.sistema;
  if (f.temp !== undefined) {
    if (Number.isNaN(Number(f.temp))) { err('--temp debe ser un número.'); process.exit(2); }
    cfg.temp = Number(f.temp);
  }

  switch (cmd) {
    case 'modelos': return f.catalogo ? cmdCatalogo(cfg, f, resto) : cmdModelos(cfg);
    case 'memoria': return cmdMemoria(cfg, resto[0]);
    case 'bajar': return cmdBajar(resto[0]);
    case 'borrar': return cmdBorrar(resto[0]);
    case 'entrenar': return cmdEntrenar(cfg, f);
    case 'lora': return cmdLora(cfg, f, resto[0]);
    case 'ahorro': return cmdAhorro(cfg, resto[0]);
    case 'encender': return cmdEncender();
    case 'apagar': return cmdApagar();
  }
  if (cmd) {
    if (!(await motorActivo())) throw new MotorApagado(`El motor está apagado (${HOST}).\n  Enciéndelo con:  ${menta('zenai encender')}`);
    return cmdPregunta(cfg, args._.join(' '));
  }
  if (!process.stdin.isTTY) {
    // zenai < archivo: usa la entrada como pregunta
    const txt = fs.readFileSync(0, 'utf8').trim();
    if (!txt) { ayuda(); return; }
    if (!(await motorActivo())) throw new MotorApagado(`El motor está apagado (${HOST}).\n  Enciéndelo con:  ${menta('zenai encender')}`);
    return cmdPregunta(cfg, txt);
  }
  return cmdChat(cfg);
}

main().catch((e) => {
  if (e instanceof MotorApagado) err(e.message);
  else err(e && e.message ? e.message : String(e));
  process.exit(1);
});
