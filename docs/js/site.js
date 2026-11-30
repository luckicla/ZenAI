'use strict';
// ZenAI web: menú, reveal, descargas (SO + arquitectura + releases), demos animadas,
// selector de temas, copiar. Vanilla y tolerante: si falta un elemento, se ignora.

const REPO = 'luckicla/ZenAI';
const API = `https://api.github.com/repos/${REPO}/releases/tags/app-latest`;
const RELEASES = `https://github.com/${REPO}/releases/tag/app-latest`;   // respaldo si no hay enlace directo

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
const store = (kind => ({
  get(k) { try { return JSON.parse(window[kind].getItem(k)); } catch { return null; } },
  set(k, v) { try { window[kind].setItem(k, JSON.stringify(v)); } catch {} },
}));
const session = store('sessionStorage'), local = store('localStorage');
const mb = b => b >= 1073741824 ? (b / 1073741824).toFixed(1).replace('.', ',') + ' GB'
  : b >= 1048576 ? (b / 1048576).toFixed(b < 10485760 ? 1 : 0).replace('.', ',') + ' MB'
  : Math.max(1, Math.round(b / 1024)) + ' KB';

/* ---------- menú del móvil ---------- */
(() => {
  const burger = $('.burger'), menu = $('.menu');
  if (!burger || !menu) return;
  const set = open => {
    burger.setAttribute('aria-expanded', String(open));
    burger.classList.toggle('open', open);
    menu.classList.toggle('open', open);
    menu.hidden = !open;
  };
  burger.addEventListener('click', () => set(burger.getAttribute('aria-expanded') !== 'true'));
  menu.addEventListener('click', e => { if (e.target.closest('a')) set(false); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') set(false); });
})();

/* ---------- reveal al hacer scroll ---------- */
(() => {
  const els = $$('.reveal');
  if (!els.length) return;
  if (REDUCED || !('IntersectionObserver' in window)) { els.forEach(e => e.classList.add('on')); return; }
  const io = new IntersectionObserver(es => es.forEach(e => {
    if (e.isIntersecting) { e.target.classList.add('on'); io.unobserve(e.target); }
  }), { threshold: .12, rootMargin: '0px 0px -40px 0px' });
  els.forEach(e => io.observe(e));
})();

/* ---------- copiar ---------- */
$$('[data-copy]').forEach(btn => {
  btn.addEventListener('click', async () => {
    const text = btn.getAttribute('data-copy');
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch {
      try {
        const t = document.createElement('textarea');
        t.value = text; t.style.cssText = 'position:fixed;opacity:0';
        document.body.appendChild(t); t.select();
        ok = document.execCommand('copy'); t.remove();
      } catch {}
    }
    const label = $('[data-copy-label]', btn) || btn;
    if (label._orig === undefined) label._orig = label.textContent;
    label.textContent = ok ? '¡Copiado!' : 'Cópialo a mano';
    btn.classList.toggle('ok', ok);
    clearTimeout(btn._t);
    btn._t = setTimeout(() => { label.textContent = label._orig; btn.classList.remove('ok'); }, 1600);
  });
});

/* ---------- descargas ---------- */
// Los enlaces apuntan a la release fija «app-latest» (nombres de archivo que no cambian nunca), así que funcionan
// aunque falle la API. La versión se lee de la API de GitHub (las URLs de descarga no permiten CORS).
function glRenderer() {
  try {
    const gl = document.createElement('canvas').getContext('webgl');
    const x = gl && gl.getExtension('WEBGL_debug_renderer_info');
    return x ? String(gl.getParameter(x.UNMASKED_RENDERER_WEBGL)) : '';
  } catch { return ''; }
}

// devuelve {os:'mac'|'win'|'linux'|'other', arch:'arm64'|'x64', sure:bool}
async function detect() {
  const ua = navigator.userAgent || '';
  const plat = (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || '';
  const mobile = /iPhone|iPad|iPod|Android/i.test(ua) || (navigator.userAgentData && navigator.userAgentData.mobile);
  let os = 'other';
  if (!mobile) {
    if (/mac/i.test(plat) || /Macintosh|Mac OS X/i.test(ua)) os = 'mac';
    else if (/win/i.test(plat) || /Windows/i.test(ua)) os = 'win';
    else if (/linux|x11/i.test(plat) || /Linux|X11/i.test(ua)) os = 'linux';
  }
  let arch = 'x64', sure = true;
  if (os === 'win' || os === 'linux') return { os, arch, sure };
  if (os === 'mac') {
    let a = '';
    try {
      if (navigator.userAgentData && navigator.userAgentData.getHighEntropyValues) {
        a = (await navigator.userAgentData.getHighEntropyValues(['architecture'])).architecture || '';
      }
    } catch {}
    if (/arm/i.test(a)) arch = 'arm64';
    else if (/x86/i.test(a)) arch = 'x64';
    else { // Safari/Firefox ocultan la arquitectura: se pregunta a la GPU
      sure = false;
      arch = /intel/i.test(glRenderer()) ? 'x64' : 'arm64';
    }
  }
  return { os, arch, sure };
}

const DL_BASE = `https://github.com/${REPO}/releases/download/app-latest/`;
const dl = name => DL_BASE + name;
const FILES = {   // nombres fijos de la release «app-latest»
  'mac-arm64': 'ZenAI-mac-arm64.dmg',
  'mac-x64': 'ZenAI-mac-x64.dmg',
  'win': 'ZenAI-win-x64.exe',
  'linux-appimage': 'ZenAI-linux-x86_64.AppImage',
  'linux-deb': 'ZenAI-linux-amd64.deb',
  'installer-mac': 'ZenAI-Instalador-Mac.zip',
  'installer-win': 'ZenAI-Instalador-Windows.zip',
  'installer-linux': 'ZenAI-Instalador-Linux.zip',
  'cli': 'zenai-cli.zip',
  'sums': 'SHA256SUMS.txt',
};
const LABELS = {
  'mac-arm64': 'Descargar para Mac (Apple Silicon)',
  'mac-x64': 'Descargar para Mac (Intel)',
  'win': 'Descargar para Windows',
  'linux-appimage': 'Descargar para Linux (AppImage)',
  'linux-deb': 'Descargar para Linux (.deb)',
  'installer-mac': 'Instalador para Mac',
  'installer-win': 'Instalador para Windows',
  'installer-linux': 'Instalador para Linux',
  'cli': 'Descargar el comando zenai',
  'releases': 'Ver todas las descargas',
};

// versión y tamaños desde la API: name «ZenAI 1.1.12 (última)»; si no, el body («**1.1.12**»)
async function getRelease() {
  const c = session.get('zenai:release2');
  if (c && Date.now() - c.t < 600000) return c.data;
  try {
    const r = await fetch(API, { headers: { Accept: 'application/vnd.github+json' } });
    if (!r.ok) return null;
    const j = await r.json();
    const m = /(\d+\.\d+\.\d+)/.exec(j.name || '') || /\*\*v?(\d+\.\d+\.\d+)\*\*/.exec(j.body || '');
    const data = { version: m ? m[1] : null, sizes: {} };
    (j.assets || []).forEach(a => { data.sizes[a.name] = a.size; });
    if (!data.version && !(j.assets || []).length) return null;
    session.set('zenai:release2', { t: Date.now(), data });
    return data;
  } catch { return null; }
}

function setBtn(el, href, label) {
  if (href) el.setAttribute('href', href);
  const l = el.matches('[data-download-label]') ? el : $('[data-download-label]', el);
  if (l && label) l.textContent = label;
}

async function downloads() {
  const btns = $$('[data-download]'), list = $('#dl-list'), ver = $('#dl-version');
  if (!btns.length && !list && !ver) return;
  const d = await detect();
  document.documentElement.dataset.os = d.os;
  const primary = d.os === 'mac' ? 'mac-' + d.arch : d.os === 'win' ? 'win' : d.os === 'linux' ? 'linux-appimage' : 'releases';
  const other = d.os === 'mac' ? (d.arch === 'arm64' ? 'mac-x64' : 'mac-arm64') : null;
  const globalLabel = $$('[data-download-label]').filter(l => !l.closest('[data-download]'));
  const target = k => FILES[k] ? dl(FILES[k]) : RELEASES;

  const paint = rel => {
    btns.forEach(b => {
      const v = (b.getAttribute('data-download') || 'auto').trim();
      const k = v === 'auto' || v === '' ? primary : v;
      setBtn(b, target(k), LABELS[k] || LABELS.releases);
    });
    globalLabel.forEach(l => { l.textContent = LABELS[primary]; });
    // enlace alternativo (Mac sin dato claro de arquitectura): lo muestra si existe
    $$('[data-download-alt]').forEach(a => {
      if (other && !d.sure) {
        a.hidden = false;
        setBtn(a, target(other), other === 'mac-x64' ? '¿Mac con Intel? Descarga esta' : '¿Mac con chip Apple? Descarga esta');
      } else a.hidden = true;
    });
    if (ver) ver.textContent = rel && rel.version ? 'v' + rel.version : 'última';
    if (list) {
      list.innerHTML = '';
      const add = (href, text, size) => {
        const li = document.createElement('li'), a = document.createElement('a');
        a.href = href; a.rel = 'noopener'; a.textContent = text; li.appendChild(a);
        if (size) { const s = document.createElement('span'); s.className = 'size'; s.textContent = mb(size); li.append(' ', s); }
        list.appendChild(li);
      };
      Object.keys(FILES).forEach(k => add(dl(FILES[k]), FILES[k], rel && rel.sizes[FILES[k]]));
      if (!rel) add(RELEASES, 'Ver la versión en GitHub');
    }
  };
  paint(null); // ya con SO detectado y enlaces fijos
  paint(await getRelease());
}
downloads();

/* ---------- puerta: solo anima lo visible y con la pestaña activa ---------- */
function gate(el) {
  let vis = !('IntersectionObserver' in window), waiters = [];
  const flush = () => { if (vis && !document.hidden) { const w = waiters; waiters = []; w.forEach(f => f()); } };
  if (!vis) new IntersectionObserver(es => { vis = es[es.length - 1].isIntersecting; flush(); }, { threshold: .15 }).observe(el);
  document.addEventListener('visibilitychange', flush);
  const ready = () => (vis && !document.hidden) ? Promise.resolve() : new Promise(r => waiters.push(r));
  return { sleep: async ms => { await new Promise(r => setTimeout(r, ms)); await ready(); }, ready };
}
async function typeInto(g, el, text, ms, step = 1) {
  for (let i = step; i < text.length + step; i += step) {
    el.textContent = text.slice(0, i);
    await g.sleep(ms);
  }
  el.textContent = text;
}

/* ---------- chat de demo ---------- */
const CHAT = [
  ['¿Esto manda mis preguntas a algún servidor?',
   'No. El modelo corre dentro de tu ordenador, con Ollama. Sin cuenta, sin nube y sin nadie leyendo por encima.'],
  ['Tengo un MacBook Pro de 2017. ¿Aguantará?',
   'Aguanta. Con el modo Ahorro (2 hilos y contexto corto) un modelo de 3B responde sin que el ventilador despegue.'],
  ['Escríbele a un cliente que su pantalla ya está lista.',
   'Hola, Marta. Tu pantalla ya está cambiada y probada. Puedes pasar a recogerla cuando quieras. Un saludo.'],
  ['¿Y si quiero que escriba como yo?',
   'Crea un modelo zen-… con tus ejemplos, o importa un LoRA que hayas entrenado en Colab. Lo eliges en un clic.'],
];
(() => {
  const root = $('#demo-chat'), box = root && $('.mock-msgs', root);
  if (!box) return;
  const add = (cls, txt = '') => {
    const d = document.createElement('div');
    d.className = 'msg ' + cls; d.textContent = txt;
    box.appendChild(d); box.scrollTop = box.scrollHeight; return d;
  };
  if (REDUCED) { CHAT.slice(0, 3).forEach(([q, a]) => { add('user', q); add('bot', a); }); return; }
  const g = gate(root);
  (async () => {
    for (;;) {
      await g.ready();
      box.textContent = '';
      for (const [q, a] of CHAT) {
        while (box.children.length > 4) box.removeChild(box.firstChild);
        const u = add('user'); await typeInto(g, u, q, 22); await g.sleep(350);
        const t = add('bot think'); t.innerHTML = '<i></i><i></i><i></i>'; t.setAttribute('aria-label', 'pensando…');
        await g.sleep(1300);
        t.className = 'msg bot'; t.textContent = '';
        const b = t;
        for (let i = 3; i < a.length + 3; i += 3) { b.textContent = a.slice(0, i); box.scrollTop = box.scrollHeight; await g.sleep(26); }
        b.textContent = a;
        await g.sleep(1700);
      }
      await g.sleep(3200);
    }
  })();
})();

/* ---------- terminal de demo ---------- */
const TERM = [
  ['zenai modelos', [
    'NOMBRE          TAMAÑO   MODIFICADO',
    'llama3.2:3b     2,0 GB   hace 3 días',
    'qwen2.5:7b      4,7 GB   hace 1 semana',
    'zen-tienda      2,0 GB   hoy']],
  ['zenai ahorro on', [
    'Modo Ahorro activado: 2 hilos, contexto 2048,',
    'el modelo se descarga de memoria al minuto.']],
  ['zenai "dime qué es un LoRA en una frase"', [
    'Un LoRA es un pequeño parche que enseña a un modelo',
    'un estilo o una tarea sin reentrenarlo entero.']],
  ['zenai entrenar --datos ejemplos.jsonl --base llama3.2:3b --nombre zen-tienda', [
    'Leídos 42 ejemplos de ejemplos.jsonl',
    'Creando zen-tienda sobre llama3.2:3b ...',
    'listo. Pruébalo con: zenai -m zen-tienda']],
  ['zenai -m zen-tienda "¿cuánto cuesta cambiar una pantalla?"', [
    'Depende del modelo. Dime cuál es y te doy un precio',
    'cerrado, con garantía de 6 meses.']],
];
(() => {
  const root = $('#demo-term'), body = root && $('.term-body', root);
  if (!body) return;
  const line = (cls, txt = '') => {
    const d = document.createElement('div');
    d.className = cls; d.style.whiteSpace = 'pre-wrap'; d.textContent = txt;
    body.appendChild(d); body.scrollTop = body.scrollHeight; return d;
  };
  const prompt = () => {
    const d = line('t-line'), p = document.createElement('span'), c = document.createElement('span');
    p.className = 'p'; p.textContent = '$ '; c.className = 'c';
    d.append(p, c); return c;
  };
  if (REDUCED) {
    TERM.slice(0, 3).forEach(([cmd, out]) => { prompt().textContent = cmd; out.forEach(o => line('o', o)); });
    return;
  }
  const g = gate(root);
  (async () => {
    for (;;) {
      await g.ready();
      body.textContent = '';
      for (const [cmd, out] of TERM) {
        if (body.children.length + out.length > 12) body.textContent = '';
        const c = prompt(), cur = document.createElement('span');
        cur.className = 'cur'; cur.textContent = '▋'; c.after(cur);
        await g.sleep(500);
        await typeInto(g, c, cmd, 38);
        await g.sleep(380); cur.remove();
        for (const o of out) { line('o', o); await g.sleep(260); }
        await g.sleep(1300);
      }
      await g.sleep(3000);
    }
  })();
})();

/* ---------- temas y transparencia ---------- */
(() => {
  const apps = $$('.mock-app'), btns = $$('[data-theme]'), range = $('#glass-range');
  if (!apps.length) return;
  const THEMES = ['zen', 'sakura', 'bosque', 'noche', 'papel'];
  const setTheme = t => {
    if (!THEMES.includes(t)) return;
    apps.forEach(a => { THEMES.forEach(x => a.classList.remove('t-' + x)); a.classList.add('t-' + t); });
    btns.forEach(b => {
      const on = b.getAttribute('data-theme') === t;
      b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on));
    });
  };
  const setGlass = v => {
    v = Math.max(0, Math.min(100, +v));
    if (isNaN(v)) return;
    apps.forEach(a => a.style.setProperty('--ga', v + '%'));
    $$('[data-glass-value]').forEach(e => { e.textContent = v + '%'; });
  };
  btns.forEach(b => b.addEventListener('click', () => {
    const t = b.getAttribute('data-theme'); setTheme(t); local.set('zenai:theme', t);
  }));
  if (range) range.addEventListener('input', () => { setGlass(range.value); local.set('zenai:glass', +range.value); });
  const t = local.get('zenai:theme'), gl = local.get('zenai:glass');
  if (t) setTheme(t);
  if (gl !== null && gl !== undefined) { if (range) range.value = gl; setGlass(gl); }
  else if (range) setGlass(range.value);
})();
