'use strict';
// ZenAI · Datasets para entrenar: leer varios formatos, validar, dividir, generar con un modelo «profesor» LOCAL y evaluar.
// El bloque «sync:datos» está copiado tal cual en cli/zenai.js (lo comprueba app/test/backend.test.js).
// Formato interno: { messages: [{role:'system'|'user'|'assistant', content}] }. Se exporta como JSONL «messages» (Unsloth, TRL, Axolotl)
// o como el formato clásico de ZenAI {"user","assistant"} (solo ejemplos de un turno).

// <<sync:datos
const DS_ROLES = { system: 'system', user: 'user', human: 'user', usuario: 'user', assistant: 'assistant', gpt: 'assistant', model: 'assistant', bot: 'assistant', asistente: 'assistant' };

// un objeto en cualquiera de los formatos habituales → {messages} o lanza un error con el motivo
function dsNormalizar(o) {
  if (!o || typeof o !== 'object' || Array.isArray(o)) throw new Error('no es un objeto JSON');
  const str = v => typeof v === 'string' ? v : v == null ? '' : String(v);
  let msgs;
  const lista = o.messages || o.conversations || o.conversation;
  if (Array.isArray(lista)) {
    msgs = lista.map((m, i) => {
      if (!m || typeof m !== 'object') throw new Error('mensaje ' + (i + 1) + ' no válido');
      const rol = DS_ROLES[String(m.role || m.from || '').toLowerCase()];
      if (!rol) throw new Error('rol desconocido en el mensaje ' + (i + 1) + ': «' + (m.role || m.from || '') + '»');
      return { role: rol, content: str(m.content != null ? m.content : m.value) };
    });
  } else if ('user' in o || 'assistant' in o) {
    msgs = [{ role: 'user', content: str(o.user) }, { role: 'assistant', content: str(o.assistant) }];
  } else if ('instruction' in o || 'output' in o) {
    msgs = [{ role: 'user', content: [str(o.instruction), str(o.input)].filter(x => x.trim()).join('\n\n') }, { role: 'assistant', content: str(o.output) }];
  } else if ('prompt' in o || 'completion' in o || 'response' in o) {
    msgs = [{ role: 'user', content: str(o.prompt) }, { role: 'assistant', content: str(o.completion != null ? o.completion : o.response) }];
  } else if ('question' in o || 'pregunta' in o) {
    msgs = [{ role: 'user', content: str(o.question != null ? o.question : o.pregunta) }, { role: 'assistant', content: str(o.answer != null ? o.answer : o.respuesta) }];
  } else throw new Error('formato desconocido (usa user/assistant, messages, conversations o instruction/output)');
  const sys = typeof o.system === 'string' && o.system.trim() ? o.system : null;
  if (sys && !msgs.some(m => m.role === 'system')) msgs.unshift({ role: 'system', content: sys });
  if (!msgs.some(m => m.role === 'user')) throw new Error('falta un mensaje del usuario');
  if (msgs[msgs.length - 1].role !== 'assistant') throw new Error('el último mensaje debe ser del asistente');
  if (msgs.some(m => m.role !== 'system' && !m.content.trim())) throw new Error('hay un mensaje vacío');
  return { messages: msgs };
}
// texto de un archivo (.jsonl o .json con una lista) → {ejemplos, errores:[{linea, msg}]}
function dsLeer(txt) {
  const ejemplos = [], errores = [];
  const s = String(txt || '').replace(/^\uFEFF/, '').trim();
  if (!s) return { ejemplos, errores };
  if (s[0] === '[') {
    let arr; try { arr = JSON.parse(s); } catch (e) { return { ejemplos, errores: [{ linea: 1, msg: 'JSON no válido: ' + e.message }] }; }
    arr.forEach((o, i) => { try { ejemplos.push(dsNormalizar(o)); } catch (e) { errores.push({ linea: i + 1, msg: e.message }); } });
    return { ejemplos, errores };
  }
  s.split(/\r?\n/).forEach((l, i) => {
    l = l.trim(); if (!l) return;
    let o; try { o = JSON.parse(l); } catch { errores.push({ linea: i + 1, msg: 'JSON no válido' }); return; }
    try { ejemplos.push(dsNormalizar(o)); } catch (e) { errores.push({ linea: i + 1, msg: e.message }); }
  });
  return { ejemplos, errores };
}
const dsTokens = t => Math.ceil(String(t || '').length / 3.5);   // estimación (español ~3,5 caracteres por token)
const dsClave = e => e.messages.filter(m => m.role !== 'system').map(m => m.role[0] + ':' + m.content.trim().toLowerCase().replace(/\s+/g, ' ')).join('|');
// estadísticas y avisos útiles antes de entrenar
function dsValidar(ejemplos, { maxTokens = 2048 } = {}) {
  const vistos = new Map(), dup = [], largos = [], sistemas = new Set();
  let turnos = 0, tokTot = 0, tokMax = 0, multi = 0, cortas = 0;
  ejemplos.forEach((e, i) => {
    const k = dsClave(e); if (vistos.has(k)) dup.push([vistos.get(k) + 1, i + 1]); else vistos.set(k, i);
    const tok = e.messages.reduce((n, m) => n + dsTokens(m.content) + 4, 0);
    tokTot += tok; tokMax = Math.max(tokMax, tok); if (tok > maxTokens) largos.push(i + 1);
    const u = e.messages.filter(m => m.role === 'user').length; turnos += u; if (u > 1) multi++;
    const s = e.messages.find(m => m.role === 'system'); sistemas.add(s ? s.content : '');
    const r = e.messages[e.messages.length - 1].content.trim(); if (r.length < 4) cortas++;
  });
  const n = ejemplos.length, avisos = [];
  if (n < 20) avisos.push('Solo ' + n + ' ejemplos: para personalizar bastan 10-30, para fine-tuning real conviene tener 100 o más.');
  if (dup.length) avisos.push(dup.length + ' ejemplos repetidos (p. ej. líneas ' + dup.slice(0, 3).map(d => d.join(' y ')).join(', ') + '): quítalos o el modelo los memoriza.');
  if (largos.length) avisos.push(largos.length + ' ejemplos pasan de ~' + maxTokens + ' tokens y se cortarán al entrenar (líneas ' + largos.slice(0, 5).join(', ') + (largos.length > 5 ? '…' : '') + '). Sube la longitud máxima o trocéalos.');
  if (sistemas.size > 1) avisos.push('Hay ' + sistemas.size + ' prompts de sistema distintos: usa el mismo al entrenar y al usar el modelo.');
  if (cortas) avisos.push(cortas + ' respuestas casi vacías.');
  return { n, turnos, multi, tokMedia: n ? Math.round(tokTot / n) : 0, tokMax, tokTotal: tokTot, duplicados: dup.length, largos: largos.length, sistemas: sistemas.size, avisos };
}
// quita repetidos (se queda con el primero)
function dsSinDuplicados(ejemplos) { const v = new Set(); return ejemplos.filter(e => { const k = dsClave(e); if (v.has(k)) return false; v.add(k); return true; }); }
// barajado determinista (misma semilla → misma división) y corte en entrenamiento / validación
function dsDividir(ejemplos, pctVal = 10, semilla = 3407) {
  let s = semilla >>> 0 || 1; const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  const idx = ejemplos.map((_, i) => i);
  for (let i = idx.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [idx[i], idx[j]] = [idx[j], idx[i]]; }
  const nVal = ejemplos.length < 10 ? 0 : Math.max(1, Math.round(ejemplos.length * Math.min(50, Math.max(0, pctVal)) / 100));
  return { val: idx.slice(0, nVal).map(i => ejemplos[i]), train: idx.slice(nVal).map(i => ejemplos[i]) };
}
// → texto JSONL. formato 'messages' (por defecto) o 'zenai' ({"user","assistant"}, solo un turno; los demás se omiten)
function dsAJSONL(ejemplos, formato = 'messages') {
  const lineas = [];
  for (const e of ejemplos) {
    if (formato === 'zenai') {
      const sin = e.messages.filter(m => m.role !== 'system');
      if (sin.length !== 2) continue;
      lineas.push(JSON.stringify({ user: sin[0].content, assistant: sin[1].content }));
    } else lineas.push(JSON.stringify({ messages: e.messages }));
  }
  return lineas.join('\n') + (lineas.length ? '\n' : '');
}
// con un sistema fijo: lo pone (o lo sustituye) en todos los ejemplos
function dsConSistema(ejemplos, sistema) {
  if (!sistema) return ejemplos;
  return ejemplos.map(e => ({ messages: [{ role: 'system', content: sistema }, ...e.messages.filter(m => m.role !== 'system')] }));
}

