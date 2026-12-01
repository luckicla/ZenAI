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
const fSkill = (ctx, id) => path.join(dirSkills(ctx), id + '.json');
function idOk(id) { if (typeof id !== 'string' || !SK_ID.test(id)) throw new Error('El id de la skill no es válido.'); return id; }
function listar(ctx) {
  let fs_ = []; try { fs_ = fs.readdirSync(dirSkills(ctx)).filter(n => n.endsWith('.json')); } catch {}
  const out = [];
  for (const n of fs_) {
    const j = leerJson(path.join(dirSkills(ctx), n)), v = j && validarSkill(j);
    if (v && v.ok && v.skill.id + '.json' === n) out.push({ ...v.skill, propia: j.propia === true });
  }
  return out.sort((a, b) => a.nombre.localeCompare(b.nombre));
}
// instalada → o la de la tienda (viva → copia incluida)
async function obtener(ctx, id) {
  idOk(id);
  const j = leerJson(fSkill(ctx, id)), v = j && validarSkill(j);
  if (v && v.ok) return { ...v.skill, propia: j.propia === true, instalada: true };
  const t = await deTienda(ctx, id);
  return { ...t, propia: false, instalada: false };
}
async function deTienda(ctx, id) {
  idOk(id);
  let j = null, ultimo = null;
  try { j = await vivo(ctx, 'skills/' + id + '.json'); } catch (e) { ultimo = e; }
  if (!j) j = leerJson(path.join(ctx.resDir, id + '.json'));
  if (!j) throw new Error(ultimo && /HTTP 404/.test(ultimo.message) ? 'La skill «' + id + '» no existe en la tienda.' : 'No pude descargar la skill (¿sin conexión?) y no hay copia incluida.');
  const v = validarSkill(j);
  if (!v.ok) throw new Error('La skill de la tienda no es válida: ' + v.error);
  if (v.skill.id !== id) throw new Error('La skill descargada no coincide con su id.');
  return v.skill;
}
async function instalar(ctx, id) {
  const s = await deTienda(ctx, id), f = fSkill(ctx, id), prev = leerJson(f);
  if (prev && prev.propia === true) throw new Error('Ya tienes una skill propia con ese id. Bórrala antes de instalar la de la tienda.');
  escribir(f, { ...s, propia: false });
  return { ...s, propia: false, instalada: true };
}
function quitar(ctx, id) { idOk(id); try { fs.rmSync(fSkill(ctx, id), { force: true }); } catch {} return true; }
// propias: valida, no pisa una skill de la tienda ya instalada
function guardar(ctx, obj) {
  const o = obj && typeof obj === 'object' && !Array.isArray(obj) ? { ...obj } : obj;
  if (o && typeof o === 'object' && !o.id && o.nombre) o.id = skIdDe(o.nombre);
  const v = validarSkill(o);
  if (!v.ok) throw new Error(v.error);
  const prev = leerJson(fSkill(ctx, v.skill.id));
  if (prev && prev.propia !== true) throw new Error('Ya hay una skill de la tienda con el id «' + v.skill.id + '». Usa otro id para la tuya.');
  escribir(fSkill(ctx, v.skill.id), { ...v.skill, propia: true });
  return { ...v.skill, propia: true, instalada: true };
}
function importarArchivo(ctx, ruta) {
  let st; try { st = fs.statSync(ruta); } catch { throw new Error('No puedo leer el archivo.'); }
  if (!st.isFile() || st.size > 262144) throw new Error('El archivo no es una skill (máximo 256 KB).');
  let j; try { j = JSON.parse(fs.readFileSync(ruta, 'utf8').replace(/^﻿/, '')); } catch { throw new Error('El archivo no es un JSON válido.'); }
  return guardar(ctx, j);
}

module.exports = { RAW, SK_ID, validarSkill, skillParaModelo, skIdDe, indice, listar, obtener, deTienda, instalar, quitar, guardar, importarArchivo, escribir, leerJson, vivo };
