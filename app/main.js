'use strict';
const { app, BrowserWindow, ipcMain, dialog, shell, nativeTheme, clipboard, nativeImage, Menu, net, desktopCapturer, screen, systemPreferences } = require('electron');
const path = require('path'), fs = require('fs'), os = require('os'), crypto = require('crypto');
const { spawn, execFile } = require('child_process');
const { Readable } = require('stream');

const VERSION = require('./package.json').version;
const REPO = 'luckicla/ZenAI';
const UA = 'ZenAI/' + VERSION;
app.setName('ZenAI');                            // nombre visible en menú, Dock y barra de tareas (antes de userData y del lock)
const IS_MAC = process.platform === 'darwin', IS_WIN = process.platform === 'win32';
const DEF_HOST = 'http://127.0.0.1:11434';
const DEFAULTS = { modelo: 'llama3.2:3b', ahorro: true, sistema: '', temp: 0.7, host: DEF_HOST, memoria: 'q8', sinCensuraPrimero: true };
const MEM = require('./memoria.js');             // reglas de RAM del contrato v1.1 (lógica pura)
const CAT_URL = 'https://raw.githubusercontent.com/luckicla/ZenAI/main/catalog/modelos.json';
const LOGOS = ['loto', 'loto-pixel', 'enso', 'cairn', 'z-red', 'recorte'];
const API_OK = new Set(['/api/tags', '/api/chat', '/api/pull', '/api/delete', '/api/create', '/api/version', '/api/ps']);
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
function setCfg(patch) {
  const cur = readJson(CFGF, {});                // se conserva lo que haya escrito la CLI
  for (const k of Object.keys(DEFAULTS)) if (k in patch) cur[k] = patch[k];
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
    env: { ...process.env, OLLAMA_ORIGINS: '*', OLLAMA_KEEP_ALIVE: save ? '1m' : '5m', OLLAMA_NUM_PARALLEL: '1', OLLAMA_MAX_LOADED_MODELS: '1',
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
// NDJSON en streaming: se agrupan los trozos cada 60 ms para no saturar el IPC
async function runStream(sender, id, p, body, pre) {
  const ac = new AbortController(); streams.set(id, ac);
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
    if (!r.ok) { let m = ''; try { m = (await r.json()).error; } catch {} throw new Error(m || 'HTTP ' + r.status); }
    const dec = new TextDecoder(); let buf = '';
    for await (const chunk of Readable.fromWeb(r.body)) {
      buf += dec.decode(chunk, { stream: true });
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (line) { try { batch.push(JSON.parse(line)); } catch {} }
      }
      if (!timer) timer = setTimeout(() => flush(), 60);
    }
    flush({ done: true });
  } catch (e) {
    flush(ac.signal.aborted ? { done: true, aborted: true } : { done: true, error: e.message });
  } finally { streams.delete(id); }
}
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
function memAvailable() {                        // Linux: MemAvailable (en bytes); en el resto no hay dato fiable
  if (process.platform !== 'linux') return 0;
  try { const m = /MemAvailable:\s+(\d+)\s*kB/.exec(fs.readFileSync('/proc/meminfo', 'utf8')); return m ? +m[1] * 1024 : 0; } catch { return 0; }
}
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
  const ramTotal = os.totalmem(), avail = memAvailable();
  const out = { num_ctx: cfg.ahorro ? 4096 : 8192, ctx_max: null, kvBytesToken: null, ramTotal: +(ramTotal / GB).toFixed(2), modeloGB: null, kv, kvPedido: MEM.kvOk(cfg.memoria), motorPropio: propio, ahorro: !!cfg.ahorro, remoto: !local, ctx_ram: null };
  if (!name) return out;
  try {
    const [show, tags] = await Promise.all([showModel(name), oll('/api/tags').catch(() => ({}))]);
    const m = MEM.leerModelo(show.model_info), t = (tags.models || []).find(x => x.name === name || x.model === name);
    const bytes = t ? t.size : (m.params ? m.params * 0.6 : 0);          // sin tamaño: ~4.8 bits por parámetro
    out.ctx_max = m.ctxMax || null; out.modeloGB = bytes ? +(bytes / GB).toFixed(2) : null;
    const bt = MEM.kvBytesToken(m, kv); out.kvBytesToken = bt || null;
    if (!local) { if (m.ctxMax) out.num_ctx = Math.min(out.num_ctx, Math.floor(m.ctxMax / 1024) * 1024 || out.num_ctx); return out; }   // RAM del equipo remoto: se desconoce
    const base = { m, kv, ramTotal, memAvail: avail, modeloBytes: bytes };
    const n = MEM.numCtx({ ...base, ahorro: false });
    if (n) { out.ctx_ram = n; out.num_ctx = cfg.ahorro ? Math.min(n, 8192) : n; }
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
  const res = j ? { ...catLimpio(j), origen, ram } : { modelos: [], origen: 'ninguno', ram };
  if (j) catMem = { t: Date.now(), j: res };
  return res;
}

