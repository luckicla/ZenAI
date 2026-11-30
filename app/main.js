'use strict';
const { app, BrowserWindow, ipcMain, dialog, shell, nativeTheme, clipboard, nativeImage } = require('electron');
const path = require('path'), fs = require('fs'), os = require('os'), crypto = require('crypto');
const { spawn, execFile } = require('child_process');
const { Readable } = require('stream');

const VERSION = require('./package.json').version;
const REPO = 'luckicla/ZenAI';
const UA = 'ZenAI/' + VERSION;
const IS_MAC = process.platform === 'darwin', IS_WIN = process.platform === 'win32';
const DEF_HOST = 'http://127.0.0.1:11434';
const DEFAULTS = { modelo: 'llama3.2:3b', ahorro: true, sistema: '', temp: 0.7, host: DEF_HOST };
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
      : ['/usr/local/bin/ollama', '/usr/bin/ollama'];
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
  const save = getCfg().ahorro;
  let spawnErr = null;
  ollamaProc = spawn(bin, ['serve'], {
    stdio: 'ignore', windowsHide: true,
    env: { ...process.env, OLLAMA_ORIGINS: '*', OLLAMA_KEEP_ALIVE: save ? '1m' : '5m', OLLAMA_NUM_PARALLEL: '1', OLLAMA_MAX_LOADED_MODELS: '1' },
  });
  startedByUs = true;
  ollamaProc.on('exit', () => { ollamaProc = null; });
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

// instalar Ollama: en macOS descarga el zip oficial; en Windows ejecuta OllamaSetup.exe en silencio
async function installOllama(sender) {
  if (!IS_MAC && !IS_WIN) { shell.openExternal('https://ollama.com/download'); return { manual: true }; }
  const send = d => { if (!sender.isDestroyed()) sender.send('install', d); };
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zenai-'));
  const file = path.join(tmpDir, IS_WIN ? 'OllamaSetup.exe' : 'Ollama-darwin.zip');
  try {
    const r = await fetch(IS_WIN ? 'https://ollama.com/download/OllamaSetup.exe' : 'https://ollama.com/download/Ollama-darwin.zip', { headers: { 'User-Agent': UA } });
    if (!r.ok) throw new Error('Descarga fallida (' + r.status + ')');
    const total = +r.headers.get('content-length') || 0;
    let got = 0, last = 0;
    const out = fs.createWriteStream(file);
    for await (const chunk of Readable.fromWeb(r.body)) {
      if (!out.write(chunk)) await new Promise(ok => out.once('drain', ok));
      got += chunk.length;
      if (Date.now() - last > 250) { last = Date.now(); send({ phase: 'download', got, total }); }
    }
    await new Promise(ok => out.end(ok));
    send({ phase: 'unzip' });
    let dest;
    if (IS_WIN) {
      await new Promise((ok, ko) => execFile(file, ['/VERYSILENT', '/NORESTART'], { windowsHide: true, timeout: 600000 }, e => e ? ko(new Error('El instalador de Ollama falló: ' + e.message)) : ok()));
      if (!findOllama()) await sleep(2000);      // el instalador puede tardar en dejar los archivos
      dest = path.dirname(findOllama() || '') || 'Windows';
    } else {
      dest = '/Applications';
      try { fs.accessSync(dest, fs.constants.W_OK); } catch { dest = path.join(os.homedir(), 'Applications'); fs.mkdirSync(dest, { recursive: true }); }
      await new Promise((ok, ko) => execFile('ditto', ['-x', '-k', file, dest], e => e ? ko(e) : ok()));
    }
    send({ phase: 'done', dest });
    await ensureEngine();
    return { ok: true, dest };
  } catch (e) {
    send({ phase: 'error', msg: e.message });
    return { error: e.message };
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
  return '#!/bin/sh\n# ZenAI: lanzador del comando zenai\nCLI=' + sh(cli) + '\nAPP=' + sh(process.execPath) + '\n' +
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
  const src = cliPath();
  if (!fs.existsSync(src)) return Promise.resolve({ error: 'No encuentro el comando (cli/zenai.js).' });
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

// ---------- actualizaciones (avisar, no instalar) ----------
const semver = v => String(v).replace(/^v/, '').split('.').map(n => parseInt(n) || 0);
const newer = (a, b) => { const x = semver(a), y = semver(b); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };
async function checkUpdate() {
  try {
    const r = await fetch('https://api.github.com/repos/' + REPO + '/releases/latest', { headers: { 'User-Agent': UA, Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(8000) });
    if (r.status === 404) return { current: VERSION, latest: null };
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const j = await r.json();
    return { current: VERSION, latest: j.tag_name, url: j.html_url, nueva: newer(j.tag_name, VERSION) };
  } catch (e) { return { current: VERSION, error: e.message }; }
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

// ---------- IPC ----------
const H = {
  version: () => VERSION,
  'cfg:get': () => getCfg(),
  'cfg:set': p => setCfg(p || {}),
  'ui:get': () => readJson(UIF, {}),
  'ui:set': o => { writeSafe(UIF, o || {}); return true; },
  'icon:set': (_e, id) => applyIcon(String(id || '')),
  'chats:get': () => readJson(CHATS(), []),
  'chats:set': c => { writeSafe(CHATS(), Array.isArray(c) ? c : []); return true; },
  'engine:status': () => engine,
  'engine:start': async () => { await ensureEngine(); return engine; },
  'install:ollama': (_e, ev) => installOllama(ev.sender),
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
  'update:check': () => checkUpdate(),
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
for (const k of ['version', 'cfg:get', 'cfg:set', 'ui:get', 'ui:set', 'chats:get', 'chats:set', 'engine:status', 'engine:start', 'copy', 'cli:install', 'update:check']) {
  const f = H[k]; H[k] = (_e, ...a) => f(...a);
}

// ---------- ventana ----------
function createWindow() {
  const ui = readJson(UIF, {});
  const dark = ui.scheme === 'light' ? false : ui.scheme === 'dark' ? true : nativeTheme.shouldUseDarkColors;
  if (ui.scheme === 'light' || ui.scheme === 'dark') nativeTheme.themeSource = ui.scheme;
  const opts = {
    width: 1080, height: 720, minWidth: 760, minHeight: 520, show: false,
    title: 'ZenAI', backgroundColor: '#00000000', transparent: IS_MAC,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false },
  };
  if (IS_MAC) Object.assign(opts, { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 16, y: 16 }, vibrancy: 'under-window', visualEffectState: 'active' });
  else if (IS_WIN) Object.assign(opts, { titleBarStyle: 'hidden', backgroundMaterial: 'acrylic', titleBarOverlay: { color: '#00000000', symbolColor: dark ? '#ece6d6' : '#222222', height: 40 } });
  else { opts.frame = true; opts.backgroundColor = '#0a0a0d'; }
  win = new BrowserWindow(opts);
  win.setMenuBarVisibility(false);
  win.loadFile('index.html');
  win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(({ url }) => { H.open(null, url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.on('closed', () => { win = null; });
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(() => {
    if (IS_WIN) app.setAppUserModelId('com.luckicla.zenai');
    createWindow();
    applyIcon(readJson(UIF, {}).logo);
    win.webContents.once('did-finish-load', () => ensureEngine());
  });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', stopEngine);
  process.on('exit', stopEngine);
}
