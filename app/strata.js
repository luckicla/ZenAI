'use strict';
// ZenAI · Strata (strata-mcp, Apache 2.0): memoria entre sesiones para los agentes, por MCP.
// Claude Code y OpenCode guardan decisiones, errores resueltos y datos con «store_memory» y los recuperan con «search_history»
// en sesiones posteriores. Todo queda en ~/.strata/strata.db, en este equipo. Sin Electron, para poder probarlo.
//
// - Se lanza con el Node del sistema (node + dist/cli.js), no con el de Electron: Strata usa better-sqlite3, un módulo nativo
//   compilado para el Node con el que se instaló. Así tampoco dependemos del PATH ni de los atajos .cmd de Windows.
// - GEMINI_API_KEY va vacío: Strata solo manda datos a Google si tiene esa clave, y ZenAI no sale de tu equipo.
// - La detección no ejecuta Strata: lee su package.json. Solo se ejecuta «node --version» para comprobar que es Node ≥ 20.
const fs = require('fs'), path = require('path'), os = require('os');
const OC = require('./opencode.js');                // entorno(), buscarEnPath(), ejecutarSimple(), instalar()

const PAQUETE = 'strata-mcp';
const MAYOR = 2;                                    // versión mayor con la que se ha probado la integración
const NODE_MIN = 20;
const NOMBRE = 'strata';                            // nombre del servidor MCP en Claude Code y OpenCode

// dónde puede estar el comando «strata» (npm -g normal o en ~/.zenai/strata si -g necesitó permisos)
function candidatos({ home = os.homedir(), plat = process.platform, env = process.env } = {}) {
  if (plat === 'win32') {
    const ad = env.APPDATA || path.join(home, 'AppData', 'Roaming');
    return [path.join(ad, 'npm', 'strata.cmd'), path.join(home, '.zenai', 'strata', 'strata.cmd')];
  }
  return [path.join(home, '.zenai', 'strata', 'bin', 'strata'), path.join(home, '.npm-global', 'bin', 'strata'), path.join(home, '.local', 'bin', 'strata'),
    '/opt/homebrew/bin/strata', '/usr/local/bin/strata', '/usr/bin/strata'];
}
// del comando «strata» a la carpeta del paquete (la que tiene package.json y dist/cli.js)
function carpetaPaquete(bin, plat = process.platform) {
  const posibles = [];
  if (plat === 'win32' || /\.(cmd|bat|ps1)$/i.test(bin)) {
    const d = path.dirname(bin);
    posibles.push(path.join(d, 'node_modules', PAQUETE));
  } else {
    try { posibles.push(path.dirname(path.dirname(fs.realpathSync(bin)))); } catch {}   // …/strata-mcp/dist/cli.js → …/strata-mcp
    const pre = path.dirname(path.dirname(bin));                                           // <prefijo>/bin/strata → <prefijo>/lib/node_modules
    posibles.push(path.join(pre, 'lib', 'node_modules', PAQUETE));
  }
  for (const p of posibles) {
    try {
      const pj = JSON.parse(fs.readFileSync(path.join(p, 'package.json'), 'utf8'));
      if (pj.name === PAQUETE && fs.existsSync(path.join(p, 'dist', 'cli.js'))) return { dir: p, version: String(pj.version || '') };
    } catch {}
  }
  return null;
}
const leerVersion = t => { const m = /(\d+)\.(\d+)\.(\d+)/.exec(String(t || '')); return m ? { version: m[0], major: +m[1] } : null; };

