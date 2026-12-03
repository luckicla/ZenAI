'use strict';
const { app, BrowserWindow, ipcMain, dialog, shell, nativeTheme, clipboard, nativeImage, Menu, net, desktopCapturer, screen, systemPreferences, Notification } = require('electron');
const path = require('path'), fs = require('fs'), os = require('os'), crypto = require('crypto');
const { spawn, execFile } = require('child_process');
const { Readable } = require('stream');

const VERSION = require('./package.json').version;
const REPO = 'luckicla/ZenAI';
const UA = 'ZenAI/' + VERSION;
app.setName('ZenAI');                            // nombre visible en menú, Dock y barra de tareas (antes de userData y del lock)
const IS_MAC = process.platform === 'darwin', IS_WIN = process.platform === 'win32';
// material translúcido de la ventana: macOS vibrancy; Windows acrylic (backgroundMaterial, Windows 11 22H2+, build >= 22621); Linux nunca
const WIN_BUILD = IS_WIN ? (parseInt(os.release().split('.')[2], 10) || 0) : 0;
const MATERIAL = IS_MAC ? true : IS_WIN ? WIN_BUILD >= 22621 : false;
const DEF_HOST = 'http://127.0.0.1:11434';
// buscador/searxUrl/braveKey (Internet): solo en ~/.zenai/config.json, nunca en el repo
const DEFAULTS = { modelo: 'llama3.2:3b', ahorro: true, sistema: '', temp: 0.7, host: DEF_HOST, memoria: 'q8', sinCensuraPrimero: true, buscador: 'ddg', searxUrl: '', braveKey: '' };
const MEM = require('./memoria.js');             // reglas de RAM del contrato v1.1 (lógica pura)
const ERR = require('./errores.js');             // errores de Ollama → español
const WEB = require('./web.js');                 // buscar y leer páginas (v1.2)
const SK = require('./skills.js'), PL = require('./plugins.js');   // skills y plugins (v1.2)
const CAT_URL = 'https://raw.githubusercontent.com/luckicla/ZenAI/main/catalog/modelos.json';
const LOGOS = ['loto', 'loto-pixel', 'enso', 'cairn', 'z-red', 'recorte'];
const API_OK = new Set(['/api/tags', '/api/chat', '/api/pull', '/api/delete', '/api/create', '/api/version', '/api/ps', '/api/show']);
const LINK_OK = new Set(['github.com', 'ollama.com', 'colab.research.google.com']);

let win = null, ollamaProc = null, startedByUs = false;
let engine = { state: 'starting', msg: '' };   // starting | ready | missing | error | remote
const streams = new Map();                     // id -> AbortController

// ---------- configuración compartida (~/.zenai/config.json) y de la app ----------
const ZDIR = path.join(os.homedir(), '.zenai');
const CFGF = path.join(ZDIR, 'config.json');
const UIF = path.join(ZDIR, 'app.json');       // preferencias visuales: solo de la app
const MOTORF = path.join(ZDIR, 'motor.json');  // con qué caché KV arrancó ZenAI (app o CLI) el motor local
function readJson(f, def) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return def; } }
function writeSafe(f, data) {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const tmp = f + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(data, null, 2)); fs.renameSync(tmp, f);
}
const getCfg = () => ({ ...DEFAULTS, ...readJson(CFGF, {}) });
function cfgLimpio(k, v) {                       // Internet: valores seguros (el resto de ajustes los valida la interfaz como siempre)
  if (k === 'buscador') return ['ddg', 'searxng', 'brave'].includes(v) ? v : 'ddg';
  if (k === 'searxUrl') { v = String(v || '').trim().slice(0, 300); if (!v) return ''; try { const u = new URL(v); return u.protocol === 'http:' || u.protocol === 'https:' ? u.href.replace(/\/+$/, '') : ''; } catch { return ''; } }
  if (k === 'braveKey') return String(v || '').trim().replace(/[^\w\-.]/g, '').slice(0, 200);
  return v;
}
function setCfg(patch) {
  const cur = readJson(CFGF, {});                // se conserva lo que haya escrito la CLI
  for (const k of Object.keys(DEFAULTS)) if (k in patch) cur[k] = cfgLimpio(k, patch[k]);
  writeSafe(CFGF, cur);
  return getCfg();
}
const CHATS = () => path.join(app.getPath('userData'), 'chats.json');

// ---------- Ollama ----------
function hostOf() {
  try { const u = new URL(getCfg().host || DEF_HOST); if (u.protocol === 'http:' || u.protocol === 'https:') return u.origin; } catch {}
  return DEF_HOST;
}
const isLocalHost = () => ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(new URL(hostOf()).hostname);
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function ollamaUp(ms = 1500) {
  try { const r = await fetch(hostOf() + '/api/version', { signal: AbortSignal.timeout(ms) }); return r.ok; } catch { return false; }
}
function findOllama() {
  const home = os.homedir();
  const c = IS_MAC
    ? ['/Applications/Ollama.app/Contents/Resources/ollama', path.join(home, 'Applications/Ollama.app/Contents/Resources/ollama'), '/usr/local/bin/ollama', '/opt/homebrew/bin/ollama']
    : IS_WIN
      ? [path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Ollama', 'ollama.exe'), path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Ollama', 'ollama.exe')]
      : ['/usr/local/bin/ollama', '/usr/bin/ollama', path.join(home, '.local', 'bin', 'ollama')];
  for (const f of c) { try { if (f && fs.statSync(f).isFile()) return f; } catch {} }
  return null;
}
function whichOllama() {
  return new Promise(res => execFile(IS_WIN ? 'where' : 'which', ['ollama'], { timeout: 3000 }, (e, out) => res(e ? null : String(out).split(/\r?\n/)[0].trim() || null)));
}
function setEngine(state, msg = '') {
  engine = { state, msg };
  if (win && !win.isDestroyed()) win.webContents.send('engine', engine);
}
async function ensureEngine() {
  if (!isLocalHost()) { return setEngine((await ollamaUp(4000)) ? 'remote' : 'error', 'No responde ' + hostOf()); }
  if (await ollamaUp()) return setEngine('ready');
  const bin = findOllama() || await whichOllama();
  if (!bin) return setEngine('missing');
  setEngine('starting');
  if (await launchOllama(bin)) return setEngine('ready');
  // Windows: la app de bandeja de Ollama puede tener el puerto ocupado sin responder; solo entonces se cierra
  if (IS_WIN && (await killOllamaWin())) {
    if (await launchOllama(bin)) return setEngine('ready');
  }
  if (engine.state !== 'error') setEngine('error', 'Ollama no arrancó a tiempo.');
}
async function launchOllama(bin) {
  const save = getCfg().ahorro, kv = MEM.kvOk(getCfg().memoria);
  let spawnErr = null;
  const pr = ollamaProc = spawn(bin, ['serve'], {
    stdio: 'ignore', windowsHide: true,
    env: { ...process.env, OLLAMA_ORIGINS: '*', OLLAMA_KEEP_ALIVE: save ? '5m' : '10m', OLLAMA_NUM_PARALLEL: '1', OLLAMA_MAX_LOADED_MODELS: '1',
      OLLAMA_FLASH_ATTENTION: '1', OLLAMA_KV_CACHE_TYPE: MEM.KV_ENV[kv] },
  });
  startedByUs = true;
  try { writeSafe(MOTORF, { kv, pid: pr.pid, by: 'app', ts: Date.now() }); } catch {}   // para que la CLI sepa con qué memoria corre
  pr.on('exit', () => { if (ollamaProc === pr) ollamaProc = null; });
  ollamaProc.on('error', e => { spawnErr = e; ollamaProc = null; startedByUs = false; setEngine('error', e.message); });
  for (let i = 0; i < 40; i++) {                 // hasta ~20 s, sondeo suave
    await sleep(500);
    if (await ollamaUp(800)) return true;
    if (!ollamaProc) return false;               // salió (p. ej. puerto ocupado) o no se pudo lanzar
  }
  return false;
}
// Windows: cierra la app de bandeja y los procesos de Ollama que bloquean el puerto
function killOllamaWin() {
  const k = im => new Promise(r => execFile('taskkill', ['/IM', im, '/F'], { windowsHide: true, timeout: 5000 }, e => r(!e)));
  return Promise.all([k('ollama app.exe'), k('ollama.exe')]).then(async r => { await sleep(1000); return r.some(Boolean); });
}
function stopEngine() {
  if (startedByUs && ollamaProc) { try { ollamaProc.kill(); } catch {} }
  ollamaProc = null;
}
// ajuste «Memoria» cambiado: si el motor lo arrancó ZenAI se reinicia con las variables nuevas
async function restartEngine() {
  const p = ollamaProc; if (!p) return false;
  setEngine('starting', 'Aplicando memoria…');
  const gone = new Promise(r => { p.once('exit', r); setTimeout(r, 5000); });
  try { p.kill(); } catch {}
  await gone;
  for (let i = 0; i < 20 && await ollamaUp(500); i++) await sleep(250);   // espera a que suelte el puerto
  await ensureEngine();
  return true;
}

// Vigilancia del motor: cada 30 s, y solo con la ventana visible, se comprueba que Ollama responde (2 intentos); si cae → estado 'error'
let pingBusy = false;
async function pingMotor() {
  if (pingBusy || !win || win.isDestroyed() || !win.isVisible() || win.isMinimized()) return;
  if (!['ready', 'remote', 'error'].includes(engine.state)) return;   // arrancando o sin instalar: ya tienen su propio flujo
  pingBusy = true;
  try {
    let ok = await ollamaUp(3000);
    if (!ok) { await sleep(1500); ok = await ollamaUp(3000); }
    if (ok && engine.state === 'error') setEngine(isLocalHost() ? 'ready' : 'remote');
    else if (!ok && engine.state !== 'error') setEngine('error', isLocalHost() ? 'El motor ha dejado de responder.' : 'No responde ' + hostOf());
  } catch {} finally { pingBusy = false; }
}

// Linux: script oficial de Ollama con permisos de administrador (pkexec); si no se puede, guía manual
const OLLAMA_SH = 'curl -fsSL https://ollama.com/install.sh | sh';
async function installOllamaLinux(send) {
  const manual = why => {
    shell.openExternal('https://ollama.com/download/linux');
    const msg = why + ' Se abrió ollama.com/download/linux: ejecuta en una terminal «' + OLLAMA_SH + '» y pulsa «reintentar».';
    send({ phase: 'error', msg: why });
    return { manual: true, msg };
  };
  if (!(await new Promise(r => execFile('which', ['pkexec'], e => r(!e))))) return manual('No encuentro pkexec.');
  send({ phase: 'unzip' });
  const code = await new Promise(r => {          // pide la contraseña con el diálogo del sistema
    const p = spawn('pkexec', ['/bin/sh', '-c', OLLAMA_SH], { stdio: 'ignore' });
    const t = setTimeout(() => { try { p.kill(); } catch {} }, 30 * 60 * 1000);
    p.on('error', () => { clearTimeout(t); r(-1); });
    p.on('exit', c => { clearTimeout(t); r(c); });
  });
  if (code !== 0 || !findOllama()) return manual(code === 126 || code === 127 ? 'No se concedieron permisos.' : 'La instalación automática falló.');
  send({ phase: 'done', dest: path.dirname(findOllama()) });
  await ensureEngine();
  return { ok: true, dest: path.dirname(findOllama()) };
}
// instalar Ollama: en macOS descarga el dmg oficial (o el zip de respaldo); en Windows, OllamaSetup.exe en silencio
function ilog(...a) { try { const f = path.join(os.homedir(), '.zenai', 'zenai.log'); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.appendFileSync(f, new Date().toISOString() + ' [instalar] ' + a.join(' ') + '\n'); } catch {} }
async function bajar(url, file, send) {
  // descarga con progreso; corta si no conecta en 30 s o si se queda 45 s sin recibir datos
  const ac = new AbortController();
  let vigia = setTimeout(() => ac.abort(new Error('No conecta con el servidor')), 30000);
  const r = await fetch(url, { headers: { 'User-Agent': UA }, redirect: 'follow', signal: ac.signal });
  if (!r.ok) { clearTimeout(vigia); throw new Error('Descarga fallida (' + r.status + ')'); }
  const total = +r.headers.get('content-length') || 0;
  let got = 0, last = 0;
  const out = fs.createWriteStream(file);
  const rearmar = () => { clearTimeout(vigia); vigia = setTimeout(() => ac.abort(new Error('La descarga se quedó parada')), 45000); };
  rearmar();
  try {
    for await (const chunk of Readable.fromWeb(r.body)) {
      if (!out.write(chunk)) await new Promise(ok => out.once('drain', ok));
      got += chunk.length; rearmar();
      if (Date.now() - last > 250) { last = Date.now(); send({ phase: 'download', got, total }); }
    }
  } finally { clearTimeout(vigia); }
  await new Promise(ok => out.end(ok));
  send({ phase: 'download', got, total: total || got });
  if (got < 5e6) throw new Error('El archivo descargado está incompleto');
  ilog('descargado', url, got, 'bytes');
}
const run = (cmd, args, opt = {}) => new Promise((ok, ko) => execFile(cmd, args, { timeout: 600000, ...opt }, (e, so, se) => e ? ko(new Error(cmd + ': ' + (String(se || '').trim() || e.message))) : ok(String(so))));
async function installOllama(sender) {
  const send = d => { try { if (sender && !sender.isDestroyed()) sender.send('install', d); } catch {} };
  if (!IS_MAC && !IS_WIN) return installOllamaLinux(send);
  send({ phase: 'start' });
  ilog('inicio', process.platform, process.arch);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zenai-'));
  try {
    let dest;
    if (IS_WIN) {
      const file = path.join(tmpDir, 'OllamaSetup.exe');
      await bajar('https://ollama.com/download/OllamaSetup.exe', file, send);
      send({ phase: 'unzip' });
      await run(file, ['/VERYSILENT', '/NORESTART'], { windowsHide: true });
      if (!findOllama()) await sleep(3000);
      dest = path.dirname(findOllama() || '') || 'Windows';
    } else {
      dest = '/Applications';
      try { fs.accessSync(dest, fs.constants.W_OK); } catch { dest = path.join(os.homedir(), 'Applications'); fs.mkdirSync(dest, { recursive: true }); }
      const fuentes = [['https://ollama.com/download/Ollama.dmg', 'dmg'], ['https://ollama.com/download/Ollama-darwin.zip', 'zip']];
      let hecho = false, ultimo = null;
      for (const [url, tipo] of fuentes) {
        const file = path.join(tmpDir, 'Ollama.' + tipo);
        try {
          await bajar(url, file, send);
          send({ phase: 'unzip' });
          if (tipo === 'dmg') {
            const mnt = path.join(tmpDir, 'mnt'); fs.mkdirSync(mnt);
            await run('hdiutil', ['attach', '-nobrowse', '-noautoopen', '-quiet', '-mountpoint', mnt, file]);
            try {
              const app = fs.readdirSync(mnt).find(n => /^Ollama.*\.app$/i.test(n));
              if (!app) throw new Error('No encuentro Ollama.app dentro del dmg');
              fs.rmSync(path.join(dest, 'Ollama.app'), { recursive: true, force: true });
              await run('ditto', [path.join(mnt, app), path.join(dest, 'Ollama.app')]);
            } finally { await run('hdiutil', ['detach', '-quiet', '-force', mnt]).catch(() => {}); }
          } else {
            fs.rmSync(path.join(dest, 'Ollama.app'), { recursive: true, force: true });
            await run('ditto', ['-x', '-k', file, dest]);
          }
          await run('xattr', ['-dr', 'com.apple.quarantine', path.join(dest, 'Ollama.app')]).catch(() => {});
          hecho = true; break;
        } catch (e) { ultimo = e; ilog('falló', url, e.message); send({ phase: 'retry', msg: e.message }); }
      }
      if (!hecho) throw ultimo || new Error('No se pudo instalar');
    }
    ilog('instalado en', dest, 'binario:', findOllama());
    if (!findOllama()) throw new Error('Se instaló, pero no encuentro el programa ollama dentro de ' + dest);
    send({ phase: 'done', dest });
    await ensureEngine();
    return { ok: true, dest };
  } catch (e) {
    ilog('error', e.message);
    send({ phase: 'error', msg: e.message });
    if (IS_MAC) shell.openExternal('https://ollama.com/download/mac');
    return { manual: true, msg: 'No se pudo instalar solo (' + e.message + '). Te abrí ollama.com/download: instálalo y pulsa «Ya lo tengo, reintentar».' };
  } finally { fs.rm(tmpDir, { recursive: true, force: true }, () => {}); }
}

