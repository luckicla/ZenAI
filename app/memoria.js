'use strict';
// ZenAI: gestión de RAM, hilos y keep_alive. Lógica sin Electron (contrato v1.1 › Memoria + v1.2).
// El CLI (cli/zenai.js) lleva copia IDÉNTICA del bloque «sync:memoria» (lo comprueba app/test/backend.test.js): mismas reglas, mismos resultados.
const os = require('os'), fs = require('fs'), { execFile, execFileSync } = require('child_process');

// <<sync:memoria
const GB = 1024 ** 3;                              // «GB» de RAM = GiB (lo que muestra el sistema)
const KV_B = { f16: 2, q8: 1, q4: 0.5 };           // bytes por valor de la caché KV
const KV_ENV = { f16: 'f16', q8: 'q8_0', q4: 'q4_0' };
const kvOk = k => (k === 'q4' || k === 'f16' ? k : 'q8');

// parámetros del modelo a partir de /api/show (model_info)
function leerModelo(info) {
  info = info || {};
  const arch = info['general.architecture'];
  const get = suf => {
    const pre = arch && info[arch + '.' + suf];
    if (pre != null) return pre;
    const k = Object.keys(info).find(x => x.endsWith('.' + suf));
    return k ? info[k] : undefined;
  };
  const num = v => (Array.isArray(v) ? Math.max(...v.map(Number).filter(Number.isFinite), 0) : Number(v)) || 0;
  const capas = num(get('block_count')), heads = num(get('attention.head_count'));
  const kvHeads = num(get('attention.head_count_kv')) || heads, emb = num(get('embedding_length'));
  const kl = num(get('attention.key_length')), vl = num(get('attention.value_length'));
  const hd = emb && heads ? emb / heads : 0;
  return { capas, heads, kvHeads, emb, ctxMax: num(get('context_length')), kLen: kl || hd, vLen: vl || kl || hd, params: Number(info['general.parameter_count']) || 0 };
}
// bytes de KV por token = 2·capas·kv_heads·(emb/heads)·B   (con key/value_length propios si el modelo los trae)
function kvBytesToken(m, kv) {
  if (!m.capas || !m.kvHeads || !m.kLen) return 0;
  return m.capas * m.kvHeads * (m.kLen + m.vLen) * KV_B[kvOk(kv)];
}
// RAM utilizable para modelo + caché: total·0.8 (o la RAM libre real si es mayor) − margen del sistema (1.5 GB)
function ramUtil(ramTotal, memAvail) { return Math.max(ramTotal * 0.8, memAvail || 0) - 1.5 * GB; }

// Tope absoluto de num_ctx (pensado para CPU): Ahorro 8192; Normal 16384; 32768 solo con Memoria «Máximo contexto» (caché q4 activa)
const TOPE = { ahorro: 8192, normal: 16384, maximo: 32768 };
const topeCtx = ({ ahorro, maximo }) => (ahorro ? TOPE.ahorro : maximo ? TOPE.maximo : TOPE.normal);
// num_ctx = min(context_length, disponible/bytes_por_token, 25 % de la RAM en caché KV), múltiplo de 1024 hacia abajo, mínimo 2048,
// y el tope del modo. limite = qué lo recorta: 'modelo' | 'ram' | 'tope' | 'ahorro'
function numCtxInfo({ m, kv, ramTotal, memAvail, modeloBytes, ahorro, maximo }) {
  const bt = kvBytesToken(m, kv);
  if (!bt) return null;
  const disp = ramUtil(ramTotal, memAvail) - (modeloBytes || 0);
  const lm = m.ctxMax || 4096, lr = Math.min(disp / bt, ramTotal * 0.25 / bt);
  const n = Math.max(2048, Math.floor(Math.min(lm, lr) / 1024) * 1024), tope = topeCtx({ ahorro, maximo });
  if (n > tope) return { n: tope, limite: ahorro ? 'ahorro' : 'tope' };
  return { n, limite: lm <= lr ? 'modelo' : 'ram' };
}
function numCtx(a) { const r = numCtxInfo(a); return r ? r.n : null; }
// «Cabe / Justo / No cabe» de una variante del catálogo (ram_gb = RAM aprox. con contexto 4k en q4)
function encaja(ramGb, ramTotal, memAvail) {
  const u = ramUtil(ramTotal, memAvail) / GB;
  if (!(ramGb > 0)) return 'justo';
  return ramGb <= u * 0.75 ? 'cabe' : ramGb <= u ? 'justo' : 'nocabe';
}

