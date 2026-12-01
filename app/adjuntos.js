'use strict';
// Adjuntos del chat: botón «+», tarjetas en el compositor y en los mensajes, arrastrar y soltar, pegar, vista previa
// y preparación de lo que se envía al modelo. Se carga antes que app.js, pero solo usa sus utilidades ($, call, esc, ic,
// toast, uid, view, models, PLAN, catOf, estTok, ctxLabel, syncSend, tab, useModel...) dentro de funciones, ya con app.js cargado.
const ATT = (() => {
  const MB = 1048576, MAX_N = 10, IMG_PX = 1024, VID_PX = 768, IMG_TOK = 600;   // IMG_TOK: tokens que se cuentan por imagen
  const set = s => new Set(s.split(' '));
  const KIND = {
    image: set('png jpg jpeg webp gif bmp avif heic heif svg'), video: set('mp4 mov webm m4v'),
    pdf: set('pdf'), doc: set('docx'), sheet: set('csv tsv'),
    text: set('txt md markdown rst log srt vtt tex'),
    code: set('json jsonl ndjson xml yaml yml toml ini conf cfg env properties js mjs cjs ts tsx jsx vue svelte py rb go rs java kt kts swift c h cc cpp hpp cs php sh bash zsh fish ps1 bat sql lua r pl scala dart html htm css scss sass less gradle dockerfile makefile gitignore diff patch bib'),
  };
  const MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp', avif: 'image/avif', svg: 'image/svg+xml', heic: 'image/heic', heif: 'image/heif', mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm' };
  const ICON = { pdf: 'file', doc: 'file', text: 'file', code: 'code', sheet: 'table', image: 'image', video: 'video' };
  const LIM = { image: 30 * MB, video: 150 * MB, file: 25 * MB };
  let list = [], queue = Promise.resolve(), dragN = 0, vTok = 0, vPrev = null;
  const over = new Set();                         // modelos que el usuario quiere probar aunque no tengan visión
  const urls = new Map();                         // ruta guardada -> Promise<blob URL> (miniaturas)
  const txt = new Map();                          // ruta guardada -> Promise<{texto, chars, paginas}>

  // ---------- utilidades ----------
  const extOf = n => { const m = /\.([^./\\]+)$/.exec(n || ''); return m ? m[1].toLowerCase() : ''; };
  const clean = e => String((e && e.message) || e || 'Error').replace(/^Error invoking remote method '[^']*':\s*(Error:\s*)?/, '');
  const fmtSize = b => (b < 1024 ? b + ' B' : b < MB ? Math.round(b / 1024) + ' KB' : (b / MB).toFixed(b < 10 * MB ? 1 : 0).replace('.', ',') + ' MB');
  const fmtDur = s => { s = Math.max(0, Math.round(s || 0)); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = String(s % 60).padStart(2, '0'); return h ? h + ':' + String(m).padStart(2, '0') + ':' + x : m + ':' + x; };
  const baseName = n => { const e = extOf(n), b = e ? n.slice(0, -e.length - 1) : n; return b.length > 24 ? b.slice(0, 14) + '…' + b.slice(-5) : b; };
  const label = a => (extOf(a.name) || 'txt').toUpperCase().slice(0, 5);
  function classify(name, mime) {
    const e = extOf(name), base = name.toLowerCase();
    for (const k of ['image', 'video', 'pdf', 'doc', 'sheet', 'text', 'code']) if (KIND[k].has(e) || (!e && KIND[k].has(base))) return k === 'image' || k === 'video' ? { kind: k, ft: k } : { kind: 'file', ft: k };
    if (!e && /^image\//.test(mime)) return { kind: 'image', ft: 'image' };
    if (!e && /^video\//.test(mime)) return { kind: 'video', ft: 'video' };
    return null;
  }
  function fixName(f) {
    const hm = new Date().toTimeString().slice(0, 5).replace(':', '');
    if (!f.name) return 'adjunto-' + hm;
    return /^image\.(png|jpe?g|gif|webp)$/i.test(f.name) ? 'imagen-pegada-' + hm + '.' + extOf(f.name) : f.name;
  }
  const toFile = r => new File([r.bytes], r.name, { type: MIME[extOf(r.name)] || '' });
  const keepPaths = a => [a.path, ...(a.frames || []).map(f => f.path)].filter(Boolean);
  const thumbUrl = p => {
    if (!urls.has(p)) urls.set(p, call('adj:read', p).then(b => URL.createObjectURL(new Blob([b], { type: 'image/jpeg' }))).catch(() => { urls.delete(p); return null; }));
    return urls.get(p);
  };
  const once = (el, ev, ms, msg) => new Promise((res, rej) => {
    const end = () => { clearTimeout(t); el.removeEventListener(ev, y); el.removeEventListener('error', n); };
    const y = () => { end(); res(); }, n = () => { end(); rej(new Error(msg)); }, t = setTimeout(n, ms);
    el.addEventListener(ev, y); el.addEventListener('error', n);
  });
  const toBlob = (c, q) => new Promise(r => c.toBlob(r, 'image/jpeg', q));

  // ---------- tarjetas ----------
  function cardHtml(a, edit, i) {
    const st = a.state || 'ok', thumb = (a.kind === 'image' || a.kind === 'video') && st === 'ok';
    let h = '<div class="att k-' + (thumb ? a.kind : 'file') + ' t-' + (a.ft || a.kind) + ' st-' + st + '" role="button" tabindex="0" data-i="' + i + '" data-id="' + esc(a.id) +
      '" title="' + esc(a.name + (st === 'err' ? ' · ' + a.err : '')) + '" aria-label="' + esc((st === 'err' ? 'Error en ' : 'Ver ') + a.name) + '">';
    if (thumb) {
      h += '<span class="att-th"><img ' + (a.url ? 'src="' + a.url + '"' : 'data-p="' + esc(a.path) + '"') + ' alt="" draggable="false"></span>';
      if (a.kind === 'video') h += '<span class="att-play">' + ic('play') + '</span><span class="att-dur">' + fmtDur(a.dur) + '</span>';
    } else {
      h += '<span class="att-ic">' + ic(ICON[a.ft] || 'file') + '</span><span class="att-nm">' + esc(baseName(a.name)) + '</span><span class="att-meta">' + esc(label(a) + ' · ' + fmtSize(a.size || 0)) + '</span>';
    }
    if (st === 'load') h += '<span class="att-spin" role="status" aria-label="Preparando"></span>';
    if (st === 'err') h += '<span class="att-er">' + esc(a.err || 'Error') + '</span>';
    if (edit) h += '<button class="att-x" type="button" data-rm="' + esc(a.id) + '" aria-label="Quitar ' + esc(a.name) + '" title="Quitar">' + ic('x') + '</button>';
    return h + '</div>';
  }
  function hydrate(root) {                         // miniaturas de adjuntos ya guardados: se leen de userData/adjuntos
    root.querySelectorAll('img[data-p]').forEach(img => {
      const p = img.dataset.p; img.removeAttribute('data-p');
      thumbUrl(p).then(u => { if (u) img.src = u; else { const c = img.closest('.att'); if (c) c.classList.add('miss'); } });
    });
  }
  const row = adj => '<div class="atts in-msg" role="group" aria-label="Archivos adjuntos">' + adj.map((a, i) => cardHtml({ ...a, state: 'ok' }, false, i)).join('') + '</div>';
  function render() {
    const box = $('#atts'); box.hidden = !list.length;
    box.innerHTML = list.map((a, i) => cardHtml(a, true, i)).join('');
    hydrate(box); syncSend(); checkVision(); if (typeof ctxPendSched === 'function') ctxPendSched();
  }

  // ---------- modelo con visión ----------
  const VIS = /llava|vision|moondream|minicpm-v|pixtral|internvl|smolvlm|qwen[\d.]*-?vl|mistral-small3|llama4|gemma3(?!:(1b|270m))/i;
  function isVision(name) {
    const c = catOf(name);
    return c && Array.isArray(c.tipos) ? c.tipos.includes('vision') : VIS.test(name);
  }
  function checkVision() {                         // aviso dentro del compositor; devuelve true si bloquea el envío
    const w = $('#attwarn'), m = $('#model').value;
    if (!list.some(a => a.kind !== 'file') || !m || isVision(m) || over.has(m)) { w.hidden = true; w.innerHTML = ''; return false; }
    const alt = models.map(x => x.name).find(isVision);
    w.hidden = false;
    w.innerHTML = ic('alert') + '<span><b>' + esc(m) + '</b> no ve imágenes ni vídeo; no sabría qué hay en ellos.</span>' +
      (alt ? '<button class="btn sm" type="button" data-wv="use" data-m="' + esc(alt) + '">Cambiar a ' + esc(alt) + '</button>' : '<button class="btn sm" type="button" data-wv="find">Buscar un modelo con visión</button>') +
      '<button class="btn sm ghost" type="button" data-wv="skip">Probar igualmente</button>';
    return true;
  }

  // ---------- preparar adjuntos ----------
  async function prepImage(a, file) {
    const url = URL.createObjectURL(file), img = new Image();
    try {
      img.src = url;
      try { await img.decode(); } catch { throw new Error(/hei[cf]/.test(extOf(a.name)) ? 'HEIC no se puede abrir: pásalo a JPG' : 'No se pudo abrir la imagen'); }
      const w0 = img.naturalWidth, h0 = img.naturalHeight; if (!w0 || !h0) throw new Error('No se pudo abrir la imagen');
      const k = Math.min(1, IMG_PX / Math.max(w0, h0)), w = Math.max(1, Math.round(w0 * k)), h = Math.max(1, Math.round(h0 * k));
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(img, 0, 0, w, h);
      const blob = await toBlob(c, 0.88); if (!blob) throw new Error('No se pudo preparar la imagen');
      const r = await call('adj:save', a.id + '.jpg', new Uint8Array(await blob.arrayBuffer()));
      a.path = r.path; a.w = w; a.h = h; a.url = URL.createObjectURL(blob);
    } finally { URL.revokeObjectURL(url); }
  }
  async function prepVideo(a, file) {
    const v = document.createElement('video'); v.muted = true; v.playsInline = true; v.preload = 'auto';
    a.vurl = URL.createObjectURL(file); v.src = a.vurl;
    await once(v, 'loadedmetadata', 15000, 'No se pudo leer el vídeo (¿códec no compatible?)');
    if (v.readyState < 2) await once(v, 'loadeddata', 15000, 'No se pudo leer el vídeo (¿códec no compatible?)');
    const dur = v.duration; if (!isFinite(dur) || dur <= 0 || !v.videoWidth) throw new Error('No se pudo leer el vídeo');
    a.dur = dur;
    const n = dur < 20 ? 6 : dur < 90 ? 8 : dur < 300 ? 10 : 12, k = Math.min(1, VID_PX / Math.max(v.videoWidth, v.videoHeight));
    const w = Math.max(1, Math.round(v.videoWidth * k)), h = Math.max(1, Math.round(v.videoHeight * k));
    const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d');
    const frames = [];
    for (let i = 0; i < n && !a.gone; i++) {
      const t = Math.min(dur - 0.05, Math.max(Math.min(0.1, dur / 2), dur * 0.985 * i / (n - 1)));
      if (Math.abs(v.currentTime - t) > 0.01) { v.currentTime = t; await once(v, 'seeked', 10000, 'No se pudo sacar un fotograma del vídeo'); }
      g.drawImage(v, 0, 0, w, h);
      const blob = await toBlob(c, 0.82); if (!blob) throw new Error('No se pudo sacar un fotograma del vídeo');
      const r = await call('adj:save', a.id + '-' + i + '.jpg', new Uint8Array(await blob.arrayBuffer()));
      frames.push({ path: r.path, t });
      if (i === 0) { a.url = URL.createObjectURL(blob); a.path = r.path; a.frames = frames; render(); }   // la miniatura sale en cuanto hay primer fotograma
    }
    a.frames = frames; v.removeAttribute('src'); v.load();
  }
  async function prepFile(a, file) {
    const r = await call('adj:save', a.name, new Uint8Array(await file.arrayBuffer()));
    a.path = r.path;
    const t = await call('file:read', a.path);
    a.text = t.texto; a.chars = t.chars; a.pages = t.paginas;
  }
  async function prep(a, file) {
    try {
      if (a.kind === 'image') await prepImage(a, file); else if (a.kind === 'video') await prepVideo(a, file); else await prepFile(a, file);
      a.state = 'ok';
    } catch (e) { a.state = 'err'; a.err = clean(e).slice(0, 60); }
    if (a.gone) { discard(a); return; }
    render();
  }
  function discard(a) {                            // libera lo que no se envió; lo guardado se borra solo si es de este compositor
    if (a.url && a.fresh) URL.revokeObjectURL(a.url);
    if (a.vurl) { URL.revokeObjectURL(a.vurl); a.vurl = null; }
    if (a.fresh) keepPaths(a).forEach(p => call('adj:del', p).catch(() => {}));
  }
  function add(files) {
    files = [...files]; if (!files.length) return;
    if (view !== 'chat') tab('chat');
    const bad = [];
    for (const f of files) {
      if (list.length >= MAX_N) { toast('Máximo ' + MAX_N + ' adjuntos por mensaje.'); break; }
      const name = fixName(f), c = classify(name, f.type);
      if (!c) { bad.push(name); continue; }
      const a = { id: uid(), name, kind: c.kind, ft: c.ft, size: f.size, state: 'load', fresh: true };
      list.push(a);
      if (f.size > LIM[c.kind]) { a.state = 'err'; a.err = 'Pesa más de ' + fmtSize(LIM[c.kind]); continue; }
      queue = queue.then(() => (a.gone ? null : prep(a, f)));
    }
    if (bad.length) toast('Formato no compatible: ' + bad.slice(0, 3).join(', ') + (bad.length > 3 ? '…' : ''), 4500);
    render(); $('#inp').focus();
  }
  function remove(id) {
    const k = list.findIndex(a => a.id === id); if (k < 0) return;
    const a = list.splice(k, 1)[0]; a.gone = true; if (a.state !== 'load') discard(a);
    render(); $('#inp').focus();
  }

  // ---------- menú «+» ----------
  const menu = () => $('#plus-menu');
  function menuOpen(on, focus) {
    const m = menu(), b = $('#plus');
    if (on) {
      const r = b.getBoundingClientRect(); m.hidden = false;
      m.style.left = Math.max(8, Math.min(r.left, innerWidth - m.offsetWidth - 8)) + 'px'; m.style.bottom = (innerHeight - r.top + 8) + 'px';
      if (focus) m.querySelector('[role=menuitem]').focus();
    } else m.hidden = true;
    b.setAttribute('aria-expanded', String(!!on));
  }
  async function pick() {
    try {
      const r = await call('adj:pick'); if (!r) return;
      const ok = []; for (const x of r) { if (x.error) toast('«' + x.name + '»: ' + x.error, 4500); else ok.push(toFile(x)); }
      add(ok);
    } catch (e) { toast(clean(e)); }
  }
  async function shot() {
    try { const r = await call('adj:shot'); if (r.error) toast(r.error, 5000); else add([toFile(r)]); } catch (e) { toast(clean(e)); }
  }
  async function clip() {
    try { const r = await call('adj:clip'); if (!r) toast('No hay nada que pegar en el portapapeles.'); else add([new File([r.bytes], r.name, { type: r.tipo === 'imagen' ? 'image/png' : 'text/plain' })]); } catch (e) { toast(clean(e)); }
  }

  // ---------- vista previa ----------
  async function getText(a) {
    if (a.text != null) return { texto: a.text, chars: a.chars, paginas: a.pages };
    if (!txt.has(a.path)) txt.set(a.path, call('file:read', a.path).then(r => ({ texto: r.texto, chars: r.chars, paginas: r.paginas }), e => { txt.delete(a.path); throw e; }));
    return txt.get(a.path);
  }
  async function openView(a) {
    const ov = $('#att-view'), body = $('#av-body'), tok = ++vTok;
    vPrev = document.activeElement;
    $('#av-t').textContent = a.name; $('#av-m').textContent = '';
    body.innerHTML = '<div class="av-load"><span class="att-spin"></span></div>'; ov.hidden = false; $('#av-x').focus();
    const meta = t => { if (tok === vTok) $('#av-m').textContent = t; };
    try {
      if (a.kind === 'image') {
        const u = a.url || await thumbUrl(a.path); if (tok !== vTok) return; if (!u) throw new Error('El archivo ya no está disponible');
        body.innerHTML = '<img class="av-img" alt="">'; body.firstChild.src = u; body.firstChild.alt = a.name;
        meta(fmtSize(a.size || 0) + (a.w ? ' · ' + a.w + '×' + a.h + ' px al enviar' : ''));
      } else if (a.kind === 'video') {
        const fr = a.frames && a.frames.length ? a.frames : [{ path: a.path, t: 0 }];
        if (a.vurl) { body.innerHTML = '<video class="av-vid" controls playsinline></video>'; body.firstChild.src = a.vurl; }
        else {
          body.innerHTML = '<div class="av-frames">' + fr.map(f => '<figure><img alt="" data-p="' + esc(f.path) + '"><figcaption>' + fmtDur(f.t) + '</figcaption></figure>').join('') + '</div>';
          hydrate(body);
        }
        meta(fmtDur(a.dur) + ' · ' + fmtSize(a.size || 0) + ' · ' + fr.length + ' fotogramas para el modelo');
      } else {
        const t = await getText(a); if (tok !== vTok) return;
        body.innerHTML = '<pre class="av-txt"></pre>'; body.firstChild.textContent = t.texto.slice(0, 40000) + (t.texto.length > 40000 ? '\n\n[… vista previa recortada …]' : '');
        meta(label(a) + ' · ' + fmtSize(a.size || 0) + (t.paginas ? ' · ' + t.paginas + ' págs.' : '') + ' · ' + t.chars.toLocaleString('es') + ' caracteres');
      }
    } catch (e) { if (tok === vTok) body.innerHTML = '<p class="av-err">' + esc(clean(e)) + '</p>'; }
  }
  function closeView() {
    const ov = $('#att-view'); if (ov.hidden) return false;
    ov.hidden = true; $('#av-body').innerHTML = ''; vTok++;
    if (vPrev && document.contains(vPrev)) vPrev.focus();
    return true;
  }

  // ---------- lo que se envía al modelo ----------
  const b64 = async p => {
    try {
      const r = await call('adj:read', p), b = r instanceof Uint8Array ? r : new Uint8Array(r); let s = '';
      for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
      return btoa(s);
    } catch { return null; }
  };
  const evenly = (arr, k) => (k >= arr.length ? arr : k <= 1 ? [arr[0]] : Array.from({ length: k }, (_, i) => arr[Math.round(i * (arr.length - 1) / (k - 1))]));
  // Solo el último mensaje con adjuntos viaja completo (imágenes y texto); los anteriores van como nota con los nombres.
  // El presupuesto de tokens sale de num_ctx (PLAN): imágenes a ~600 tokens y el texto recortado en lo que quede.
  async function build(m, o, hist) {
    const used = hist.reduce((n, x) => n + (x.content || '').length, 0) + (o.extra || 0);
    const tok = Math.max(300, Math.floor(o.num * 0.85) - estTok(used));
    let stills = m.adj.filter(a => a.kind === 'image'); const vids = m.adj.filter(a => a.kind === 'video'), files = m.adj.filter(a => a.kind === 'file');
    const cap = Math.max(1, Math.floor(tok * (files.length ? 0.6 : 0.9) / IMG_TOK)), notes = [];
    if (stills.length > cap) { toast('Con un contexto de ' + ctxLabel(o.num) + ' solo caben ' + cap + ' imágenes: envío las primeras.', 5000); stills = stills.slice(0, cap); }
    const frames = vids.map(v => (v.frames && v.frames.length ? v.frames : [{ path: v.path, t: 0 }]));
    const room = Math.max(vids.length * 3, cap - stills.length), total = frames.reduce((n, f) => n + f.length, 0);
    const images = [];
    for (const a of stills) { const b = await b64(a.path); if (b) images.push(b); else notes.push('[No se pudo leer la imagen «' + a.name + '».]'); }
    for (let i = 0; i < vids.length; i++) {
      const fr = total > room ? evenly(frames[i], Math.max(3, Math.floor(frames[i].length * room / total))) : frames[i], got = [];
      for (const f of fr) { const b = await b64(f.path); if (b) { images.push(b); got.push(f); } }
      notes.push(got.length ? '[Vídeo «' + vids[i].name + '» (' + fmtDur(vids[i].dur) + '): ' + got.length + ' fotogramas en orden, de los instantes ' + got.map(f => fmtDur(f.t)).join(', ') + '.]' : '[No se pudo leer el vídeo «' + vids[i].name + '».]');
    }
    const texts = [];
    for (const a of files) { try { texts.push({ a, t: await getText(a) }); } catch (e) { notes.push('[No se pudo leer «' + a.name + '»: ' + clean(e) + '.]'); } }
    let left = Math.max(1500, Math.floor((tok - images.length * IMG_TOK - 150) * 3.5));   // caracteres para texto, repartidos por igual (lo corto no gasta cupo)
    const order = texts.map((x, i) => i).sort((p, q) => texts[p].t.texto.length - texts[q].t.texto.length), use = [];
    order.forEach((k, j) => { const n = Math.min(texts[k].t.texto.length, Math.floor(left / (order.length - j))); use[k] = n; left -= n; });
    const cut = [], blocks = texts.map((x, k) => {
      const s = x.t.texto, n = use[k], fence = s.includes('```') ? '````' : '```';
      if (n < s.length) cut.push(x.a.name);
      return 'Archivo: ' + x.a.name + (x.t.paginas ? ' (' + x.t.paginas + ' págs.)' : '') + '\n' + fence + '\n' + s.slice(0, n) + (n < s.length ? '\n[… recortado: se muestran ' + n.toLocaleString('es') + ' de ' + s.length.toLocaleString('es') + ' caracteres …]' : '') + '\n' + fence;
    });
    if (cut.length) toast('«' + cut.slice(0, 2).join('», «') + '» se recortó para caber en el contexto de ' + ctxLabel(o.num) + '.', 5500);
    const parts = blocks.concat(notes); if (m.content) parts.push(m.content);
    const out = { role: m.role, content: parts.join('\n\n') };
    if (images.length) out.images = images;
    return out;
  }
  let frozen = { m: null, num: 0, out: null };
  async function wire(hist, o) {
    let last = -1; hist.forEach((m, i) => { if (m.role === 'user' && m.adj && m.adj.length) last = i; });
    const out = [];
    for (let i = 0; i < hist.length; i++) {
      const m = hist[i];
      if (!m.adj || !m.adj.length) out.push({ role: m.role, content: m.content });
      else if (i !== last) out.push({ role: m.role, content: (m.content ? m.content + '\n\n' : '') + '[Adjuntos de este mensaje: ' + m.adj.map(a => a.name).join(', ') + ']' });
      else {                                       // el recorte del texto depende del historial: se calcula UNA vez por mensaje, para que se repita byte a byte en los turnos siguientes (caché KV de Ollama)
        if (!(frozen.m === m && frozen.num === o.num)) frozen = { m, num: o.num, out: await build(m, o, hist) };
        out.push(frozen.out);
      }
    }
    return out;
  }

  // ---------- API para app.js ----------
  const keep = a => {                              // lo que se guarda en el chat (rutas dentro de userData/adjuntos)
    if (a.url && a.path) urls.set(a.path, Promise.resolve(a.url));
    if (a.text != null && a.path) txt.set(a.path, Promise.resolve({ texto: a.text, chars: a.chars, paginas: a.pages }));
    return { id: a.id, name: a.name, kind: a.kind, ft: a.ft, size: a.size, path: a.path, frames: a.frames, dur: a.dur, w: a.w, h: a.h, chars: a.chars, pages: a.pages };
  };
  function gate() {                                // ¿se puede enviar ahora? Si no, avisa
    if (list.some(a => a.state === 'load')) { toast('Espera: aún se están preparando los adjuntos.'); return false; }
    if (list.some(a => a.state === 'err')) { toast('Quita los adjuntos con error antes de enviar.'); return false; }
    if (checkVision()) { toast('Este modelo no ve imágenes: cambia de modelo, quítalas o prueba igualmente.', 4500); return false; }
    return true;
  }
  function take() {
    const out = list.filter(a => a.state === 'ok').map(keep);
    list.forEach(a => { if (a.vurl) { URL.revokeObjectURL(a.vurl); a.vurl = null; } });
    list = []; render(); return out;
  }
  function clear() { const l = list; list = []; l.forEach(a => { a.gone = true; if (a.state !== 'load') discard(a); }); render(); }
  function restore(adj) { clear(); list = (adj || []).map(x => ({ ...x, state: 'ok', fresh: false })); render(); }

  function init() {
    $('#plus').onclick = () => { const on = menu().hidden; menuOpen(on, on); };
    menu().onclick = e => {
      const b = e.target.closest('[data-act]'); if (!b) return;
      menuOpen(false); $('#plus').focus();
      ({ pick, shot, clip })[b.dataset.act]();
    };
    menu().onkeydown = e => {
      const items = [...menu().querySelectorAll('[role=menuitem]')], k = items.indexOf(document.activeElement);
      if (e.key === 'ArrowDown') items[(k + 1) % items.length].focus();
      else if (e.key === 'ArrowUp') items[(k - 1 + items.length) % items.length].focus();
      else if (e.key === 'Home') items[0].focus(); else if (e.key === 'End') items[items.length - 1].focus();
      else if (e.key === 'Tab') { menuOpen(false); return; } else return;
      e.preventDefault();
    };
    $('#av-x').onclick = closeView;
    $('#att-view').onmousedown = e => { if (e.target === $('#att-view')) closeView(); };
    document.addEventListener('keydown', e => {   // en captura: Esc cierra primero la vista previa o el menú, antes que el resto de atajos
      if (e.key === 'Escape') {
        if (closeView()) { e.preventDefault(); e.stopPropagation(); }
        else if (!menu().hidden) { menuOpen(false); $('#plus').focus(); e.preventDefault(); e.stopPropagation(); }
      } else if ((e.key === 'Enter' || e.key === ' ') && e.target.classList && e.target.classList.contains('att')) { e.preventDefault(); e.target.click(); }
    }, true);
    document.addEventListener('click', e => {
      const t = e.target;
      if (!menu().hidden && !t.closest('#plus-menu') && !t.closest('#plus')) menuOpen(false);
      const x = t.closest('.att-x'); if (x) { e.stopPropagation(); remove(x.dataset.rm); return; }
      const w = t.closest('[data-wv]');
      if (w) {
        const m = $('#model').value;
        if (w.dataset.wv === 'use') useModel(w.dataset.m);
        else if (w.dataset.wv === 'find') { catF.tipo = 'vision'; tab('models'); }
        else { over.add(m); checkVision(); }
        return;
      }
      const c = t.closest('.att'); if (!c) return;
      const msg = c.closest('.msg'), a = msg ? msg._m.adj[+c.dataset.i] : list.find(y => y.id === c.dataset.id);
      if (a && (!a.state || a.state === 'ok')) openView(a);
    });
    addEventListener('resize', () => { if (!menu().hidden) menuOpen(false); });
    // arrastrar y soltar en toda la ventana
    const files = e => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
    addEventListener('dragenter', e => { if (!files(e)) return; e.preventDefault(); dragN++; $('#drop').hidden = !$('#onboard').hidden || !$('#welcome').hidden; });
    addEventListener('dragover', e => { if (!files(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
    addEventListener('dragleave', e => { if (!files(e)) return; dragN = Math.max(0, dragN - 1); if (!dragN) $('#drop').hidden = true; });
    addEventListener('drop', e => { if (!files(e)) return; e.preventDefault(); dragN = 0; $('#drop').hidden = true; if ($('#onboard').hidden && $('#welcome').hidden) { const fl = [...e.dataTransfer.files]; if (window.ZSK) ZSK.tryDrop(fl).then(h => { if (!h) add(fl); }, () => add(fl)); else add(fl); } });
    // pegar imágenes y archivos con ⌘V / Ctrl+V (el texto se pega como siempre)
    document.addEventListener('paste', e => {
      const fl = e.clipboardData ? [...e.clipboardData.files] : []; if (!fl.length) return;
      const t = e.target; if (t && t.closest && t.closest('input,textarea,select') && t.id !== 'inp') return;
      if (!$('#onboard').hidden || !$('#welcome').hidden) return;
      e.preventDefault(); add(fl);
    });
  }

  return { init, add, pick, count: () => list.length, est: () => list.reduce((n, x) => n + (x.chars ? Math.ceil(x.chars / 3.5) : 600 * Math.max(1, x.frames ? x.frames.length || 1 : 1)), 0), gate, take, clear, restore, wire, row, hydrate, sync: () => { if (typeof $ === 'function' && $('#attwarn')) checkVision(); } };
})();