// ---------- documentos largos → trozos para el profesor o para entrenar texto continuo ----------
// trozos de ~maxTok tokens que respetan párrafos; un documento de 500 páginas da cientos de trozos manejables
function dsTrocearDoc(texto, maxTok = 1500) {
  const max = Math.max(400, maxTok * 3.5), t = String(texto || '').replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (!t) return [];
  const res = []; let cur = '';
  for (let p of t.split(/\n\n+/)) {
    while (p.length > max) {                         // párrafo enorme: se parte por frases
      let c = p.slice(0, max); const i = c.lastIndexOf('. ');
      c = i > max * 0.5 ? c.slice(0, i + 1) : c; if (cur) { res.push(cur); cur = ''; } res.push(c.trim()); p = p.slice(c.length).trim();
    }
    if (cur && cur.length + p.length + 2 > max) { res.push(cur); cur = p; } else cur = cur ? cur + '\n\n' + p : p;
  }
  if (cur) res.push(cur);
  return res;
}
// texto continuo (continued pretraining): cada trozo es un ejemplo {"text"} para que el modelo absorba el estilo y el vocabulario
function dsTextoJSONL(trozos, titulo) { return trozos.map(t => JSON.stringify({ text: (titulo ? titulo + '\n\n' : '') + t })).join('\n') + (trozos.length ? '\n' : ''); }