// ---------- peticiones a Ollama (la interfaz no habla con la red) ----------
async function oll(p, body, method) {
  if (!API_OK.has(p)) throw new Error('Ruta no permitida');
  const r = await fetch(hostOf() + p, {
    method: method || (body ? 'POST' : 'GET'), headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(30000),
  });
  const t = await r.text();
  let j = null; try { j = JSON.parse(t); } catch {}
  if (!r.ok) throw new Error((j && j.error) || t || ('HTTP ' + r.status));
  return j || {};
}
// NDJSON en streaming: se agrupan los trozos cada 60 ms para no saturar el IPC.
// Los errores (HTTP, de red, o {"error"} a mitad del stream) se traducen al español y salen como {error, code} en el evento 'stream'.
async function runStream(sender, id, p, body, pre) {
  const ac = new AbortController(); streams.set(id, ac);
  const accion = p === '/api/pull' ? 'pull' : p === '/api/create' ? 'create' : 'chat';
  let batch = [], timer = null;
  const flush = (extra = {}) => {
    if (timer) { clearTimeout(timer); timer = null; }
    if (sender.isDestroyed()) return;
    if (batch.length || Object.keys(extra).length) sender.send('stream', { id, items: batch, ...extra });
    batch = [];
  };
  try {
    if (pre) await pre(ac.signal);
    const r = await fetch(hostOf() + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: ac.signal });
    if (!r.ok) { let m = ''; try { m = (await r.json()).error; } catch {} throw Object.assign(new Error(m || 'HTTP ' + r.status), { status: r.status }); }
    const dec = new TextDecoder(); let buf = '';
    for await (const chunk of Readable.fromWeb(r.body)) {
      buf += dec.decode(chunk, { stream: true });
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (!line) continue;
        let o; try { o = JSON.parse(line); } catch { continue; }
        if (o && o.error) throw new Error(String(o.error));       // Ollama avisa de un fallo a mitad de respuesta con {"error": "..."}
        batch.push(o);
      }
      if (!timer) timer = setTimeout(() => flush(), 60);
    }
    flush({ done: true });
  } catch (e) {
    if (ac.signal.aborted) flush({ done: true, aborted: true });
    else {
      const t = ERR.traducir(e, { accion, status: e && e.status, modelo: body && body.model });
      if (t.code === 'motor') setEngine('error', t.error);
      flush({ done: true, error: t.error, code: t.code });
    }
  } finally { streams.delete(id); }
}
// ---------- descargas de modelos (/api/pull) en segundo plano ----------
// El estado vive aquí, no en la interfaz: seguir bajando al salir de «Modelos», reintentar si se corta la red y avisar al terminar.
const pulls = new Map();                         // tag -> { tag, state: 'run'|'retry', pct, completed, total, bps, fase, tries, info, ac, timer, layers }
const PULL_RETRY = [2, 4, 8, 15, 15, 15, 15, 15, 15, 15];   // segundos entre reintentos; si llegan datos nuevos se reinicia la cuenta
const NET_ERR = /EOF|timeout|timed out|connection|reset|network|dial|no such host|max retries|refused|unreachable|terminated|fetch failed/i;
const FASES = { pulling: 'Bajando', verifying: 'Verificando', writing: 'Terminando', removing: 'Terminando', success: 'Listo' };
let pullEmit = 0, pullTimer = null;
const pullSnap = () => [...pulls.values()].map(({ tag, state, pct, completed, total, bps, fase, info }) => ({ tag, state, pct, completed, total, bps, fase, info }));
function pullPush(now) {                         // a la interfaz y a la barra de progreso del Dock / barra de tareas, como mucho cada 250 ms
  if (!now && pullTimer) return;
  const go = () => {
    pullTimer = null; pullEmit = Date.now();
    if (win && !win.isDestroyed()) {
      win.webContents.send('pulls', pullSnap());
      const l = [...pulls.values()], tot = l.reduce((n, p) => n + p.total, 0), done = l.reduce((n, p) => n + p.completed, 0);
      try {
        if (!l.length) win.setProgressBar(-1);
        else win.setProgressBar(tot > 0 ? Math.min(1, done / tot) : 0.02, IS_WIN ? { mode: l.every(p => p.state === 'retry') ? 'paused' : 'normal' } : undefined);
      } catch {}
    }
  };
  if (now) { if (pullTimer) clearTimeout(pullTimer); go(); } else pullTimer = setTimeout(go, Math.max(0, 250 - (Date.now() - pullEmit)));
}
function notify(title, body, onClick) {
  try {
    if (!Notification.isSupported()) return;
    const n = new Notification({ title, body, silent: false });
    if (onClick) n.on('click', onClick);
    n.show();
  } catch {}
}
function showWin() { if (!win) return false; if (win.isMinimized()) win.restore(); win.show(); win.focus(); return true; }
function pullEnd(p, extra) {
  pulls.delete(p.tag); clearTimeout(p.timer);
  if (win && !win.isDestroyed()) win.webContents.send('pull:end', { tag: p.tag, ...extra });
  pullPush(true);
}
async function pullRun(p) {
  p.ac = new AbortController();
  try {
    const r = await fetch(hostOf() + '/api/pull', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: p.tag, stream: true }), signal: p.ac.signal });
    if (!r.ok) { let m = ''; try { m = (await r.json()).error; } catch {} throw Object.assign(new Error(m || 'HTTP ' + r.status), { fatal: r.status < 500 }); }
    const dec = new TextDecoder(); let buf = '', ok = false;
    for await (const chunk of Readable.fromWeb(r.body)) {
      buf += dec.decode(chunk, { stream: true });
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (!line) continue;
        let it; try { it = JSON.parse(line); } catch { continue; }
        if (it.error) throw Object.assign(new Error(it.error), { fatal: !NET_ERR.test(it.error) });
        const st = String(it.status || '');
        p.fase = FASES[st.split(' ')[0]] || p.fase;
        if (st === 'success') ok = true;
        if (it.digest && it.total) {             // varias capas: se suma el progreso de todas, así el porcentaje no salta de capa en capa
          p.layers[it.digest] = { total: it.total, completed: it.completed || 0 };
          let t = 0, c = 0; for (const l of Object.values(p.layers)) { t += l.total; c += l.completed; }
          const now = Date.now();
          if (c > p.completed) { p.tries = 0; if (p.t0) { const inst = (c - p.completed) / Math.max(0.05, (now - p.t0) / 1000); p.bps = p.bps ? p.bps * 0.8 + inst * 0.2 : inst; } p.t0 = now; }
          p.state = 'run'; p.info = ''; p.total = t; p.completed = Math.max(p.completed, c); p.pct = Math.max(p.pct, t ? +(p.completed / t * 100).toFixed(1) : 0);
        } else if (st && p.state === 'retry') { p.state = 'run'; p.info = ''; }
        pullPush();
      }
    }
    if (!ok) throw new Error('La descarga se cortó');   // el stream terminó sin «success»: se reintenta (Ollama reanuda)
    pullEnd(p, { ok: true });
    notify('ZenAI', p.tag + ' descargado y listo', () => { if (showWin()) win.webContents.send('select-model', { tag: p.tag }); });
  } catch (e) {
    if (p.ac.signal.aborted) return pullEnd(p, { aborted: true });
    if (e.fatal || p.tries >= PULL_RETRY.length) {
      const t = ERR.traducir(e, { accion: 'pull', modelo: p.tag, status: e.status });
      if (t.code === 'motor') setEngine('error', t.error);
      return pullEnd(p, { error: t.error, code: t.code });
    }
    const wait = PULL_RETRY[p.tries++];
    p.state = 'retry'; p.bps = 0; p.t0 = 0; p.info = 'Sin conexión, reintentando en ' + wait + ' s…'; pullPush(true);
    p.timer = setTimeout(() => { p.info = ''; pullRun(p); }, wait * 1000);
  }
}
function pullStart(tag) {
  tag = String(tag || '').trim();
  if (!tag || tag.length > 200 || !/^[\w.\-:\/@]+$/.test(tag)) throw new Error('Nombre de modelo no válido');
  if (pulls.has(tag)) return true;
  const p = { tag, state: 'run', pct: 0, completed: 0, total: 0, bps: 0, fase: 'Preparando', tries: 0, info: '', layers: {}, t0: 0 };
  pulls.set(tag, p); pullPush(true); pullRun(p);
  return true;
}
function pullCancel(tag) { const p = pulls.get(tag); if (p) { clearTimeout(p.timer); if (p.ac && !p.ac.signal.aborted) p.ac.abort(); if (p.state === 'retry') pullEnd(p, { aborted: true }); } return true; }

async function importLora(sender, id, o) {   // sube el .gguf como blob y crea el modelo con el adaptador
  const file = o.file;
  if (typeof file !== 'string' || !/\.gguf$/i.test(file)) throw new Error('Elige un archivo .gguf');
  const body = { model: o.model, from: o.from, system: o.system || undefined };
  return runStream(sender, id, '/api/create', body, async signal => {
    const hash = await new Promise((ok, ko) => { const h = crypto.createHash('sha256'); fs.createReadStream(file).on('data', d => h.update(d)).on('end', () => ok(h.digest('hex'))).on('error', ko); });
    const r = await fetch(hostOf() + '/api/blobs/sha256:' + hash, { method: 'POST', body: Readable.toWeb(fs.createReadStream(file)), duplex: 'half', signal });
    if (!r.ok) throw new Error('No se pudo subir el adaptador (' + r.status + ')');
    body.adapters = { [path.basename(file)]: 'sha256:' + hash };
  });
}

