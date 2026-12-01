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
// sync:datos>>

module.exports = { dsNormalizar, dsLeer, dsValidar, dsSinDuplicados, dsDividir, dsAJSONL, dsConSistema, dsTrocearDoc, dsTextoJSONL, dsPromptGenerar, dsParsearGenerados, dsPromptJuez, dsParsearJuez, dsSolape, dsTokens, dsPrincipios, dsElegirPrincipios, dsPromptCritica, dsPromptRevision, dsSinCambios, dsLeerPrompts, dsPromptGenerarCodigo, dsParsearBloques, dsBloquesCodigo };
