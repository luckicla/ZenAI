'use strict';
// «Pensando»: razonamiento aparte (cápsula plegable), separador de <think> al vuelo y marca animada según el logo elegido.
// Las marcas son SVG planos de 48×48 que solo mueven transform, opacity o el trazo; sin filtros. Su estado base es el «acabado»,
// así en modo Ahorro y con prefers-reduced-motion (que apagan las animaciones) se ven quietas y completas.
(function () {
  const A = 'var(--acc)', B = 'var(--acc2)', T = 'var(--tx)';
  const petal = (rot, fill, op, d) => '<path class="zk-p" style="animation-delay:' + d + 's" transform="rotate(' + rot + ' 24 43)" d="M24 43C17.5 35 17 24 24 13C31 24 30.5 35 24 43Z" fill="' + fill + '" fill-opacity="' + op + '"/>';
  const PX = [                                    // loto pixel: a = menta, b = violeta, c = reflejo
    '......a......', '.....aaa.....', '.b...aaa...b.', '.bb.aaaaa.bb.', '.bbbaaaaabbb.', '..bbbaaabbb..', '...bbbbbbb...', '.............', '..ccc...ccc..'];
  const px = () => PX.map((row, y) => [...row].map((ch, x) => ch === '.' ? '' :
    '<rect class="zk-px" style="animation-delay:' + (((x * 7 + y * 13) % 16) * 0.1).toFixed(1) + 's" x="' + (x * 3.6 + 0.6).toFixed(1) + '" y="' + (y * 3.6 + 7).toFixed(1) + '" width="3.6" height="3.6" fill="' + (ch === 'a' ? A : ch === 'b' ? B : T) + '"' + (ch === 'c' ? ' fill-opacity=".45"' : '') + '/>').join('')).join('');
  const MARKS = {
    loto: '<g class="zk-b">' + petal(-50, B, .55, 0) + petal(50, B, .55, .3) + petal(-25, B, .8, .6) + petal(25, B, .8, .9) + petal(0, A, .95, 1.2) + '</g>' +
      '<path d="M13 46H35" stroke="' + B + '" stroke-opacity=".5" stroke-width="1.6" stroke-linecap="round"/>' +
      '<path class="zk-s" d="M24 1.5L25.3 5.2L29 6.5L25.3 7.8L24 11.5L22.7 7.8L19 6.5L22.7 5.2Z" fill="' + T + '"/>',
    'loto-pixel': px(),
    enso: '<g transform="rotate(-70 24 24)"><circle class="zk-ring" cx="24" cy="24" r="17" pathLength="100" fill="none" stroke="' + B + '" stroke-width="5" stroke-linecap="round"/></g>' +
      '<path d="M20 19.5L24.5 24L20 28.5" fill="none" stroke="' + T + '" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/><rect x="28.5" y="19" width="4" height="10" rx="1.2" fill="' + A + '"/>',
    cairn: '<path d="M6 32a7 7 0 0 1 7-7h22a7 7 0 0 1 7 7v1a7 7 0 0 1-7 7H17l-8 6 1.5-7A7 7 0 0 1 6 33z" fill="' + B + '" fill-opacity=".8"/>' +
      '<circle cx="16" cy="33" r="1.7" fill="#0a0a0d"/><circle cx="24" cy="33" r="1.7" fill="#0a0a0d"/><circle cx="32" cy="33" r="1.7" fill="#0a0a0d"/>' +
      '<ellipse class="zk-st" style="animation-delay:0s" cx="24" cy="23" rx="12" ry="5" fill="' + T + '" fill-opacity=".92"/>' +
      '<ellipse class="zk-st" style="animation-delay:.35s" cx="24" cy="16" rx="8.5" ry="4" fill="' + T + '" fill-opacity=".8"/>' +
      '<ellipse class="zk-st" style="animation-delay:.7s" cx="24" cy="10" rx="5" ry="3" fill="' + A + '"/>',
    'z-red': '<path d="M12 12H36L12 36H36" fill="none" stroke="' + B + '" stroke-opacity=".5" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<path class="zk-pulse" d="M12 12H36L12 36H36" pathLength="100" fill="none" stroke="' + A + '" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/>' +
      [[12, 12, 0], [36, 12, .7], [12, 36, 1.7], [36, 36, 2.4]].map(([x, y, d]) => '<circle class="zk-n" style="animation-delay:' + d + 's" cx="' + x + '" cy="' + y + '" r="4.4" fill="var(--s2)" stroke="' + (d % 2 ? A : B) + '" stroke-width="2.4"/>').join(''),
    recorte: '<g class="zk-sheet"><rect x="12" y="6" width="25" height="31" rx="2.5" fill="' + T + '" transform="rotate(-5 24 22)"/>' +
      '<path class="zk-z" d="M18 14H31L18 29H31" pathLength="100" fill="none" stroke="#111" stroke-width="4.2" stroke-linejoin="miter" transform="rotate(-5 24 22)"/>' +
      '<rect x="6" y="5" width="12" height="5" rx="1" fill="' + A + '" fill-opacity=".7" transform="rotate(-35 12 7)"/></g>' +
      '<path class="zk-march" d="M2 44.5H46" stroke="' + A + '" stroke-width="3.2" stroke-dasharray="5 5"/>' +
      '<g class="zk-badge"><circle cx="38" cy="33" r="7" fill="' + B + '" stroke="#0a0a0d" stroke-width="1.6"/><text x="38" y="35.8" text-anchor="middle" font-size="7.5" font-weight="800" fill="#0a0a0d" font-family="system-ui,sans-serif">AI</text></g>',
  };
  const mark = (id, cls) => '<span class="zk zk-' + (MARKS[id] ? id : 'loto') + (cls ? ' ' + cls : '') + '" role="img" aria-label="Pensando"><svg viewBox="0 0 48 48" aria-hidden="true">' + (MARKS[id] || MARKS.loto) + '</svg></span>';

  // Separa <think>…</think> del contenido mientras llega, también si la etiqueta viene partida entre trozos.
  // Solo se reconoce la etiqueta de apertura al principio de la respuesta; así un texto que hable de «<think>» no se rompe.
  function splitter() {
    const OPEN = '<think>', CLOSE = '</think>';
    let phase = 'pre', buf = '', trim = false;
    const hold = (s, tag) => { for (let k = Math.min(tag.length - 1, s.length); k > 0; k--) if (tag.startsWith(s.slice(-k))) return k; return 0; };
    function run(final) {
      let c = '', t = '';
      for (let guard = 0; guard < 20; guard++) {
        if (phase === 'pre') {
          const s = buf.replace(/^\s+/, '');
          if (s.startsWith(OPEN)) { buf = s.slice(OPEN.length); phase = 'think'; continue; }
          if (!final && OPEN.startsWith(s)) break;            // vacío o inicio de «<think>»: se espera al siguiente trozo
          phase = 'out'; continue;
        }
        if (phase === 'think') {
          const i = buf.indexOf(CLOSE);
          if (i >= 0) { t += buf.slice(0, i); buf = buf.slice(i + CLOSE.length); phase = 'out'; trim = true; continue; }
          const h = final ? 0 : hold(buf, CLOSE);
          t += buf.slice(0, buf.length - h); buf = buf.slice(buf.length - h); break;
        }
        if (trim) { buf = buf.replace(/^\s+/, ''); if (buf) trim = false; }
        c += buf; buf = ''; break;
      }
      return { c, t };
    }
    return { push: s => { buf += s; return run(false); }, end: () => run(true) };
  }

  const dur = s => (s >= 60 ? Math.floor(s / 60) + ' min ' + (s % 60 ? s % 60 + ' s' : '') : s + ' s').trim();
  const label = (m, live) => live ? 'Pensando…' : m.thinkSecs ? 'Pensó durante ' + dur(m.thinkSecs) : 'Razonamiento';
  const CHEV = '<svg class="i think-c" aria-hidden="true" viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg>';
  // cápsula plegable «Pensando…» / «Pensó durante 12 s»; plegada por defecto
  function capsule(m, live, logo) {
    const d = document.createElement('div'); d.className = 'think';
    d.innerHTML = '<button class="think-b" type="button" aria-expanded="false"><span class="think-ic"></span><span class="think-l"></span>' + CHEV + '</button><div class="think-t" hidden></div>';
    d._logo = logo; paint(d, m, live); return d;
  }
  function paint(d, m, live) {
    const on = !!live; d.classList.toggle('live', on);
    if (d._live !== on) { d._live = on; d.querySelector('.think-ic').innerHTML = mark(d._logo, on ? 'zk-sm' : 'zk-sm zk-off'); }
    d.querySelector('.think-l').textContent = label(m, on);
    const t = d.querySelector('.think-t');
    if (!t.hidden && t._n !== m.thinking.length) { const end = t.scrollHeight - t.scrollTop - t.clientHeight < 30; t.textContent = m.thinking; if (end) t.scrollTop = t.scrollHeight; t._n = m.thinking.length; }
  }
  function toggle(d, m) {
    const b = d.querySelector('.think-b'), t = d.querySelector('.think-t'), open = t.hidden;
    t.hidden = !open; b.setAttribute('aria-expanded', String(open));
    if (open) { t.textContent = m.thinking; t._n = m.thinking.length; t.scrollTop = t.scrollHeight; }
  }
  window.ZThink = { mark, splitter, capsule, paint, toggle, dur };
})();