// → { bin, dir, cli, version, major, node, nodeVersion, nodeOk, compatible } o null si no está instalado
async function detectar({ home = os.homedir(), env = OC.entorno(), plat = process.platform, ejecutar = OC.ejecutarSimple } = {}) {
  const lista = [process.env.STRATA_BIN, OC.buscarEnPath('strata', env, plat), ...candidatos({ home, plat, env })].filter(Boolean);
  let paq = null, bin = null;
  for (const c of lista) {
    try { if (!fs.statSync(c).isFile()) continue; } catch { continue; }
    paq = carpetaPaquete(c, plat); if (paq) { bin = c; break; }
  }
  if (!paq) return null;
  const v = leerVersion(paq.version) || { version: paq.version, major: 0 };
  const node = OC.buscarEnPath('node', env, plat);
  let nv = null;
  if (node) { const r = await ejecutar(node, ['--version'], { env, timeout: 15000 }); nv = leerVersion(r.out) || leerVersion(r.err); }
  return {
    bin, dir: paq.dir, cli: path.join(paq.dir, 'dist', 'cli.js'), version: v.version, major: v.major,
    node: node || '', nodeVersion: nv ? nv.version : '', nodeOk: !!(nv && nv.major >= NODE_MIN),
    compatible: v.major === MAYOR,
  };
}
// ¿se puede usar? (instalado, con Node ≥ 20 y versión mayor probada)
const usable = d => !!(d && d.node && d.nodeOk && d.compatible);
function problema(d) {
  if (!d) return 'Strata no está instalado.';
  if (!d.node) return 'No encuentro Node.js, que Strata necesita. Instálalo desde nodejs.org.';
  if (!d.nodeOk) return 'Strata necesita Node.js ' + NODE_MIN + ' o más nuevo (tienes ' + (d.nodeVersion || 'una versión desconocida') + '). Actualízalo desde nodejs.org.';
  if (!d.compatible) return 'Tienes Strata ' + d.version + ' y ZenAI está probado con la versión ' + MAYOR + '. Pulsa Reinstalar.';
  return '';
}

// ---------- instalar ----------
// npm -g; si falla (sin permisos de administrador), en ~/.zenai/strata. Se fija la versión mayor probada.
function planInstalacion({ npm = null, home = os.homedir() } = {}) {
  if (!npm) return [];
  const local = path.join(home, '.zenai', 'strata'), spec = PAQUETE + '@' + MAYOR;
  return [
    { cmd: npm, args: ['install', '-g', spec], texto: 'npm install -g ' + spec },
    { cmd: npm, args: ['install', '-g', '--prefix', local, spec], texto: 'npm install -g --prefix ' + local + ' ' + spec, siFalla: true },
  ];
}
function instalar(o = {}) {
  if (!o.pasos || !o.pasos.length) return Promise.reject(new Error('Para instalar Strata hace falta Node.js ' + NODE_MIN + ' o más nuevo (nodejs.org). Instálalo y vuelve a pulsar Instalar.'));
  return OC.instalar(o);
}

// ---------- configuración MCP ----------
// entorno del servidor: sin clave de Gemini (todo en local) y sin colores en la salida
const ENTORNO = { GEMINI_API_KEY: '', NO_COLOR: '1' };
// Claude Code / Claude Desktop: { command, args, env }
function servidorClaude(d) {
  if (!usable(d)) return null;
  return { command: d.node, args: [d.cli], env: { ...ENTORNO } };
}
// OpenCode: command es una lista; v1 lleva enabled
function servidorOpenCode(d, formato = 'v1') {
  if (!usable(d)) return null;
  const s = { type: 'local', command: [d.node, d.cli], environment: { ...ENTORNO } };
  return formato === 'v2' ? s : { ...s, enabled: true };
}
// ajustes de ZenAI (~/.zenai/strata.json): { activo }
function leerAjustes(f) { try { const j = JSON.parse(fs.readFileSync(f, 'utf8')); return { activo: j.activo === true }; } catch { return { activo: false }; } }

module.exports = {
  PAQUETE, MAYOR, NODE_MIN, NOMBRE, ENTORNO, candidatos, carpetaPaquete, leerVersion, detectar, usable, problema,
  planInstalacion, instalar, servidorClaude, servidorOpenCode, leerAjustes,
};