// ---------- profesor local: genera pares pregunta/respuesta a partir de un trozo de documento ----------
function dsPromptGenerar(trozo, { n = 5, titulo = '', estilo = '' } = {}) {
  return [
    { role: 'system', content: 'Creas datos de entrenamiento en español a partir de documentos. Devuelves SOLO un array JSON, sin texto antes ni después, con objetos {"user": "...", "assistant": "..."}. ' +
      'Reglas: preguntas variadas y naturales, como las haría una persona real (directas, de cómo hacer algo, de comparar, alguna mal escrita); respuestas correctas, completas y basadas SOLO en el documento; ' +
      'no menciones «el documento» ni «el texto»; si algo no está en el documento, no lo inventes.' + (estilo ? ' Estilo de las respuestas: ' + estilo : '') },
    { role: 'user', content: 'Documento' + (titulo ? ' («' + titulo + '»)' : '') + ':\n"""\n' + trozo + '\n"""\n\nGenera ' + n + ' ejemplos.' },
  ];
}
// respuesta del profesor → [{user, assistant}] (tolera ```json, texto alrededor y comas finales)
function dsParsearGenerados(txt) {
  let s = String(txt || '').replace(/```(?:json)?/gi, '').trim();
  const a = s.indexOf('['), b = s.lastIndexOf(']');
  if (a < 0 || b <= a) return [];
  s = s.slice(a, b + 1).replace(/,\s*([\]}])/g, '$1');
  let arr; try { arr = JSON.parse(s); } catch { return []; }
  if (!Array.isArray(arr)) return [];
  return arr.filter(o => o && typeof o.user === 'string' && typeof o.assistant === 'string' && o.user.trim() && o.assistant.trim())
    .map(o => ({ user: o.user.trim(), assistant: o.assistant.trim() }));
}

// ---------- profesor de código: tareas de programación con su script completo ----------
// Formato de bloques (no JSON): a los modelos pequeños les cuesta escapar código dentro de cadenas JSON.
function dsPromptGenerarCodigo(trozo, { n = 4, titulo = '', tema = '' } = {}) {
  return [
    { role: 'system', content: 'Creas datos de entrenamiento para un asistente experto en Python' + (tema ? ' y en ' + tema : '') + '. A partir de un fragmento de documentación inventas tareas reales que una persona pediría y las resuelves. ' +
      'Cada respuesta: una o dos frases de explicación y UN script de Python completo en un bloque ```python, listo para ejecutar (imports, argparse si recibe datos, manejo de errores, sin «TODO» ni partes por rellenar), y al final cómo usarlo en una línea. ' +
      'Peticiones variadas: scripts de terminal, automatizaciones, análisis de logs, redes, criptografía, auditoría defensiva y pruebas en sistemas propios o autorizados. Nada de malware ni de atacar a terceros. Escribe en español; el código, con nombres en inglés o español, pero coherente.\n\n' +
      'Formato EXACTO, repetido por cada ejemplo, sin nada más:\n### PETICIÓN\n<la petición del usuario>\n### RESPUESTA\n<la respuesta con el bloque ```python>' },
    { role: 'user', content: 'Documentación' + (titulo ? ' («' + titulo + '»)' : '') + ':\n"""\n' + trozo + '\n"""\n\nGenera ' + n + ' ejemplos distintos entre sí.' },
  ];
}
// texto con bloques «### PETICIÓN / ### RESPUESTA» → [{user, assistant}]
function dsParsearBloques(txt) {
  const s = String(txt || '').replace(/\r\n?/g, '\n'), res = [];
  const partes = s.split(/^#{2,4}\s*PETICI[OÓ]N\s*:?\s*$/im).slice(1);
  for (const p of partes) {
    const m = p.split(/^#{2,4}\s*RESPUESTA\s*:?\s*$/im);
    if (m.length < 2) continue;
    const user = m[0].trim(), assistant = m.slice(1).join('\n').trim();
    if (user && assistant) res.push({ user, assistant });
  }
  return res;
}
// bloques de código Python de una respuesta
function dsBloquesCodigo(txt) { return [...String(txt || '').matchAll(/```(?:python3?|py)\s*\n([\s\S]*?)```/gi)].map(m => m[1]); }
// ---------- evaluación ----------
// juez: compara dos respuestas (A/B) o puntúa una (1-5) frente a la de referencia
function dsPromptJuez(pregunta, referencia, a, b) {
  const base = 'Eres un evaluador estricto e imparcial. Valoras si la respuesta es correcta, útil, completa, clara y en el idioma del usuario. La longitud no es un mérito por sí sola. Responde SOLO con JSON.';
  if (b == null) return [{ role: 'system', content: base }, { role: 'user', content: 'Pregunta:\n' + pregunta + '\n\nRespuesta de referencia (correcta):\n' + referencia + '\n\nRespuesta a evaluar:\n' + a + '\n\nDevuelve {"nota": 1-5, "motivo": "una frase"}.' }];
  return [{ role: 'system', content: base }, { role: 'user', content: 'Pregunta:\n' + pregunta + (referencia ? '\n\nRespuesta de referencia:\n' + referencia : '') + '\n\nRespuesta A:\n' + a + '\n\nRespuesta B:\n' + b + '\n\n¿Cuál es mejor? Devuelve {"mejor": "A" | "B" | "empate", "motivo": "una frase"}.' }];
}
function dsParsearJuez(txt) {
  const s = String(txt || ''), a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a >= 0 && b > a) { try { const o = JSON.parse(s.slice(a, b + 1)); return o && typeof o === 'object' ? o : {}; } catch {} }
  const m = s.match(/nota\D{0,5}([1-5])/i) || s.match(/\b([1-5])\s*\/\s*5\b/); if (m) return { nota: +m[1] };
  const g = s.match(/\b(A|B|empate)\b/); return g ? { mejor: g[1] } : {};
}
// ---------- constitución (Constitutional AI, Bai et al. 2022): responder → criticar según un principio → corregir ----------
// Las correcciones sirven para SFT; el par (original peor, corregida mejor) sirve para DPO. Todo lo genera un modelo local.
// constitución en texto: un principio por línea que empiece por «-», «*» o «1.»; lo demás (títulos, notas) se ignora
function dsPrincipios(txt) {
  return String(txt || '').split(/\r?\n/).map(l => l.match(/^\s*(?:[-*•]|\d+[.)])\s+(.+\S)\s*$/)).filter(Boolean).map(m => m[1]);
}
// elige k principios para un ejemplo (rotando, para que todos salgan con la misma frecuencia)
function dsElegirPrincipios(principios, i, k = 2) { const r = []; for (let j = 0; j < Math.min(k, principios.length); j++) r.push(principios[(i * k + j) % principios.length]); return r; }
function dsPromptCritica(pregunta, respuesta, principios) {
  return [
    { role: 'system', content: 'Eres un revisor exigente. Lees una respuesta de un asistente y señalas con precisión en qué no cumple los principios indicados. Si los cumple bien, dilo.' },
    { role: 'user', content: 'Pregunta del usuario:\n' + pregunta + '\n\nRespuesta del asistente:\n' + respuesta + '\n\nPrincipios:\n' + principios.map(p => '- ' + p).join('\n') +
      '\n\nEscribe una crítica breve (máximo 5 frases): qué falla y qué habría que cambiar. Si no hay nada que mejorar, responde exactamente: SIN CAMBIOS' },
  ];
}
function dsPromptRevision(pregunta, respuesta, critica, principios) {
  return [
    { role: 'system', content: 'Reescribes respuestas de un asistente para que cumplan sus principios. Devuelves SOLO la respuesta nueva, lista para el usuario, sin explicar los cambios ni mencionar la crítica.' },
    { role: 'user', content: 'Pregunta del usuario:\n' + pregunta + '\n\nRespuesta original:\n' + respuesta + '\n\nCrítica:\n' + critica + '\n\nPrincipios:\n' + principios.map(p => '- ' + p).join('\n') + '\n\nEscribe la respuesta corregida.' },
  ];
}
const dsSinCambios = c => /^\s*SIN CAMBIOS\b/i.test(String(c || ''));
// prompts sueltos: .txt (uno por línea) o .jsonl en cualquier formato (se usa el primer mensaje del usuario)
function dsLeerPrompts(txt) {
  const s = String(txt || '').replace(/^﻿/, '').trim(); if (!s) return [];
  if (s[0] === '{' || s[0] === '[') {
    const { ejemplos } = dsLeer(s), res = ejemplos.map(e => e.messages.find(m => m.role === 'user').content);
    if (res.length) return res;
    return s.split(/\r?\n/).map(l => { try { const o = JSON.parse(l); return String(o.prompt || o.user || o.pregunta || ''); } catch { return ''; } }).filter(x => x.trim());
  }
  return s.split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith('#'));
}
// similitud por palabras (F1 de tokens) entre la respuesta y la referencia: barata y sin juez
function dsSolape(a, b) {
  const pa = String(a || '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [], pb = String(b || '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
  if (!pa.length || !pb.length) return 0;
  const cnt = new Map(); for (const w of pb) cnt.set(w, (cnt.get(w) || 0) + 1);
  let comun = 0; for (const w of pa) { const n = cnt.get(w) || 0; if (n) { comun++; cnt.set(w, n - 1); } }
  if (!comun) return 0;
  const p = comun / pa.length, r = comun / pb.length; return +(2 * p * r / (p + r)).toFixed(3);
}
// ---------- estudio de datos: filas de cualquier tipo, formatos, limpieza, mezcla, traducción y estadísticas ----------
// Fila canónica: {messages} (SFT) · {prompt, chosen, rejected, system?} (DPO) · {text} (texto continuo).
const dsFamilia = f => f.messages ? 'sft' : f.chosen != null ? 'dpo' : 'texto';
const dsStr = v => typeof v === 'string' ? v : v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
const dsRolDe = m => DS_ROLES[String((m && (m.role || m.from)) || '').toLowerCase()];
const dsCont = m => dsStr(m.content != null ? m.content : m.value);
// un objeto en cualquier formato (también DPO y texto) → fila canónica, o lanza un error con el motivo.
// cols = { pregunta, respuesta, sistema }: nombres de columna a mano (CSV o datasets con columnas raras)
function dsFilaDe(o, cols) {
  if (!o || typeof o !== 'object' || Array.isArray(o)) throw new Error('no es un objeto JSON');
  if (cols && (cols.pregunta || cols.respuesta)) {
    for (const k of [cols.pregunta, cols.respuesta]) if (!k || !(k in o)) throw new Error('no hay columna «' + (k || '?') + '»');
    return dsNormalizar({ user: dsStr(o[cols.pregunta]), assistant: dsStr(o[cols.respuesta]), ...(cols.sistema && o[cols.sistema] ? { system: dsStr(o[cols.sistema]) } : {}) });
  }
  if ('chosen' in o && 'rejected' in o) {
    const resp = v => Array.isArray(v) ? dsCont(v.filter(m => m && dsRolDe(m) === 'assistant').pop() || {}) : dsStr(v);
    let prompt = o.prompt != null ? o.prompt : o.question != null ? o.question : o.instruction, sys = typeof o.system === 'string' ? o.system : '';
    const conv = Array.isArray(prompt) ? prompt : (prompt == null && Array.isArray(o.chosen) ? o.chosen.slice(0, -1) : null);
    if (conv) { const s = conv.find(m => m && dsRolDe(m) === 'system'); if (s && !sys) sys = dsCont(s); prompt = dsCont(conv.filter(m => m && dsRolDe(m) === 'user').pop() || {}); }
    let chosen = resp(o.chosen), rejected = resp(o.rejected);
    if (prompt == null && /\n\nAssistant:/.test(chosen)) {          // estilo Anthropic HH: todo en una cadena
      const corta = s => { const i = s.lastIndexOf('\n\nAssistant:'); return [s.slice(0, i), s.slice(i + 12)]; };
      const [p, c] = corta(chosen); prompt = p.replace(/^\s*Human:\s*/, '').replace(/\n\nHuman:\s*/g, '\n\n').trim(); chosen = c; rejected = /\n\nAssistant:/.test(rejected) ? corta(rejected)[1] : rejected;
    }
    prompt = dsStr(prompt).trim(); chosen = chosen.trim(); rejected = rejected.trim();
    if (!prompt || !chosen || !rejected) throw new Error('DPO incompleto (hacen falta prompt, chosen y rejected)');
    return { prompt, chosen, rejected, ...(sys.trim() ? { system: sys } : {}) };
  }
  const sft = ['messages', 'conversations', 'conversation', 'user', 'assistant', 'instruction', 'output', 'prompt', 'completion', 'response', 'question', 'pregunta'].some(k => k in o);
  if (!sft && 'text' in o) { const text = dsStr(o.text); if (!text.trim()) throw new Error('texto vacío'); return { text }; }
  return dsNormalizar(o);
}
// CSV (separador , ; o tabulador, comillas dobles) → [[celdas]]
function dsCSV(txt) {
  const s = String(txt || '').replace(/^\uFEFF/, ''), l1 = s.slice(0, (s.indexOf('\n') + 1 || s.length + 1) - 1);
  const sep = [',', ';', '\t'].map(x => [x, l1.split(x).length]).sort((a, b) => b[1] - a[1])[0][0];
  const filas = []; let f = [], campo = '', com = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (com) { if (ch === '"') { if (s[i + 1] === '"') { campo += '"'; i++; } else com = false; } else campo += ch; }
    else if (ch === '"' && campo === '') com = true;
    else if (ch === sep) { f.push(campo); campo = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && s[i + 1] === '\n') i++; f.push(campo); campo = ''; if (f.some(x => x !== '')) filas.push(f); f = []; }
    else campo += ch;
  }
  f.push(campo); if (f.some(x => x !== '')) filas.push(f);
  return filas;
}
function dsACSV(objs) {
  const cols = []; for (const o of objs) for (const k of Object.keys(o)) if (!cols.includes(k)) cols.push(k);
  const q = v => { const s = dsStr(v); return /[",\n\r;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  return [cols.map(q).join(','), ...objs.map(o => cols.map(c => q(o[c])).join(','))].join('\n') + '\n';
}
// texto de un archivo (JSONL, JSON con una lista o CSV con cabecera) → { filas, errores:[{linea, msg}], columnas }
function dsLeerFilas(txt, { tipo = '', cols } = {}) {
  const filas = [], errores = [], s = String(txt || '').replace(/^\uFEFF/, '').trim(); let objs = [], columnas = [];
  if (!s) return { filas, errores, columnas };
  const t = tipo || (s[0] === '[' ? 'json' : s[0] === '{' ? 'jsonl' : 'csv');
  if (t === 'json') { try { objs = JSON.parse(s).map((o, i) => [i + 1, o]); } catch (e) { return { filas, errores: [{ linea: 1, msg: 'JSON no válido: ' + e.message }], columnas }; } }
  else if (t === 'csv') { const c = dsCSV(s); columnas = (c[0] || []).map(x => x.trim()); objs = c.slice(1).map((r, i) => [i + 2, Object.fromEntries(columnas.map((k, j) => [k, r[j] == null ? '' : r[j]]))]); }
  else s.split(/\r?\n/).forEach((l, i) => { l = l.trim(); if (!l) return; try { objs.push([i + 1, JSON.parse(l)]); } catch { errores.push({ linea: i + 1, msg: 'JSON no válido' }); } });
  if (!Array.isArray(objs)) return { filas, errores: [{ linea: 1, msg: 'el JSON no es una lista' }], columnas };
  for (const [linea, o] of objs) {
    if (!columnas.length && o && typeof o === 'object') columnas = Object.keys(o);
    try { filas.push(dsFilaDe(o, cols)); } catch (e) { errores.push({ linea, msg: e.message }); }
  }
  return { filas, errores, columnas };
}
const DS_FORMATOS = { messages: 'messages (Unsloth, TRL, Axolotl)', sharegpt: 'ShareGPT (conversations/from/value)', alpaca: 'Alpaca (instruction/input/output)', 'user-assistant': 'user / assistant (ZenAI)', 'prompt-completion': 'prompt / completion', texto: 'texto continuo ({"text"})', dpo: 'DPO (prompt / chosen / rejected)' };
// fila canónica → objeto en el formato pedido, o null si no se puede (p. ej. varios turnos en Alpaca, o SFT → DPO)
function dsAFormato(f, formato) {
  const fam = dsFamilia(f);
  const msgs = fam === 'sft' ? f.messages : fam === 'dpo' ? [...(f.system ? [{ role: 'system', content: f.system }] : []), { role: 'user', content: f.prompt }, { role: 'assistant', content: f.chosen }] : null;
  const sys = msgs && msgs.find(m => m.role === 'system'), sin = msgs && msgs.filter(m => m.role !== 'system'), uno = !!sin && sin.length === 2, S = sys ? { system: sys.content } : {};
  switch (formato) {
    case 'messages': return msgs ? { messages: msgs } : null;
    case 'sharegpt': return msgs ? { conversations: msgs.map(m => ({ from: { system: 'system', user: 'human', assistant: 'gpt' }[m.role], value: m.content })) } : null;
    case 'alpaca': return uno ? { instruction: sin[0].content, input: '', output: sin[1].content, ...S } : null;
    case 'user-assistant': return uno ? { ...S, user: sin[0].content, assistant: sin[1].content } : null;
    case 'prompt-completion': return uno ? { ...S, prompt: sin[0].content, completion: sin[1].content } : null;
    case 'texto': return fam === 'texto' ? { text: f.text } : { text: msgs.map(m => (m.role === 'user' ? 'Usuario: ' : m.role === 'assistant' ? 'Asistente: ' : '') + m.content).join('\n\n') };
    case 'dpo': return fam === 'dpo' ? { ...(f.system ? { system: f.system } : {}), prompt: f.prompt, chosen: f.chosen, rejected: f.rejected } : null;
  }
  throw new Error('Formato desconocido: ' + formato + '. Hay: ' + Object.keys(DS_FORMATOS).join(', '));
}
// pregunta, respuesta y texto completo de una fila (para filtros y estadísticas)
function dsPartes(f) {
  const fam = dsFamilia(f);
  if (fam === 'texto') return { pregunta: '', respuesta: f.text, todo: f.text, turnos: 0 };
  if (fam === 'dpo') return { pregunta: f.prompt, respuesta: f.chosen, todo: f.prompt + '\n' + f.chosen, turnos: 1 };
  const u = f.messages.filter(m => m.role === 'user'), a = f.messages.filter(m => m.role === 'assistant');
  return { pregunta: u.map(m => m.content).join('\n'), respuesta: a.map(m => m.content).join('\n'), todo: f.messages.filter(m => m.role !== 'system').map(m => m.content).join('\n'), turnos: u.length };
}
const dsFilaJSONL = filas => filas.map(f => JSON.stringify(f)).join('\n') + (filas.length ? '\n' : '');

// ---------- detectores para limpiar ----------
const DS_CJK = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\uf900-\ufaff\u3000-\u303f\uff01-\uff60]/;
const dsTieneCJK = t => DS_CJK.test(String(t || ''));
const DS_RECHAZO_TODO = [/\bcomo (?:un |una )?(?:modelo de (?:lenguaje|ia|inteligencia artificial)|asistente (?:de ia|virtual|de inteligencia artificial)|inteligencia artificial|ia)\s*,/i, /\bas an ai\b|\bas a (?:large )?language model\b/i,
  /\bno (?:tengo|poseo) (?:opiniones|sentimientos|emociones|creencias) (?:personales|propias)\b/i];
const DS_RECHAZO_INICIO = [/\b(?:lo siento|lamentablemente|disculpa|me temo que)\b[^.!?\n]{0,120}\bno (?:puedo|me es posible|estoy en condiciones|est[aá] permitido)/i,
  /^\W*no (?:puedo|me es posible) (?:ayudarte|ayudar|proporcionar|responder|cumplir|hacer eso|realizar|asistir|generar|crear|dar)/i,
  /\bi(?:'m| am) sorry,? (?:but )?i (?:can(?:'|no)t|am unable|won't)|^\W*i can(?:'|no)t (?:help|assist|provide|comply|do that)/i];