// ---- RAM libre real ----
// macOS: os.freemem() solo cuenta páginas libres (no la caché de archivos) y se queda cortísimo. vm_stat da el tamaño de página
// (4096 en Intel, 16384 en Apple Silicon) y las páginas libres, inactivas, especulativas y purgables: todas recuperables al instante.
function parseVmStat(txt) {
  txt = String(txt || '');
  const ps = /page size of (\d+) bytes/.exec(txt);
  if (!ps) return null;
  const g = k => { const x = new RegExp('^Pages ' + k + ':\\s+(\\d+)', 'm').exec(txt); return x ? +x[1] : 0; };
  return { pageSize: +ps[1], free: g('free'), inactive: g('inactive'), speculative: g('speculative'), purgeable: g('purgeable') };
}
// sys = {platform, total, free (os.freemem), meminfo (texto de /proc/meminfo), vmstat (texto de vm_stat)} → bytes disponibles
function memDisponibleDe(sys) {
  const total = sys.total || 0, libre = sys.free || 0;
  if (sys.platform === 'linux') {
    const x = /MemAvailable:\s+(\d+)\s*kB/.exec(sys.meminfo || '');
    return x ? +x[1] * 1024 : libre;
  }
  if (sys.platform === 'darwin') {
    const v = parseVmStat(sys.vmstat);
    if (!v) return libre;
    const rec = (v.free + v.inactive + v.speculative + v.purgeable) * v.pageSize;
    return Math.max(libre, Math.min(rec, total * 0.9));   // nunca más del 90 % del total (por si purgable e inactiva se solapan)
  }
  return libre;                                    // Windows: os.freemem() ya es la memoria física disponible
}
let _memT = 0, _memV = 0;
function memDisponible() {                         // lectura real, con caché de 5 s (vm_stat tarda unos ms)
  if (Date.now() - _memT < 5000 && _memV) return _memV;
  const sys = { platform: process.platform, total: os.totalmem(), free: os.freemem() };
  try {
    if (sys.platform === 'linux') sys.meminfo = fs.readFileSync('/proc/meminfo', 'utf8');
    else if (sys.platform === 'darwin') sys.vmstat = execFileSync('/usr/bin/vm_stat', { timeout: 2000, encoding: 'utf8' });
  } catch {}
  _memV = memDisponibleDe(sys); _memT = Date.now();
  return _memV;
}

