'use strict';
// Lógica pura del actualizador de ZenAI (sin Electron, así se puede probar con node):
// versiones, archivo version-*.txt («<versión> <sha256>»), qué archivo toca a cada sistema
// y descarga con comprobación de sha256. Nada se instala si la suma no coincide.
const fs = require('fs'), crypto = require('crypto');
const { Readable, Transform } = require('stream');
const { pipeline } = require('stream/promises');

const REPO = 'luckicla/ZenAI';
const BASE = 'https://github.com/' + REPO + '/releases/download/app-latest/';
const PAGE = 'https://github.com/' + REPO + '/releases/tag/app-latest';

// «1.1.12» o «v1.1.12» → [1, 1, 12]; cualquier otra cosa → null (nunca se considera más nueva)
const semver = v => { const m = /^v?(\d+)\.(\d+)\.(\d+)/.exec(String(v == null ? '' : v).trim()); return m ? [+m[1], +m[2], +m[3]] : null; };
function newer(a, b) {
  const x = semver(a), y = semver(b);
  if (!x || !y) return false;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}
// contenido de version-*.txt: «1.1.12 <64 hex>» → { version, sha256 } o null si no es válido
function parseVersion(text) {
  const m = /^\s*v?(\d+\.\d+\.\d+)[ \t]+([0-9a-fA-F]{64})\s*$/.exec(String(text || ''));
  return m ? { version: m[1], sha256: m[2].toLowerCase() } : null;
}
// archivo de app-latest que le toca a este sistema (null = sin actualización automática)
function pickAsset({ platform, arch, appimage, execPath }) {
  if (platform === 'darwin' && (arch === 'arm64' || arch === 'x64'))
    return { kind: 'dmg', file: 'ZenAI-mac-' + arch + '.dmg', ver: 'version-mac-' + arch + '.txt' };
  if (platform === 'win32' && arch === 'x64')
    return { kind: 'exe', file: 'ZenAI-win-x64.exe', ver: 'version-win-x64.txt' };
  if (platform === 'linux' && arch === 'x64') {
    if (appimage) return { kind: 'appimage', file: 'ZenAI-linux-x86_64.AppImage', ver: 'version-linux-appimage.txt' };
    if (/^\/opt\/ZenAI\//.test(String(execPath || ''))) return { kind: 'deb', file: 'ZenAI-linux-amd64.deb', ver: 'version-linux-deb.txt' };
  }
  return null;
}

function sha256File(file) {
  return new Promise((ok, ko) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(file).on('data', d => h.update(d)).on('end', () => ok(h.digest('hex'))).on('error', ko);
  });
}
async function verificarArchivo(file, sha256) {
  if (!/^[0-9a-f]{64}$/i.test(String(sha256 || ''))) return false;
  try { return (await sha256File(file)) === String(sha256).toLowerCase(); } catch { return false; }
}

// Descarga url → dest calculando el sha256 sobre la marcha. Si no coincide (o falla algo) borra dest y lanza error.
// fetchFn: net.fetch en la app (sigue redirecciones). onProgress({ got, total, percent }).
async function descargarVerificado({ fetchFn, url, dest, sha256, onProgress, headers, stallMs = 60000, soloHttps = true }) {
  if (!/^[0-9a-f]{64}$/i.test(String(sha256 || ''))) throw new Error('Falta la suma sha256: no se descarga.');
  const ac = new AbortController();
  let timer = null, got = 0, total = 0, last = 0;
  const kick = () => { clearTimeout(timer); timer = setTimeout(() => ac.abort(), stallMs); };
  const h = crypto.createHash('sha256');
  try {
    kick();
    const r = await fetchFn(url, { headers, redirect: 'follow', signal: ac.signal });
    if (!r.ok) throw new Error('Descarga fallida (HTTP ' + r.status + ').');
    if (soloHttps && (!/^https:\/\//i.test(url) || (r.url && !/^https:\/\//i.test(r.url)))) throw new Error('La descarga no usa HTTPS.');
    total = +r.headers.get('content-length') || 0;
    const comprimido = !!r.headers.get('content-encoding');   // con compresión el tamaño no sirve para comparar
    const tap = new Transform({
      transform(chunk, _e, cb) {
        kick(); h.update(chunk); got += chunk.length;
        if (onProgress && Date.now() - last > 250) { last = Date.now(); onProgress({ got, total, percent: total ? Math.min(99, Math.round(got / total * 100)) : 0 }); }
        cb(null, chunk);
      },
    });
    await pipeline(Readable.fromWeb(r.body), tap, fs.createWriteStream(dest, { mode: 0o600 }), { signal: ac.signal });
    if (!comprimido && total && got !== total) throw new Error('La descarga quedó incompleta.');
    if (h.digest('hex') !== String(sha256).toLowerCase()) {
      const e = new Error('La suma sha256 no coincide: el archivo se borró y no se instalará.'); e.code = 'SHA'; throw e;
    }
    if (onProgress) onProgress({ got, total: total || got, percent: 100 });
    return { size: got };
  } catch (e) {
    try { fs.rmSync(dest, { force: true }); } catch {}
    if (ac.signal.aborted && e.code !== 'SHA') throw new Error('La descarga se quedó parada. Inténtalo de nuevo.');
    throw e;
  } finally { clearTimeout(timer); }
}

module.exports = { REPO, BASE, PAGE, semver, newer, parseVersion, pickAsset, sha256File, verificarArchivo, descargarVerificado };
