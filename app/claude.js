'use strict';
// ZenAI · puente con Claude Code («claude -p … --output-format stream-json»): prompt, ejecución y traducción de eventos
// al mismo formato que el chat de Ollama ({ items: [{ message: { content, thinking } }] }). Sin Electron, para poder probarlo.
const { spawn } = require('child_process');
const IS_WIN = process.platform === 'win32';
const qWin = s => '"' + String(s).replace(/"/g, '') + '"';
// mensajes del chat → texto para Claude: si ya hay sesión, solo el último mensaje; si no, un resumen de lo anterior
function claudePrompt(messages, conSesion) {
  const ms = (messages || []).filter(m => m && typeof m.content === 'string');
  const ultimo = [...ms].reverse().find(m => m.role === 'user');
  if (!ultimo) throw new Error('No hay mensaje que enviar.');
  if (conSesion) return ultimo.content;
  const sis = ms.filter(m => m.role === 'system').map(m => m.content).join('\n\n').trim();
  const prev = ms.filter(m => m !== ultimo && (m.role === 'user' || m.role === 'assistant')).slice(-12).map(m => (m.role === 'user' ? 'Usuario: ' : 'Asistente: ') + m.content.slice(0, 2000)).join('\n\n');
  return (sis ? 'Instrucciones del usuario para este chat:\n' + sis.slice(0, 4000) + '\n\n' : '') + (prev ? 'Conversación hasta ahora (en ZenAI, con otro modelo):\n' + prev + '\n\n' : '') + ultimo.content;
}
// ejecuta claude con los argumentos dados; send({items}) por cada trozo. → { code, err, sid, final }
function ejecutarClaude({ bin, args, cwd, prompt, sesion, send, signal }) {
  const lanzar = (sinParciales) => new Promise(fin => {
    const a = sinParciales ? args.filter(x => x !== '--include-partial-messages') : args;
    const p = IS_WIN ? spawn(qWin(bin), a.map(x => (/^[\w./:,=-]+$/.test(x) ? x : qWin(x))), { cwd, shell: true, windowsHide: true, env: { ...process.env } })
      : spawn(bin, a, { cwd, env: { ...process.env } });
    if (signal) signal.addEventListener('abort', () => { try { p.kill(); } catch {} });
    let buf = '', err = '', sid = sesion, parcial = false, final = null, enHerramienta = false;
    const linea = l => {
      let ev; try { ev = JSON.parse(l); } catch { return; }
      if (ev.session_id) sid = ev.session_id;
      if (ev.type === 'stream_event' && ev.event) {
        const e = ev.event;
        if (e.type === 'message_start') parcial = false;
        if (e.type === 'content_block_delta' && e.delta && e.delta.type === 'text_delta') { parcial = true; send({ items: [{ message: { role: 'assistant', content: e.delta.text } }] }); }
        if (e.type === 'content_block_delta' && e.delta && e.delta.type === 'thinking_delta') send({ items: [{ message: { role: 'assistant', content: '', thinking: e.delta.thinking } }] });
        return;
      }
      if (ev.type === 'assistant' && ev.message && Array.isArray(ev.message.content)) {
        for (const b of ev.message.content) {
          if (b.type === 'text' && !parcial && b.text) send({ items: [{ message: { role: 'assistant', content: b.text } }] });
          if (b.type === 'tool_use') {
            const n = String(b.name || '').replace(/^mcp__zenai__/, 'ZenAI · '), arg = b.input && (b.input.file_path || b.input.path || b.input.pattern || b.input.query || b.input.url || b.input.consulta || '');
            send({ items: [{ message: { role: 'assistant', content: '', thinking: (enHerramienta ? '' : '\n') + '→ ' + n + (arg ? ': ' + String(arg).slice(0, 120) : '') + '\n' } }] }); enHerramienta = true;
          }
        }
        return;
      }
      if (ev.type === 'result') final = ev;
    };
    p.stdout.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (l) linea(l); } });
    p.stderr.on('data', d => { err += d; if (err.length > 20000) err = err.slice(-20000); });
    p.stdin.on('error', () => {}); p.stdin.end(prompt);
    p.on('error', e => fin({ code: -1, err: e.message, sid, final }));
    p.on('close', code => { if (buf.trim()) linea(buf.trim()); fin({ code, err, sid, final }); });
  });
  return lanzar;
}
module.exports = { claudePrompt, ejecutarClaude, qWin };
