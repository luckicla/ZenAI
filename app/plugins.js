'use strict';
// ZenAI · plugins (contrato v1.2): carpeta con manifest.json + main.js que añade herramientas. El código corre aislado en la
// interfaz; aquí (proceso principal) solo se valida, se guarda, se activa y se hace de intermediario de red con permisos.
// Instalados en userData/plugins/<id>/ (manifest.json, main.js) y estado en userData/plugins/estado.json. Sin dependencias nuevas.
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const SK = require('./skills.js'), WEB = require('./web.js');

const PL_ID = /^[a-z0-9][a-z0-9-]{0,47}$/;
const MAX_MANIFEST = 64 * 1024, MAX_JS = 512 * 1024;
const DOMINIO = /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/;
const plErr = m => Object.assign(new Error(m), { plugin: true });
const txt = (v, ruta, max, obl) => {
  if (v == null || v === '') { if (obl) throw plErr('Falta «' + ruta + '» en manifest.json.'); return ''; }
  if (typeof v !== 'string' || v.length > max) throw plErr('«' + ruta + '» debe ser un texto de hasta ' + max + ' caracteres.');
  return v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '');
};

// manifest.json → {ok, manifest} (solo campos conocidos) | {ok:false, error}
function validarManifest(m) {
  try {
    if (!m || typeof m !== 'object' || Array.isArray(m)) throw plErr('manifest.json no es un objeto JSON.');
    const id = txt(m.id, 'id', 48, true);
    if (!PL_ID.test(id)) throw plErr('El «id» solo admite minúsculas, números y guiones (ejemplo: mi-plugin).');
    const version = txt(m.version, 'version', 20, true);
    if (!/^[\w.+-]+$/.test(version)) throw plErr('«version» no es válida (ejemplo: 1.0.0).');
    const o = { id, nombre: txt(m.nombre, 'nombre', 60, true), version, autor: txt(m.autor, 'autor', 60), icono: txt(m.icono, 'icono', 16), desc: txt(m.desc, 'desc', 300) };
    if (m.icono_svg != null && m.icono_svg !== '') { if (m.icono_svg !== 'icono.svg') throw plErr('«icono_svg» debe ser «icono.svg» (el archivo va junto a manifest.json).'); o.icono_svg = 'icono.svg'; }
    if (!Array.isArray(m.permisos || [])) throw plErr('«permisos» debe ser una lista.');
    const pm = (m.permisos || []).map(p => String(p).trim().toLowerCase());
    if (pm.length > 10 || new Set(pm).size !== pm.length) throw plErr('«permisos»: máximo 10 y sin repetir.');
    for (const p of pm) {
      if (p === 'portapapeles' || p === 'archivos-lectura') continue;
      const d = /^red:(.+)$/.exec(p);
      if (!d || !DOMINIO.test(d[1]) || WEB.esIpPrivada(d[1])) throw plErr('Permiso no válido: «' + p.slice(0, 60) + '». Permitidos: red:<dominio exacto>, portapapeles, archivos-lectura.');
    }
    o.permisos = pm;
    if (!Array.isArray(m.herramientas) || !m.herramientas.length || m.herramientas.length > 16) throw plErr('«herramientas» debe tener de 1 a 16 herramientas.');
    const vistos = new Set();
    o.herramientas = m.herramientas.map((h, i) => {
      if (!h || typeof h !== 'object') throw plErr('La herramienta ' + (i + 1) + ' no es válida.');
      const name = txt(h.name, 'herramientas[' + i + '].name', 64, true);
      if (!/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(name) || vistos.has(name)) throw plErr('El nombre de herramienta «' + name + '» no es válido o está repetido (letras, números y _).');
      vistos.add(name);
      const par = h.parameters == null ? { type: 'object', properties: {} } : h.parameters;
      if (!par || typeof par !== 'object' || Array.isArray(par) || par.type !== 'object' || JSON.stringify(par).length > 16384) throw plErr('«parameters» de «' + name + '» debe ser un JSON Schema de tipo object (máx. 16 KB).');
      return { name, description: txt(h.description, 'herramientas[' + i + '].description', 1000, true), parameters: par };
    });
    return { ok: true, manifest: o };
  } catch (e) { return { ok: false, error: e && e.plugin ? e.message : 'manifest.json no es válido.' }; }
}
function validarCodigo(buf) {
  if (!buf || !buf.length) throw plErr('main.js está vacío.');
  if (buf.length > MAX_JS) throw plErr('main.js pesa más de ' + MAX_JS / 1024 + ' KB.');
  if (buf.subarray(0, 8000).includes(0)) throw plErr('main.js no parece un archivo de texto.');
  return buf.toString('utf8').replace(/^﻿/, '');
}
function parsearManifest(buf) {
  if (!buf || buf.length > MAX_MANIFEST) throw plErr('manifest.json falta o pesa demasiado.');
  let j; try { j = JSON.parse(buf.toString('utf8').replace(/^﻿/, '')); } catch { throw plErr('manifest.json no es un JSON válido.'); }
  const v = validarManifest(j);
  if (!v.ok) throw plErr(v.error);
  return v.manifest;
}