// «Como modelo de lenguaje…», «Lo siento, no puedo…»: el modelo aprendería a negarse
const dsEsRechazo = t => { const s = String(t || ''), ini = s.slice(0, 250); return DS_RECHAZO_TODO.some(r => r.test(s)) || DS_RECHAZO_INICIO.some(r => r.test(ini)); };
const DS_IDENTIDAD = [/\b(?:claude\b(?!\s+(?:monet|debussy|shannon|l[ée]vi))|chat\s?gpt|gpt-?(?:3(?:\.5)?|4(?:o|\.\d)?|5)\b|openai|anthropic)/i,
  /\b(?:soy|me llamo|i am|i'm)\s+(?:qwen|llama|gemma|mistral|deepseek|phi|gemini|bard)\b/i,
  /\b(?:cread[oa]|desarrollad[oa]|entrenad[oa]|diseñad[oa]|created|developed|trained)\s+(?:por|by)\s+(?:alibaba|meta|google|openai|anthropic|mistral|deepseek|microsoft)\b/i];
// la respuesta dice ser (o habla de) Claude, ChatGPT, OpenAI, Anthropic, Qwen…: el modelo afinado acabaría diciendo que es otro
const dsMencionaIdentidad = t => DS_IDENTIDAD.some(r => r.test(String(t || '')));
// UTF-8 leído como Latin-1 («Ã©», «â€™») o caracteres perdidos («�»)
const dsMojibake = t => /Ã[\u0080-\u00bf\u2018-\u203a\u0152\u0153\u0160\u0161\u0178\u017d\u017e\u02c6\u02dc\u20ac\u2122]|â€|Â[\u0080-\u00bf]|\ufffd/.test(String(t || ''));

// idioma aproximado por palabras frecuentes (y por escritura para chino, japonés y coreano)
const DS_PAL = {
  es: 'el la los las del que y en por para con una es está son pero como más muy también qué cómo hay este esta eso puedes usted',
  en: 'the and is are of to in that it with for this you not be have was what how can',
  pt: 'o os as do da dos das que e em por para com uma é está são mas como mais muito também não você isso',
  fr: 'le la les des du que et en pour avec une est sont mais comme plus très aussi pas vous ce cette il elle',
  de: 'der die das und ist nicht ein eine mit für auf den dem sich auch es ich sie wir',
  it: 'il lo la gli le del della che e è per con una sono ma come più molto anche non questo questa',
};
const DS_PALS = Object.fromEntries(Object.entries(DS_PAL).map(([k, v]) => [k, new Set(v.split(' '))]));
function dsIdioma(t) {
  const s = String(t || '').slice(0, 3000), letras = (s.match(/\p{L}/gu) || []).length; if (!letras) return '?';
  const cjk = (s.match(/[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]/g) || []).length;
  if (cjk / letras > 0.2) return /[\uac00-\ud7af]/.test(s) ? 'ko' : /[\u3040-\u30ff]/.test(s) ? 'ja' : 'zh';
  const w = s.toLowerCase().match(/\p{L}+/gu) || []; if (w.length < 3) return '?';
  let mejor = '?', max = 0;
  for (const [k, set] of Object.entries(DS_PALS)) { let n = 0; for (const x of w) if (set.has(x)) n++; if (n > max) { max = n; mejor = k; } }
  return max / w.length >= 0.08 ? mejor : '?';
}
const DS_IDIOMAS = { es: 'español', en: 'inglés', pt: 'portugués', fr: 'francés', de: 'alemán', it: 'italiano', ca: 'catalán', gl: 'gallego', eu: 'euskera' };

// ---------- casi duplicados: MinHash (64 funciones) sobre pares de palabras seguidas + LSH (16 bandas de 4) ----------
// Encuentra candidatos sin comparar todos con todos: 100 000 filas en segundos, en JS puro.
const DS_TILDES = { á: 'a', à: 'a', â: 'a', ä: 'a', é: 'e', è: 'e', ê: 'e', ë: 'e', í: 'i', ì: 'i', î: 'i', ï: 'i', ó: 'o', ò: 'o', ô: 'o', ö: 'o', ú: 'u', ù: 'u', û: 'u', ü: 'u' };
const dsNormTexto = t => String(t || '').toLowerCase().replace(/[áàâäéèêëíìîïóòôöúùûü]/g, c => DS_TILDES[c]).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
function dsHash32(s) { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); } return h >>> 0; }
const DS_MH = 64, DS_SEM = (() => { let s = 0x9e3779b9; return Array.from({ length: DS_MH }, () => (s = (Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) + 0x6d2b79f5) >>> 0)); })();
function dsFirma(t, yaNorm = false) {
  const w = (yaNorm ? t : dsNormTexto(t)).slice(0, 3000).split(' ').filter(Boolean), sh = new Set();
  if (w.length < 2) sh.add(dsHash32(w.join(' ')));
  else for (let i = 0; i + 2 <= w.length; i++) sh.add(dsHash32(w[i] + ' ' + w[i + 1]));
  const f = new Uint32Array(DS_MH).fill(0xffffffff);
  for (const x of sh) for (let j = 0; j < DS_MH; j++) { let v = Math.imul(x ^ DS_SEM[j], 0x85ebca6b); v ^= v >>> 13; v = Math.imul(v, 0xc2b2ae35); v ^= v >>> 16; v >>>= 0; if (v < f[j]) f[j] = v; }
  return f;
}
// parecido estimado (Jaccard de pares de palabras) entre dos firmas, 0..1
const dsParecido = (a, b) => { let n = 0; for (let j = 0; j < DS_MH; j++) if (a[j] === b[j]) n++; return n / DS_MH; };
// índice incremental: buscar(texto) → posición del primer texto parecido (≥ umbral) o -1; si no hay ninguno, lo guarda
function dsIndiceCasi(umbral = 0.8) {
  const B = 16, R = DS_MH / B, cubos = Array.from({ length: B }, () => new Map()), firmas = [];
  return {
    buscar(t, guardar = true, yaNorm = false) {
      const f = dsFirma(t, yaNorm), claves = []; let hallado = -1;
      for (let b = 0; b < B; b++) {
        let k = 0; for (let r = 0; r < R; r++) k = (Math.imul(k, 0x9e3779b1) ^ f[b * R + r]) >>> 0;   // las colisiones solo añaden candidatos: se comprueban
        claves.push(k);
        const l = cubos[b].get(k);
        if (l && hallado < 0) for (const i of l) if (dsParecido(f, firmas[i]) >= umbral) { hallado = i; break; }
      }
      if (hallado < 0 && guardar) { const id = firmas.length; firmas.push(f); claves.forEach((k, b) => { const l = cubos[b].get(k); if (l) l.push(id); else cubos[b].set(k, [id]); }); }
      return hallado;
    },
    get n() { return firmas.length; },
  };
}

