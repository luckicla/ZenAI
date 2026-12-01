'use strict';
// ZenAI · skills (contrato v1.2): índice vivo de raw GitHub → caché en userData → copia incluida (resources/skills).
// Instaladas en userData/skills/<id>.json. Solo datos: sin código ejecutable. Lógica sin Electron (la usa main.js y se prueba con node).
// El bloque «sync:skill» está copiado tal cual en cli/zenai.js (lo comprueba app/test/backend.test.js).
const fs = require('fs'), path = require('path');

const RAW = 'https://raw.githubusercontent.com/luckicla/ZenAI/main/';

// <<sync:skill
const SK_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const SK_ENTRADAS = ['texto', 'imagen', 'video', 'archivo'];
// parámetros de Ollama que una skill puede fijar [mín, máx, entero]; num_ctx y num_thread NO: los decide ZenAI según la RAM
const SK_PARAMS = { temperature: [0, 2], top_p: [0, 1], top_k: [0, 200, 1], min_p: [0, 1], repeat_penalty: [0, 3], presence_penalty: [-2, 2], frequency_penalty: [-2, 2], seed: [0, 2147483647, 1], num_predict: [-2, 8192, 1] };
const skErr = m => Object.assign(new Error(m), { skill: true });
const skTxt = (v, ruta, max, obligatorio) => {
  if (v == null || v === '') { if (obligatorio) throw skErr('Falta «' + ruta + '».'); return ''; }
  if (typeof v !== 'string') throw skErr('«' + ruta + '» debe ser texto.');
  if (v.length > max) throw skErr('«' + ruta + '» es demasiado largo (máximo ' + max + ' caracteres).');
  const t = v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '');
  if (obligatorio && !t.trim()) throw skErr('Falta «' + ruta + '».');
  return t;
};
function skParams(p, ruta) {
  if (p == null) return {};
  if (typeof p !== 'object' || Array.isArray(p)) throw skErr('«' + ruta + '» debe ser un objeto.');
  const o = {};
  for (const [k, v] of Object.entries(p)) {
    if (k === 'stop') {
      if (!Array.isArray(v) || v.length > 4 || v.some(s => typeof s !== 'string' || !s || s.length > 40)) throw skErr('«' + ruta + '.stop» debe ser una lista de hasta 4 textos cortos.');
      o.stop = v; continue;
    }
    const r = SK_PARAMS[k];
    if (!r) continue;                                              // los parámetros desconocidos se ignoran (no fallan)
    if (typeof v !== 'number' || !Number.isFinite(v) || v < r[0] || v > r[1] || (r[2] && !Number.isInteger(v))) throw skErr('«' + ruta + '.' + k + '» fuera de rango (' + r[0] + ' a ' + r[1] + ').');
    o[k] = v;
  }
  return o;
}
// id a partir de un nombre («Mi skill útil» → «mi-skill-util»)
const skIdDe = n => String(n || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64);
// Valida una skill (contrato v1.2 › Skills). Devuelve {ok:true, skill} con SOLO los campos conocidos, o {ok:false, error} en español.
function validarSkill(s) {
  try {
    if (!s || typeof s !== 'object' || Array.isArray(s)) throw skErr('La skill no es un objeto JSON.');
    if (JSON.stringify(s).length > 262144) throw skErr('La skill pesa más de 256 KB.');
    const id = skTxt(s.id, 'id', 64, true);
    if (!SK_ID.test(id)) throw skErr('El «id» solo admite minúsculas, números y guiones (ejemplo: corrector-es).');
    const o = { id, nombre: skTxt(s.nombre, 'nombre', 80, true), version: skTxt(s.version, 'version', 20) || '1.0.0', autor: skTxt(s.autor, 'autor', 60),
      sistema: skTxt(s.sistema, 'sistema', 20000, true), parametros: skParams(s.parametros, 'parametros') };
    if (!/^[\w.+-]+$/.test(o.version)) throw skErr('«version» no es válida (ejemplo: 1.0.0).');
    for (const [k, max] of [['icono', 16], ['categoria', 40], ['desc', 300], ['min_params', 12]]) if (s[k] != null && s[k] !== '') o[k] = skTxt(s[k], k, max);
    if (s.sin_censura != null) o.sin_censura = s.sin_censura === true;
    if (s.ejemplos != null) {
      if (!Array.isArray(s.ejemplos) || s.ejemplos.length > 20) throw skErr('«ejemplos» debe ser una lista de hasta 20.');
      o.ejemplos = s.ejemplos.map((e, i) => {
        if (!e || typeof e !== 'object') throw skErr('El ejemplo ' + (i + 1) + ' no es válido.');
        return { user: skTxt(e.user, 'ejemplos[' + i + '].user', 4000, true), assistant: skTxt(e.assistant, 'ejemplos[' + i + '].assistant', 4000, true) };
      });
    }
    if (s.por_modelo != null) {
      if (typeof s.por_modelo !== 'object' || Array.isArray(s.por_modelo) || Object.keys(s.por_modelo).length > 30) throw skErr('«por_modelo» debe ser un objeto (hasta 30 modelos).');
      o.por_modelo = {};
      for (const [k, v] of Object.entries(s.por_modelo)) {
        if (!/^[\w.\-\/:]{1,80}$/.test(k)) throw skErr('«por_modelo»: el nombre «' + k.slice(0, 30) + '» no es válido.');
        if (!v || typeof v !== 'object' || Array.isArray(v)) throw skErr('«por_modelo.' + k + '» debe ser un objeto.');
        const pm = { parametros: skParams(v.parametros, 'por_modelo.' + k + '.parametros') }, ex = skTxt(v.sistema_extra, 'por_modelo.' + k + '.sistema_extra', 5000);
        if (ex) pm.sistema_extra = ex;
        o.por_modelo[k.toLowerCase()] = pm;
      }
    }
    if (s.sugerencias != null) {
      if (!Array.isArray(s.sugerencias) || s.sugerencias.length > 12) throw skErr('«sugerencias» debe ser una lista de hasta 12 textos.');
      o.sugerencias = s.sugerencias.map((x, i) => skTxt(x, 'sugerencias[' + i + ']', 300, true));
    }
    if (s.tipos_entrada != null) {
      if (!Array.isArray(s.tipos_entrada) || s.tipos_entrada.some(t => !SK_ENTRADAS.includes(t))) throw skErr('«tipos_entrada» solo admite: ' + SK_ENTRADAS.join(', ') + '.');
      o.tipos_entrada = [...new Set(s.tipos_entrada)];
    }
    if (s.modelos_recomendados != null) {
      if (!Array.isArray(s.modelos_recomendados) || s.modelos_recomendados.length > 12) throw skErr('«modelos_recomendados» debe ser una lista de hasta 12.');
      o.modelos_recomendados = s.modelos_recomendados.map((x, i) => skTxt(x, 'modelos_recomendados[' + i + ']', 80, true));
    }
    if (s.variables != null) {
      if (!Array.isArray(s.variables) || s.variables.length > 10) throw skErr('«variables» debe ser una lista de hasta 10.');
      const vistos = new Set();
      o.variables = s.variables.map((v, i) => {
        if (!v || typeof v !== 'object') throw skErr('La variable ' + (i + 1) + ' no es válida.');
        const vid = skTxt(v.id, 'variables[' + i + '].id', 31, true);
        if (!/^[a-z][a-z0-9_]{0,30}$/.test(vid) || vistos.has(vid)) throw skErr('La variable «' + vid + '» no es válida o está repetida (usa minúsculas, números y _).');
        vistos.add(vid);
        return { id: vid, nombre: skTxt(v.nombre, 'variables[' + i + '].nombre', 60) || vid, defecto: skTxt(v.defecto, 'variables[' + i + '].defecto', 200) };
      });
    }
    return { ok: true, skill: o };
  } catch (e) {
    if (e && e.skill) return { ok: false, error: e.message };
    return { ok: false, error: 'La skill no es válida.' };
  }
}
// Skill + modelo en uso → { sistema, parametros, ejemplos }: sustituye {{variables}} (valores o «defecto»), añade el
// sistema_extra y los parámetros de la clave de por_modelo que sea PREFIJO MÁS LARGO del modelo.
function skillParaModelo(skill, modelo, valores = {}) {
  const m = String(modelo || '').toLowerCase().replace(/^hf\.co\//, '');
  const claves = Object.keys(skill.por_modelo || {}).filter(k => m.startsWith(k.toLowerCase())).sort((a, b) => b.length - a.length);
  const pm = claves.length ? skill.por_modelo[claves[0]] : null;
  const vars = {}; for (const v of skill.variables || []) vars[v.id] = valores[v.id] != null && String(valores[v.id]).trim() ? String(valores[v.id]) : v.defecto;
  const sub = t => String(t).replace(/\{\{\s*([a-z][a-z0-9_]*)\s*\}\}/g, (x, k) => (Object.hasOwn(vars, k) ? vars[k] : x));
  return { sistema: sub(skill.sistema) + (pm && pm.sistema_extra ? '\n\n' + sub(pm.sistema_extra) : ''), parametros: { ...(skill.parametros || {}), ...((pm && pm.parametros) || {}) }, ejemplos: skill.ejemplos || [] };
}
// sync:skill>>

// ---------- iconos (SVG 64×64 saneado → data URL) ----------
// Fuera del bloque «sync:skill» a propósito: el CLI no pinta iconos. Una skill puede traer icono_svg («iconos/<id>.svg»),
// o, si es propia, icono_img (data URL PNG/JPEG/WebP/SVG de hasta 64 KB). El SVG se reconstruye con una lista blanca.
const ICO_MAX = 8 * 1024, IMG_MAX = 64 * 1024;
const SVG_EL = { svg: 'svg', g: 'g', defs: 'defs', path: 'path', circle: 'circle', ellipse: 'ellipse', rect: 'rect', line: 'line', polyline: 'polyline', polygon: 'polygon', lineargradient: 'linearGradient', radialgradient: 'radialGradient', stop: 'stop', clippath: 'clipPath', use: 'use' };
const SVG_AT = Object.fromEntries(['id', 'd', 'cx', 'cy', 'r', 'rx', 'ry', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'fx', 'fy', 'width', 'height', 'points', 'transform', 'fill', 'fill-opacity', 'fill-rule', 'clip-rule', 'stroke', 'stroke-width', 'stroke-opacity',
  'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit', 'stroke-dasharray', 'stroke-dashoffset', 'opacity', 'offset', 'stop-color', 'stop-opacity', 'gradientUnits', 'gradientTransform', 'spreadMethod', 'clip-path', 'clipPathUnits', 'viewBox', 'preserveAspectRatio', 'xmlns', 'href', 'xlink:href']
  .map(k => [k.toLowerCase(), k]));
const svgAtOk = (k, v) => {
  if (v.length > (k === 'd' || k === 'points' ? 6000 : 400) || /[<&\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(v) || /javascript|expression|data:/i.test(v)) return false;
  if (/url\s*\(/i.test(v)) { const n = (v.match(/url\s*\(/gi) || []).length; return (v.match(/url\(\s*#[\w.-]+\s*\)/g) || []).length === n; }   // solo referencias internas
  if (k === 'href' || k === 'xlink:href') return /^#[\w.-]+$/.test(v);
  if (k === 'transform' || k === 'gradientTransform') return /^[\w\s.,()+\-]*$/.test(v);
  return true;
};
// Devuelve el SVG reconstruido (solo etiquetas y atributos de la lista blanca: sin script, on*, style, foreignObject, enlaces ni imágenes externas) o null si no sirve.
function sanearSvg(txt) {
  if (typeof txt !== 'string' || txt.length > ICO_MAX) return null;
  let t = txt.replace(/^﻿/, '').replace(/<\?xml[^>]*\?>/i, '').replace(/<!--[\s\S]*?-->/g, '');
  if (/<!|<\?/.test(t)) return null;                                     // DOCTYPE, ENTITY, CDATA e instrucciones: fuera
  const re = /<(\/?)([A-Za-z][\w:.-]*)((?:\s+[^\s=\/>"']+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?)*)\s*(\/?)>/g;
  const out = [], pila = []; let m, pos = 0, skip = '', skipN = 0, n = 0, raiz = false, cerrada = false;
  while ((m = re.exec(t))) {
    if (!skip && t.slice(pos, m.index).includes('<')) return null;
    pos = re.lastIndex;
    const cierra = m[1] === '/', low = m[2].toLowerCase(), auto = m[4] === '/';
    if (skip) { if (low === skip) { if (cierra) skipN--; else if (!auto) skipN++; if (skipN <= 0) skip = ''; } continue; }
    const el = SVG_EL[low];
    if (!el) { if (!cierra && !auto) { skip = low; skipN = 1; } continue; }   // etiqueta no permitida: se descarta con su contenido
    if (cierra) { if (!pila.length || pila[pila.length - 1] !== el) return null; pila.pop(); out.push('</' + el + '>'); if (!pila.length) cerrada = true; continue; }
    if (cerrada || (!raiz && el !== 'svg') || (raiz && el === 'svg') || ++n > 400) return null;
    raiz = true;
    const at = []; let ns = false;
    for (const a of m[3].matchAll(/([^\s=\/>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) {
      const k = SVG_AT[a[1].toLowerCase()]; if (!k) continue;                  // on*, style, class… no están en la lista
      const v = a[2] != null ? a[2] : a[3] != null ? a[3] : a[4] != null ? a[4] : ''; if (!svgAtOk(k, v)) continue;
      if ((k === 'href' || k === 'xlink:href') && el !== 'use') continue;
      if (k === 'xmlns') { ns = true; continue; }
      at.push(k + '="' + v.replace(/"/g, '&quot;') + '"');
    }
    if (el === 'use' && !at.some(x => /^(xlink:)?href=/.test(x))) { if (!auto) { skip = low; skipN = 1; } continue; }   // use sin referencia interna: fuera
    if (el === 'svg') at.unshift('xmlns="http://www.w3.org/2000/svg"', 'xmlns:xlink="http://www.w3.org/1999/xlink"');
    void ns;
    out.push('<' + el + (at.length ? ' ' + at.join(' ') : '') + (auto ? '/>' : '>')); if (!auto) pila.push(el); else if (el === 'svg') cerrada = true;
  }
  if (!skip && t.slice(pos).includes('<')) return null;
  if (!raiz || pila.length || skip) return null;
  const r = out.join('');
  return /^<svg [^>]*(viewBox|width)=/.test(r) && r.length <= ICO_MAX ? r : null;
}
const svgUrl = s => 'data:image/svg+xml;base64,' + Buffer.from(s, 'utf8').toString('base64');
// data URL de imagen propia (icono_img) → data URL saneado o null. PNG/JPEG/WebP por su firma (≤ 1024 px) y SVG por sanearSvg; máx. 64 KB.
function validarImg(u) {
  const m = typeof u === 'string' && u.length <= 100000 ? /^data:image\/(png|jpeg|webp|svg\+xml);base64,([A-Za-z0-9+\/]+={0,2})$/.exec(u) : null;
  if (!m) return null;
  const b = Buffer.from(m[2], 'base64'); if (!b.length || b.length > IMG_MAX) return null;
  if (m[1] === 'svg+xml') { const s = sanearSvg(b.toString('utf8')); return s ? svgUrl(s) : null; }
  if (m[1] === 'png') { if (b.length < 24 || b.readUInt32BE(0) !== 0x89504e47 || b.readUInt32BE(16) > 1024 || b.readUInt32BE(20) > 1024) return null; }
  else if (m[1] === 'jpeg') { if (b[0] !== 0xff || b[1] !== 0xd8 || b[2] !== 0xff) return null; }
  else if (b.length < 12 || b.toString('latin1', 0, 4) !== 'RIFF' || b.toString('latin1', 8, 12) !== 'WEBP') return null;
  return 'data:image/' + m[1] + ';base64,' + m[2];
}
const REL_ICONO = { skills: id => new RegExp('^iconos/' + id + '\\.svg$'), plugins: () => /^icono\.svg$/ };
// Skill validada + campos de icono (icono_svg si es la ruta esperada; icono_img si es un data URL válido)
function validarSkillUI(s) {
  const v = validarSkill(s); if (!v.ok) return v;
  if (s && typeof s.icono_svg === 'string' && REL_ICONO.skills(v.skill.id).test(s.icono_svg)) v.skill.icono_svg = s.icono_svg;
  if (s && s.icono_img != null && s.icono_img !== '') { const u = validarImg(s.icono_img); if (!u) return { ok: false, error: 'El icono propio no es válido (PNG, JPEG, WebP o SVG de hasta 64 KB).' }; v.skill.icono_img = u; }
  return v;
}
function leerSvgUrl(f) {
  try { const st = fs.statSync(f); if (!st.isFile() || st.size > ICO_MAX) return null; const s = sanearSvg(fs.readFileSync(f, 'utf8')); return s ? svgUrl(s) : null; } catch { return null; }
}
const relIcono = (tipo, id) => (tipo === 'skills' ? 'iconos/' + id + '.svg' : id + '/icono.svg');
const fIconoCache = (ctx, tipo, id) => path.join(ctx.userData, 'cache', 'iconos', tipo, id + '.svg');
const fIconoRes = (ctx, tipo, id) => (tipo === 'skills' ? path.join(ctx.resDir, 'iconos', id + '.svg') : path.join(ctx.resDir, id, 'icono.svg'));
// icono de la TIENDA: caché → copia incluida (síncrono)
const iconoTiendaSync = (ctx, tipo, id) => leerSvgUrl(fIconoCache(ctx, tipo, id)) || leerSvgUrl(fIconoRes(ctx, tipo, id));
// … y si no está, se baja de raw GitHub y se guarda en la caché
async function iconoTienda(ctx, tipo, id) {
  const l = iconoTiendaSync(ctx, tipo, id); if (l) return l;
  try {
    const r = await (ctx.fetchFn || fetch)((ctx.base || RAW) + tipo + '/' + relIcono(tipo, id), { headers: { 'User-Agent': 'ZenAI' }, signal: AbortSignal.timeout(ctx.timeout || 4000) });
    if (!r.ok) return null;
    const t = await r.text(), s = sanearSvg(t); if (!s) return null;
    try { escribir(fIconoCache(ctx, tipo, id), s); } catch {}
    return svgUrl(s);
  } catch { return null; }
}
// índice de la tienda con icono_url en cada entrada que tenga icono_svg válido (copia: no toca el índice en memoria)
function conIconos(ctx, tipo, idx) {
  if (!idx || !Array.isArray(idx[tipo])) return idx;
  return { ...idx, [tipo]: idx[tipo].map(e => { const u = typeof e.icono_svg === 'string' && REL_ICONO[tipo](e.id).test(e.icono_svg) ? iconoTiendaSync(ctx, tipo, e.id) : null; return u ? { ...e, icono_url: u } : e; }) };
}

// ---------- índice y archivos: vivo → caché → copia incluida ----------
// ctx = { userData, resDir (resources/skills o ../skills), fetchFn?, base? (para pruebas), timeout? }
const leerJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
function escribir(f, data) {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const tmp = f + '.' + process.pid + '.tmp'; fs.writeFileSync(tmp, typeof data === 'string' ? data : JSON.stringify(data, null, 2)); fs.renameSync(tmp, f);
}
async function vivo(ctx, rel) {
  const r = await (ctx.fetchFn || fetch)((ctx.base || RAW) + rel, { headers: { 'User-Agent': 'ZenAI' }, signal: AbortSignal.timeout(ctx.timeout || 5000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const t = await r.text();
  if (t.length > 2 * 1024 * 1024) throw new Error('demasiado grande');
  return JSON.parse(t);
}
const memIdx = new Map();                                          // clave → {t, j}: 10 min
// índice (skills/index.json o plugins/index.json). tipo = 'skills' | 'plugins' → { ...índice, origen: 'vivo'|'caché'|'copia' }
async function indice(ctx, tipo, force) {
  const k = ctx.userData + '|' + tipo, c = memIdx.get(k);
  if (!force && c && Date.now() - c.t < 600000) return c.j;
  const valido = j => (j && Array.isArray(j[tipo]) ? { ...j, [tipo]: j[tipo].filter(x => x && typeof x.id === 'string' && SK_ID.test(x.id)) } : null);
  const cacheF = path.join(ctx.userData, 'cache', tipo + '-index.json');
  let j = null, origen = '';
  try { j = valido(await vivo(ctx, tipo + '/index.json')); if (j) { origen = 'vivo'; try { escribir(cacheF, j); } catch {} } } catch {}
  if (!j) {                                                        // la más reciente (por «actualizado») entre la caché y la copia incluida
    const l = [[valido(leerJson(cacheF)), 'caché'], [valido(leerJson(path.join(ctx.resDir, 'index.json'))), 'copia']].filter(x => x[0]);
    l.sort((a, b) => String(b[0].actualizado || '').localeCompare(String(a[0].actualizado || '')));
    if (l[0]) [j, origen] = l[0];
  }
  const res = j ? { ...j, origen } : { actualizado: '', categorias: [], [tipo]: [], origen: 'ninguno' };
  if (j) memIdx.set(k, { t: Date.now(), j: res });
  return res;
}

// ---------- skills instaladas ----------
const dirSkills = ctx => path.join(ctx.userData, 'skills');
const fIconoInst = (ctx, id) => path.join(dirSkills(ctx), 'iconos', id + '.svg');
const urlIcono = (ctx, s, propia) => s.icono_img || leerSvgUrl(fIconoInst(ctx, s.id)) || (propia ? null : iconoTiendaSync(ctx, 'skills', s.id));
const fSkill = (ctx, id) => path.join(dirSkills(ctx), id + '.json');
function idOk(id) { if (typeof id !== 'string' || !SK_ID.test(id)) throw new Error('El id de la skill no es válido.'); return id; }
function listar(ctx) {
  let fs_ = []; try { fs_ = fs.readdirSync(dirSkills(ctx)).filter(n => n.endsWith('.json')); } catch {}
  const out = [];
  for (const n of fs_) {
    const j = leerJson(path.join(dirSkills(ctx), n)), v = j && validarSkillUI(j);
    if (v && v.ok && v.skill.id + '.json' === n) { const u = urlIcono(ctx, v.skill, j.propia === true); out.push({ ...v.skill, propia: j.propia === true, ...(u ? { icono_url: u } : {}) }); }
  }
  return out.sort((a, b) => a.nombre.localeCompare(b.nombre));
}
// instalada → o la de la tienda (viva → copia incluida)
async function obtener(ctx, id) {
  idOk(id);
  const j = leerJson(fSkill(ctx, id)), v = j && validarSkillUI(j);
  if (v && v.ok) { const u = urlIcono(ctx, v.skill, j.propia === true); return { ...v.skill, propia: j.propia === true, instalada: true, ...(u ? { icono_url: u } : {}) }; }
  const t = await deTienda(ctx, id), u = await iconoTienda(ctx, 'skills', id);
  return { ...t, propia: false, instalada: false, ...(u ? { icono_url: u } : {}) };
}
async function deTienda(ctx, id) {
  idOk(id);
  let j = null, ultimo = null;
  try { j = await vivo(ctx, 'skills/' + id + '.json'); } catch (e) { ultimo = e; }
  if (!j) j = leerJson(path.join(ctx.resDir, id + '.json'));
  if (!j) throw new Error(ultimo && /HTTP 404/.test(ultimo.message) ? 'La skill «' + id + '» no existe en la tienda.' : 'No pude descargar la skill (¿sin conexión?) y no hay copia incluida.');
  const v = validarSkillUI(j);
  if (!v.ok) throw new Error('La skill de la tienda no es válida: ' + v.error);
  if (v.skill.id !== id) throw new Error('La skill descargada no coincide con su id.');
  return v.skill;
}
async function instalar(ctx, id) {
  const s = await deTienda(ctx, id), f = fSkill(ctx, id), prev = leerJson(f);
  if (prev && prev.propia === true) throw new Error('Ya tienes una skill propia con ese id. Bórrala antes de instalar la de la tienda.');
  escribir(f, { ...s, propia: false });
  const u = s.icono_svg ? await iconoTienda(ctx, 'skills', id) : null;     // el icono de la tienda se guarda con la skill instalada
  if (u) { try { escribir(fIconoInst(ctx, id), Buffer.from(u.split(',')[1], 'base64').toString('utf8')); } catch {} }
  return { ...s, propia: false, instalada: true, ...(u ? { icono_url: u } : {}) };
}
function quitar(ctx, id) { idOk(id); try { fs.rmSync(fSkill(ctx, id), { force: true }); fs.rmSync(fIconoInst(ctx, id), { force: true }); } catch {} return true; }
// propias: valida, no pisa una skill de la tienda ya instalada
function guardar(ctx, obj) {
  const o = obj && typeof obj === 'object' && !Array.isArray(obj) ? { ...obj } : obj;
  if (o && typeof o === 'object' && !o.id && o.nombre) o.id = skIdDe(o.nombre);
  const v = validarSkillUI(o);
  if (!v.ok) throw new Error(v.error);
  const prev = leerJson(fSkill(ctx, v.skill.id));
  if (prev && prev.propia !== true) throw new Error('Ya hay una skill de la tienda con el id «' + v.skill.id + '». Usa otro id para la tuya.');
  delete v.skill.icono_svg;                                            // una skill propia no lleva archivo de la tienda: solo icono_img
  escribir(fSkill(ctx, v.skill.id), { ...v.skill, propia: true });
  try { fs.rmSync(fIconoInst(ctx, v.skill.id), { force: true }); } catch {}
  return { ...v.skill, propia: true, instalada: true, ...(v.skill.icono_img ? { icono_url: v.skill.icono_img } : {}) };
}
function importarArchivo(ctx, ruta) {
  let st; try { st = fs.statSync(ruta); } catch { throw new Error('No puedo leer el archivo.'); }
  if (!st.isFile() || st.size > 262144) throw new Error('El archivo no es una skill (máximo 256 KB).');
  let j; try { j = JSON.parse(fs.readFileSync(ruta, 'utf8').replace(/^﻿/, '')); } catch { throw new Error('El archivo no es un JSON válido.'); }
  return guardar(ctx, j);
}

module.exports = { sanearSvg, validarImg, validarSkillUI, leerSvgUrl, svgUrl, iconoTienda, iconoTiendaSync, conIconos, ICO_MAX, RAW, SK_ID, validarSkill, skillParaModelo, skIdDe, indice, listar, obtener, deTienda, instalar, quitar, guardar, importarArchivo, escribir, leerJson, vivo };