// ---------- lector de .zip propio (sin extraer nada a disco: solo se leen manifest.json y main.js) ----------
function zipEntradas(buf) {
  let e = buf.length - 22;
  for (const min = Math.max(0, buf.length - 65557); e >= min; e--) if (buf.readUInt32LE(e) === 0x06054b50) break;
  if (e < 0 || buf.readUInt32LE(e) !== 0x06054b50) throw plErr('No es un .zip válido.');
  const n = buf.readUInt16LE(e + 10);
  let p = buf.readUInt32LE(e + 16);
  if (n === 0xffff || p === 0xffffffff) throw plErr('Este .zip (zip64) no se admite.');
  const lista = [];
  for (let i = 0; i < n && p + 46 <= buf.length; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const nl = buf.readUInt16LE(p + 28), xl = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32);
    lista.push({ flags: buf.readUInt16LE(p + 8), metodo: buf.readUInt16LE(p + 10), csize: buf.readUInt32LE(p + 20), usize: buf.readUInt32LE(p + 24), off: buf.readUInt32LE(p + 42), nombre: buf.toString('utf8', p + 46, p + 46 + nl).replace(/\\/g, '/') });
    p += 46 + nl + xl + cl;
  }
  return lista;
}
function zipLeer(buf, en, limite) {
  if (en.flags & 1) throw plErr('El .zip está cifrado.');
  if (en.usize > limite) throw plErr('«' + en.nombre + '» pesa demasiado.');
  const o = en.off;
  if (o + 30 > buf.length || buf.readUInt32LE(o) !== 0x04034b50) throw plErr('El .zip está dañado.');
  const s = o + 30 + buf.readUInt16LE(o + 26) + buf.readUInt16LE(o + 28), datos = buf.subarray(s, s + en.csize);
  if (en.metodo === 0) return Buffer.from(datos);
  if (en.metodo === 8) { try { return zlib.inflateRawSync(datos, { maxOutputLength: limite }); } catch { throw plErr('«' + en.nombre + '» está dañado o pesa demasiado.'); } }
  throw plErr('El .zip usa una compresión no admitida.');
}
// manifest.json y main.js en la raíz o dentro de UNA carpeta (lo normal al comprimir una carpeta)
function leerZip(buf) {
  const l = zipEntradas(buf).filter(x => !/\/$/.test(x.nombre) && !/(^|\/)(__MACOSX|\.DS_Store)(\/|$)/.test(x.nombre) && !/(^|\/)\.[^/]*$/.test(x.nombre) && !x.nombre.split('/').includes('..'));
  const mf = l.filter(x => /^([^/]+\/)?manifest\.json$/.test(x.nombre)).sort((a, b) => a.nombre.length - b.nombre.length)[0];
  if (!mf) throw plErr('El .zip no trae manifest.json en la raíz (ni dentro de una sola carpeta).');
  const dir = mf.nombre.slice(0, -'manifest.json'.length), js = l.find(x => x.nombre === dir + 'main.js');
  if (!js) throw plErr('El .zip no trae main.js junto a manifest.json.');
  const ic = l.find(x => x.nombre === dir + 'icono.svg'); let svg = null;
  if (ic) { try { svg = zipLeer(buf, ic, SK.ICO_MAX); } catch {} }                 // el icono es opcional: si falla, se ignora
  return { manifest: zipLeer(buf, mf, MAX_MANIFEST), main: zipLeer(buf, js, MAX_JS), svg };
}
function leerCarpeta(dir) {
  const rd = (n, max) => {
    const f = path.join(dir, n);
    let st; try { st = fs.statSync(f); } catch { throw plErr('Falta ' + n + ' en la carpeta.'); }
    if (!st.isFile() || st.size > max) throw plErr(n + ' no es válido o pesa demasiado.');
    return fs.readFileSync(f);
  };
  let svg = null; try { const f = path.join(dir, 'icono.svg'), st = fs.statSync(f); if (st.isFile() && st.size <= SK.ICO_MAX) svg = fs.readFileSync(f); } catch {}
  return { manifest: rd('manifest.json', MAX_MANIFEST), main: rd('main.js', MAX_JS), svg };
}

