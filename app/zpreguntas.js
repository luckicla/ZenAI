'use strict';
// El modelo te pregunta: herramienta preguntar_usuario → tarjeta con opciones (y «otra respuesta») dentro del mensaje.
// La respuesta vuelve al modelo como resultado de la herramienta y queda guardada en el chat.
const ZPreguntas = (() => {
  const E = s => ZUI.esc(s), ico = (n, c) => ZUI.ico(n, c);
  const pend = new Map();                         // clave → resolver
  const NOMBRE = 'preguntar_usuario';
  const toolDefs = () => [{ type: 'function', function: { name: NOMBRE, description: 'Hace una pregunta al usuario con opciones para elegir (y deja escribir otra respuesta). Úsala solo cuando te falte un dato importante o haya varias formas razonables de hacer algo; no para charlar.', parameters: { type: 'object', properties: {
    pregunta: { type: 'string', description: 'La pregunta, corta y clara' },
    opciones: { type: 'array', items: { type: 'string' }, description: 'Entre 2 y 6 respuestas posibles, cortas' },
    varias: { type: 'boolean', description: 'true si puede elegir varias' },
  }, required: ['pregunta', 'opciones'] } } }];
  const systemTools = () => 'Si te falta un dato importante para hacer bien lo que te piden, o hay varias opciones razonables, pregunta con preguntar_usuario (opciones cortas y concretas) en vez de suponer. Una pregunta cada vez y solo cuando haga falta.';

  const limpiar = a => {
    const ops = (Array.isArray(a.opciones) ? a.opciones : typeof a.opciones === 'string' ? a.opciones.split(/\n|;|\|/) : []).map(x => String(x).trim()).filter(Boolean).slice(0, 6);
    return { pregunta: String(a.pregunta || a.question || '').trim().slice(0, 400) || '¿Cómo quieres seguir?', opciones: [...new Set(ops)].map(x => x.slice(0, 120)), varias: !!a.varias };
  };
  function exec(args, ctx) {
    const ai = ctx.ai, tools = (ai.tools = ai.tools || []), a = limpiar(args || {});
    const t = { id: tools.length + 1, name: NOMBRE, status: 'run', args: a, results: [], key: Math.random().toString(36).slice(2, 10) };
    tools.push(t); ctx.dirty && ctx.dirty(); ctx.s && (ctx.s.phase = 'Esperando tu respuesta…');
    return new Promise(res => {
      const fin = (r, txt) => { clearInterval(vig); pend.delete(t.key); t.status = 'ok'; t.respuesta = r; t.ms = 0; ctx.s && (ctx.s.phase = ''); ctx.dirty && ctx.dirty(); res(txt); };
      pend.set(t.key, r => fin(r, 'El usuario responde: ' + r));
      const vig = setInterval(() => { if (ctx.s && ctx.s.cancelled) fin('(sin respuesta)', 'El usuario no respondió.'); }, 400);
      setTimeout(() => { const el = document.querySelector('.zq[data-k="' + t.key + '"] button'); if (el) el.focus({ preventScroll: true }); }, 60);
    });
  }
  function cardHtml(t) {
    const a = t.args || {}, h = '<div class="wt zq' + (t.status === 'run' ? ' run' : ' ok') + '" data-id="' + t.id + '" data-k="' + E(t.key || '') + '"><div class="zq-q">' + ico('chat') + '<b>' + E(a.pregunta) + '</b></div>';
    if (t.status !== 'run') return h + '<div class="zq-r">' + ico('check') + E(t.respuesta || '') + '</div></div>';
    return h + '<div class="zq-ops" role="group" aria-label="' + E(a.pregunta) + '">' + (a.opciones || []).map(o => '<button type="button" class="zq-o" aria-pressed="false" data-v="' + E(o) + '">' + E(o) + '</button>').join('') + '</div>' +
      '<div class="zq-otra"><input class="in" type="text" placeholder="' + (a.opciones && a.opciones.length ? 'O escribe otra respuesta…' : 'Escribe tu respuesta…') + '" aria-label="Otra respuesta"><button type="button" class="btn sm pri zq-env">' + (a.varias ? 'Enviar' : 'Responder') + '</button></div></div>';
  }
  const responder = (card, r) => { const f = pend.get(card.dataset.k); if (f && r) f(r); };
  document.addEventListener('click', e => {
    const card = e.target.closest('.zq.run'); if (!card) return;
    const o = e.target.closest('.zq-o'), env = e.target.closest('.zq-env');
    const varias = card.querySelector('.zq-env').textContent === 'Enviar';
    if (o && !varias) { responder(card, o.dataset.v); return; }
    if (o) { o.setAttribute('aria-pressed', String(o.getAttribute('aria-pressed') !== 'true')); return; }
    if (env) {
      const txt = card.querySelector('.zq-otra input').value.trim();
      const sel = [...card.querySelectorAll('.zq-o[aria-pressed=true]')].map(b => b.dataset.v);
      responder(card, [...sel, txt].filter(Boolean).join(', '));
    }
  });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Enter' || !e.target.closest('.zq.run .zq-otra input')) return;
    e.preventDefault(); e.target.closest('.zq').querySelector('.zq-env').click();
  });
  return { NOMBRE, toolDefs, systemTools, exec, cardHtml };
})();
window.ZPreguntas = ZPreguntas;