// ---------- comando de terminal ----------
const cliPath = () => app.isPackaged ? path.join(process.resourcesPath, 'cli', 'zenai.js') : path.join(__dirname, '..', 'cli', 'zenai.js');
const sh = s => "'" + String(s).replace(/'/g, "'\\''") + "'";
// lanzador sh: usa node (>=18) si existe; si no, el Node que trae Electron dentro de la app
function wrapperText(cli) {
  return '#!/bin/sh\n# ZenAI: lanzador del comando zenai\nCLI=' + sh(cli) + '\nAPP=' + sh(process.env.APPIMAGE || process.execPath) + '\n' +   // AppImage: su ruta real, no la del montaje temporal
    'if command -v node >/dev/null 2>&1; then\n  V=$(node -p "process.versions.node.split(\'.\')[0]" 2>/dev/null || echo 0)\n  [ "$V" -ge 18 ] 2>/dev/null && exec node "$CLI" "$@"\nfi\n' +
    'ELECTRON_RUN_AS_NODE=1 exec "$APP" "$CLI" "$@"\n';
}
// Windows: %LOCALAPPDATA%\ZenAI\bin\zenai.cmd (node >=18 o el Node de Electron) y se añade al PATH de usuario
function cmdText(cli) {
  return '@echo off\r\nrem ZenAI: lanzador del comando zenai\r\nsetlocal\r\nset "CLI=' + cli + '"\r\nset "APP=' + process.execPath + '"\r\n' +
    'set "NV="\r\nfor /f "delims=" %%v in (\'node -p "parseInt(process.versions.node)" 2^>nul\') do set "NV=%%v"\r\n' +
    'if defined NV if %NV% GEQ 18 node "%CLI%" %* & exit /b\r\n' +
    'set ELECTRON_RUN_AS_NODE=1\r\n"%APP%" "%CLI%" %*\r\nexit /b\r\n';
}
function installCliWin(src) {
  return new Promise(res => {
    try {
      const dir = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'ZenAI', 'bin');
      fs.mkdirSync(dir, { recursive: true });
      const f = path.join(dir, 'zenai.cmd');
      fs.writeFileSync(f, cmdText(src));
      const ps = '$d=$env:ZENAI_BIN; $p=[Environment]::GetEnvironmentVariable("Path","User"); if(-not $p){$p=""}; ' +
        'if(($p -split ";") -notcontains $d){ [Environment]::SetEnvironmentVariable("Path", ($p.TrimEnd(";") + ";" + $d).TrimStart(";"), "User") }';
      execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ps],
        { windowsHide: true, timeout: 30000, env: { ...process.env, ZENAI_BIN: dir } }, e => {
          if (e) return res({ ok: true, path: f, note: 'No pude añadirlo al PATH: añade ' + dir + ' a mano.' });
          res({ ok: true, path: f, note: 'Abre una terminal nueva para usar «zenai».' });
        });
    } catch (e) { res({ error: e.message }); }
  });
}
function installCli() {
  let src = cliPath();
  if (!fs.existsSync(src)) return Promise.resolve({ error: 'No encuentro el comando (cli/zenai.js).' });
  if (process.env.APPIMAGE) {                    // dentro del AppImage la ruta es temporal: se guarda una copia
    try { fs.mkdirSync(ZDIR, { recursive: true }); fs.copyFileSync(src, path.join(ZDIR, 'zenai.js')); src = path.join(ZDIR, 'zenai.js'); } catch (e) { return Promise.resolve({ error: e.message }); }
  }
  if (IS_WIN) return installCliWin(src);
  const tmp = path.join(os.tmpdir(), 'zenai-launcher-' + process.pid);
  try { fs.writeFileSync(tmp, wrapperText(src), { mode: 0o755 }); } catch (e) { return Promise.resolve({ error: e.message }); }
  const home = path.join(os.homedir(), '.local', 'bin');
  const inPath = (process.env.PATH || '').split(':').includes(home);
  const userInstall = () => {
    fs.mkdirSync(home, { recursive: true });
    const l = path.join(home, 'zenai'); try { fs.unlinkSync(l); } catch {}
    fs.copyFileSync(tmp, l); fs.chmodSync(l, 0o755);
    return { ok: true, path: l, note: inPath ? '' : 'Añade ' + home + ' a tu PATH.' };
  };
  const done = r => { fs.unlink(tmp, () => {}); return r; };
  return new Promise(res => {
    if (!IS_MAC) { try { return res(done(userInstall())); } catch (e) { return res(done({ error: e.message })); } }
    const script = 'mkdir -p /usr/local/bin && cp -f ' + sh(tmp) + ' /usr/local/bin/zenai && chmod 755 /usr/local/bin/zenai';
    const osa = 'do shell script ' + JSON.stringify(script) + ' with administrator privileges';
    execFile('osascript', ['-e', osa], { timeout: 120000 }, e => {
      if (!e) return res(done({ ok: true, path: '/usr/local/bin/zenai' }));
      try { const r = userInstall(); r.note = 'Sin permisos de administrador: instalado en ~/.local/bin. ' + r.note; res(done(r)); } catch (e2) { res(done({ error: e2.message })); }
    });
  });
}

// ---------- actualizaciones (propias, sin electron-updater) ----------
// Se lee version-<plataforma>.txt de la release fija «app-latest» («<versión> <sha256>»), se compara con la versión
// instalada y, si hay una nueva, se descarga SU archivo y se comprueba el sha256 ANTES de instalar. Si no coincide se
// borra y no se instala nada. Windows: .exe NSIS silencioso · mac: copia ZenAI.app del .dmg · AppImage: reemplazo atómico
// · .deb: se abre con xdg-open. Todo lo demás (desarrollo, otras arquitecturas): solo aviso con enlace a la release.
const UPD = require('./actualizador.js');
const upd = { latest: null, sha: null, asset: null, file: null, tmpDir: null, ready: false, busy: false };
const sendUpd = d => { if (win && !win.isDestroyed()) win.webContents.send('update', d); };
const assetNow = () => UPD.pickAsset({ platform: process.platform, arch: process.arch, appimage: process.env.APPIMAGE, execPath: process.execPath });
// 'auto' = descarga, comprueba e instala · 'deb' = descarga, comprueba y abre el .deb · 'aviso' = solo enlace
const updMode = () => { const a = assetNow(); return a && app.isPackaged ? (a.kind === 'deb' ? 'deb' : 'auto') : 'aviso'; };
const appImagePath = () => { try { return fs.realpathSync(process.env.APPIMAGE); } catch { return process.env.APPIMAGE; } };
const runCmd = (cmd, args, o = {}) => new Promise((ok, ko) => execFile(cmd, args, { timeout: 300000, ...o }, (e, so, se) => e ? ko(new Error(String(se || e.message).trim().slice(0, 300))) : ok(String(so))));
const spawnFree = (cmd, args, env) => new Promise(res => {   // lanza un proceso suelto (sigue vivo al salir la app)
  try {
    const p = spawn(cmd, args, { detached: true, stdio: 'ignore', env: env || process.env });
    p.once('error', () => res(false)); p.once('spawn', () => { p.unref(); res(true); });
  } catch { res(false); }
});
function initUpdater() {                         // limpieza de restos de descargas anteriores (no hay nada en curso al arrancar)
  try {
    for (const n of fs.readdirSync(os.tmpdir())) {
      if (!/^zenai-upd-/.test(n)) continue;
      const f = path.join(os.tmpdir(), n);
      if (Date.now() - fs.statSync(f).mtimeMs > 24 * 3600 * 1000) fs.rm(f, { recursive: true, force: true }, () => {});
    }
  } catch {}
  if (process.env.APPIMAGE) { const t = appImagePath(); fs.rm(path.join(path.dirname(t), '.' + path.basename(t) + '.zenai-nuevo'), { force: true }, () => {}); }
}
async function checkUpdate() {
  const base = { current: VERSION, modo: updMode(), url: UPD.PAGE };
  try {
    if (upd.ready) return { ...base, latest: upd.latest, nueva: true, listo: true };
    if (upd.busy) return { ...base, latest: upd.latest, nueva: true, descargando: true };
    const a = assetNow();
    if (!a) return { ...base, latest: null, error: 'Este sistema no tiene actualización automática.' };
    const r = await net.fetch(UPD.BASE + a.ver, { headers: { 'User-Agent': UA }, cache: 'no-store', signal: AbortSignal.timeout(10000) });
    if (r.status === 404) return { ...base, latest: null };
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const txt = await r.text();
    const v = txt.length < 400 ? UPD.parseVersion(txt) : null;
    if (!v) throw new Error('El archivo de versión no es válido.');
    upd.latest = 'v' + v.version; upd.sha = v.sha256; upd.asset = a;
    return { ...base, latest: upd.latest, nueva: UPD.newer(v.version, VERSION), descargable: app.isPackaged };
  } catch (e) { return { ...base, error: e.name === 'TimeoutError' ? 'sin conexión o GitHub tarda demasiado' : e.message }; }
}
// descarga el archivo de este sistema y comprueba su sha256; deja listo para instalar (o abre el .deb)
async function downloadUpdate() {
  if (!app.isPackaged) return { error: 'Solo en la app instalada.' };
  if (upd.busy) return { busy: true };
  if (upd.ready) return { ok: true, listo: true };
  const c = await checkUpdate();                 // refresca versión y sha256 justo antes de bajar
  if (c.error) { sendUpd({ phase: 'error', msg: c.error }); return { error: c.error }; }
  if (!c.nueva || !upd.asset || !upd.sha) return { error: 'No hay ninguna versión nueva.' };
  const a = upd.asset; upd.busy = true;
  let dest = null, tmpDir = null;
  try {
    if (a.kind === 'appimage') {                 // misma carpeta que el AppImage para poder reemplazarlo con un rename atómico
      const t = appImagePath(); fs.accessSync(path.dirname(t), fs.constants.W_OK);
      dest = path.join(path.dirname(t), '.' + path.basename(t) + '.zenai-nuevo');
    } else { tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zenai-upd-')); dest = path.join(tmpDir, a.file); }
    sendUpd({ phase: 'progress', percent: 0, latest: upd.latest });
    await UPD.descargarVerificado({
      fetchFn: (u, o) => net.fetch(u, o), url: UPD.BASE + a.file, dest, sha256: upd.sha, headers: { 'User-Agent': UA },
      onProgress: p => sendUpd({ phase: 'progress', percent: p.percent, got: p.got, total: p.total, latest: upd.latest }),
    });
    upd.file = dest; upd.tmpDir = tmpDir;
    if (a.kind === 'deb') {                      // .deb: no se instala solo (necesita permisos); se abre con el instalador del sistema
      if (await spawnFree('xdg-open', [dest])) sendUpd({ phase: 'deb', file: dest, latest: upd.latest });
      else sendUpd({ phase: 'error', msg: 'Descargado y comprobado en ' + dest + '. Instálalo con: sudo apt install ' + dest });
      return { ok: true, file: dest };
    }
    upd.ready = true;
    sendUpd({ phase: 'ready', latest: upd.latest });
    return { ok: true, listo: true };
  } catch (e) {
    if (dest) fs.rm(dest, { force: true }, () => {});
    if (tmpDir) fs.rm(tmpDir, { recursive: true, force: true }, () => {});
    const msg = e.code === 'EACCES' || e.code === 'EPERM' ? 'No puedo escribir en la carpeta de ZenAI. Muévelo a una carpeta tuya.' : e.message;
    sendUpd({ phase: 'error', msg });
    return { error: msg };
  } finally { upd.busy = false; }
}

// Windows: instalador NSIS en silencio (/S). --updated y --force-run hacen que vuelva a abrir ZenAI al terminar.
async function instalarWin() {
  if (!(await spawnFree(upd.file, ['/S', '--updated', '--force-run']))) {
    shell.openPath(upd.file);                    // plan B: instalador normal, con ventanas
    throw new Error('No pude lanzar el instalador en silencio; se abrió el instalador normal.');
  }
  setTimeout(() => app.quit(), 400);
}
// macOS: copia ZenAI.app del .dmg sobre la actual (por pasos, para no dejar la app a medias) y la vuelve a abrir.
// $1 = app nueva, $2 = destino. Quita la cuarentena y, si algo falla, deja la app anterior donde estaba.
const MAC_COPY = 'set -e; N="$2.zenai-nuevo"; O="$2.zenai-viejo"; rm -rf "$N" "$O"; /usr/bin/ditto "$1" "$N"; ' +
  '/usr/bin/xattr -dr com.apple.quarantine "$N" || true; if [ -e "$2" ]; then mv "$2" "$O"; fi; ' +
  'if mv "$N" "$2"; then rm -rf "$O"; else if [ -e "$O" ]; then mv "$O" "$2"; fi; rm -rf "$N"; exit 1; fi';
function macDestino() {                          // {dst, admin}: la app actual (derivada de execPath) o /Applications con privilegios
  const m = /^(.*\/[^/]+\.app)\/Contents\/MacOS\/[^/]+$/.exec(process.execPath);
  const w = f => { try { fs.accessSync(f, fs.constants.W_OK); return true; } catch { return false; } };
  if (m && w(path.dirname(m[1])) && w(m[1])) return { dst: m[1], admin: false };
  return { dst: '/Applications/ZenAI.app', admin: true };
}
async function instalarMac() {
  const dmg = upd.file, mnt = path.join(path.dirname(dmg), 'mnt');
  let mounted = false, dst = null, fail = null;
  try {
    fs.mkdirSync(mnt);
    await runCmd('hdiutil', ['attach', '-nobrowse', '-readonly', '-noverify', '-noautoopen', '-mountpoint', mnt, dmg]);
    mounted = true;
    const src = path.join(mnt, 'ZenAI.app');
    if (!fs.statSync(path.join(src, 'Contents', 'Info.plist')).isFile()) throw new Error('El .dmg no trae ZenAI.app.');
    const d = macDestino(); dst = d.dst;
    if (d.admin) {                               // sin permiso de escritura: macOS pide la contraseña
      const cmd = '/bin/sh -c ' + sh(MAC_COPY) + ' sh ' + sh(src) + ' ' + sh(dst);
      await runCmd('osascript', ['-e', 'do shell script ' + JSON.stringify(cmd) + ' with administrator privileges'], { timeout: 600000 });
    } else await runCmd('/bin/sh', ['-c', MAC_COPY, 'sh', src, dst]);
  } catch (e) { fail = e; }
  if (mounted) await runCmd('hdiutil', ['detach', mnt]).catch(() => runCmd('hdiutil', ['detach', '-force', mnt]).catch(() => {}));
  if (fail) {                                    // plan B: se deja el .dmg (ya comprobado) en Descargas y se abre
    let f = dmg; try { f = path.join(app.getPath('downloads'), path.basename(dmg)); fs.copyFileSync(dmg, f); } catch { f = dmg; }
    shell.openPath(f);
    throw new Error('No pude instalarla sola (' + fail.message + '). Se abrió el .dmg: arrastra ZenAI a Aplicaciones.');
  }
  await runCmd('xattr', ['-dr', 'com.apple.quarantine', dst]).catch(() => {});
  if (upd.tmpDir) fs.rm(upd.tmpDir, { recursive: true, force: true }, () => {});
  await spawnFree('/bin/sh', ['-c', 'sleep 2; /usr/bin/open -n "$1"', 'sh', dst]);   // espera a que esta copia salga (bloqueo de instancia única)
  setTimeout(() => app.quit(), 300);
}
// Linux AppImage: el archivo nuevo ya está en la misma carpeta; chmod +x y rename atómico sobre el actual.
async function instalarAppImage() {
  const t = appImagePath();
  fs.chmodSync(upd.file, 0o755);
  fs.renameSync(upd.file, t);
  const env = { ...process.env }; for (const k of ['APPIMAGE', 'APPDIR', 'ARGV0', 'OWD']) delete env[k];
  await spawnFree('/bin/sh', ['-c', 'sleep 2; exec "$1"', 'sh', t], env);
  setTimeout(() => app.quit(), 300);
}
async function runInstall() {
  const a = upd.asset;
  sendUpd({ phase: 'installing', latest: upd.latest });
  if (!(await UPD.verificarArchivo(upd.file, upd.sha))) {   // nunca se instala sin sha256 correcto: se vuelve a comprobar justo antes
    fs.rm(upd.file, { force: true }, () => {}); upd.ready = false; upd.file = null;
    throw new Error('El archivo descargado no coincide con su sha256: se borró y no se instaló.');
  }
  if (a.kind === 'exe') await instalarWin();
  else if (a.kind === 'dmg') await instalarMac();
  else if (a.kind === 'appimage') await instalarAppImage();
  else throw new Error('Este sistema no se actualiza solo.');
}
function installUpdate() {
  if (!app.isPackaged || !upd.ready || !upd.file || upd.busy) return false;
  upd.busy = true;
  runInstall().catch(e => sendUpd({ phase: 'error', msg: e.message })).finally(() => { upd.busy = false; });
  return true;
}

// ---------- icono (Dock / barra de tareas) ----------
function applyIcon(id) {
  if (!LOGOS.includes(id)) id = 'loto';
  const f = path.join(__dirname, 'assets', 'logos', id + (IS_MAC ? '-512.png' : '-256.png'));
  if (!fs.existsSync(f)) return false;
  const img = nativeImage.createFromPath(f); if (img.isEmpty()) return false;
  if (IS_MAC) { if (app.dock) app.dock.setIcon(img); } else if (win) win.setIcon(img);
  return true;
}

// ---------- memoria (RAM): contexto dinámico ----------
// RAM libre real: Linux MemAvailable · macOS vm_stat (libres + inactivas + purgables, con su tamaño de página) · Windows os.freemem()
const memAvailable = () => MEM.memDisponible();
// caché KV con la que corre de verdad el motor: la que fijó ZenAI al arrancarlo (motor.json con pid vivo), la del entorno o f16 (lo seguro)
function kvEfectivo() {
  if (!isLocalHost()) return { kv: 'f16', propio: false };
  const m = readJson(MOTORF, null);
  if (m && m.pid) { try { process.kill(m.pid, 0); return { kv: MEM.kvOk(m.kv), propio: true }; } catch {} }
  const e = process.env;
  if (e.OLLAMA_FLASH_ATTENTION === '1' && /^(q8_0|q4_0)$/.test(e.OLLAMA_KV_CACHE_TYPE || '')) return { kv: e.OLLAMA_KV_CACHE_TYPE === 'q4_0' ? 'q4' : 'q8', propio: false };
  return { kv: 'f16', propio: false };
}
const showCache = new Map();                     // modelo -> {t, info} (60 s)
async function showModel(name) {
  const k = hostOf() + '|' + name, c = showCache.get(k);
  if (c && Date.now() - c.t < 60000) return c.info;
  const r = await fetch(hostOf() + '/api/show', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: name }), signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const j = await r.json(); showCache.set(k, { t: Date.now(), info: j }); return j;
}
async function memPlan(name) {
  const cfg = getCfg(), { kv, propio } = kvEfectivo(), local = isLocalHost(), GB = MEM.GB;
  const ramTotal = os.totalmem(), avail = memAvailable(), maximo = cfg.memoria === 'q4' && kv === 'q4';   // 32k solo con «Máximo contexto» activo de verdad
  const tope = MEM.topeCtx({ ahorro: !!cfg.ahorro, maximo });
  const out = { num_ctx: Math.min(cfg.ahorro ? 4096 : 8192, tope), ctx_max: null, kvBytesToken: null, ramTotal: +(ramTotal / GB).toFixed(2), ramLibre: +(avail / GB).toFixed(2), modeloGB: null, kv, kvPedido: MEM.kvOk(cfg.memoria), motorPropio: propio, ahorro: !!cfg.ahorro, remoto: !local, ctx_ram: null, tope, limite: null };
  if (!name) return out;
  try {
    const [show, tags] = await Promise.all([showModel(name), oll('/api/tags').catch(() => ({}))]);
    const m = MEM.leerModelo(show.model_info), t = (tags.models || []).find(x => x.name === name || x.model === name);
    const bytes = t ? t.size : (m.params ? m.params * 0.6 : 0);          // sin tamaño: ~4.8 bits por parámetro
    out.ctx_max = m.ctxMax || null; out.modeloGB = bytes ? +(bytes / GB).toFixed(2) : null;
    const bt = MEM.kvBytesToken(m, kv); out.kvBytesToken = bt || null;
    if (!local) { if (m.ctxMax) out.num_ctx = Math.min(out.num_ctx, Math.floor(m.ctxMax / 1024) * 1024 || out.num_ctx); return out; }   // RAM del equipo remoto: se desconoce
    const base = { m, kv, ramTotal, memAvail: avail, modeloBytes: bytes, maximo };
    const a = MEM.numCtxInfo({ ...base, ahorro: !!cfg.ahorro }), n = MEM.numCtx({ ...base, ahorro: false });
    if (a) { out.num_ctx = a.n; out.limite = a.limite; }                 // limite: 'modelo' | 'ram' | 'tope' | 'ahorro' (qué recorta el contexto)
    if (n) out.ctx_ram = n;                                              // lo que cabría sin Ahorro (con el tope Normal)
  } catch {}
  return out;
}