// ---------- instalación ----------
// ctx = { userData, resDir (resources/plugins o ../plugins), fetchFn?, base?, timeout? }
const dirPl = ctx => path.join(ctx.userData, 'plugins');
const dirDe = (ctx, id) => path.join(dirPl(ctx), id);
const fEstado = ctx => path.join(dirPl(ctx), 'estado.json');
const estado = ctx => { const j = SK.leerJson(fEstado(ctx)); return j && typeof j === 'object' && !Array.isArray(j) ? j : {}; };
function ponerEstado(ctx, id, activo) { const e = estado(ctx); e[id] = { activo: !!activo }; SK.escribir(fEstado(ctx), e); }
const idPl = id => { if (typeof id !== 'string' || !PL_ID.test(id)) throw new Error('El id del plugin no es válido.'); return id; };

// escribe en una carpeta temporal y la intercambia (nunca queda un plugin a medias)
function guardarPlugin(ctx, manifest, js, activo, svg) {
  const dest = dirDe(ctx, manifest.id), tmp = path.join(dirPl(ctx), '.tmp-' + manifest.id + '-' + process.pid + '-' + Date.now());
  fs.mkdirSync(tmp, { recursive: true });
  try {
    fs.writeFileSync(path.join(tmp, 'manifest.json'), JSON.stringify(manifest, null, 2));
    fs.writeFileSync(path.join(tmp, 'main.js'), js);
    const limpio = svg ? SK.sanearSvg(Buffer.from(svg).toString('utf8')) : null;        // solo se guarda un SVG saneado
    if (limpio) { fs.writeFileSync(path.join(tmp, 'icono.svg'), limpio); manifest = { ...manifest, icono_svg: 'icono.svg' }; fs.writeFileSync(path.join(tmp, 'manifest.json'), JSON.stringify(manifest, null, 2)); }
    else if (manifest.icono_svg) { manifest = { ...manifest }; delete manifest.icono_svg; fs.writeFileSync(path.join(tmp, 'manifest.json'), JSON.stringify(manifest, null, 2)); }
    fs.rmSync(dest, { recursive: true, force: true });
    fs.renameSync(tmp, dest);
  } catch (e) { fs.rmSync(tmp, { recursive: true, force: true }); throw e; }
  const previo = estado(ctx)[manifest.id];
  ponerEstado(ctx, manifest.id, activo == null ? !previo || previo.activo : activo);
  return { manifest, activo: estado(ctx)[manifest.id].activo };
}
// carpeta o .zip (ruta) → instalado y DESACTIVADO: la interfaz muestra los permisos y, si el usuario acepta, llama a plugins:toggle(id, true)
function instalarLocal(ctx, ruta) {
  let st; try { st = fs.statSync(ruta); } catch { throw new Error('No puedo leer «' + path.basename(String(ruta)) + '».'); }
  let r;
  if (st.isDirectory()) r = leerCarpeta(ruta);
  else if (st.isFile() && /\.zip$/i.test(ruta)) { if (st.size > 8 * 1024 * 1024) throw plErr('El .zip pesa más de 8 MB.'); r = leerZip(fs.readFileSync(ruta)); }
  else throw plErr('Elige una carpeta con manifest.json y main.js, o un .zip.');
  const manifest = parsearManifest(r.manifest), js = validarCodigo(r.main);
  return guardarPlugin(ctx, manifest, js, false, r.svg);
}
async function archivoTienda(ctx, id, nombre) {
  try {
    const r = await (ctx.fetchFn || fetch)((ctx.base || SK.RAW) + 'plugins/' + id + '/' + nombre, { headers: { 'User-Agent': 'ZenAI' }, signal: AbortSignal.timeout(ctx.timeout || 6000) });
    if (!r.ok) { if (r.status === 404) throw plErr('El plugin «' + id + '» no existe en la tienda.'); throw new Error('HTTP ' + r.status); }
    const b = Buffer.from(await r.arrayBuffer());
    if (b.length > MAX_JS + 1) throw plErr(nombre + ' pesa demasiado.');
    return b;
  } catch (e) {
    if (e && e.plugin) throw e;
    try { return fs.readFileSync(path.join(ctx.resDir, id, nombre)); } catch { throw new Error('No pude descargar el plugin (¿sin conexión?) y no hay copia incluida.'); }
  }
}
// tienda → instalado y activo (la interfaz ya ha enseñado los permisos del índice). Los permisos del manifest deben coincidir con los del índice.
async function instalar(ctx, id) {
  idPl(id);
  const idx = await SK.indice(ctx, 'plugins', false), ent = (idx.plugins || []).find(p => p.id === id);
  const manifest = parsearManifest(await archivoTienda(ctx, id, 'manifest.json')), js = validarCodigo(await archivoTienda(ctx, id, 'main.js'));
  if (manifest.id !== id) throw new Error('El manifest no coincide con el id del plugin.');
  if (ent && Array.isArray(ent.permisos) && [...ent.permisos].map(String).sort().join('|') !== [...manifest.permisos].sort().join('|'))
    throw new Error('Los permisos del plugin no coinciden con los que anuncia la tienda. No se instala por seguridad.');
  let svg = null; try { svg = await archivoTienda(ctx, id, 'icono.svg'); } catch {}
  return guardarPlugin(ctx, manifest, js, true, svg);
}
function listar(ctx) {
  let ds = []; try { ds = fs.readdirSync(dirPl(ctx), { withFileTypes: true }).filter(d => d.isDirectory() && PL_ID.test(d.name)); } catch {}
  const est = estado(ctx), out = [];
  for (const d of ds) {
    try { const m = parsearManifest(fs.readFileSync(path.join(dirDe(ctx, d.name), 'manifest.json'))); if (m.id === d.name) { const u = SK.leerSvgUrl(path.join(dirDe(ctx, d.name), 'icono.svg')); out.push({ manifest: m, activo: !!(est[d.name] && est[d.name].activo), ...(u ? { icono_url: u } : {}) }); } } catch {}
  }
  return out.sort((a, b) => a.manifest.nombre.localeCompare(b.manifest.nombre));
}
function quitar(ctx, id) {
  idPl(id); fs.rmSync(dirDe(ctx, id), { recursive: true, force: true });
  const e = estado(ctx); delete e[id]; try { SK.escribir(fEstado(ctx), e); } catch {}
  return true;
}
function activar(ctx, id, on) {
  idPl(id);
  if (!fs.existsSync(path.join(dirDe(ctx, id), 'manifest.json'))) throw new Error('El plugin no está instalado.');
  ponerEstado(ctx, id, on === true || on === 1);
  return true;
}
function codigo(ctx, id) {
  idPl(id);
  try { return { manifest: parsearManifest(fs.readFileSync(path.join(dirDe(ctx, id), 'manifest.json'))), js: fs.readFileSync(path.join(dirDe(ctx, id), 'main.js'), 'utf8') }; }
  catch { throw new Error('El plugin no está instalado o está dañado.'); }
}

