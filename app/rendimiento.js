'use strict';
// ZenAI: rendimiento en CPU. Lógica pura, sin Electron ni DOM, compartida por la interfaz (window.ZPerf) y el CLI.
// El CLI (cli/zenai.js) lleva copia IDÉNTICA del bloque «sync:rendimiento» (lo comprueba app/test/backend.test.js; se copia con app/test/sync-cli.js).
(function (root) {
// <<sync:rendimiento
// ---- orden estable del prompt ----
// Ollama reutiliza la caché KV mientras el PREFIJO de `messages` sea idéntico byte a byte entre turnos. Orden, de más a menos estable:
//   1) sistemas (instrucciones, skill, herramientas)   2) ejemplos few-shot   3) resumen de lo compactado   4) historial
//   5) contexto de internet (RAG), justo antes del último mensaje del usuario   6) «continúa» (solo al reanudar)
// Nada cambiante va al principio (ni fechas: si hacen falta, van dentro del mensaje del usuario al crearlo). El historial no se reescribe.
// → { messages, headChars }: headChars = caracteres de 1+2 (el bloque que num_keep debe conservar).
function armarPrompt({ sistemas, ejemplos, resumen, hist, rag, cont }) {
  const messages = []; let headChars = 0;
  for (const s of sistemas || []) if (s) { messages.push({ role: 'system', content: s }); headChars += s.length; }
  for (const e of ejemplos || []) { messages.push({ role: 'user', content: e.user }, { role: 'assistant', content: e.assistant }); headChars += (e.user || '').length + (e.assistant || '').length; }
  if (resumen) messages.push({ role: 'system', content: 'Resumen de lo hablado: ' + resumen });
  const base = messages.length;
  messages.push(...(hist || []));
  if (rag) {
    let k = messages.length - 1;
    while (k >= base && messages[k].role !== 'user') k--;
    messages.splice(k >= base ? k : messages.length, 0, { role: 'system', content: rag });
  }
  if (cont) messages.push({ role: 'user', content: cont });
  return { messages, headChars };
}
// num_keep: tokens (≈ caracteres / 3,5 + 8 de plantilla) del bloque estable inicial; nunca más de la mitad del contexto. 0 = no fijar.
// Si Ollama desplaza el contexto, conserva las instrucciones. Es una opción por petición: no recarga el modelo.
function numKeep(headChars, numCtx) {
  if (!(headChars > 0)) return 0;
  return Math.min(Math.ceil(headChars / 3.5) + 8, Math.floor((numCtx || 2048) / 2));
}
// «primera palabra en 1,2 s» (tiempo desde el envío hasta el primer trozo)
function fmtPrimera(ms) {
  const s = ms / 1000;
  return 'primera palabra en ' + (s >= 10 ? String(Math.round(s)) : s.toFixed(1).replace('.', ',')) + ' s';
}

// ---- compactación inteligente ----
const SYS_RESUMEN = 'Resumes conversaciones para que otra IA pueda continuarlas. Escribe en español un resumen fiel y compacto (máximo 200 palabras, en viñetas o frases cortas): datos y cifras concretos, decisiones, preferencias del usuario, nombres, código o comandos clave y lo que quedó pendiente. No saludes ni añadas nada que no esté en la conversación.';
const COMPACT_KEEP = 6, UMBRAL_BG = 60, UMBRAL = 75;     // mensajes recientes que se conservan · % del contexto que arranca el resumen en 2.º plano · % que obliga a aplicarlo
const clipMsg = c => (c.length > 3000 ? c.slice(0, 2000) + ' […] ' + c.slice(-800) : c);
const lineaDe = m => (m.role === 'user' ? 'Usuario: ' : 'Asistente: ') + clipMsg(m.content || '');
function trocear(lineas, num) {                      // trozos que caben en la mitad del contexto
  const presup = Math.floor(num * 0.5 * 3.5), trozos = []; let act = [], n = 0;
  for (const l of lineas) { if (n + l.length > presup && act.length) { trozos.push(act); act = []; n = 0; } act.push(l); n += l.length; }
  if (act.length) trozos.push(act);
  return trozos;
}
const promptResumen = (previo, lineas) => (previo ? 'Resumen anterior:\n' + previo + '\n\n' : '') + 'Mensajes a incorporar:\n' + lineas.join('\n\n') + '\n\nEscribe el resumen actualizado.';
const firmaMsgs = msgs => { let h = 5381; for (const m of msgs) { const s = (m.role || '') + ':' + (m.content || ''); for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0; h = (h * 31 + 7) >>> 0; } return msgs.length + ':' + h; };
// Resumen en segundo plano: desde el 60 % del contexto, con el MISMO modelo y las MISMAS opciones que el chat (lo decide `resumir`),
// y sin que el usuario espere. No toca el chat hasta aplicar(): así el prefijo del prompt (y su caché) no cambia hasta que hace falta (75 %).
//   o.resumir(modelo, messages, signal, num_ctx) → Promise<texto|null>   chat = {msgs, summary, sumUpTo}
function compactador(o) {
  const keep = o.keep == null ? COMPACT_KEEP : o.keep;
  let job = null, listo = null;
  const valido = chat => !!listo && listo.chat === chat && (chat.sumUpTo || 0) === listo.start && (chat.summary || '') === listo.base &&
    chat.msgs.length > listo.upTo && firmaMsgs(chat.msgs.slice(listo.start, listo.upTo)) === listo.firma;
  return {
    // p = {num (num_ctx real), pct (% exacto de la última respuesta), model} → true si arranca
    preparar(chat, p) {
      if (job || !chat || !p || !(p.pct >= UMBRAL_BG) || !p.model) return false;
      if (valido(chat)) return false;
      const start = chat.sumUpTo || 0, hist = chat.msgs.slice(start);
      if (hist.length <= keep + 1) return false;
      const older = hist.slice(0, hist.length - keep), upTo = start + older.length, base = chat.summary || '';
      const trozos = trocear(older.map(lineaDe), p.num).slice(0, 8), ctl = new AbortController(), j = job = { cancelled: false, ctl };
      j.promise = (async () => {
        let sum = base;
        for (const t of trozos) {
          if (j.cancelled) return false;
          const r = await o.resumir(p.model, [{ role: 'system', content: SYS_RESUMEN }, { role: 'user', content: promptResumen(sum, t) }], ctl.signal, p.num);
          if (j.cancelled || !r) return false;
          sum = r;
        }
        listo = { chat, start, upTo, base, sum, firma: firmaMsgs(chat.msgs.slice(start, upTo)) };
        return true;
      })().catch(() => false).then(ok => { if (job === j) job = null; return ok; });
      return true;
    },
    // Aplica el resumen listo si sigue siendo válido (mismos mensajes, mismo resumen previo). true = aplicado.
    aplicar(chat) {
      if (!valido(chat)) { if (listo && listo.chat === chat) listo = null; return false; }
      chat.summary = listo.sum; chat.sumUpTo = listo.upTo; chat.compactadas = (chat.compactadas || 0) + 1; chat.ctx = null; listo = null;
      return true;
    },
    cancelar() { if (job) { const j = job; job = null; j.cancelled = true; j.ctl.abort(); return true; } return false; },
    descartar() { this.cancelar(); listo = null; },
    estado() { return job ? 'preparando' : listo ? 'listo' : 'libre'; },
    pendiente() { return job ? job.promise : Promise.resolve(false); },
  };
}
// sync:rendimiento>>
const api = { armarPrompt, numKeep, fmtPrimera, trocear, lineaDe, promptResumen, firmaMsgs, compactador, SYS_RESUMEN, COMPACT_KEEP, UMBRAL_BG, UMBRAL };
if (typeof module === 'object' && module.exports) module.exports = api; else root.ZPerf = api;
})(typeof window !== 'undefined' ? window : globalThis);