// ---------- catálogo de modelos (URL viva → caché → copia incluida) ----------
let catMem = null;                               // {t, j} en memoria 10 min
const TAG_OK = /^[A-Za-z0-9][\w.\-]*(\/[\w.\-]+){0,2}(:[\w.\-]+)?$/;
const catValido = j => j && Array.isArray(j.modelos) && j.modelos.length ? j : null;
function catLimpio(j) {                          // solo variantes con etiqueta segura (se pasan a /api/pull)
  j.modelos = j.modelos.filter(m => m && typeof m.id === 'string').map(m => ({ ...m, variantes: (m.variantes || []).filter(v => v && TAG_OK.test(String(v.tag || ''))) })).filter(m => m.variantes.length);
  return j;
}
// ---------- equipo (gráfica, VRAM, RAM y su velocidad): se detecta una vez y se usa para estimar la velocidad de cada modelo ----------
const EQUIPO = require('./equipo.js');
let hwProm = null;
const equipo = () => (hwProm = hwProm || EQUIPO.detectar().catch(() => null));
async function getCatalog(force) {
  if (!force && catMem && Date.now() - catMem.t < 600000) return catMem.j;
  const cacheF = path.join(app.getPath('userData'), 'modelos.json');
  const respF = path.join(app.isPackaged ? process.resourcesPath : path.join(__dirname, '..'), 'catalog', 'modelos.json');
  let j = null, origen = '';
  try {
    const r = await fetch(CAT_URL, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(4000) });
    if (r.ok) { j = catValido(await r.json()); if (j) { origen = 'vivo'; try { writeSafe(cacheF, j); } catch {} } }
  } catch {}
  if (!j) {                                      // la más reciente (por «actualizado») entre la caché y la copia incluida
    const c = [[catValido(readJson(cacheF, null)), 'caché'], [catValido(readJson(respF, null)), 'copia']].filter(x => x[0]);
    c.sort((a, b) => String(b[0].actualizado || '').localeCompare(String(a[0].actualizado || '')));
    if (c[0]) [j, origen] = c[0];
  }
  const ram = { total: +(os.totalmem() / MEM.GB).toFixed(2), disp: memAvailable() ? +(memAvailable() / MEM.GB).toFixed(2) : 0 };
  const hw = isLocalHost() ? await equipo() : null;   // equipo remoto: su hardware no es este
  const extra = hw ? { hw, hwTexto: EQUIPO.resumen(hw), hwConsejos: EQUIPO.consejos(hw) } : {};
  const base = j ? catLimpio(j) : { modelos: [] };
  if (hw) {                                       // velocidad estimada de cada variante y los mejores para este equipo
    base.modelos = base.modelos.map(x => ({ ...x, variantes: x.variantes.map(v => ({ ...v, est: EQUIPO.estimar(v, hw) })) }));
    extra.recomendados = EQUIPO.recomendar(base.modelos, hw);
  }
  const res = j ? { ...base, origen, ram, ...extra } : { modelos: [], origen: 'ninguno', ram, ...extra };
  if (j) catMem = { t: Date.now(), j: res };
  return res;
}