// ---- hilos y keep_alive ----
// núcleos FÍSICOS: macOS sysctl; Linux /proc/cpuinfo (pares physical id + core id); Windows PowerShell (lento: solo si se pide)
function parseNucleosLinux(txt) {
  const set = new Set(); let pid = '';
  for (const l of String(txt || '').split('\n')) {
    const a = /^physical id\s*:\s*(\S+)/.exec(l), b = /^core id\s*:\s*(\S+)/.exec(l);
    if (a) pid = a[1]; else if (b) set.add(pid + ':' + b[1]);
  }
  return set.size;
}
// sin dato fiable: x64 con núcleos lógicos pares ≥ 4 casi siempre tiene hyperthreading
const nucleosHeuristica = (logicos, arch) => (arch === 'x64' && logicos >= 4 && logicos % 2 === 0 ? logicos / 2 : Math.max(1, logicos));
function nucleosDetectar(lento) {
  const logicos = (os.cpus() || []).length || 1;
  try {
    if (process.platform === 'darwin') { const n = parseInt(execFileSync('/usr/sbin/sysctl', ['-n', 'hw.physicalcpu'], { timeout: 1500, encoding: 'utf8' }), 10); if (n > 0) return n; }
    else if (process.platform === 'linux') { const n = parseNucleosLinux(fs.readFileSync('/proc/cpuinfo', 'utf8')); if (n > 0) return n; }
    else if (process.platform === 'win32' && lento) {
      const n = parseInt(execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '(Get-CimInstance Win32_Processor | Measure-Object -Property NumberOfCores -Sum).Sum'], { timeout: 8000, encoding: 'utf8', windowsHide: true }), 10);
      if (n > 0) return n;
    }
  } catch {}
  return nucleosHeuristica(logicos, process.arch);
}
let _fis = 0;
function nucleosFisicos() { return _fis || (_fis = nucleosDetectar(false)); }
// Ahorro: la mitad de los físicos (mínimo 2), lotes de 256 y modelo en RAM 5 min · Normal: todos los físicos menos 1, lotes de 512 y 10 min (no recargar el modelo a cada mensaje).
// num_thread y num_batch (como num_ctx) son opciones del «runner»: si cambian entre dos peticiones, Ollama RECARGA el modelo. Por eso todo sale de aquí.
function modoMotor({ ahorro, fisicos }) {
  const f = Math.max(1, Math.floor(fisicos || nucleosFisicos()));
  return ahorro ? { num_thread: Math.max(2, Math.floor(f / 2)), num_batch: 256, keep_alive: '5m' } : { num_thread: Math.max(1, f - 1), num_batch: 512, keep_alive: '10m' };
}
// sync:memoria>>

// Windows: la detección de núcleos con PowerShell es lenta; en la app se hace sin bloquear (el resto de sistemas, al instante)
function detectarNucleos() {
  return new Promise(ok => {
    if (process.platform !== 'win32') { _fis = nucleosDetectar(false); return ok(_fis); }
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '(Get-CimInstance Win32_Processor | Measure-Object -Property NumberOfCores -Sum).Sum'],
      { timeout: 8000, windowsHide: true }, (e, so) => {
        const n = parseInt(String(so || ''), 10);
        _fis = !e && n > 0 ? n : nucleosHeuristica((os.cpus() || []).length || 1, process.arch);
        ok(_fis);
      });
  });
}
// Aplica el modo (Ahorro/Normal) a una petición /api/chat: hilos, keep_alive y tope de num_ctx (la interfaz no puede saltárselos).
// keep_alive 0 / negativo (descargar o dejar fijo) se respeta tal cual.
function ajustarChat(body, o) {
  const b = { ...(body || {}) }, modo = modoMotor(o), op = { ...(b.options || {}) };
  op.num_thread = modo.num_thread; op.num_batch = modo.num_batch;
  if (op.num_ctx != null) op.num_ctx = Math.max(512, Math.min(Math.floor(+op.num_ctx) || topeCtx(o), topeCtx(o)));
  b.options = op;
  const ka = b.keep_alive;
  if (!((typeof ka === 'number' && ka <= 0) || (typeof ka === 'string' && /^(0[smh]?|-.*)$/.test(ka.trim())))) b.keep_alive = modo.keep_alive;
  return b;
}
// Cuerpo de la precarga (/api/generate con prompt vacío): pasa por el MISMO ajustarChat que el chat, así num_ctx, num_thread, num_batch y keep_alive son idénticos.
function cuerpoPrecarga(model, numCtx, o) { return ajustarChat({ model, prompt: '', stream: false, options: { num_ctx: numCtx } }, o); }
module.exports = { GB, KV_B, KV_ENV, TOPE, kvOk, leerModelo, kvBytesToken, ramUtil, topeCtx, numCtx, numCtxInfo, encaja, parseVmStat, memDisponibleDe, memDisponible,
  parseNucleosLinux, nucleosHeuristica, nucleosFisicos, detectarNucleos, modoMotor, ajustarChat, cuerpoPrecarga };