// ---------- limpiar ----------
const DS_MOTIVOS = { formato: 'Formato no válido', vacio: 'Vacíos', corto: 'Respuesta demasiado corta', largo: 'Demasiado largos', mojibake: 'Texto mal codificado («Ã©», «â€™»)',
  cjk: 'Caracteres chinos, japoneses o coreanos', identidad: 'Dicen ser otro modelo (Claude, ChatGPT, OpenAI…)', rechazo: 'Rechazos («como modelo de lenguaje…»)', idioma: 'En otro idioma',
  duplicado: 'Duplicados exactos', casi_duplicado: 'Casi duplicados', juez: 'Nota baja del juez' };
// resumen corto de una fila para informes y vistas previas
function dsResumenFila(f, max = 300) {
  const c = s => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > max ? s.slice(0, max) + '…' : s; };
  const fam = dsFamilia(f), p = dsPartes(f);
  if (fam === 'dpo') return { pregunta: c(f.prompt), respuesta: c(f.chosen), rechazada: c(f.rejected) };
  if (fam === 'texto') return { texto: c(f.text) };
  return { pregunta: c(f.messages.find(m => m.role === 'user').content), respuesta: c(f.messages.filter(m => m.role === 'assistant').pop().content), ...(p.turnos > 1 ? { turnos: p.turnos } : {}) };
}
// o = { idioma:'es', minTok:2, maxTok:4096, casi:0.8 (0 = no), soloIdioma:false, quitar:{ duplicados, cortos, largos, mojibake, cjk, identidad, rechazos }: false para desactivar }
// → { filas, quitadas: {motivo: n}, ejemplos: {motivo: [resumen…]} }. Se queda siempre con la primera de cada grupo de repetidas.
function dsLimpiar(filas, o = {}) {
  const { idioma = 'es', minTok = 2, maxTok = 4096, casi = 0.8, soloIdioma = false, quitar = {} } = o, si = k => quitar[k] !== false;
  const quitadas = {}, ejemplos = {}, quedan = [], exactos = new Set(), idx = si('duplicados') && casi > 0 && casi < 1 ? dsIndiceCasi(casi) : null;
  const cjkVale = /^(zh|ja|ko)/.test(idioma);
  for (const f of filas) {
    const { pregunta, respuesta, todo } = dsPartes(f); let m = null;
    if (!respuesta.trim() || (dsFamilia(f) !== 'texto' && !pregunta.trim())) m = 'vacio';
    else if (si('cortos') && dsTokens(respuesta.trim()) < minTok) m = 'corto';
    else if (si('largos') && maxTok > 0 && dsTokens(todo) > maxTok) m = 'largo';
    else if (si('mojibake') && dsMojibake(todo)) m = 'mojibake';
    else if (si('cjk') && !cjkVale && dsTieneCJK(respuesta)) m = 'cjk';
    else if (si('identidad') && dsMencionaIdentidad(respuesta)) m = 'identidad';
    else if (si('rechazos') && dsEsRechazo(respuesta)) m = 'rechazo';
    else if (soloIdioma && respuesta.length > 40 && !['?', idioma].includes(dsIdioma(respuesta))) m = 'idioma';
    else if (si('duplicados')) { const k = dsNormTexto(todo); if (exactos.has(k)) m = 'duplicado'; else { exactos.add(k); if (idx && idx.buscar(k, true, true) >= 0) m = 'casi_duplicado'; } }
    if (m) { quitadas[m] = (quitadas[m] || 0) + 1; const e = ejemplos[m] = ejemplos[m] || []; if (e.length < 3) e.push(dsResumenFila(f, 200)); }
    else quedan.push(f);
  }
  return { filas: quedan, quitadas, ejemplos };
}
// juez local de calidad: nota de 1 a 5 a una respuesta (sin referencia)
function dsPromptCalidad(pregunta, respuesta, idioma = 'es') {
  return [{ role: 'system', content: 'Eres un evaluador estricto de datos de entrenamiento. Valoras si la respuesta es correcta, útil, completa, clara, sin relleno y en ' + (DS_IDIOMAS[idioma] || idioma) + '. Responde SOLO con JSON.' },
    { role: 'user', content: 'Pregunta:\n' + pregunta + '\n\nRespuesta:\n' + respuesta + '\n\nDevuelve {"nota": 1-5, "motivo": "una frase"} (1 = mala o incorrecta, 3 = aceptable, 5 = excelente).' }];
}