// ---------- ajuste de /api/chat: hilos, keep_alive y tope de contexto los fija el proceso principal ----------
function tuneChat(body) {
  const cfg = getCfg(), maximo = cfg.memoria === 'q4' && kvEfectivo().kv === 'q4', o = { ahorro: !!cfg.ahorro, maximo };
  if (isLocalHost()) return MEM.ajustarChat(body, o);
  const b = { ...body }, op = { ...(b.options || {}) };                     // equipo remoto: sus núcleos no son los nuestros, solo se limita el contexto
  if (op.num_ctx != null) op.num_ctx = Math.min(+op.num_ctx || 0, MEM.topeCtx(o)) || MEM.topeCtx(o);
  b.options = op; return b;
}
// ---------- precarga del modelo ----------
// Todas las peticiones al modelo (chat, resumen, precarga) pasan por tuneChat/ajustarChat: mismos num_ctx, num_thread, num_batch y keep_alive,
// y por eso Ollama nunca recarga el modelo entre una y otra. (num_keep, temperature, etc. no son del runner: pueden variar sin recargar.)
const warming = new Map();                       // host|modelo → {t0, p}
const strOk = v => typeof v === 'string' && v.length > 0 && v.length <= 200;
async function warmBody(name, cap) {             // cap: tope de contexto de ESE chat (chat.ctxCap), si lo hay
  const plan = await memPlan(name), num = Math.min(plan.num_ctx, +cap > 0 ? +cap : Infinity);
  const cfg = getCfg(), maximo = cfg.memoria === 'q4' && kvEfectivo().kv === 'q4', o = { ahorro: !!cfg.ahorro, maximo };
  return isLocalHost() ? MEM.cuerpoPrecarga(name, num, o) : { ...tuneChat({ model: name, options: { num_ctx: num } }), prompt: '', stream: false };
}
async function modelStatus(name, cap) {          // → {cargado, cargando, desde, tamano, enVram, enRam, expira, ctx, ctx_esperado, desajuste}
  if (!strOk(name)) return { cargado: false, cargando: false, desde: 0 };
  const [b, ps] = await Promise.all([warmBody(name, cap), oll('/api/ps').catch(() => ({}))]);
  const m = (ps.models || []).find(x => x.name === name || x.model === name), w = warming.get(hostOf() + '|' + name);
  const ctx = m && +m.context_length > 0 ? +m.context_length : null, esperado = b.options.num_ctx;
  const desajuste = !!(m && ctx && ctx !== esperado);   // cargado con otro contexto: el chat lo recargaría
  return { cargado: !!m && !desajuste, cargando: !!w, desde: w ? Date.now() - w.t0 : 0, tamano: m ? +m.size || 0 : 0, enVram: m ? +m.size_vram || 0 : 0, enRam: m ? Math.max(0, (+m.size || 0) - (+m.size_vram || 0)) : 0, expira: m ? m.expires_at || null : null, ctx, ctx_esperado: esperado, desajuste };
}
function warmModel(name, cap) {                  // → Promise<{ok, omitido?, ms, error?}>; nunca rechaza
  if (!strOk(name)) return Promise.resolve({ ok: false, error: 'Falta el modelo.' });
  const k = hostOf() + '|' + name, ya = warming.get(k); if (ya) return ya.p;
  const w = { t0: Date.now(), p: null };
  warming.set(k, w);
  w.p = (async () => {
    const st = await modelStatus(name, cap).catch(() => null);
    if (st && st.cargado) return { ok: true, omitido: true, ms: 0 };
    const body = await warmBody(name, cap);
    const r = await fetch(hostOf() + '/api/generate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(600000) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.error) throw Object.assign(new Error(j.error || 'HTTP ' + r.status), { status: r.status });
    return { ok: true, ms: Date.now() - w.t0, carga_ms: j.load_duration ? Math.round(j.load_duration / 1e6) : null };
  })().catch(e => ({ ok: false, error: ERR.traducir(e, { accion: 'chat', status: e && e.status, modelo: name }).error })).finally(() => warming.delete(k));
  return w.p;
}
// ---------- IPC ----------
// ---------- carpetas conectadas (lógica en carpetas.js): el modelo solo trabaja dentro de las que elige el usuario ----------
const CARP = require('./carpetas.js')({ ZDIR, papelera: p => shell.trashItem(p) });
async function carpetaAnadir() {
  const r = await dialog.showOpenDialog(win, { title: 'Conectar una carpeta', buttonLabel: 'Conectar', properties: ['openDirectory', 'createDirectory'] });
  if (r.canceled || !r.filePaths[0]) return CARP.carpetas();
  return CARP.carpetaAnadir(r.filePaths[0]);
}

// ---------- exportar / importar modelos (también los que no están en la tienda) ----------
// Exportar: carpeta «<nombre>» con modelo.gguf (+ adaptadores) y un Modelfile con su plantilla, sistema y parámetros.
// Importar: un .gguf suelto o una carpeta exportada (con Modelfile). Se sube a Ollama y se crea el modelo.
const { parseModelfile } = require('./modelfile.js');
const mfQ = t => '"""' + String(t).replace(/"""/g, '"') + '"""';
async function modeloExportar(sender, nombre) {
  if (!isLocalHost()) throw new Error('Para exportar, Ollama tiene que estar en este equipo.');
  const info = await oll('/api/show', { model: nombre });
  const mf = parseModelfile(info.modelfile || '');
  if (!mf.from || !path.isAbsolute(mf.from) || !fs.existsSync(mf.from)) throw new Error('No encuentro los archivos de «' + nombre + '» en este equipo.');
  const r = await dialog.showOpenDialog(win, { title: 'Exportar «' + nombre + '»: elige dónde guardarlo', buttonLabel: 'Exportar aquí', properties: ['openDirectory', 'createDirectory'] });
  if (r.canceled || !r.filePaths[0]) return null;
  const seguro = nombre.replace(/[^\w.-]+/g, '-'), dest = path.join(r.filePaths[0], seguro);
  if (fs.existsSync(dest)) throw new Error('Ya existe ' + dest + '. Bórrala o elige otro sitio.');
  fs.mkdirSync(dest, { recursive: true });
  const copiar = async (src, nom) => { sender.send('modelo:prog', { nombre, txt: 'Copiando ' + nom + ' (' + (fs.statSync(src).size / 1073741824).toFixed(1) + ' GB)…' }); await fs.promises.copyFile(src, path.join(dest, nom)); };
  await copiar(mf.from, 'modelo.gguf');
  const ad = [];
  for (let k = 0; k < mf.adapters.length; k++) { if (!fs.existsSync(mf.adapters[k])) continue; const n = 'adaptador-' + (k + 1) + '.gguf'; await copiar(mf.adapters[k], n); ad.push(n); }
  const lineas = ['# Exportado con ZenAI el ' + new Date().toLocaleString('es-ES') + ' desde «' + nombre + '»', 'FROM ./modelo.gguf', ...ad.map(n => 'ADAPTER ./' + n)];
  if (mf.template) lineas.push('TEMPLATE ' + mfQ(mf.template));
  if (mf.system) lineas.push('SYSTEM ' + mfQ(mf.system));
  for (const [k, v] of Object.entries(mf.parameters)) for (const x of [].concat(v)) lineas.push('PARAMETER ' + k + ' ' + (typeof x === 'string' && /\s/.test(x) ? JSON.stringify(x) : x));
  for (const m of mf.messages) lineas.push('MESSAGE ' + m.role + ' ' + mfQ(m.content));
  for (const l of mf.license) lineas.push('LICENSE ' + mfQ(l));
  fs.writeFileSync(path.join(dest, 'Modelfile'), lineas.join('\n') + '\n');
  fs.writeFileSync(path.join(dest, 'LEEME.txt'), 'Modelo «' + nombre + '» exportado con ZenAI.\n\nPara usarlo en otro equipo:\n  · ZenAI: Modelos › Importar modelo… y elige esta carpeta.\n  · Ollama: en esta carpeta, ejecuta  ollama create ' + seguro + ' -f Modelfile\n');
  return { carpeta: dest };
}
async function elegirImportar() {
  const r = await dialog.showOpenDialog(win, { title: 'Importar un modelo: un archivo .gguf o una carpeta exportada', buttonLabel: 'Importar', properties: ['openFile', 'openDirectory'], filters: [{ name: 'Modelo GGUF', extensions: ['gguf'] }] });
  if (r.canceled || !r.filePaths[0]) return null;
  const p = r.filePaths[0], dir = fs.statSync(p).isDirectory();
  if (dir && !fs.existsSync(path.join(p, 'Modelfile')) && !fs.readdirSync(p).some(f => /\.gguf$/i.test(f))) throw new Error('Esa carpeta no tiene un Modelfile ni un .gguf.');
  if (!dir && !/\.gguf$/i.test(p)) throw new Error('Elige un archivo .gguf o una carpeta exportada.');
  return { ruta: p, sugerido: (dir ? path.basename(p) : path.basename(p).replace(/\.gguf$/i, '')).toLowerCase().replace(/[^a-z0-9._-]+/g, '-').slice(0, 60) };
}
async function subirBlob(file, signal) {
  const hash = await new Promise((ok, ko) => { const h = crypto.createHash('sha256'); fs.createReadStream(file).on('data', d => h.update(d)).on('end', () => ok(h.digest('hex'))).on('error', ko); });
  const r = await fetch(hostOf() + '/api/blobs/sha256:' + hash, { method: 'POST', body: Readable.toWeb(fs.createReadStream(file)), duplex: 'half', signal });
  if (!r.ok) throw new Error('No se pudo subir ' + path.basename(file) + ' (' + r.status + ')');
  return 'sha256:' + hash;
}
function modeloImportar(sender, id, o) {
  const p = String(o.ruta || ''), nombre = String(o.nombre || '').trim();
  if (!/^[a-zA-Z0-9][\w.-]*(:[\w.-]+)?$/.test(nombre)) throw new Error('Nombre no válido: letras, números, «-», «_» o «.» (p. ej. mi-modelo).');
  if (!fs.existsSync(p)) throw new Error('No existe ' + p);
  const dir = fs.statSync(p).isDirectory();
  let mf = { from: '', adapters: [], template: '', system: '', license: [], parameters: {}, messages: [] };
  if (dir && fs.existsSync(path.join(p, 'Modelfile'))) mf = parseModelfile(fs.readFileSync(path.join(p, 'Modelfile'), 'utf8'));
  const resolver = f => (path.isAbsolute(f) ? f : path.join(dir ? p : path.dirname(p), f));
  let modelo = dir ? (mf.from ? resolver(mf.from) : path.join(p, fs.readdirSync(p).find(f => /\.gguf$/i.test(f)))) : p;
  if (!/\.gguf$/i.test(modelo) || !fs.existsSync(modelo)) throw new Error('El Modelfile apunta a «' + mf.from + '», que no es un .gguf de esa carpeta.');
  const body = { model: nombre };
  if (mf.template) body.template = mf.template;
  if (mf.system) body.system = mf.system;
  if (Object.keys(mf.parameters).length) body.parameters = mf.parameters;
  if (mf.messages.length) body.messages = mf.messages;
  if (mf.license.length) body.license = mf.license;
  return runStream(sender, id, '/api/create', body, async signal => {
    sender.send('stream', { id, items: [{ status: 'subiendo ' + path.basename(modelo) + '…' }] });
    body.files = { [path.basename(modelo)]: await subirBlob(modelo, signal) };
    const ad = {};
    for (const a of mf.adapters) { const f = resolver(a); if (fs.existsSync(f)) ad[path.basename(f)] = await subirBlob(f, signal); }
    if (Object.keys(ad).length) body.adapters = ad;
  });
}

// ---------- Claude Code dentro de ZenAI: el chat puede hablar con «claude» (tu plan de Claude) ----------
// Se lanza «claude -p» con salida stream-json y se traduce al mismo formato de eventos que el chat de Ollama.
// Lleva el servidor MCP de ZenAI (contexto, Mi info, BD, modelos locales, recetas) y, si el chat tiene Carpetas, trabaja en ellas.
const CLAUDE = require('./claude.js'), claudePrompt = CLAUDE.claudePrompt;
let claudeBin = undefined;
function claudeDetectar() {
  if (claudeBin !== undefined) return Promise.resolve(claudeBin);
  return new Promise(res => {
    execFile(IS_WIN ? 'where' : 'which', ['claude'], { windowsHide: true, timeout: 8000 }, (e, so) => {
      const cand = !e && String(so).split(/\r?\n/).map(x => x.trim()).filter(Boolean);
      const extra = [path.join(os.homedir(), '.claude', 'local', IS_WIN ? 'claude.cmd' : 'claude'), path.join(os.homedir(), '.local', 'bin', 'claude'), '/opt/homebrew/bin/claude', '/usr/local/bin/claude'];
      const f = (cand && cand.find(x => !IS_WIN || /\.(cmd|exe)$/i.test(x))) || extra.find(x => fs.existsSync(x)) || null;
      claudeBin = f; res(f);
    });
  });
}
function claudeMcpConfig(strata) {
  const f = path.join(ZDIR, 'claude-mcp.json');
  fs.mkdirSync(ZDIR, { recursive: true });
  const servers = { zenai: { command: process.env.APPIMAGE || process.execPath, args: [cliPath(), 'mcp'], env: { ELECTRON_RUN_AS_NODE: '1' } } };
  if (strata) servers[ST.NOMBRE] = strata;
  fs.writeFileSync(f, JSON.stringify({ mcpServers: servers }, null, 2));
  return f;
}
async function claudeStream(sender, id, o) {
  const bin = await claudeDetectar();
  const send = x => { if (!sender.isDestroyed()) sender.send('stream', { id, ...x }); };
  if (!bin) { send({ items: [], done: true, error: 'No encuentro Claude Code. Instálalo desde https://claude.com/claude-code e inicia sesión con tu cuenta de Claude.' }); return; }
  const sesion = /^[0-9a-f-]{8,64}$/i.test(String(o.sesion || '')) ? o.sesion : '';
  let prompt; try { prompt = claudePrompt(o.messages, !!sesion); } catch (e) { send({ items: [], done: true, error: e.message }); return; }
  const cs = o.carpetas ? CARP.carpetas() : [];
  const stSrv = await stServidor(s => ST.servidorClaude(s));
  const tools = ['mcp__zenai', ...(stSrv ? ['mcp__' + ST.NOMBRE] : []), 'Read', 'Grep', 'Glob', 'LS', 'WebSearch', 'WebFetch', 'TodoWrite', ...(cs.length ? ['Edit', 'MultiEdit', 'Write'] : [])];
  const args = ['-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--mcp-config', claudeMcpConfig(stSrv), '--allowedTools', tools.join(','),
    ...(cs.length ? ['--permission-mode', 'acceptEdits'] : []), ...cs.slice(1).flatMap(c => ['--add-dir', c.ruta]), ...(sesion ? ['--resume', sesion] : [])];
  const cwd = cs.length ? cs[0].ruta : ZDIR;
  const ac = new AbortController(); streams.set(id, ac);
  const lanzar = CLAUDE.ejecutarClaude({ bin, args, cwd, prompt, sesion, send, signal: ac.signal });
  try {
    let r = await lanzar(false);
    if (r.code !== 0 && !r.final && /unknown option|include-partial-messages/i.test(r.err)) r = await lanzar(true);   // versiones antiguas de Claude Code
    if (ac.signal.aborted) { send({ items: [], done: true, aborted: true }); return; }
    const f = r.final || {}, u = f.usage || {};
    if (f.is_error || (r.code !== 0 && !r.final)) {
      const m = (f.result || r.err || 'Claude Code terminó con error ' + r.code).toString().trim().split('\n').slice(-3).join(' ');
      send({ items: [], done: true, error: /log ?in|auth|credential|api key/i.test(m) ? 'Claude Code no tiene la sesión iniciada. Abre una terminal, escribe «claude» y entra con tu cuenta. (' + m.slice(0, 200) + ')' : m.slice(0, 600) });
      return;
    }
    send({ items: [{ done: true, done_reason: 'stop', claude_session: r.sid, prompt_eval_count: (u.input_tokens || 0) + (u.cache_read_input_tokens || 0), eval_count: u.output_tokens || 0 }], done: true });
  } catch (e) { send({ items: [], done: true, error: e.message }); }
  finally { streams.delete(id); }
}

// ---------- OpenCode (opencode.ai): agente de programación de código abierto con los modelos de Ollama ----------
// La lógica está en opencode.js. ZenAI escribe su configuración en ~/.zenai/opencode.json y no toca la del usuario.
const OC = require('./opencode.js');
const OC_CFG = path.join(ZDIR, 'opencode.json'), OC_AJ = path.join(ZDIR, 'opencode-ajustes.json'), OC_CHAT = path.join(ZDIR, 'opencode-chat');
let ocDet = undefined, ocAyuda = null, ocInst = null;
async function ocDetectar(forzar) {
  if (ocDet === undefined || forzar) { ocDet = await OC.detectar().catch(() => null); ocAyuda = null; }
  return ocDet;
}
async function ocCapacidades(bin) {
  if (!ocAyuda) { const r = await OC.ejecutarSimple(bin, ['run', '--help'], { timeout: 20000 }); ocAyuda = OC.capacidades(r.out + '\n' + r.err); if (!r.out && !r.err) ocAyuda = { json: true, sesion: true, modelo: true }; }
  return ocAyuda;
}
const ocMcp = () => ({ command: [process.env.APPIMAGE || process.execPath, cliPath(), 'mcp'], environment: { ELECTRON_RUN_AS_NODE: '1' } });
async function ocInstalados() { try { return ((await oll('/api/tags')).models || []).map(m => m.name).filter(Boolean); } catch { return []; } }
async function ocRecomendar() {
  const hw = await equipo(), lista = [...OC.PRINCIPALES, ...OC.PEQUENOS], est = {};
  if (hw) for (const v of lista) est[v.tag] = EQUIPO.estimar(v, hw);
  return { ...OC.recomendar({ estimaciones: est, instalados: await ocInstalados() }), estimaciones: est };
}
async function ocEstado(forzar) {
  const d = await ocDetectar(forzar), aj = readJson(OC_AJ, null);
  return { instalado: !!d, version: d ? d.version : '', bin: d ? d.bin : '', ajustes: aj, configurado: !!(aj && aj.principal && fs.existsSync(OC_CFG)), archivo: OC_CFG, instalando: !!ocInst };
}
// o: { principal, pequeno, contexto }. Con contexto, crea copias ligeras con num_ctx (la API /v1 de Ollama que usa OpenCode no lo acepta por petición).
async function ocConfigurar(o) {
  o = o || {};
  const inst = await ocInstalados(), hay = t => inst.some(i => i === t || i === t + ':latest' || i.replace(/:latest$/, '') === t);
  const prev = readJson(OC_AJ, {}) || {}, ok = t => typeof t === 'string' && /^[\w.\-:\/@]{1,200}$/.test(t);
  let principal = ok(o.principal) ? o.principal : prev.principal, pequeno = ok(o.pequeno) ? o.pequeno : prev.pequeno;
  if (!principal || !pequeno) { const r = await ocRecomendar(); principal = principal || r.principal; pequeno = pequeno || r.pequeno; }
  for (const t of [principal, pequeno]) if (!hay(t)) throw new Error('Falta el modelo ' + t + '. Descárgalo en Modelos o elige otro en Ajustes › Agentes.');
  const contexto = [0, 8192, 16384, 32768, 65536].includes(+o.contexto) ? +o.contexto : (prev.contexto != null ? prev.contexto : 32768);
  let efP = principal, efS = pequeno;
  if (contexto) {
    const crear = async t => { const n = OC.nombreContexto(t, contexto); if (!hay(n)) await oll('/api/create', { model: n, from: t, parameters: { num_ctx: contexto }, stream: false }); return n; };
    efP = await crear(principal); efS = pequeno === principal ? efP : await crear(pequeno);
  }
  const d = await ocDetectar(), formato = d && d.major >= 2 ? 'v2' : 'v1';
  const stSrv = await stServidor(s => ST.servidorOpenCode(s, formato));
  const cfg = OC.construirConfig({ formato, host: hostOf(), modelos: (await ocInstalados()).filter(t => !OC.esVarianteCtx(t) || t === efP || t === efS), principal: efP, pequeno: efS, contexto, mcp: ocMcp(), mcpExtra: stSrv ? { [ST.NOMBRE]: stSrv } : null });
  writeSafe(OC_CFG, cfg);
  writeSafe(OC_AJ, { principal, pequeno, contexto, efectivo: { principal: efP, pequeno: efS }, formato, ts: Date.now() });
  return ocEstado();
}
// configuración lista (si nunca se configuró, se hace con lo recomendado que esté instalado)
async function ocListo() {
  const d = await ocDetectar();
  if (!d) throw new Error('No encuentro OpenCode. Instálalo desde Ajustes › Agentes.');
  let aj = readJson(OC_AJ, null);
  if (!aj || !fs.existsSync(OC_CFG)) { await ocConfigurar({}); aj = readJson(OC_AJ, null); }
  else {                                          // la ruta de la app cambia al actualizarse: el comando del MCP se rehace
    const c = readJson(OC_CFG, {}), cmd = JSON.stringify(ocMcp().command);
    const conStrata = !!(c.mcp && (c.mcp[ST.NOMBRE] || (c.mcp.servers && c.mcp.servers[ST.NOMBRE])));
    if (!JSON.stringify(c).includes(cmd.slice(1, -1)) || conStrata !== !!(await stServidor(s => s))) await ocConfigurar({});   // Strata activado o quitado
    aj = readJson(OC_AJ, aj);
  }
  return { d, aj, cfg: readJson(OC_CFG, {}) };
}
function ocInstalar(sender, id) {
  if (ocInst) throw new Error('Ya se está instalando.');
  const send = x => { if (!sender.isDestroyed()) sender.send('stream', { id, ...x }); };
  const ac = new AbortController(); streams.set(id, ac); ocInst = ac;
  (async () => {
    const env = OC.entorno(), b = n => OC.buscarEnPath(n, env);
    const pasos = OC.planInstalacion({ npm: b('npm'), curl: IS_WIN ? null : b('curl'), bash: IS_WIN ? null : (b('bash') || '/bin/bash'), scoop: IS_WIN ? b('scoop') : null, choco: IS_WIN ? b('choco') : null });
    const r = await OC.instalar({ pasos, env, signal: ac.signal, log: l => send({ items: [{ status: l }] }) });
    const d = await ocDetectar(true);
    if (r.cancelado) send({ items: [], done: true, aborted: true });
    else if (!r.ok || !d) send({ items: [], done: true, error: r.ok ? 'Se instaló, pero no encuentro el comando opencode. Pulsa Comprobar.' : 'No se pudo instalar OpenCode. Mira el registro.' });
    else { send({ items: [{ status: 'Instalado: OpenCode ' + d.version }] }); try { await ocConfigurar({}); send({ items: [{ status: 'Configurado con tus modelos de Ollama.' }] }); } catch (e) { send({ items: [{ status: 'Falta configurarlo: ' + e.message }] }); } send({ items: [{ done: true }], done: true }); }
  })().catch(e => send({ items: [], done: true, error: e.message })).finally(() => { ocInst = null; streams.delete(id); });
  return true;
}
function ocCarpeta(nombre) {
  const cs = CARP.carpetas();
  return cs.find(c => c.nombre === nombre) || cs[0] || null;
}
async function ocTerminal(nombre) {
  const { d, cfg } = await ocListo(), c = ocCarpeta(String(nombre || ''));
  if (!c) throw new Error('Conecta antes una carpeta (chip Carpetas o el botón de esta sección).');
  const env = OC.entornoConfig({ archivo: OC_CFG, config: cfg });
  const f = path.join(ZDIR, IS_WIN ? 'opencode-abrir.cmd' : 'opencode-abrir.sh');
  fs.writeFileSync(f, OC.scriptTerminal({ bin: d.bin, dir: c.ruta, env }), { mode: 0o700 });
  for (const o of OC.comandoTerminal({ script: f, dir: c.ruta })) {
    const ok = await new Promise(res => {
      let p; try { p = spawn(o.cmd, o.args, { ...o.opts, env: OC.entorno({ ...process.env, ...env }), stdio: 'ignore' }); } catch { return res(false); }
      p.on('error', () => res(false)); p.on('spawn', () => { try { p.unref(); } catch {} res(true); });
    });
    if (ok) return c.nombre;
  }
  throw new Error('No encuentro una terminal que abrir. Ejecuta «sh ' + f + '» en la tuya.');
}
async function ocStream(sender, id, o) {
  const send = x => { if (!sender.isDestroyed()) sender.send('stream', { id, ...x }); };
  const ac = new AbortController(); streams.set(id, ac);
  try {
    const { d, aj, cfg } = await ocListo(), cap = await ocCapacidades(d.bin);
    if (!cap.json) throw new Error('Tu versión de OpenCode (' + d.version + ') no tiene salida JSON. Actualízala desde Ajustes › Agentes.');
    const sesion = OC.SESION_OK.test(String(o.sesion || '')) ? o.sesion : '';
    const prompt = claudePrompt(o.messages, !!sesion);
    const c = o.carpetas ? ocCarpeta(String(o.carpeta || '')) : null;
    const cwd = c ? c.ruta : OC_CHAT; fs.mkdirSync(cwd, { recursive: true });
    const formato = aj.formato || (d.major >= 2 ? 'v2' : 'v1');
    const env = OC.entorno({ ...process.env, ...OC.entornoConfig({ archivo: OC_CFG, config: cfg, extra: OC.permisos(formato, { editar: !!c }) }) });
    const modelo = (aj.efectivo && aj.efectivo.principal) || aj.principal;
    const correr = s => OC.ejecutarOpenCode({ bin: d.bin, args: OC.argsRun({ prompt: s ? prompt : claudePrompt(o.messages, false), modelo, sesion: s, cap }), cwd, env, send, signal: ac.signal });
    let r = await correr(sesion);
    if (sesion && r.code !== 0 && !r.reconocidos && /session|not found/i.test(r.err)) r = await correr('');   // sesión borrada: empieza otra con el resumen
    if (ac.signal.aborted) { send({ items: [], done: true, aborted: true }); return; }
    if (r.error || (r.code !== 0 && !r.reconocidos)) { send({ items: [], done: true, error: OC.errorAmable(r.error || r.err || r.bruto || 'OpenCode terminó con error ' + r.code) }); return; }
    send({ items: [{ done: true, done_reason: 'stop', oc_session: r.sid, prompt_eval_count: (r.tokens.input || 0) + (r.tokens.cache || 0), eval_count: r.tokens.output || 0 }], done: true });
  } catch (e) { send({ items: [], done: true, error: e.message }); }
  finally { streams.delete(id); }
}

// ---------- Strata: memoria entre sesiones para Claude Code y OpenCode (MCP) ----------
// La lógica está en strata.js. Es opcional: solo se añade a los agentes si está instalado, se puede usar y lo has activado.
const ST = require('./strata.js');
const ST_AJ = path.join(ZDIR, 'strata.json');
let stDet = undefined, stInst = null;
async function stDetectar(forzar) {
  if (stDet === undefined || forzar) stDet = await ST.detectar().catch(() => null);
  return stDet;
}
// servidor MCP listo para el agente (f lo pasa a su formato) o null si está apagado o no se puede usar
async function stServidor(f) {
  if (!ST.leerAjustes(ST_AJ).activo) return null;
  const d = await stDetectar();
  return ST.usable(d) ? f(d) : null;
}
async function stEstado(forzar) {
  const d = await stDetectar(forzar), aj = ST.leerAjustes(ST_AJ);
  return { instalado: !!d, usable: ST.usable(d), problema: ST.problema(d), version: d ? d.version : '', bin: d ? d.bin : '', node: d ? d.nodeVersion : '',
    activo: aj.activo, datos: path.join(os.homedir(), '.strata'), instalando: !!stInst };
}
async function stActivar(on) {
  on = on === true;
  if (on && !ST.usable(await stDetectar(true))) throw new Error(ST.problema(stDet));
  writeSafe(ST_AJ, { activo: on, ts: Date.now() });
  if (fs.existsSync(OC_AJ) && fs.existsSync(OC_CFG)) { try { await ocConfigurar({}); } catch {} }   // OpenCode lo ve en su próxima sesión
  return stEstado();
}
function stInstalar(sender, id) {
  if (stInst) throw new Error('Ya se está instalando.');
  const send = x => { if (!sender.isDestroyed()) sender.send('stream', { id, ...x }); };
  const ac = new AbortController(); streams.set(id, ac); stInst = ac;
  (async () => {
    const env = OC.entorno();
    const r = await ST.instalar({ pasos: ST.planInstalacion({ npm: OC.buscarEnPath('npm', env) }), env, signal: ac.signal, log: l => send({ items: [{ status: l }] }) });
    const d = await stDetectar(true);
    if (r.cancelado) send({ items: [], done: true, aborted: true });
    else if (!r.ok || !d) send({ items: [], done: true, error: r.ok ? 'Se instaló, pero no encuentro el comando strata. Pulsa Comprobar.' : 'No se pudo instalar Strata. Mira el registro.' });
    else if (!ST.usable(d)) send({ items: [], done: true, error: ST.problema(d) });
    else { send({ items: [{ status: 'Instalado: Strata ' + d.version }] }); send({ items: [{ done: true }], done: true }); }
  })().catch(e => send({ items: [], done: true, error: e.message })).finally(() => { stInst = null; streams.delete(id); });
  return true;
}

// ---------- recetas y conexión con Claude: la app llama al comando zenai (mismo código que la terminal) ----------
function runCli(args, timeout = 60000, envExtra) {
  return new Promise((ok, ko) => {
    const src = cliPath();
    if (!fs.existsSync(src)) return ko(new Error('No encuentro el comando (cli/zenai.js).'));
    execFile(process.execPath, [src, ...args, '--host', hostOf()], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', NO_COLOR: '1', ...(envExtra || {}) }, windowsHide: true, timeout, maxBuffer: 8 * 1024 * 1024 },
      (e, so, se) => {
        if (e) return ko(new Error(String(se || e.message).replace(/\x1b\[[0-9;]*m/g, '').trim().split('\n').filter(Boolean).slice(-2).join(' ') || 'El comando zenai falló.'));
        ok(so);
      });
  });
}
const RECETA_OK = /^[a-z0-9-]{1,40}$/;
const TRAB_TIPO = /^[a-z0-9-]{1,40}$/, TRAB_ID = /^[a-z0-9][a-z0-9-]{0,80}$/;
const recetaFlags = o => [...(o && o.rapido ? ['--rapido'] : []), ...(o && o.pensar ? ['--pensar'] : []), ...(o && o.sinEntrenar ? ['--sin-entrenar'] : [])];

const H = {
  version: () => VERSION,
  'cfg:get': () => getCfg(),
  'cfg:set': p => {
    const antes = getCfg().memoria, r = setCfg(p || {});
    if (p && 'memoria' in p && r.memoria !== antes && startedByUs && ollamaProc) restartEngine().catch(() => {});   // solo si lo arrancó ZenAI
    return r;
  },
  'mem:plan': (_e, modelo) => memPlan(typeof modelo === 'string' ? modelo : ''),
  'model:warm': (_e, modelo, cap) => warmModel(modelo, cap),
  'model:status': (_e, modelo, cap) => modelStatus(modelo, cap),
  'catalog:get': (_e, force) => getCatalog(!!force),
  'ui:get': () => readJson(UIF, {}),
  'ui:set': o => { writeSafe(UIF, o || {}); return true; },
  'icon:set': (_e, id) => applyIcon(String(id || '')),
  'chats:get': () => readJson(CHATS(), []),
  'chats:set': c => { writeSafe(CHATS(), Array.isArray(c) ? c : []); return true; },
  'engine:status': () => engine,
  'engine:start': async () => { await ensureEngine(); return engine; },
  'install:ollama': e => installOllama(e.sender),
  'ollama': (_e, p, body, method) => oll(p, p === '/api/chat' && body && typeof body === 'object' ? tuneChat(body) : body, method),
  'stream': (e, id, p, body) => { if (!API_OK.has(p) || typeof id !== 'string') throw new Error('Ruta no permitida'); runStream(e.sender, id, p, p === '/api/chat' && body && typeof body === 'object' ? tuneChat(body) : body); return true; },
  'abort': (_e, id) => { const a = streams.get(id); if (a) a.abort(); return true; },
  'pull:start': (_e, tag) => pullStart(tag),
  'pull:cancel': (_e, tag) => pullCancel(String(tag || '')),
  'pull:list': () => pullSnap(),
  'notify': (_e, o) => {                         // aviso del sistema solo si la ventana no tiene el foco (respuesta larga terminada)
    if (!o || typeof o.body !== 'string' || (win && win.isFocused())) return false;
    const chat = typeof o.chat === 'string' ? o.chat.slice(0, 40) : '';
    notify('ZenAI', o.body.slice(0, 140), () => { if (showWin() && chat) win.webContents.send('focus-chat', { id: chat }); });
    return true;
  },
  'pick': async (_e, kind, filtros) => {
    if (kind === 'dir') { const r = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] }); return r.canceled || !r.filePaths[0] ? null : { dir: r.filePaths[0], name: path.basename(r.filePaths[0]) }; }
    if (kind === 'ruta') {                         // cualquier archivo: solo devuelve la ruta (para datasets, modelos, listas de preguntas…)
      const ext = Array.isArray(filtros) ? filtros.filter(x => /^[a-z0-9]{1,10}$/i.test(x)).slice(0, 20) : [];
      const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: ext.length ? [{ name: ext.join(', '), extensions: ext }] : [] });
      return r.canceled || !r.filePaths[0] ? null : { file: r.filePaths[0], name: path.basename(r.filePaths[0]), size: fs.statSync(r.filePaths[0]).size };
    }
    const f = kind === 'gguf' ? { name: 'Adaptador LoRA', extensions: ['gguf'] } : { name: 'Ejemplos JSONL', extensions: ['jsonl', 'json', 'txt'] };
    const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [f] });
    if (r.canceled || !r.filePaths[0]) return null;
    const file = r.filePaths[0];
    if (kind === 'gguf') return { file, name: path.basename(file) };
    if (fs.statSync(file).size > 5 * 1024 * 1024) throw new Error('El archivo pesa más de 5 MB.');
    return { file, name: path.basename(file), text: fs.readFileSync(file, 'utf8') };
  },
  'lora': (e, id, o) => { importLora(e.sender, id, o || {}).catch(err => e.sender.send('stream', { id, items: [], done: true, error: err.message })); return true; },
  'copy': (_e, t) => { clipboard.writeText(String(t || '').slice(0, 1e6)); return true; },
  'cli:install': () => installCli(),
  'receta:iniciar': async (_e, id, o) => { if (!RECETA_OK.test(String(id))) throw new Error('Receta no válida'); await ensureEngine(); return JSON.parse(await runCli(['receta-fondo', id, ...recetaFlags(o)])); },
  'receta:estado': async (_e, id) => { if (!RECETA_OK.test(String(id))) throw new Error('Receta no válida'); return JSON.parse(await runCli(['receta-estado', id, '--max', '80'])); },
  'receta:parar': async (_e, id) => { if (!RECETA_OK.test(String(id))) throw new Error('Receta no válida'); return JSON.parse(await runCli(['receta-parar', id])); },
  // trabajos de Entrenar (los ejecuta el comando zenai en un proceso aparte que sigue aunque cierres la app)
  'trabajo:tipos': async () => JSON.parse(await runCli(['trabajo-tipos'])),
  'trabajo:lanzar': async (_e, tipo, o) => { if (!TRAB_TIPO.test(String(tipo))) throw new Error('Tipo no válido'); await ensureEngine(); return JSON.parse(await runCli(['trabajo-fondo', tipo, '-'], 120000, { ZENAI_TRABAJO_OPCIONES: JSON.stringify(o || {}) })); },   // por entorno, no por argumentos: así un token no se ve en la lista de procesos
  'trabajo:estado': async (_e, id) => { if (!TRAB_ID.test(String(id))) throw new Error('Trabajo no válido'); return JSON.parse(await runCli(['trabajo-estado', id, '--max', '120'])); },
  'trabajo:lista': async () => JSON.parse(await runCli(['trabajo-lista'])),
  'trabajo:parar': async (_e, id) => { if (!TRAB_ID.test(String(id))) throw new Error('Trabajo no válido'); return JSON.parse(await runCli(['trabajo-parar', id])); },
  'trabajo:borrar': async (_e, id) => { if (!TRAB_ID.test(String(id))) throw new Error('Trabajo no válido'); return JSON.parse(await runCli(['trabajo-borrar', id])); },
  'trabajo:archivo': (_e, id, nombre) => {           // lee un resultado pequeño (JSON, JSONL, texto) de la carpeta del trabajo
    if (!TRAB_ID.test(String(id)) || !/^[\w.-]{1,80}$/.test(String(nombre)) || /^\.+$/.test(String(nombre))) throw new Error('Archivo no válido');
    const f = path.join(os.homedir(), '.zenai', 'trabajos', id, nombre);
    if (!fs.existsSync(f)) return null; if (fs.statSync(f).size > 4 * 1024 * 1024) throw new Error('El archivo es demasiado grande para mostrarlo.');
    return fs.readFileSync(f, 'utf8');
  },
  'trabajo:abrir': (_e, id) => { if (!TRAB_ID.test(String(id))) throw new Error('Trabajo no válido'); const d = path.join(os.homedir(), '.zenai', 'trabajos', id); return fs.existsSync(d) ? shell.openPath(d) : ''; },
  'receta:crear': async (_e, o) => JSON.parse(await runCli(['receta-crear', JSON.stringify(o || {})])),
  'receta:lista': async () => JSON.parse(await runCli(['receta-lista'])),
  'modelo:exportar': (e, nombre) => modeloExportar(e.sender, String(nombre || '')),
  'modelo:elegir': () => elegirImportar(),
  'modelo:importar': (e, id, o) => { modeloImportar(e.sender, id, o || {}).catch(err => e.sender.send('stream', { id, items: [], done: true, error: err.message })); return true; },
  'claude:detectar': async () => !!(await claudeDetectar()),
  'claude:stream': (e, id, o) => { if (typeof id !== 'string') throw new Error('id no válido'); claudeStream(e.sender, id, o || {}); return true; },
  'opencode:estado': (_e, forzar) => ocEstado(!!forzar),
  'opencode:recomendar': () => ocRecomendar(),
  'opencode:instalar': (e, id) => { if (typeof id !== 'string') throw new Error('id no válido'); return ocInstalar(e.sender, id); },
  'opencode:configurar': (_e, o) => ocConfigurar(o && typeof o === 'object' ? o : {}),
  'opencode:probar': async () => {                  // qué modelos ve OpenCode con la configuración de ZenAI
    const { d, cfg } = await ocListo();
    const r = await OC.ejecutarSimple(d.bin, ['models', 'ollama'], { timeout: 30000, env: OC.entorno({ ...process.env, ...OC.entornoConfig({ archivo: OC_CFG, config: cfg }) }) });
    return { ok: r.code === 0, texto: (r.out || r.err).trim().slice(0, 4000) };
  },
  'opencode:terminal': (_e, nombre) => ocTerminal(nombre),
  'strata:estado': (_e, forzar) => stEstado(!!forzar),
  'strata:activar': (_e, on) => stActivar(on === true),
  'strata:instalar': (e, id) => { if (typeof id !== 'string') throw new Error('id no válido'); return stInstalar(e.sender, id); },
  'opencode:stream': (e, id, o) => { if (typeof id !== 'string') throw new Error('id no válido'); ocStream(e.sender, id, o || {}); return true; },
  'equipo:estimar': async (_e, lista) => { const hw = await equipo(); return (Array.isArray(lista) ? lista : []).slice(0, 200).map(v => (hw && v && typeof v === 'object' ? EQUIPO.estimar({ tag: String(v.tag || ''), disco_gb: +v.disco_gb || 0, params: String(v.params || '') }, hw) : null)); },
  'equipo:get': async () => { const hw = await equipo(); return hw ? { hw, texto: EQUIPO.resumen(hw), consejos: EQUIPO.consejos(hw) } : null; },
  'dir:add': () => carpetaAnadir(),
  'dir:remove': (_e, nombre) => CARP.carpetaQuitar(String(nombre || '')),
  'fs:op': (_e, op, a) => CARP.fsOp(String(op || ''), a && typeof a === 'object' ? a : {}),
  'mcp:claude': async () => (await runCli(['mcp', 'instalar'])).replace(/\x1b\[[0-9;]*m/g, ''),
  'open': (_e, url) => {
    let u; try { u = new URL(url); } catch { return false; }
    if (!(u.protocol === 'https:' || u.protocol === 'http:')) return false;
    shell.openExternal(u.href); return true;
  },
};
ipcMain.handle('call', (e, name, ...args) => {
  if (!win || e.sender !== win.webContents || !Object.hasOwn(H, name)) throw new Error('Llamada no permitida');
  return H[name](e, ...args);
});
// los manejadores que no usan el evento reciben los argumentos tal cual
for (const k of ['version', 'cfg:get', 'cfg:set', 'ui:get', 'ui:set', 'chats:get', 'chats:set', 'engine:status', 'engine:start', 'copy', 'cli:install']) {
  const f = H[k]; H[k] = (_e, ...a) => f(...a);
}

