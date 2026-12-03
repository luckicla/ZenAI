'use strict';
// ZenAI · puente con OpenCode (opencode.ai), el agente de programación de código abierto.
// Detección, instalación, configuración para Ollama (con el MCP de ZenAI), «opencode run --format json» y traducción
// de sus eventos al formato del chat ({ items: [{ message: { content, thinking } }] }). Sin Electron, para poder probarlo.
//
// No se toca la configuración del usuario (~/.config/opencode/opencode.json): ZenAI escribe la suya en ~/.zenai/opencode.json
// y se la pasa a OpenCode con OPENCODE_CONFIG (archivo) y OPENCODE_CONFIG_CONTENT (en línea); OpenCode las fusiona con la suya.
// Formato: OpenCode 1.x usa provider/options/mcp.<nombre>; OpenCode 2 usa providers/settings/mcp.servers, pero también lee
// el formato 1.x. Se escribe el de la versión detectada.
const fs = require('fs'), path = require('path'), os = require('os');
const { spawn, execFile } = require('child_process');

const IS_WIN = process.platform === 'win32';
const SCHEMA = 'https://opencode.ai/config.json';
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;
const qWin = s => '"' + String(s).replace(/"/g, '') + '"';
const qSh = s => "'" + String(s).replace(/'/g, "'\\''") + "'";

// ---------- dónde puede estar ----------
// PATH ampliado: una app abierta desde el Dock (macOS) o el menú no hereda el PATH de la terminal, y el paquete de npm
// de OpenCode es un script de node: sin /opt/homebrew/bin o ~/.nvm en el PATH no arranca.
function nvmBins(home) {
  const d = path.join(home, '.nvm', 'versions', 'node');
  try { return fs.readdirSync(d).sort((a, b) => b.localeCompare(a, 'en', { numeric: true })).slice(0, 2).map(v => path.join(d, v, 'bin')); } catch { return []; }
}
function entorno(env = process.env, { home = os.homedir(), plat = process.platform } = {}) {
  const sep = plat === 'win32' ? ';' : ':', k = plat === 'win32' ? (Object.keys(env).find(x => x.toUpperCase() === 'PATH') || 'Path') : 'PATH';
  const extra = plat === 'win32'
    ? [path.join(env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'npm'), path.join(home, 'scoop', 'shims'), path.join(home, '.zenai', 'opencode'), path.join(home, '.opencode', 'bin'), path.join(env.ProgramFiles || 'C:\\Program Files', 'nodejs')]
    : [path.join(home, '.opencode', 'bin'), path.join(home, '.zenai', 'opencode', 'bin'), path.join(home, '.local', 'bin'), path.join(home, '.npm-global', 'bin'), path.join(home, '.bun', 'bin'), ...nvmBins(home), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin'];
  const ya = String(env[k] || '').split(sep).filter(Boolean);
  return { ...env, [k]: [...ya, ...extra.filter(d => !ya.includes(d))].join(sep) };
}
// busca un ejecutable en el PATH dado (como «which»/«where», sin lanzar nada)
function buscarEnPath(nombre, env = process.env, plat = process.platform) {
  const w = plat === 'win32', k = w ? (Object.keys(env).find(x => x.toUpperCase() === 'PATH') || 'Path') : 'PATH';
  const exts = w ? ['.exe', '.cmd', '.bat', ''] : [''];
  for (const d of String(env[k] || '').split(w ? ';' : ':').filter(Boolean)) {
    for (const e of exts) {
      const f = path.join(d, nombre + e);
      try { const st = fs.statSync(f); if (st.isFile() && (w || (st.mode & 0o111))) return f; } catch {}
    }
  }
  return null;
}
function candidatos({ home = os.homedir(), plat = process.platform, env = process.env } = {}) {
  if (plat === 'win32') {
    const ad = env.APPDATA || path.join(home, 'AppData', 'Roaming');
    return [path.join(ad, 'npm', 'opencode.cmd'), path.join(home, 'scoop', 'shims', 'opencode.exe'), path.join(env.ProgramData || 'C:\\ProgramData', 'chocolatey', 'bin', 'opencode.exe'),
      path.join(home, '.zenai', 'opencode', 'opencode.cmd'), path.join(home, '.opencode', 'bin', 'opencode.exe')];
  }
  return [path.join(home, '.opencode', 'bin', 'opencode'), path.join(home, '.zenai', 'opencode', 'bin', 'opencode'), path.join(home, '.local', 'bin', 'opencode'),
    path.join(home, '.npm-global', 'bin', 'opencode'), path.join(home, '.bun', 'bin', 'opencode'), '/opt/homebrew/bin/opencode', '/usr/local/bin/opencode', '/usr/bin/opencode'];
}
// Windows: el atajo de npm (opencode.cmd) necesita cmd.exe, que rompe los mensajes con saltos de línea o comillas.
// Si el binario nativo está al lado (node_modules/opencode-windows-*/bin/opencode.exe), se usa ese.
function resolverWin(bin) {
  if (!/\.(cmd|bat)$/i.test(bin)) return bin;
  const d = path.dirname(bin), nm = [path.join(d, 'node_modules', 'opencode-ai', 'node_modules'), path.join(d, 'node_modules')];
  for (const base of nm) for (const p of ['opencode-windows-x64', 'opencode-windows-x64-baseline', 'opencode-windows-arm64']) {
    const f = path.join(base, p, 'bin', 'opencode.exe'); if (fs.existsSync(f)) return f;
  }
  return bin;
}
// cómo lanzar un binario: los .cmd/.bat de Windows van por cmd.exe (con comillas y sin saltos de línea)
function prepararSpawn(bin, args, plat = process.platform) {
  if (plat === 'win32' && /\.(cmd|bat)$/i.test(bin)) {
    const a = args.map(x => String(x).replace(/\r?\n/g, ' ')).map(x => (/^[\w./:,=@-]+$/.test(x) ? x : qWin(x.replace(/[%^&|<>]/g, ' '))));
    return { cmd: qWin(bin), args: a, shell: true };
  }
  return { cmd: bin, args, shell: false };
}
// ejecuta y recoge la salida: → { code, out, err }
function ejecutarSimple(bin, args, { env = entorno(), timeout = 15000, cwd } = {}) {
  return new Promise(res => {
    const s = prepararSpawn(bin, args);
    try {
      execFile(s.cmd, s.args, { env, cwd, timeout, shell: s.shell, windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (e, so, se) =>
        res({ code: e ? (typeof e.code === 'number' ? e.code : -1) : 0, out: String(so || '').replace(ANSI, ''), err: String(se || (e && !so ? e.message : '') || '').replace(ANSI, '') }));
    } catch (e) { res({ code: -1, out: '', err: e.message }); }
  });
}
const leerVersion = t => { const m = /(\d+)\.(\d+)\.(\d+)/.exec(String(t || '')); return m ? { version: m[0], major: +m[1] } : null; };
// → { bin, version, major } o null
async function detectar({ home = os.homedir(), env = entorno(), plat = process.platform } = {}) {
  const lista = [process.env.OPENCODE_BIN, buscarEnPath('opencode', env, plat), ...candidatos({ home, plat, env })].filter(Boolean);
  for (const c of lista) {
    try { if (!fs.statSync(c).isFile()) continue; } catch { continue; }
    const bin = plat === 'win32' ? resolverWin(c) : c;
    const r = await ejecutarSimple(bin, ['--version'], { env, timeout: 20000 });
    const v = leerVersion(r.out) || leerVersion(r.err);
    if (v) return { bin, ...v };
  }
  return null;
}
// qué admite «opencode run» (según su --help): versiones viejas no tienen --format
function capacidades(ayuda) {
  const t = String(ayuda || '');
  return { json: /--format\b/.test(t), sesion: /--session\b/.test(t), continuar: /--continue\b/.test(t), modelo: /--model\b/.test(t), dir: /--dir\b/.test(t) };
}

// ---------- instalar ----------
// Pasos en orden: el primero que termine bien gana. npm si hay Node (sin permisos de administrador: si -g falla, en ~/.zenai/opencode);
// si no, el script oficial (Mac y Linux) o scoop/choco (Windows).
function planInstalacion({ plat = process.platform, npm = null, curl = null, bash = null, scoop = null, choco = null, home = os.homedir() } = {}) {
  const p = [], local = path.join(home, '.zenai', 'opencode');
  if (npm) {
    p.push({ cmd: npm, args: ['install', '-g', 'opencode-ai@latest'], texto: 'npm install -g opencode-ai' });
    p.push({ cmd: npm, args: ['install', '-g', '--prefix', local, 'opencode-ai@latest'], texto: 'npm install -g --prefix ' + local + ' opencode-ai', siFalla: true });
  }
  if (plat !== 'win32' && curl && bash) p.push({ cmd: bash, args: ['-c', 'curl -fsSL https://opencode.ai/install | bash'], texto: 'curl -fsSL https://opencode.ai/install | bash' });
  if (plat === 'win32' && scoop) p.push({ cmd: scoop, args: ['install', 'opencode'], texto: 'scoop install opencode' });
  if (plat === 'win32' && choco) p.push({ cmd: choco, args: ['install', 'opencode', '-y'], texto: 'choco install opencode -y' });
  return p;
}
// ejecuta los pasos mostrando cada línea con log(); → { ok, paso }
async function instalar({ pasos, env = entorno(), log = () => {}, signal } = {}) {
  if (!pasos || !pasos.length) throw new Error(IS_WIN ? 'Para instalar OpenCode hace falta Node.js (nodejs.org) o scoop. Instala Node.js y vuelve a pulsar Instalar.' : 'No encuentro npm ni curl para instalar OpenCode. Instala Node.js (nodejs.org) y vuelve a pulsar Instalar.');
  for (const paso of pasos) {
    log('$ ' + paso.texto);
    const code = await new Promise(fin => {
      const s = prepararSpawn(paso.cmd, paso.args);
      let p; try { p = spawn(s.cmd, s.args, { env: { ...env, CI: '1', NO_COLOR: '1', npm_config_fund: 'false', npm_config_audit: 'false' }, shell: s.shell, windowsHide: true }); } catch (e) { log(e.message); return fin(-1); }
      if (signal) signal.addEventListener('abort', () => { try { p.kill(); } catch {} });
      const linea = d => String(d).replace(ANSI, '').split(/\r?\n|\r/).map(x => x.trimEnd()).filter(Boolean).forEach(x => log(x));
      p.stdout.on('data', linea); p.stderr.on('data', linea);
      p.on('error', e => { log(e.message); fin(-1); });
      p.on('close', c => fin(c));
    });
    if (signal && signal.aborted) return { ok: false, cancelado: true };
    if (code === 0) return { ok: true, paso };
    log('(terminó con código ' + code + ')');
  }
  return { ok: false };
}

// ---------- modelos ----------
// Principal: el más capaz que vaya fluido (≥ 10 palabras/s) en este equipo. Pequeño (títulos, resúmenes): coder 7b.
const PRINCIPALES = [{ tag: 'qwen3-coder:30b', disco_gb: 19, params: '30B (MoE)' }, { tag: 'qwen2.5-coder:14b', disco_gb: 9, params: '14B' }, { tag: 'qwen2.5-coder:7b', disco_gb: 4.7, params: '7B' }];
const PEQUENOS = [{ tag: 'qwen2.5-coder:7b', disco_gb: 4.7, params: '7B' }, { tag: 'qwen2.5-coder:3b', disco_gb: 1.9, params: '3B' }, { tag: 'qwen2.5-coder:1.5b', disco_gb: 1, params: '1.5B' }];
const NO_CHAT = /embed|bge-|minilm|nomic|snowflake-arctic|mxbai|rerank/i;
const sinLatest = t => String(t || '').replace(/:latest$/, '');
const mismo = (a, b) => sinLatest(a) === sinLatest(b);
// estimaciones: { tag: { tps, cabe, nivel } | null } (de equipo:estimar). instalados: nombres de /api/tags.
function recomendar({ estimaciones = {}, instalados = [] } = {}) {
  const e = t => estimaciones[t];
  const sinDatos = PRINCIPALES.every(m => !e(m.tag));
  const fluido = m => { const x = e(m.tag); return x && x.cabe && x.tps >= 10; };
  const cabe = m => { const x = e(m.tag); return x && x.cabe; };
  const principal = sinDatos ? 'qwen2.5-coder:14b' : (PRINCIPALES.find(fluido) || PRINCIPALES.slice(1).find(cabe) || PRINCIPALES[2]).tag;
  // si el 7b no va fluido, uno más pequeño; si el principal ya es el 7b, el mismo (no hay que cambiar de modelo en memoria)
  const pequeno = sinDatos || principal === 'qwen2.5-coder:7b' || fluido(PEQUENOS[0]) ? 'qwen2.5-coder:7b' : (PEQUENOS.slice(1).find(fluido) || PEQUENOS[2]).tag;
  const hay = t => instalados.some(i => mismo(i, t));
  return { principal, pequeno, faltan: [...new Set([principal, pequeno])].filter(t => !hay(t)), tps: e(principal) ? e(principal).tps : null };
}
// variante ligera con contexto amplio: qwen2.5-coder:14b → qwen2.5-coder:14b-ctx32k (misma copia de los pesos)
function nombreContexto(tag, ctx) {
  const t = String(tag || ''), k = Math.round(ctx / 1024) + 'k';
  const i = t.lastIndexOf(':'), slash = t.lastIndexOf('/');
  const [nom, et] = i > slash ? [t.slice(0, i), t.slice(i + 1)] : [t, 'latest'];
  return nom + ':' + et.replace(/-ctx\d+k$/, '') + '-ctx' + k;
}
const esVarianteCtx = t => /-ctx\d+k$/.test(String(t || ''));
const modelosChat = instalados => [...new Set((instalados || []).map(String).filter(t => t && !NO_CHAT.test(t)))];

// ---------- configuración ----------
function baseURL(host) { try { const u = new URL(host || 'http://127.0.0.1:11434'); return u.origin + '/v1'; } catch { return 'http://127.0.0.1:11434/v1'; } }
const esObj = x => x && typeof x === 'object' && !Array.isArray(x);
// fusión profunda: los objetos se mezclan, las listas y los valores se sustituyen (como hace OpenCode con sus capas)
function fusionar(a, b) {
  if (!esObj(a) || !esObj(b)) return b === undefined ? a : b;
  const r = { ...a };
  for (const k of Object.keys(b)) if (b[k] !== undefined) r[k] = esObj(a[k]) && esObj(b[k]) ? fusionar(a[k], b[k]) : b[k];
  return r;
}
// permisos del chat: con carpeta, puede editar dentro de ella; nunca ejecutar órdenes ni salir de la carpeta
function permisos(formato, { editar = false } = {}) {
  if (formato === 'v2') return { permissions: [{ action: 'edit', effect: editar ? 'allow' : 'deny' }, { action: 'shell', effect: 'deny' }, { action: 'external_directory', effect: 'deny' }] };
  return { permission: { edit: editar ? 'allow' : 'deny', bash: 'deny', webfetch: 'allow' } };
}
// o: { formato: 'v1'|'v2', host, modelos: [tags], principal, pequeno, contexto, mcp: { command: [..], environment: {..} }, mcpExtra: { nombre: servidor ya en el formato } }
function construirConfig(o = {}) {
  const formato = o.formato === 'v2' ? 'v2' : 'v1', ctx = +o.contexto || 0;
  const lista = modelosChat([...(o.modelos || []), o.principal, o.pequeno].filter(Boolean));
  const limite = t => (ctx && (mismo(t, o.principal) || mismo(t, o.pequeno)) ? { limit: { context: ctx, output: Math.min(16384, Math.max(2048, Math.round(ctx / 4))) } } : {});
  const ref = t => 'ollama/' + t;
  const c = { $schema: SCHEMA };
  if (formato === 'v2') {
    const models = {}; for (const t of lista) models[t] = { name: t, ...limite(t) };
    c.providers = { ollama: { settings: { baseURL: baseURL(o.host) }, models } };
    if (o.principal) c.model = ref(o.principal);
    if (o.pequeno) c.agents = { title: { model: ref(o.pequeno) } };
    if (o.mcp) c.mcp = { servers: { zenai: { type: 'local', command: o.mcp.command, ...(o.mcp.environment ? { environment: o.mcp.environment } : {}) } } };
    for (const [n, srv] of Object.entries(o.mcpExtra || {})) if (srv && n !== 'zenai') { c.mcp = c.mcp || { servers: {} }; c.mcp.servers[n] = srv; }
  } else {
    const models = {}; for (const t of lista) models[t] = { name: t, tool_call: true, ...limite(t) };
    c.provider = { ollama: { npm: '@ai-sdk/openai-compatible', name: 'Ollama (ZenAI)', options: { baseURL: baseURL(o.host) }, models } };
    if (o.principal) c.model = ref(o.principal);
    if (o.pequeno) c.small_model = ref(o.pequeno);
    if (o.mcp) c.mcp = { zenai: { type: 'local', command: o.mcp.command, ...(o.mcp.environment ? { environment: o.mcp.environment } : {}), enabled: true } };
    for (const [n, srv] of Object.entries(o.mcpExtra || {})) if (srv && n !== 'zenai') { c.mcp = c.mcp || {}; c.mcp[n] = srv; }
  }
  return c;
}
// variables de entorno para lanzar OpenCode con la configuración de ZenAI (sin tocar la del usuario)
function entornoConfig({ archivo, config, extra } = {}) {
  const e = {};
  if (archivo) e.OPENCODE_CONFIG = archivo;
  const en = extra ? fusionar(config || {}, extra) : config;
  if (en) e.OPENCODE_CONFIG_CONTENT = JSON.stringify(en);
  return e;
}

// ---------- abrir en una terminal ----------
function scriptTerminal({ plat = process.platform, bin, dir, env = {} } = {}) {
  if (plat === 'win32') {
    const pc = s => String(s).replace(/%/g, '%%');
    return '@echo off\r\nchcp 65001 >nul\r\ntitle OpenCode (ZenAI)\r\ncd /d "' + pc(dir) + '"\r\n' +
      Object.entries(env).map(([k, v]) => 'set "' + k + '=' + pc(v) + '"').join('\r\n') + '\r\n"' + pc(bin) + '"\r\n';
  }
  return '#!/bin/sh\n# ZenAI: abre OpenCode con tus modelos locales\ncd ' + qSh(dir) + ' || exit 1\n' + Object.entries(env).map(([k, v]) => 'export ' + k + '=' + qSh(v)).join('\n') + '\n' +
    qSh(bin) + '\necho\nprintf "OpenCode se ha cerrado. Pulsa Intro para cerrar esta ventana. "\nread _ZEN\n';
}
// órdenes posibles para abrir la terminal, en orden de preferencia (en Linux se prueba la siguiente si una no existe)
function comandoTerminal({ plat = process.platform, script, dir } = {}) {
  if (plat === 'win32') return [{ cmd: 'cmd.exe', args: ['/c', 'start', '"OpenCode"', 'cmd.exe', '/k', '"' + script + '"'], opts: { cwd: dir, windowsVerbatimArguments: true, detached: true } }];
  if (plat === 'darwin') {
    const as = String(script).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    return [{ cmd: 'osascript', args: ['-e', 'tell application "Terminal" to do script "sh " & quoted form of "' + as + '"', '-e', 'tell application "Terminal" to activate'], opts: {} }];
  }
  const sh = ['sh', script];
  return [['x-terminal-emulator', ['-e', ...sh]], ['gnome-terminal', ['--', ...sh]], ['konsole', ['-e', ...sh]], ['xfce4-terminal', ['-x', ...sh]],
    ['kitty', sh], ['alacritty', ['-e', ...sh]], ['tilix', ['-e', sh.join(' ')]], ['xterm', ['-e', ...sh]]].map(([cmd, args]) => ({ cmd, args, opts: { cwd: dir, detached: true } }));
}

// ---------- chat: «opencode run --format json» ----------
function argsRun({ prompt, modelo, sesion, cap = { json: true, sesion: true, modelo: true } } = {}) {
  let p = String(prompt || '');
  if (/^\s*-/.test(p)) p = ' ' + p;                 // que no lo tome por una opción
  return ['run', ...(cap.json !== false ? ['--format', 'json'] : []), ...(modelo && cap.modelo !== false ? ['--model', 'ollama/' + modelo] : []), ...(sesion && cap.sesion !== false ? ['--session', sesion] : []), p];
}
const SESION_OK = /^[\w.-]{4,120}$/;
const clip = (s, n) => { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const NOMBRES = { read: 'Leer', write: 'Escribir', edit: 'Editar', multiedit: 'Editar', patch: 'Cambiar', bash: 'Ejecutar', shell: 'Ejecutar', grep: 'Buscar', glob: 'Buscar archivos', list: 'Listar', ls: 'Listar', webfetch: 'Leer web', websearch: 'Buscar en internet', todowrite: 'Lista de tareas', todoread: 'Lista de tareas', task: 'Subtarea', lsp_diagnostics: 'Revisar errores' };
function etiqueta(nombre, entrada, titulo) {
  const n = String(nombre || 'herramienta'), a = esObj(entrada) ? entrada : {};
  const arg = a.filePath || a.file_path || a.path || a.pattern || a.command || a.url || a.query || a.consulta || a.description || titulo || '';
  const zen = /^zenai[_:.-]+/i.test(n) ? 'ZenAI · ' + n.replace(/^zenai[_:.-]+/i, '') : null;
  const base = zen || NOMBRES[n.toLowerCase()] || n;
  return clip(base + (arg ? ': ' + String(arg).replace(/\s+/g, ' ') : ''), 140);
}
// traduce las líneas de «--format json» (una por evento). Es defensivo: lo que no entiende no rompe nada.
// Acciones: texto · pensando · herramienta · sesion · paso · error · bruto (línea que no es JSON) · otro (JSON sin tipo conocido)
function crearTraductor() {
  const vistos = new Map();
  const st = { sid: '', reconocidos: 0, tokens: { input: 0, output: 0, cache: 0 }, razon: '', error: '' };
  const delta = (id, t) => {                          // un mismo trozo puede llegar entero cada vez o por partes
    if (!id) return t;
    const prev = vistos.get(id) || '';
    if (prev && t.startsWith(prev)) { vistos.set(id, t); return t.slice(prev.length); }
    vistos.set(id, prev + t); return t;
  };
  const num = x => (typeof x === 'number' && isFinite(x) ? x : 0);
  function parte(p, tipoEv) {
    const k = String(p.type || '').toLowerCase().replace(/_/g, '-'), te = String(tipoEv || '').toLowerCase();
    if (k === 'text' || (!k && te === 'text')) {
      if (p.synthetic || p.ignored) return [];
      const t = typeof p.text === 'string' ? p.text : typeof p.content === 'string' ? p.content : '';
      const d = delta(p.id, t); return d ? [{ tipo: 'texto', texto: d }] : [];
    }
    if (k === 'reasoning' || k === 'thinking' || te === 'reasoning') {
      const t = typeof p.text === 'string' ? p.text : ''; const d = delta(p.id ? 'r:' + p.id : '', t); return d ? [{ tipo: 'pensando', texto: d }] : [];
    }
    if (k === 'tool' || k === 'tool-use' || te === 'tool_use' || te === 'tool') {
      const s = esObj(p.state) ? p.state : {}, status = String(s.status || p.status || 'completed');
      const t = esObj(s.time) ? s.time : {}, nombre = p.tool || p.name || 'herramienta', entrada = esObj(s.input) ? s.input : esObj(p.input) ? p.input : {};
      const salida = s.output != null ? s.output : s.error != null ? s.error : p.output;
      return [{ tipo: 'herramienta', id: String(p.callID || p.callId || p.id || nombre), nombre: String(nombre), titulo: s.title ? String(s.title) : '', entrada,
        salida: salida == null ? '' : clip(typeof salida === 'string' ? salida : JSON.stringify(salida), 6000),
        estado: /error|fail/i.test(status) ? 'err' : /pending|running/i.test(status) ? 'run' : 'ok', ms: num(t.end) && num(t.start) ? Math.max(0, t.end - t.start) : 0 }];
    }
    if (k === 'step-finish' || te === 'step_finish') {
      const tk = esObj(p.tokens) ? p.tokens : {};
      st.tokens.input += num(tk.input); st.tokens.output += num(tk.output) + num(tk.reasoning); st.tokens.cache += esObj(tk.cache) ? num(tk.cache.read) : 0;
      if (p.reason) st.razon = String(p.reason);
      return [{ tipo: 'paso', razon: st.razon }];
    }
    if (k === 'step-start' || te === 'step_start') return [{ tipo: 'paso', razon: '' }];
    return null;
  }
  function mensajeError(e) {
    if (typeof e === 'string') return e;
    if (!esObj(e)) return 'Error de OpenCode';
    return String((esObj(e.data) && e.data.message) || e.message || e.name || JSON.stringify(e)).slice(0, 600);
  }
  function linea(l) {
    const s = String(l == null ? '' : l).replace(ANSI, '').trim();
    if (!s) return [];
    let ev; try { ev = JSON.parse(s); } catch { return [{ tipo: 'bruto', texto: s }]; }
    if (!esObj(ev)) return [{ tipo: 'bruto', texto: s }];
    const out = [], pr = esObj(ev.properties) ? ev.properties : {};
    const p = esObj(ev.part) ? ev.part : esObj(pr.part) ? pr.part : null;
    const sid = [ev.sessionID, ev.sessionId, ev.session_id, p && p.sessionID, pr.sessionID, esObj(pr.info) && pr.info.sessionID].find(x => typeof x === 'string' && SESION_OK.test(x));
    if (sid && sid !== st.sid) { st.sid = sid; out.push({ tipo: 'sesion', id: sid }); }
    const tipo = String(ev.type || '');
    if (tipo === 'error' || /\.error$/.test(tipo) || (ev.error && !p)) {
      st.reconocidos++; const m = mensajeError(ev.error || pr.error || ev.message); st.error = m; out.push({ tipo: 'error', mensaje: m }); return out;
    }
    if (p) { const a = parte(p, tipo); if (a) { st.reconocidos++; return out.concat(a); } }
    if (typeof ev.text === 'string' && /text|message|assistant|delta/i.test(tipo)) { st.reconocidos++; out.push({ tipo: 'texto', texto: delta(ev.id || '', ev.text) }); return out; }
    out.push({ tipo: 'otro', texto: s });
    return out;
  }
  return { linea, estado: st };
}
// acción → trozo para el chat (mismo formato que Ollama; las herramientas van en message.ztool, para las tarjetas)
function aTrozo(a) {
  if (a.tipo === 'texto' && a.texto) return { message: { role: 'assistant', content: a.texto } };
  if (a.tipo === 'pensando' && a.texto) return { message: { role: 'assistant', content: '', thinking: a.texto } };
  if (a.tipo === 'herramienta') return { message: { role: 'assistant', content: '', ztool: { key: a.id, name: a.nombre, label: etiqueta(a.nombre, a.entrada, a.titulo), status: a.estado, args: a.entrada, out: a.salida, ...(a.estado === 'err' ? { err: clip(a.salida || 'Error', 300) } : {}), ms: a.ms, oc: true } } };
  return null;
}
// lanza opencode y traduce. send({ items }) por cada trozo. → { code, err, sid, tokens, razon, error, reconocidos, bruto }
function ejecutarOpenCode({ bin, args, cwd, env, send, signal, spawnFn = spawn }) {
  return new Promise(fin => {
    const s = prepararSpawn(bin, args);
    let p; try { p = spawnFn(s.cmd, s.args, { cwd, env, shell: s.shell, windowsHide: true }); } catch (e) { return fin({ code: -1, err: e.message, sid: '', tokens: {}, reconocidos: 0, bruto: '' }); }
    if (signal) signal.addEventListener('abort', () => { try { p.kill(); } catch {} });
    const T = crearTraductor(); let buf = '', err = '', bruto = '', otros = '', algoDeTexto = false, acabado = false;
    const linea = l => {
      for (const a of T.linea(l)) {
        if (a.tipo === 'bruto') { if (bruto.length < 20000) bruto += a.texto + '\n'; continue; }
        if (a.tipo === 'otro') { if (otros.length < 20000) otros += a.texto + '\n'; continue; }
        const it = aTrozo(a); if (it) { if (a.tipo === 'texto') algoDeTexto = true; send({ items: [it] }); }
      }
    };
    p.stdout.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); linea(l); } });
    p.stderr.on('data', d => { err += d; if (err.length > 20000) err = err.slice(-20000); });
    if (p.stdin) { p.stdin.on('error', () => {}); p.stdin.end(); }
    const terminar = code => {
      if (acabado) return; acabado = true;
      if (buf.trim()) linea(buf);
      const st = T.estado;
      // formato inesperado: se enseña lo que haya escrito, tal cual, en vez de una respuesta vacía
      if (!st.reconocidos && !algoDeTexto && (bruto.trim() || otros.trim())) send({ items: [{ message: { role: 'assistant', content: (bruto || otros).trim() } }] });
      fin({ code, err: err.replace(ANSI, ''), sid: st.sid, tokens: st.tokens, razon: st.razon, error: st.error, reconocidos: st.reconocidos, bruto: bruto.trim() });
    };
    p.on('error', e => { err += e.message; terminar(-1); });
    p.on('close', code => terminar(code));
  });
}
// error de OpenCode → mensaje en español
function errorAmable(m) {
  const t = String(m || '').replace(ANSI, '').trim();
  if (/ECONNREFUSED|connect|fetch failed|11434/i.test(t)) return 'OpenCode no llega a Ollama. Comprueba que el motor de ZenAI está encendido. (' + clip(t, 200) + ')';
  if (/model.*not found|ProviderModelNotFound|ModelNotFound|unknown model/i.test(t)) return 'OpenCode no encuentra el modelo. Ve a Ajustes › Agentes y pulsa Reconfigurar. (' + clip(t, 200) + ')';
  if (/unknown (option|argument)|unrecognized/i.test(t)) return 'Tu versión de OpenCode no entiende alguna opción. Actualízala desde Ajustes › Agentes. (' + clip(t, 200) + ')';
  if (/does not support tools|tool.*not supported/i.test(t)) return 'Ese modelo no admite herramientas y OpenCode las necesita. Elige un modelo coder (qwen2.5-coder, qwen3-coder) en Ajustes › Agentes.';
  return clip(t.split('\n').filter(Boolean).slice(-4).join(' '), 600) || 'OpenCode terminó con error.';
}

module.exports = {
  SCHEMA, PRINCIPALES, PEQUENOS, entorno, buscarEnPath, candidatos, resolverWin, prepararSpawn, ejecutarSimple, leerVersion, detectar, capacidades,
  planInstalacion, instalar, recomendar, nombreContexto, esVarianteCtx, modelosChat, baseURL, fusionar, permisos, construirConfig, entornoConfig,
  scriptTerminal, comandoTerminal, argsRun, etiqueta, crearTraductor, aTrozo, ejecutarOpenCode, errorAmable, SESION_OK,
};