// ---------- plugin:fetch: red con permisos ----------
// Solo https, solo el dominio EXACTO de algún permiso «red:», sin IPs privadas, redirecciones comprobadas, 15 s y 2 MB.
function comprobarUrlPlugin(manifest, url) {
  let u; try { u = new URL(String(url)); } catch { throw new Error('La dirección no es válida.'); }
  if (u.protocol !== 'https:') throw new Error('Los plugins solo pueden usar direcciones https.');
  if (u.username || u.password) throw new Error('No se admiten enlaces con usuario y contraseña.');
  if (u.port && u.port !== '443') throw new Error('No se admiten puertos distintos del 443.');
  const permitidos = (manifest.permisos || []).filter(p => p.startsWith('red:')).map(p => p.slice(4));
  if (!permitidos.includes(u.hostname.toLowerCase())) throw new Error('El plugin no tiene permiso de red para «' + u.hostname + '».');
  return u;
}
const CAB_OK = new Set(['accept', 'accept-language', 'content-type', 'if-none-match']);
async function fetchPlugin(ctx, id, url, opts, deps = {}) {
  idPl(id);
  const l = listar(ctx).find(p => p.manifest.id === id);
  if (!l) throw new Error('El plugin no está instalado.');
  if (!l.activo) throw new Error('El plugin está desactivado.');
  opts = opts && typeof opts === 'object' ? opts : {};
  const metodo = String(opts.method || 'GET').toUpperCase();
  if (!['GET', 'POST', 'HEAD'].includes(metodo)) throw new Error('Método no permitido.');
  const headers = { 'User-Agent': 'ZenAI-plugin/' + id };
  for (const [k, v] of Object.entries(opts.headers && typeof opts.headers === 'object' ? opts.headers : {})) if (CAB_OK.has(k.toLowerCase()) && typeof v === 'string' && v.length < 300) headers[k] = v;
  let body; if (metodo === 'POST' && opts.body != null) { body = typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body); if (body.length > 1024 * 1024) throw new Error('El cuerpo de la petición es demasiado grande.'); }
  const ff = deps.fetchFn || fetch, signal = AbortSignal.timeout(15000);
  let u = comprobarUrlPlugin(l.manifest, url);
  for (let salto = 0; salto <= 3; salto++) {
    await WEB.comprobarDestino(u, deps);                                   // anti-SSRF: el dominio permitido no puede apuntar a la red local
    let r;
    try { r = await ff(u.href, { method: metodo, headers, body, redirect: 'manual', signal }); } catch (e) { throw new Error(/timeout|abort/i.test(String(e && (e.name + e.message))) ? 'La petición tardó demasiado.' : 'No se pudo conectar con ' + u.hostname + '.'); }
    if (r.status >= 300 && r.status < 400 && r.headers.get('location')) {
      try { u = comprobarUrlPlugin(l.manifest, new URL(r.headers.get('location'), u).href); } catch (e) { throw new Error('Redirección bloqueada: ' + e.message); }
      try { r.body && r.body.cancel(); } catch {}
      continue;
    }
    const chunks = []; let n = 0;
    if (r.body) for await (const c of r.body) { chunks.push(Buffer.from(c)); n += c.length; if (n > 2 * 1024 * 1024) throw new Error('La respuesta pesa más de 2 MB.'); }
    const h = {}; r.headers.forEach((v, k) => { if (k !== 'set-cookie') h[k] = v; });
    return { ok: r.ok, status: r.status, headers: h, body: Buffer.concat(chunks).toString('utf8') };
  }
  throw new Error('Demasiadas redirecciones.');
}

module.exports = { iconoInstalado: (ctx, id) => SK.leerSvgUrl(path.join(dirDe(ctx, idPl(id)), 'icono.svg')), PL_ID, validarManifest, leerZip, instalarLocal, instalar, listar, quitar, activar, codigo, fetchPlugin, comprobarUrlPlugin };