// ---------- Internet, skills y plugins (contrato v1.2) ----------
const webCfg = () => { const c = getCfg(); return { buscador: c.buscador, searxUrl: c.searxUrl, braveKey: c.braveKey }; };
const resBase = () => (app.isPackaged ? process.resourcesPath : path.join(__dirname, '..'));
const slCtx = () => ({ userData: app.getPath('userData'), resDir: path.join(resBase(), 'skills') });
const plCtx = () => ({ userData: app.getPath('userData'), resDir: path.join(resBase(), 'plugins') });
Object.assign(H, {
  'web:search': (_e, q, n) => { if (typeof q !== 'string') throw new Error('Falta qué buscar.'); return WEB.buscar(q, n == null ? 5 : n, webCfg()); },          // → [{titulo,url,snippet}]
  'web:read': (_e, url, maxChars) => { if (typeof url !== 'string' || url.length > 2000) throw new Error('La dirección no es válida.'); return WEB.leerWeb(url, maxChars); },   // → {titulo,url,texto}
  'web:rag': (_e, q, opt) => { if (typeof q !== 'string' || !q.trim()) throw new Error('Falta qué buscar.'); return WEB.contextoWeb(q.slice(0, 300), { leer: opt && opt.leer, maxChars: opt && opt.maxChars }, webCfg()); },   // → {contexto, fuentes:[{n,titulo,url,snippet,texto,leida}]}
  'skills:index': async (_e, force) => SK.conIconos(slCtx(), 'skills', await SK.indice(slCtx(), 'skills', !!force)),
  'skills:get': (_e, id) => SK.obtener(slCtx(), id),
  'skills:install': (_e, id) => SK.instalar(slCtx(), id),
  'skills:list': () => SK.listar(slCtx()),
  'skills:remove': (_e, id) => SK.quitar(slCtx(), id),
  'skills:save': (_e, obj) => SK.guardar(slCtx(), obj),
  'skills:import': async () => {
    const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'Skill de ZenAI (.json)', extensions: ['json'] }] });
    return r.canceled || !r.filePaths[0] ? null : SK.importarArchivo(slCtx(), r.filePaths[0]);
  },
  'plugins:index': async (_e, force) => SK.conIconos(plCtx(), 'plugins', await SK.indice(plCtx(), 'plugins', !!force)),
  // icono de una skill o plugin → data URL (SVG saneado o imagen propia) o null. Instalado: userData; tienda: caché, copia incluida o raw GitHub.
  'icono:get': async (_e, tipo, id) => {
    if (tipo !== 'skills' && tipo !== 'plugins') throw new Error('Tipo de icono no válido.');
    if (typeof id !== 'string' || !SK.SK_ID.test(id)) throw new Error('El id no es válido.');
    if (tipo === 'skills') { const s = SK.listar(slCtx()).find(x => x.id === id); if (s && s.icono_url) return s.icono_url; if (s && s.propia) return null; }
    else { const u = PL.iconoInstalado(plCtx(), id); if (u) return u; }
    return (await SK.iconoTienda(tipo === 'skills' ? slCtx() : plCtx(), tipo, id)) || null;
  },
  'plugins:list': () => PL.listar(plCtx()),
  'plugins:install': (_e, id) => PL.instalar(plCtx(), id),
  'plugins:installLocal': async () => {            // carpeta o .zip; se instala DESACTIVADO: la interfaz enseña los permisos y, si se aceptan, llama a plugins:toggle(id, true)
    let ruta;
    if (IS_MAC) {
      const r = await dialog.showOpenDialog(win, { title: 'Plugin: carpeta o .zip', properties: ['openFile', 'openDirectory'], filters: [{ name: 'Carpeta o .zip', extensions: ['zip'] }] });
      ruta = r.canceled ? null : r.filePaths[0];
    } else {
      const q = await dialog.showMessageBox(win, { type: 'question', buttons: ['Carpeta', 'Archivo .zip', 'Cancelar'], defaultId: 0, cancelId: 2, message: '¿Cómo es el plugin?' });
      if (q.response === 2) return null;
      const r = await dialog.showOpenDialog(win, q.response === 0 ? { properties: ['openDirectory'] } : { properties: ['openFile'], filters: [{ name: 'Plugin (.zip)', extensions: ['zip'] }] });
      ruta = r.canceled ? null : r.filePaths[0];
    }
    return ruta ? PL.instalarLocal(plCtx(), ruta) : null;
  },
  'plugins:remove': (_e, id) => PL.quitar(plCtx(), id),
  'plugins:toggle': (_e, id, on) => PL.activar(plCtx(), id, on),
  'plugins:code': (_e, id) => PL.codigo(plCtx(), id),
  'plugin:fetch': (_e, id, url, opts) => PL.fetchPlugin(plCtx(), id, url, opts),
});

