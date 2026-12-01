'use strict';
// ZenAI · leer un Modelfile de Ollama (FROM, ADAPTER, TEMPLATE, SYSTEM, PARAMETER, MESSAGE, LICENSE), con bloques """multilínea""".
function parseModelfile(txt) {
  const o = { from: '', adapters: [], template: '', system: '', license: [], parameters: {}, messages: [] };
  const s = String(txt || '').replace(/\r\n?/g, '\n'); let i = 0;
  const valor = () => {                            // """multilínea""" o resto de la línea
    while (s[i] === ' ' || s[i] === '\t') i++;
    if (s.startsWith('"""', i)) { const f = s.indexOf('"""', i + 3); const v = s.slice(i + 3, f < 0 ? s.length : f); i = f < 0 ? s.length : f + 3; return v; }
    const f = s.indexOf('\n', i), v = s.slice(i, f < 0 ? s.length : f); i = f < 0 ? s.length : f; return v.trim().replace(/^"(.*)"$/, '$1');
  };
  while (i < s.length) {
    while (i < s.length && /\s/.test(s[i])) i++;
    if (s[i] === '#') { const f = s.indexOf('\n', i); i = f < 0 ? s.length : f; continue; }
    const m = /^([A-Za-z]+)[ \t]+/.exec(s.slice(i, i + 40)); if (!m) { const f = s.indexOf('\n', i); i = f < 0 ? s.length : f; continue; }
    const k = m[1].toUpperCase(); i += m[0].length;
    if (k === 'PARAMETER') { const f = s.indexOf('\n', i), l = s.slice(i, f < 0 ? s.length : f).trim(); i = f < 0 ? s.length : f; const [pk, ...pv] = l.split(/\s+/); let v = pv.join(' ').replace(/^"(.*)"$/, '$1'); if (/^-?\d+(\.\d+)?$/.test(v)) v = +v; if (pk === 'stop') (o.parameters.stop = o.parameters.stop || []).push(String(v)); else o.parameters[pk] = v; continue; }
    if (k === 'MESSAGE') { const f = s.indexOf(' ', i); const role = s.slice(i, f).trim(); i = f + 1; o.messages.push({ role, content: valor() }); continue; }
    const v = valor();
    if (k === 'FROM') o.from = v; else if (k === 'ADAPTER') o.adapters.push(v); else if (k === 'TEMPLATE') o.template = v; else if (k === 'SYSTEM') o.system = v; else if (k === 'LICENSE') o.license.push(v);
  }
  return o;
}
module.exports = { parseModelfile };
