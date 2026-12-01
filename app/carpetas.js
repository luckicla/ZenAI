'use strict';
// ZenAI · carpetas conectadas: lógica sin Electron (la usa main.js; la prueban app/test/herramientas.test.js).
const fs = require('fs'), path = require('path'), os = require('os');

module.exports = function crearCarpetas({ ZDIR, papelera }) {
  const CARPF = path.join(ZDIR, 'carpetas.json');
  const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
  const writeSafe = (f, o) => { fs.mkdirSync(path.dirname(f), { recursive: true }); const t = f + '.tmp'; fs.writeFileSync(t, JSON.stringify(o, null, 2)); fs.renameSync(t, f); };
// ---------- carpetas: los modelos trabajan con archivos SOLO dentro de las carpetas que el usuario conecta ----------
// La lista vive en ~/.zenai/carpetas.json y solo se cambia con el diálogo del sistema (dir:add): un modelo no puede añadirse carpetas.
// Cada carpeta tiene un nombre corto («miproyecto»); el modelo usa rutas como «miproyecto/src/app.py».

const FS_SALTAR = new Set(['node_modules', '.git', '.venv', 'venv', '__pycache__', 'dist', 'build', '.next', '.cache', '.idea', '.vscode']);
const carpetas = () => (readJson(CARPF, []) || []).filter(c => c && typeof c.ruta === 'string' && typeof c.nombre === 'string' && fs.existsSync(c.ruta));
function nombreCarpeta(ruta, usados) {
  const b = path.basename(ruta).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'carpeta';
  let n = b, i = 2; while (usados.has(n)) n = b + '-' + i++;
  return n;
}
function carpetaAnadir(elegida) {
  const ruta = fs.realpathSync(elegida);
  if (ruta === path.parse(ruta).root || ruta === os.homedir()) throw new Error('Elige una carpeta concreta (un proyecto, Documentos…), no todo el disco ni toda tu carpeta personal.');
  const l = carpetas();
  if (!l.some(c => c.ruta === ruta)) { l.push({ nombre: nombreCarpeta(ruta, new Set(l.map(c => c.nombre))), ruta }); fs.mkdirSync(ZDIR, { recursive: true }); writeSafe(CARPF, l); }
  return l;
}
function carpetaQuitar(nombre) { const l = carpetas().filter(c => c.nombre !== nombre); writeSafe(CARPF, l); return l; }
const dentro = (p, base) => p === base || p.startsWith(base.endsWith(path.sep) ? base : base + path.sep);
// ruta del modelo → { abs, rel, root }. Comprueba enlaces simbólicos: la ruta real tiene que quedar dentro de la carpeta.
function resolverRuta(r) {
  const roots = carpetas();
  if (!roots.length) throw new Error('No hay carpetas conectadas.');
  const s = String(r == null ? '' : r).trim();
  let root, sub;
  if (path.isAbsolute(s)) {
    const a = path.resolve(s); root = roots.find(c => dentro(a, c.ruta));
    if (!root) throw new Error('Esa ruta no está en ninguna carpeta conectada.');
    sub = path.relative(root.ruta, a);
  } else {
    const partes = s.replace(/\\/g, '/').replace(/^\.\/+/, '').split('/').filter(x => x && x !== '.');
    root = roots.find(c => partes.length && c.nombre.toLowerCase() === partes[0].toLowerCase());
    if (root) sub = partes.slice(1).join('/');
    else if (roots.length === 1) { root = roots[0]; sub = partes.join('/'); }
    else throw new Error('Empieza la ruta por el nombre de una carpeta: ' + roots.map(c => c.nombre).join(', ') + '.');
  }
  const base = fs.realpathSync(root.ruta), abs = path.resolve(base, sub || '.');
  let real;
  try { real = fs.realpathSync(abs); } catch { let p = path.dirname(abs); while (!fs.existsSync(p) && p !== path.dirname(p)) p = path.dirname(p); real = path.join(fs.realpathSync(p), path.relative(p, abs)); }
  if (!dentro(real, base)) throw new Error('Esa ruta queda fuera de la carpeta «' + root.nombre + '».');
  const rel = path.relative(base, real).split(path.sep).join('/');
  return { abs: real, rel: root.nombre + (rel ? '/' + rel : ''), root, esRaiz: real === base };
}
const esBinario = b => { const n = Math.min(b.length, 8000); for (let i = 0; i < n; i++) if (b[i] === 0) return true; return false; };
const kb = n => n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1).replace('.0', '') + ' KB' : (n / 1048576).toFixed(1) + ' MB';
function copiaSeguridad(abs, rel) {               // antes de sobrescribir o editar: copia en ~/.zenai/copias/<fecha>/<ruta>
  if (!fs.existsSync(abs)) return '';
  const d = path.join(ZDIR, 'copias', new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-'), ...rel.split('/'));
  fs.mkdirSync(path.dirname(d), { recursive: true }); fs.copyFileSync(abs, d); return d;
}
async function fsOp(op, a = {}) {
  switch (op) {
    case 'carpetas': return carpetas().map(c => ({ nombre: c.nombre, ruta: c.ruta }));
    case 'existe': { const r = resolverRuta(a.ruta); return { existe: fs.existsSync(r.abs), rel: r.rel, carpeta: fs.existsSync(r.abs) && fs.statSync(r.abs).isDirectory() }; }
    case 'listar': {
      const r = resolverRuta(a.ruta || ''), prof = Math.max(1, Math.min(6, Number(a.profundidad) || 2)), lineas = [];
      if (!fs.statSync(r.abs).isDirectory()) throw new Error(r.rel + ' es un archivo, no una carpeta.');
      const walk = (dir, nivel, pre) => {
        let ents; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
        ents.sort((x, y) => (y.isDirectory() - x.isDirectory()) || x.name.localeCompare(y.name));
        for (const e of ents) {
          if (lineas.length >= 400) return;
          if (e.isDirectory()) {
            const salta = FS_SALTAR.has(e.name) || e.name.startsWith('.');
            lineas.push(pre + e.name + '/' + (salta ? '  (omitida)' : ''));
            if (!salta && nivel < prof) walk(path.join(dir, e.name), nivel + 1, pre + '  ');
          } else if (e.isFile()) { let t = 0; try { t = fs.statSync(path.join(dir, e.name)).size; } catch {} lineas.push(pre + e.name + '  ' + kb(t)); }
        }
      };
      walk(r.abs, 1, '');
      return r.rel + '/\n' + (lineas.join('\n') || '(vacía)') + (lineas.length >= 400 ? '\n… (hay más; lista una subcarpeta)' : '');
    }
    case 'leer': {
      const r = resolverRuta(a.ruta), st = fs.statSync(r.abs);
      if (st.isDirectory()) throw new Error(r.rel + ' es una carpeta: usa listar_archivos.');
      if (st.size > 2 * 1048576) throw new Error(r.rel + ' pesa ' + kb(st.size) + ': demasiado para leerlo entero. Usa buscar_texto.');
      const b = fs.readFileSync(r.abs);
      if (esBinario(b)) throw new Error(r.rel + ' es un archivo binario (imagen, ejecutable…): no se puede leer como texto.');
      const ls = b.toString('utf8').split(/\r?\n/), d = Math.max(1, Number(a.desde) || 1), h = Math.min(ls.length, Number(a.hasta) || ls.length);
      let txt = ls.slice(d - 1, h).map((l, i) => String(d + i).padStart(4) + '  ' + l).join('\n');
      const max = 60000; let cortado = false;
      if (txt.length > max) { txt = txt.slice(0, max); cortado = true; }
      return r.rel + ' (' + ls.length + ' líneas' + (d > 1 || h < ls.length ? ', mostrando ' + d + '-' + h : '') + ')\n' + txt + (cortado ? '\n… (cortado; pide un rango con desde/hasta)' : '');
    }
    case 'buscar': {
      const r = resolverRuta(a.ruta || ''), q = String(a.texto || '').trim();
      if (!q) throw new Error('Falta el texto a buscar.');
      const ql = q.toLowerCase(), res = []; let vistos = 0;
      const walk = dir => {
        let ents; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
        for (const e of ents) {
          if (res.length >= 100 || vistos >= 3000) return;
          const p = path.join(dir, e.name);
          if (e.isDirectory()) { if (!FS_SALTAR.has(e.name) && !e.name.startsWith('.')) walk(p); continue; }
          if (!e.isFile()) continue;
          let st; try { st = fs.statSync(p); } catch { continue; } if (st.size > 1048576) continue;
          vistos++;
          let b; try { b = fs.readFileSync(p); } catch { continue; } if (esBinario(b)) continue;
          const rel = r.rel + '/' + path.relative(r.abs, p).split(path.sep).join('/');
          if (e.name.toLowerCase().includes(ql)) res.push(rel + '  (nombre)');
          b.toString('utf8').split(/\r?\n/).forEach((l, i) => { if (res.length < 100 && l.toLowerCase().includes(ql)) res.push(rel + ':' + (i + 1) + ': ' + l.trim().slice(0, 200)); });
        }
      };
      if (fs.statSync(r.abs).isDirectory()) walk(r.abs); else { vistos = 1; const b = fs.readFileSync(r.abs); if (!esBinario(b)) b.toString('utf8').split(/\r?\n/).forEach((l, i) => { if (res.length < 100 && l.toLowerCase().includes(ql)) res.push(r.rel + ':' + (i + 1) + ': ' + l.trim().slice(0, 200)); }); }
      return res.length ? res.join('\n') + (res.length >= 100 ? '\n… (hay más; afina la búsqueda)' : '') : 'No aparece «' + q + '» en ' + r.rel + ' (' + vistos + ' archivos mirados).';
    }
    case 'escribir': {
      const r = resolverRuta(a.ruta), txt = String(a.contenido == null ? '' : a.contenido);
      if (fs.existsSync(r.abs) && fs.statSync(r.abs).isDirectory()) throw new Error(r.rel + ' es una carpeta.');
      if (txt.length > 2 * 1048576) throw new Error('El contenido es demasiado grande (máx. 2 MB).');
      const copia = copiaSeguridad(r.abs, r.rel), nuevo = !copia;
      fs.mkdirSync(path.dirname(r.abs), { recursive: true }); fs.writeFileSync(r.abs, txt);
      return (nuevo ? 'Creado ' : 'Sobrescrito ') + r.rel + ' (' + txt.split('\n').length + ' líneas).' + (copia ? ' Copia del anterior en ' + copia : '');
    }
    case 'editar': {
      const r = resolverRuta(a.ruta), buscar = String(a.buscar || ''), poner = String(a.reemplazar == null ? '' : a.reemplazar);
      if (!buscar) throw new Error('Falta el texto a buscar (buscar).');
      const txt = fs.readFileSync(r.abs, 'utf8'), n = txt.split(buscar).length - 1;
      if (!n) throw new Error('No encuentro ese texto en ' + r.rel + '. Lee el archivo y copia el fragmento exacto (espacios incluidos).');
      if (n > 1 && !a.todas) throw new Error('Ese texto aparece ' + n + ' veces en ' + r.rel + '. Añade más contexto para que sea único, o usa todas=true.');
      const copia = copiaSeguridad(r.abs, r.rel);
      fs.writeFileSync(r.abs, a.todas ? txt.split(buscar).join(poner) : txt.replace(buscar, () => poner));
      return 'Editado ' + r.rel + ' (' + (a.todas ? n : 1) + ' cambio' + ((a.todas ? n : 1) > 1 ? 's' : '') + '). Copia del anterior en ' + copia;
    }
    case 'borrar': {
      const r = resolverRuta(a.ruta);
      if (r.esRaiz) throw new Error('No se puede borrar la carpeta conectada entera.');
      if (!fs.existsSync(r.abs)) throw new Error(r.rel + ' no existe.');
      await papelera(r.abs);
      return 'Movido a la papelera: ' + r.rel + ' (se puede recuperar desde la papelera).';
    }
    case 'mover': {
      const o = resolverRuta(a.origen), d = resolverRuta(a.destino);
      if (o.esRaiz) throw new Error('No se puede mover la carpeta conectada entera.');
      if (!fs.existsSync(o.abs)) throw new Error(o.rel + ' no existe.');
      if (fs.existsSync(d.abs)) throw new Error(d.rel + ' ya existe.');
      fs.mkdirSync(path.dirname(d.abs), { recursive: true });
      try { fs.renameSync(o.abs, d.abs); } catch { fs.cpSync(o.abs, d.abs, { recursive: true }); fs.rmSync(o.abs, { recursive: true, force: true }); }
      return 'Movido ' + o.rel + ' → ' + d.rel;
    }
    case 'crear_carpeta': { const r = resolverRuta(a.ruta); fs.mkdirSync(r.abs, { recursive: true }); return 'Carpeta lista: ' + r.rel; }
    default: throw new Error('Operación desconocida: ' + op);
  }
}
  return { carpetas, carpetaAnadir, carpetaQuitar, resolverRuta, fsOp };
};