// ---------- barra de título propia y actualizaciones (IPC; reciben el evento como primer argumento) ----------
Object.assign(H, {
  'win:min': () => { if (win) win.minimize(); return true; },
  'win:max': () => { if (win) { if (win.isMaximized()) win.unmaximize(); else win.maximize(); } return true; },
  'win:close': () => { if (win) win.close(); return true; },
  'win:isMax': () => !!(win && win.isMaximized()),
  'win:overlay': () => false,                    // ya no hay controles nativos (titleBarOverlay): los botones son de la interfaz en los 3 sistemas
  'win:state': () => ({ max: !!(win && win.isMaximized()), full: !!(win && win.isFullScreen()), material: MATERIAL }),
  'update:check': () => checkUpdate(),
  'update:download': () => downloadUpdate(),
  'update:install': () => installUpdate(),
});

// ---------- adjuntos del chat (userData/adjuntos) ----------
// La interfaz nunca pasa rutas arbitrarias: solo se lee, se lista o se borra dentro de userData/adjuntos.
const LEER = require('./leer-archivo.js');
const ADJ = () => path.join(app.getPath('userData'), 'adjuntos');
const ADJ_MB = 1024 * 1024;
const ADJ_LIM = n => (/\.(mp4|mov|webm|m4v)$/i.test(n) ? 150 : /\.(png|jpe?g|webp|gif|bmp|avif|heic|heif|svg)$/i.test(n) ? 30 : 25) * ADJ_MB;
const ADJ_EXT = 'png jpg jpeg webp gif bmp avif heic heif svg mp4 mov webm m4v pdf docx txt md csv tsv json xml yaml yml html css js ts py sh sql log'.split(' ');
const adjDentro = f => { try { const d = fs.realpathSync(ADJ()), r = fs.realpathSync(String(f)); return r.startsWith(d + path.sep); } catch { return false; } };
const adjBytes = b => (b instanceof ArrayBuffer ? Buffer.from(b) : ArrayBuffer.isView(b) ? Buffer.from(b.buffer, b.byteOffset, b.byteLength) : null);
function adjGuardar(nombre, buf) {
  if (!buf || !buf.length) throw new Error('Archivo vacío.');
  if (buf.length > 160 * ADJ_MB) throw new Error('Pesa demasiado.');
  fs.mkdirSync(ADJ(), { recursive: true });
  const seguro = String(nombre || 'archivo').replace(/[^\w.\-]+/g, '_').replace(/^\.+/, '').slice(-80) || 'archivo';
  const f = path.join(ADJ(), crypto.randomBytes(5).toString('hex') + '-' + seguro);
  fs.writeFileSync(f, buf);
  return { path: f, size: buf.length };
}
Object.assign(H, {
  'adj:pick': async () => {                      // diálogo nativo, varios archivos; devuelve los bytes (con tope por tipo)
    const r = await dialog.showOpenDialog(win, { properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Imágenes, vídeos y documentos', extensions: ADJ_EXT }, { name: 'Todos los archivos', extensions: ['*'] }] });
    if (r.canceled || !r.filePaths.length) return null;
    return r.filePaths.slice(0, 10).map(f => {
      const name = path.basename(f);
      try {
        const size = fs.statSync(f).size, lim = ADJ_LIM(name);
        if (size > lim) return { name, size, error: 'Pesa más de ' + Math.round(lim / ADJ_MB) + ' MB.' };
        return { name, size, bytes: fs.readFileSync(f) };
      } catch (e) { return { name, size: 0, error: e.message }; }
    });
  },
  'adj:save': (_e, name, bytes) => adjGuardar(name, adjBytes(bytes)),
  'adj:read': (_e, f) => { if (!adjDentro(f)) throw new Error('Ruta no permitida'); return fs.readFileSync(f); },
  'adj:del': (_e, f) => { if (adjDentro(f)) fs.rm(f, { force: true }, () => {}); return true; },
  'file:read': (_e, f) => { if (!adjDentro(f)) throw new Error('Ruta no permitida'); return LEER.leer(f); },
  'adj:clip': () => {                            // «Pegar del portapapeles»: imagen, o si no, texto
    const img = clipboard.readImage();
    if (!img.isEmpty()) return { tipo: 'imagen', name: 'portapapeles.png', bytes: img.toPNG() };
    const t = clipboard.readText();
    return t && t.trim() ? { tipo: 'texto', name: 'texto-pegado.txt', bytes: Buffer.from(t.slice(0, 2e6), 'utf8') } : null;
  },
  'adj:shot': async () => {                      // captura de la pantalla principal; la ventana se oculta un instante
    try {
      if (IS_MAC && systemPreferences.getMediaAccessStatus('screen') === 'denied') return { error: 'Permite grabar la pantalla a ZenAI en Ajustes del Sistema › Privacidad y seguridad.' };
      const d = screen.getPrimaryDisplay(), k = Math.min(1, 2000 / Math.max(d.size.width, d.size.height));
      const was = win && win.isVisible();
      if (was) { win.hide(); await sleep(400); }
      let src = [];
      try { src = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: Math.round(d.size.width * k), height: Math.round(d.size.height * k) } }); }
      finally { if (was && win) { win.show(); win.focus(); } }
      const s = src.find(x => String(x.display_id) === String(d.id)) || src[0];
      if (!s || s.thumbnail.isEmpty()) return { error: 'No se pudo capturar la pantalla.' };
      return { name: 'captura-' + new Date().toTimeString().slice(0, 5).replace(':', '') + '.png', bytes: s.thumbnail.toPNG() };
    } catch (e) { return { error: e.message }; }
  },
});