// ---------- mezclar y dividir ----------
function dsAleatorio(semilla = 3407) { let s = semilla >>> 0 || 1; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
function dsBarajar(arr, rnd) { const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
// fuentes = [{ filas, peso }] → { filas, cuantas:[n por fuente] }. Sin total: el mayor que respeta las proporciones sin repetir filas.
// repetir:true permite pasar del tamaño de una fuente (la recorre otra vez, barajada) para llegar al total pedido.
function dsMezclar(fuentes, { total = 0, semilla = 3407, repetir = false } = {}) {
  const pesos = fuentes.map(f => Math.max(0, Number(f.peso) || 0)), suma = pesos.reduce((a, b) => a + b, 0);
  if (!fuentes.length || !suma) throw new Error('Pon un peso mayor que 0 en al menos un archivo.');
  const p = pesos.map(w => w / suma), cabe = Math.floor(Math.min(...fuentes.map((f, i) => p[i] ? f.filas.length / p[i] : Infinity)) + 1e-9);
  let N = total > 0 ? Math.floor(total) : cabe; if (!repetir) N = Math.min(N, cabe);
  const exacto = p.map(x => x * N), cuantas = exacto.map(x => Math.floor(x + 1e-9));
  exacto.map((x, i) => [x - cuantas[i], i]).sort((a, b) => b[0] - a[0]).slice(0, N - cuantas.reduce((a, b) => a + b, 0)).forEach(([, i]) => cuantas[i]++);
  const rnd = dsAleatorio(semilla), res = [];
  fuentes.forEach((f, i) => {
    let tomadas = 0;
    while (tomadas < cuantas[i] && f.filas.length) { for (const x of dsBarajar(f.filas, rnd)) { if (tomadas >= cuantas[i]) break; res.push(x); tomadas++; } }
    cuantas[i] = tomadas;
  });
  return { filas: dsBarajar(res, rnd), cuantas };
}
// barajado con semilla y corte en entrenamiento / validación / prueba (porcentajes)
function dsDividirTres(filas, { val = 5, test = 0, semilla = 3407 } = {}) {
  const a = dsBarajar(filas, dsAleatorio(semilla)), n = a.length, pc = x => Math.min(45, Math.max(0, Number(x) || 0));
  const nT = pc(test) && n >= 10 ? Math.max(1, Math.round(n * pc(test) / 100)) : 0, nV = pc(val) && n >= 10 ? Math.max(1, Math.round(n * pc(val) / 100)) : 0;
  return { test: a.slice(0, nT), val: a.slice(nT, nT + nV), train: a.slice(nT + nV) };
}

// ---------- estadísticas ----------
function dsResumenNum(v) {
  if (!v.length) return { media: 0, mediana: 0, p90: 0, p99: 0, max: 0 };
  const s = Float64Array.from(v).sort(), q = x => s[Math.min(s.length - 1, Math.floor(x * s.length))];
  return { media: Math.round(s.reduce((a, b) => a + b, 0) / s.length), mediana: q(0.5), p90: q(0.9), p99: q(0.99), max: s[s.length - 1] };
}
function dsEstadisticas(filas, { semilla = 7, muestra = 5, casi = 0.8, maxTok = 2048 } = {}) {
  const familias = {}, idiomas = {}, turnos = {}, sistemas = new Set(), tq = [], tr = [], tt = [], exactos = new Set(), idx = dsIndiceCasi(casi);
  const cortes = [128, 256, 512, 1024, 2048, 4096], hist = new Array(cortes.length + 1).fill(0);
  let dup = 0, casiDup = 0, cjk = 0, rechazos = 0, identidad = 0, mojibake = 0, largos = 0;
  for (const f of filas) {
    const fam = dsFamilia(f), p = dsPartes(f), tot = dsTokens(p.todo);
    familias[fam] = (familias[fam] || 0) + 1;
    if (fam !== 'texto') { const k = p.turnos > 2 ? '3+' : String(p.turnos); turnos[k] = (turnos[k] || 0) + 1; tq.push(dsTokens(p.pregunta)); }
    tr.push(dsTokens(p.respuesta)); tt.push(tot); if (tot > maxTok) largos++;
    let i = 0; while (i < cortes.length && tot > cortes[i]) i++; hist[i]++;
    const id = dsIdioma(p.respuesta.length > 30 ? p.respuesta : p.todo); idiomas[id] = (idiomas[id] || 0) + 1;
    sistemas.add(fam === 'sft' ? (f.messages.find(m => m.role === 'system') || {}).content || '' : f.system || '');
    const k = dsNormTexto(p.todo); if (exactos.has(k)) dup++; else { exactos.add(k); if (idx.buscar(k, true, true) >= 0) casiDup++; }
    if (dsTieneCJK(p.respuesta)) cjk++; if (dsEsRechazo(p.respuesta)) rechazos++; if (dsMencionaIdentidad(p.respuesta)) identidad++; if (dsMojibake(p.todo)) mojibake++;
  }
  const n = filas.length, rnd = dsAleatorio(semilla), elegidas = dsBarajar(filas.map((_, i) => i), rnd).slice(0, muestra).sort((a, b) => a - b);
  const histograma = hist.map((c, i) => ({ rango: i === 0 ? '0-' + cortes[0] : i === cortes.length ? '>' + cortes[i - 1] : cortes[i - 1] + '-' + cortes[i], n: c }));
  const avisos = [], pct = x => Math.round(100 * x / (n || 1));
  if (n < 50) avisos.push('Solo ' + n + ' filas: para afinar de verdad conviene tener cientos.');
  if (dup + casiDup) avisos.push((dup + casiDup) + ' filas repetidas o casi iguales (' + pct(dup + casiDup) + ' %): pasa «Limpiar».');
  if (cjk) avisos.push(cjk + ' respuestas con caracteres chinos, japoneses o coreanos.');
  if (rechazos) avisos.push(rechazos + ' respuestas que se niegan («como modelo de lenguaje…»).');
  if (identidad) avisos.push(identidad + ' respuestas que mencionan a Claude, ChatGPT, OpenAI u otro modelo.');
  if (mojibake) avisos.push(mojibake + ' filas con texto mal codificado.');
  if (largos) avisos.push(largos + ' filas pasan de ~' + maxTok + ' tokens y se cortarán al entrenar.');
  if (sistemas.size > 1) avisos.push(sistemas.size + ' prompts de sistema distintos.');
  return { filas: n, familias, turnos, tokens: { pregunta: dsResumenNum(tq), respuesta: dsResumenNum(tr), total: dsResumenNum(tt), suma: tt.reduce((a, b) => a + b, 0) }, histograma, idiomas,
    duplicados: dup, casi_duplicados: casiDup, cjk, rechazos, identidad, mojibake, largos, sistemas: sistemas.size, avisos, muestra: elegidas.map(i => ({ fila: i + 1, ...dsResumenFila(filas[i]) })) };
}

// ---------- profesor local: estilos, datos sintéticos (self-instruct / evol-instruct) y traducción ----------
const DS_ESTILOS = { qa: 'preguntas y respuestas', instrucciones: 'instrucciones', conversacion: 'conversación de varios turnos', razonamiento: 'razonamiento paso a paso' };
function dsPromptEstudio(trozo, { n = 5, titulo = '', estilo = 'qa', tema = '', idioma = 'es' } = {}) {
  const leng = DS_IDIOMAS[idioma] || idioma, conv = estilo === 'conversacion';
  const como = {
    qa: 'Preguntas variadas y naturales, como las haría una persona real (directas, de cómo hacer algo, de comparar, alguna mal escrita); respuestas correctas y completas.',
    instrucciones: 'Peticiones en imperativo que alguien pediría a un asistente sobre este contenido (resume, explica a un principiante, haz una lista, compara, redacta, extrae datos…); respuestas que cumplen la petición con el formato pedido.',
    conversacion: 'Conversaciones realistas de 2 a 4 turnos: el usuario pregunta, el asistente responde, el usuario repregunta o pide aclarar algo, etc.',
    razonamiento: 'Preguntas que exigen pensar (calcular, deducir, aplicar el contenido a un caso). Cada respuesta razona paso a paso y termina con una línea «Respuesta: …».',
  }[estilo] || '';
  const forma = conv ? 'objetos {"turnos": ["usuario", "asistente", "usuario", "asistente", …]} (número par de turnos, empieza el usuario)' : 'objetos {"user": "...", "assistant": "..."}';
  return [
    { role: 'system', content: 'Creas datos de entrenamiento en ' + leng + ' a partir de documentos. Devuelves SOLO un array JSON, sin texto antes ni después, con ' + forma + '. ' + como + ' ' +
      'Todo se basa SOLO en el documento; no menciones «el documento» ni «el texto»; si algo no está, no lo inventes. No digas quién eres ni que eres una IA.' + (tema ? ' Céntrate en: ' + tema + '.' : '') + ' Escribe en ' + leng + '.' },
    { role: 'user', content: 'Documento' + (titulo ? ' («' + titulo + '»)' : '') + ':\n"""\n' + trozo + '\n"""\n\nGenera ' + n + ' ejemplos.' },
  ];
}
// array JSON dentro de una respuesta (tolera ```json, texto alrededor y comas finales)
function dsExtraerArray(txt) {
  let s = String(txt || '').replace(/```(?:json)?/gi, '').trim();
  const a = s.indexOf('['), b = s.lastIndexOf(']'); if (a < 0 || b <= a) return [];
  s = s.slice(a, b + 1).replace(/,\s*([\]}])/g, '$1');
  try { const r = JSON.parse(s); return Array.isArray(r) ? r : []; } catch { return []; }
}
// respuesta del profesor → [[{role, content}…]] (listas de mensajes sin sistema)
function dsParsearEstudio(txt, estilo = 'qa') {
  const res = [];
  for (const o of dsExtraerArray(txt)) {
    if (!o || typeof o !== 'object') continue;
    const turnos = Array.isArray(o.turnos) ? o.turnos : Array.isArray(o.messages) ? o.messages.map(m => m && m.content) : null;
    if (turnos) {
      const t = turnos.map(x => typeof x === 'string' ? x.trim() : '').filter(Boolean), par = t.slice(0, t.length - (t.length % 2));
      if (par.length >= 2) res.push(par.map((c, i) => ({ role: i % 2 ? 'assistant' : 'user', content: c })));
    } else if (typeof o.user === 'string' && typeof o.assistant === 'string' && o.user.trim() && o.assistant.trim()) res.push([{ role: 'user', content: o.user.trim() }, { role: 'assistant', content: o.assistant.trim() }]);
  }
  return estilo === 'conversacion' ? res : res.filter(m => m.length === 2).concat(res.filter(m => m.length > 2));
}
// self-instruct: tareas nuevas a partir de unas pocas de ejemplo
function dsPromptSemillas(tema, ejemplos, { n = 8, idioma = 'es' } = {}) {
  const leng = DS_IDIOMAS[idioma] || idioma;
  return [
    { role: 'system', content: 'Inventas peticiones realistas que personas reales harían a un asistente experto' + (tema ? ' en ' + tema : '') + '. Devuelves SOLO un array JSON de cadenas, sin texto antes ni después. ' +
      'Varía el tipo (preguntas, tareas, problemas, peticiones de ejemplos o de código si encaja), la dificultad, la longitud y el tono. Cada petición se entiende sola. No copies los ejemplos ni hagas variantes casi iguales. Escribe en ' + leng + '.' },
    { role: 'user', content: 'Ejemplos:\n' + ejemplos.map((e, i) => (i + 1) + '. ' + e).join('\n') + '\n\nEscribe ' + n + ' peticiones nuevas y distintas entre sí.' },
  ];
}
// evol-instruct (WizardLM): reescribe una petición para hacerla más difícil (en profundidad) o más rara (en amplitud)
const DS_EVOL = {
  restricciones: 'Añade una o dos restricciones o requisitos concretos más.',
  profundizar: 'Si toca un tema, pide más profundidad y detalle sobre él.',
  concretar: 'Sustituye las ideas generales por casos más concretos.',
  razonar: 'Haz que resolverla exija varios pasos de razonamiento explícito.',
  amplitud: 'Inspírate en ella para crear una petición NUEVA del mismo campo pero sobre algo menos habitual, de dificultad parecida.',
};
function dsPromptEvolucionar(peticion, modo = 'restricciones', idioma = 'es') {
  return [
    { role: 'system', content: 'Reescribes peticiones para un asistente y las haces más exigentes sin que dejen de ser razonables y respondibles. La nueva petición debe entenderse sola, sin hacer referencia a la original. Devuelves SOLO la nueva petición, en ' + (DS_IDIOMAS[idioma] || idioma) + ', sin comillas ni explicaciones. No añadas más de 20-30 palabras.' },
    { role: 'user', content: 'Petición:\n' + peticion + '\n\nCómo reescribirla: ' + (DS_EVOL[modo] || DS_EVOL.restricciones) },
  ];
}
// limpia la petición devuelta por el profesor («Nueva petición: "…"» → …)
const dsLimpiarPeticion = t => String(t || '').replace(/^\s*(?:#+\s*)?(?:nueva petici[oó]n|petici[oó]n (?:reescrita|nueva)|new (?:prompt|instruction)|rewritten prompt)\s*:?\s*/i, '').trim().replace(/^["«“]([\s\S]*)["»”]$/, '$1').trim();
// ¿la versión evolucionada sirve? (no es igual, no es una negativa, no habla de «la petición original»…)
function dsEvolValida(orig, nueva) {
  const a = dsNormTexto(orig), b = dsNormTexto(nueva);
  if (!b || b.length < 10 || a === b) return false;
  if (/petici[oó]n (original|dada|anterior)|reescrit|#|given prompt|rewritten/i.test(nueva)) return false;
  return !dsEsRechazo(nueva) && nueva.length < Math.max(600, orig.length * 4);
}
// traducción: el código (``` … ``` y `…`) se cambia por marcadores para que no se toque
function dsProtegerCodigo(t) {
  const trozos = [];
  const texto = String(t || '').replace(/```[\s\S]*?```|`[^`\n]+`/g, m => '⟦C' + (trozos.push(m) - 1) + '⟧');
  return { texto, trozos };
}
// → texto con el código devuelto, o null si el modelo perdió o duplicó algún marcador
function dsRestaurarCodigo(t, trozos) {
  const s = String(t || ''), vistos = (s.match(/⟦C\d+⟧/g) || []);
  if (vistos.length !== trozos.length || new Set(vistos).size !== trozos.length) return null;
  return s.replace(/⟦C(\d+)⟧/g, (m, i) => trozos[+i] != null ? trozos[+i] : m);
}
function dsPromptTraducir(texto, idioma = 'es') {
  const leng = DS_IDIOMAS[idioma] || idioma;
  return [
    { role: 'system', content: 'Eres un traductor profesional al ' + leng + ' natural (de España si es español). Traduces el texto que te dan y devuelves SOLO la traducción, sin notas ni comillas. ' +
      'Conserva el formato Markdown, los saltos de línea, las listas, los números, las URL y los nombres propios. Los marcadores como ⟦C0⟧ son código: déjalos exactamente igual y en su sitio. Si el texto es una pregunta o una orden, tradúcela; no la respondas.' },
    { role: 'user', content: texto },
  ];
}
// sync:datos>>

module.exports = { dsNormalizar, dsLeer, dsValidar, dsSinDuplicados, dsDividir, dsAJSONL, dsConSistema, dsTrocearDoc, dsTextoJSONL, dsPromptGenerar, dsParsearGenerados, dsPromptJuez, dsParsearJuez, dsSolape, dsTokens, dsPrincipios, dsElegirPrincipios, dsPromptCritica, dsPromptRevision, dsSinCambios, dsLeerPrompts, dsPromptGenerarCodigo, dsParsearBloques, dsBloquesCodigo };
Object.assign(module.exports, { dsFamilia, dsFilaDe, dsCSV, dsACSV, dsLeerFilas, DS_FORMATOS, dsAFormato, dsPartes, dsFilaJSONL, dsTieneCJK, dsEsRechazo, dsMencionaIdentidad, dsMojibake, dsIdioma, DS_IDIOMAS, dsNormTexto, dsFirma, dsParecido, dsIndiceCasi, DS_MOTIVOS, dsResumenFila, dsLimpiar, dsPromptCalidad, dsAleatorio, dsBarajar, dsMezclar, dsDividirTres, dsEstadisticas, DS_ESTILOS, dsPromptEstudio, dsExtraerArray, dsParsearEstudio, dsPromptSemillas, DS_EVOL, dsPromptEvolucionar, dsLimpiarPeticion, dsEvolValida, dsProtegerCodigo, dsRestaurarCodigo, dsPromptTraducir });
