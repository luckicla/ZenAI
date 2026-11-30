'use strict';
// Lectura de adjuntos del chat en el proceso principal. Lógica pura (sin Electron):
// texto y código, PDF (pdfjs-dist, carga perezosa) y DOCX (sin dependencias: se lee word/document.xml del zip).
const fs = require('fs'), path = require('path'), zlib = require('zlib');

const MB = 1024 * 1024;
const MAX_CHARS = 600000;                          // tope duro de texto devuelto; el recorte fino lo hace la interfaz según num_ctx
const LIMITE = { texto: 5 * MB, pdf: 40 * MB, docx: 30 * MB };
const TEXTO = new Set(('txt md markdown rst log csv tsv json jsonl ndjson xml yaml yml toml ini conf cfg env properties srt vtt tex bib ' +
  'js mjs cjs ts tsx jsx vue svelte py rb go rs java kt kts swift c h cc cpp hpp cs php sh bash zsh fish ps1 bat sql lua r pl scala dart ' +
  'html htm css scss sass less gradle dockerfile makefile gitignore diff patch').split(' '));
const NOMBRES = /^(dockerfile|makefile|readme|license|changelog|\.env(\..*)?|\.gitignore)$/i;

const extDe = n => path.extname(String(n || '')).slice(1).toLowerCase();
// 'pdf' | 'docx' | 'texto' | null (según extensión)
function tipoDe(nombre) {
  const e = extDe(nombre);
  if (e === 'pdf') return 'pdf';
  if (e === 'docx') return 'docx';
  if (TEXTO.has(e) || NOMBRES.test(path.basename(String(nombre || '')))) return 'texto';
  return null;
}

function leerTexto(buf) {
  const n = Math.min(buf.length, 8000);
  for (let i = 0; i < n; i++) if (buf[i] === 0) throw new Error('No parece un archivo de texto.');
  let t;
  try { t = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { t = new TextDecoder('windows-1252').decode(buf); }
  return t.replace(/^﻿/, '');
}

// entrada de un zip (método 0 o 8) por su nombre; con tope de tamaño descomprimido
function zipEntrada(buf, quiero) {
  let e = buf.length - 22;
  for (const min = Math.max(0, buf.length - 65557); e >= min; e--) if (buf.readUInt32LE(e) === 0x06054b50) break;
  if (e < 0 || buf.readUInt32LE(e) !== 0x06054b50) throw new Error('No es un .docx válido.');
  const n = buf.readUInt16LE(e + 10);
  let p = buf.readUInt32LE(e + 16);
  for (let i = 0; i < n && p + 46 <= buf.length; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const metodo = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20), nl = buf.readUInt16LE(p + 28), xl = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32), off = buf.readUInt32LE(p + 42);
    if (buf.toString('utf8', p + 46, p + 46 + nl) === quiero) {
      const s = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28), datos = buf.subarray(s, s + csize);
      if (metodo === 0) return datos;
      if (metodo === 8) return zlib.inflateRawSync(datos, { maxOutputLength: 60 * MB });
      throw new Error('El .docx usa una compresión no admitida.');
    }
    p += 46 + nl + xl + cl;
  }
  return null;
}
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const desescapar = s => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, k) => {
  if (k[0] === '#') { const c = k[1].toLowerCase() === 'x' ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10); try { return String.fromCodePoint(c); } catch { return ''; } }
  return ENT[k.toLowerCase()] ?? m;
});
function leerDocx(buf) {
  const xml = zipEntrada(buf, 'word/document.xml');
  if (!xml) throw new Error('No es un .docx válido (falta word/document.xml).');
  let out = '';
  const re = /<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:tab\s*\/>|<w:br\s*\/>|<\/w:p>|<\/w:tc>|<\/w:tr>/g;
  const s = xml.toString('utf8');
  let m;
  while ((m = re.exec(s))) {
    if (m[1] != null) out += desescapar(m[1]);
    else if (m[0] === '</w:p>') out += '\n';
    else if (m[0] === '</w:tc>') out = out.replace(/\n$/, '') + '\t';
    else if (m[0] === '</w:tr>') out = out.replace(/\t$/, '') + '\n';
    else if (m[0].startsWith('<w:tab')) out += '\t';
    else out += '\n';
    if (out.length > MAX_CHARS * 2) break;
  }
  return out.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

let _pdf = null;
async function leerPdf(buf) {
  let lib;
  try { lib = _pdf || (_pdf = await import('pdfjs-dist/legacy/build/pdf.mjs')); }
  catch { throw new Error('Falta la librería para leer PDF (pdfjs-dist). Reinstala ZenAI o ejecuta «npm install» en app/.'); }
  const doc = await lib.getDocument({ data: new Uint8Array(buf), isEvalSupported: false, disableFontFace: true, useSystemFonts: false, verbosity: 0 }).promise;
  const paginas = doc.numPages, partes = [];
  let n = 0;
  try {
    for (let i = 1; i <= paginas && n < MAX_CHARS; i++) {
      const tc = await (await doc.getPage(i)).getTextContent();
      let t = '';
      for (const it of tc.items) { t += it.str; if (it.hasEOL) t += '\n'; }
      t = t.replace(/[ \t]+\n/g, '\n').trim();
      if (t) { partes.push('[Página ' + i + ']\n' + t); n += t.length; }
    }
  } finally { try { await doc.destroy(); } catch {} }
  return { texto: partes.join('\n\n'), paginas };
}

// ruta → { tipo, texto, chars, paginas?, truncado }. Lanza Error con un mensaje en español.
async function leer(ruta) {
  const tipo = tipoDe(ruta);
  if (!tipo) throw new Error('Este formato no se puede leer como texto.');
  const st = fs.statSync(ruta);
  if (!st.isFile()) throw new Error('No es un archivo.');
  if (st.size > LIMITE[tipo]) throw new Error('Pesa más de ' + Math.round(LIMITE[tipo] / MB) + ' MB.');
  const buf = fs.readFileSync(ruta);
  let texto, paginas;
  if (tipo === 'texto') texto = leerTexto(buf);
  else if (tipo === 'docx') texto = leerDocx(buf);
  else ({ texto, paginas } = await leerPdf(buf));
  if (!texto.trim()) throw new Error(tipo === 'pdf' ? 'El PDF no tiene texto que se pueda leer (¿es un escaneado?).' : 'El archivo está vacío.');
  const chars = texto.length, truncado = chars > MAX_CHARS;
  if (truncado) texto = texto.slice(0, MAX_CHARS);
  return { tipo, texto, chars, paginas: paginas || null, truncado };
}

module.exports = { leer, tipoDe, extDe, MAX_CHARS, LIMITE };