// macOS: menú de aplicación mínimo con el nombre ZenAI y Editar (para que funcionen ⌘C/⌘V)
function buildMacMenu() {
  app.setAboutPanelOptions({ applicationName: 'ZenAI', applicationVersion: VERSION, copyright: '© Lluc Puga (luckicla) · MIT', website: 'https://github.com/' + REPO });
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'ZenAI', submenu: [{ role: 'about', label: 'Acerca de ZenAI' }, { type: 'separator' }, { role: 'hide', label: 'Ocultar ZenAI' }, { role: 'hideOthers', label: 'Ocultar otros' }, { role: 'unhide', label: 'Mostrar todo' }, { type: 'separator' }, { role: 'quit', label: 'Salir de ZenAI' }] },
    { label: 'Editar', submenu: [{ role: 'undo', label: 'Deshacer' }, { role: 'redo', label: 'Rehacer' }, { type: 'separator' }, { role: 'cut', label: 'Cortar' }, { role: 'copy', label: 'Copiar' }, { role: 'paste', label: 'Pegar' }, { role: 'selectAll', label: 'Seleccionar todo' }] },
    { label: 'Ventana', submenu: [{ role: 'minimize', label: 'Minimizar' }, { role: 'zoom', label: 'Zoom' }, { role: 'close', label: 'Cerrar' }] },
  ]));
}

// ---------- ventana ----------
function createWindow() {
  const ui = readJson(UIF, {});
  const dark = ui.scheme === 'light' ? false : ui.scheme === 'dark' ? true : nativeTheme.shouldUseDarkColors;
  if (ui.scheme === 'light' || ui.scheme === 'dark') nativeTheme.themeSource = ui.scheme;
  const opts = {
    width: 1080, height: 720, minWidth: 760, minHeight: 520, show: false,
    title: 'ZenAI', backgroundColor: '#00000000', transparent: false,
    icon: IS_MAC ? undefined : path.join(__dirname, 'assets', 'logos', 'loto-256.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false, spellcheck: false },
  };
  if (IS_MAC) Object.assign(opts, { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 16, y: 16 }, vibrancy: 'under-window', visualEffectState: 'active' });
  else if (IS_WIN) {                             // sin marco: botones propios en la interfaz (como en Linux); NO transparent:true (rompe el acrylic al maximizar)
    Object.assign(opts, { frame: false, roundedCorners: true, backgroundColor: MATERIAL ? '#00000000' : (dark ? '#0a0a0d' : '#f3efe3') });
    if (MATERIAL) opts.backgroundMaterial = 'acrylic';   // Windows 10 / 11 antiguo: fondo sólido del tema y winstate.material=false
  }
  else { opts.frame = false; opts.backgroundColor = dark ? '#0a0a0d' : '#f3efe3'; }   // Linux: sin marco, botones propios en la interfaz
  win = new BrowserWindow(opts);
  win.setMenuBarVisibility(false);
  // winstate = { max, full, material }: material=false → la interfaz pinta fondo sólido (sin acrylic/vibrancy)
  const sendState = () => { if (win && !win.isDestroyed()) win.webContents.send('winstate', { max: win.isMaximized(), full: win.isFullScreen(), material: MATERIAL }); };
  // Windows: al maximizar, restaurar o cambiar a pantalla completa el acrylic se pierde o se queda cuadrado → se vuelve a aplicar
  // volver a pedir 'acrylic' cuando ya «está» puesto no hace nada: se quita y se vuelve a poner, y se repite al acabar la animación de salir de pantalla completa
  const ponerMaterial = () => { try { if (!win || win.isDestroyed() || !win.setBackgroundMaterial) return; win.setBackgroundMaterial('none'); win.setBackgroundColor('#00000000'); setTimeout(() => { try { if (win && !win.isDestroyed()) win.setBackgroundMaterial('acrylic'); } catch {} }, 40); } catch {} };
  const reaplicar = (ev) => { if (!(IS_WIN && MATERIAL)) return; setTimeout(ponerMaterial, 60); if (/full-screen|restore|unmaximize/.test(ev)) setTimeout(ponerMaterial, 450); };
  for (const ev of ['maximize', 'unmaximize', 'restore', 'enter-full-screen', 'leave-full-screen']) win.on(ev, () => { sendState(); reaplicar(ev); });
  win.webContents.on('did-finish-load', sendState);
  for (const ev of ['show', 'restore']) win.on(ev, () => { pingMotor(); });
  win.loadFile('index.html');
  win.once('ready-to-show', () => win.show());
  // diagnóstico: errores del preload y de la interfaz a ~/.zenai/zenai.log (y a la terminal)
  const LOG = path.join(require('os').homedir(), '.zenai', 'zenai.log');
  const log = (...a) => { const l = new Date().toISOString() + ' ' + a.join(' ') + '\n'; try { require('fs').mkdirSync(path.dirname(LOG), { recursive: true }); require('fs').appendFileSync(LOG, l); } catch {} process.stdout.write(l); };
  win.webContents.on('preload-error', (_e, p, err) => log('[preload]', p, err && err.stack || err));
  win.webContents.on('console-message', (_e, level, msg, line, src) => { if (level >= 2) log('[ui]', msg, src + ':' + line); });
  win.webContents.on('render-process-gone', (_e, d) => log('[ui caída]', JSON.stringify(d)));
  win.webContents.on('before-input-event', (_e, i) => { if (i.type === 'keyDown' && i.alt && (i.meta || i.control) && i.key.toLowerCase() === 'i') win.webContents.toggleDevTools(); });
  win.webContents.setWindowOpenHandler(({ url }) => { H.open(null, url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', e => e.preventDefault());
  let asking = false, closeOk = false;
  win.on('close', e => {                         // con descargas en curso se pregunta antes de salir
    if (closeOk || !pulls.size) return;
    e.preventDefault(); if (asking) return; asking = true;
    dialog.showMessageBox(win, { type: 'question', buttons: ['Salir', 'Seguir descargando'], defaultId: 1, cancelId: 1, message: 'Hay descargas en curso, ¿salir igualmente?', detail: 'Si sales, se cortan. Al volver a bajar el modelo se reanuda por donde iba.' })
      .then(r => { asking = false; if (r.response === 0) { closeOk = true; if (win) win.close(); } }).catch(() => { asking = false; });
  });
  win.on('closed', () => { win = null; });
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(() => {
    if (IS_WIN) app.setAppUserModelId('com.luckicla.zenai');
    if (IS_MAC) buildMacMenu();
    initUpdater();
    MEM.detectarNucleos().catch(() => {});        // núcleos físicos (hilos de Ollama); en Windows tarda, por eso en segundo plano
    createWindow();
    setInterval(pingMotor, 30000);                // vigilancia del motor (solo con la ventana visible)
    applyIcon(readJson(UIF, {}).logo);
    win.webContents.once('did-finish-load', () => ensureEngine());
  });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', () => { for (const p of pulls.values()) { clearTimeout(p.timer); if (p.ac) p.ac.abort(); } stopEngine(); });
  process.on('exit', stopEngine);
}