// ---------- IPC ----------
const H = {
  version: () => VERSION,
  'cfg:get': () => getCfg(),
  'cfg:set': p => {
    const antes = getCfg().memoria, r = setCfg(p || {});
    if (p && 'memoria' in p && r.memoria !== antes && startedByUs && ollamaProc) restartEngine().catch(() => {});   // solo si lo arrancó ZenAI
    return r;
  },
  'mem:plan': (_e, modelo) => memPlan(typeof modelo === 'string' ? modelo : ''),
  'catalog:get': (_e, force) => getCatalog(!!force),
  'ui:get': () => readJson(UIF, {}),
  'ui:set': o => { writeSafe(UIF, o || {}); return true; },
  'icon:set': (_e, id) => applyIcon(String(id || '')),
  'chats:get': () => readJson(CHATS(), []),
  'chats:set': c => { writeSafe(CHATS(), Array.isArray(c) ? c : []); return true; },
  'engine:status': () => engine,
  'engine:start': async () => { await ensureEngine(); return engine; },
  'install:ollama': e => installOllama(e.sender),
  'ollama': (_e, p, body, method) => oll(p, body, method),
  'stream': (e, id, p, body) => { if (!API_OK.has(p) || typeof id !== 'string') throw new Error('Ruta no permitida'); runStream(e.sender, id, p, body); return true; },
  'abort': (_e, id) => { const a = streams.get(id); if (a) a.abort(); return true; },
  'pick': async (_e, kind) => {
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
  'open': (_e, url) => {
    let u; try { u = new URL(url); } catch { return false; }
    if (u.protocol !== 'https:' || !LINK_OK.has(u.hostname)) return false;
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

// ---------- barra de título propia y actualizaciones (IPC; reciben el evento como primer argumento) ----------
const colorOk = c => typeof c === 'string' && /^(#[0-9a-f]{6}|rgba?\([\d.,\s]+\))$/i.test(c);
Object.assign(H, {
  'win:min': () => { if (win) win.minimize(); return true; },
  'win:max': () => { if (win) { if (win.isMaximized()) win.unmaximize(); else win.maximize(); } return true; },
  'win:close': () => { if (win) win.close(); return true; },
  'win:isMax': () => !!(win && win.isMaximized()),
  'win:overlay': (_e, o) => {                    // Windows: colores de los controles nativos según el tema
    if (!IS_WIN || !win || !o || !colorOk(o.color) || !colorOk(o.symbolColor) || !win.setTitleBarOverlay) return false;
    try { win.setTitleBarOverlay({ color: o.color, symbolColor: o.symbolColor, height: 40 }); return true; } catch { return false; }
  },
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
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false, spellcheck: false },
  };
  if (IS_MAC) Object.assign(opts, { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 16, y: 16 }, vibrancy: 'under-window', visualEffectState: 'active' });
  else if (IS_WIN) {                             // controles nativos de Windows sobre nuestra barra; el color lo actualiza 'win:overlay'
    const al = Math.min(100, Math.max(30, +ui.ga || 88)) / 100;
    Object.assign(opts, { titleBarStyle: 'hidden', backgroundMaterial: 'acrylic', titleBarOverlay: { color: (dark ? 'rgba(18,18,24,' : 'rgba(255,255,255,') + al + ')', symbolColor: dark ? '#ece6d6' : '#222222', height: 40 } });
  }
  else { opts.frame = false; opts.backgroundColor = dark ? '#0a0a0d' : '#f3efe3'; }   // Linux: sin marco, botones propios en la interfaz
  win = new BrowserWindow(opts);
  win.setMenuBarVisibility(false);
  const sendState = () => { if (win && !win.isDestroyed()) win.webContents.send('winstate', { max: win.isMaximized(), full: win.isFullScreen() }); };
  for (const ev of ['maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen']) win.on(ev, sendState);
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
  win.on('closed', () => { win = null; });
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(() => {
    if (IS_WIN) app.setAppUserModelId('com.luckicla.zenai');
    if (IS_MAC) buildMacMenu();
    initUpdater();
    createWindow();
    applyIcon(readJson(UIF, {}).logo);
    win.webContents.once('did-finish-load', () => ensureEngine());
  });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', stopEngine);
  process.on('exit', stopEngine);
}
