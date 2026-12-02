'use strict';
// Entrenar › Afinar: entrenamiento manual (SFT, texto, DPO, ORPO, KTO) con todas las opciones a mano y valores
// por defecto pensados para tu gráfica. Las cuentas (memoria, tiempo, presets) están en zt-afinar-calc.js.
(() => {
  if (!window.ZT || !window.ZTAfinarCalc) return;
  const ZT = window.ZT, C = window.ZTAfinarCalc, { esc, ico } = ZT;
  const num = (x, d = 1) => (Math.round(x * 10 ** d) / 10 ** d).toString().replace('.', ',');
  const fmtLoss = x => x == null || Number.isNaN(+x) ? '-' : num(+x, 3);
  const PREF = C.PREFERENCIAS;

  function campos(bases) {
    const modos = Object.entries(C.MODOS).map(([k, m]) => [k, m.titulo]);
    const notas = Object.entries(C.MODOS).map(([k, m]) => ({ id: 'nota_' + k, tipo: 'nota', etiqueta: m.desc + ' Formato: ' + m.formato, si: v => v.modo === k }));
    const sft = v => v.modo === 'sft', pref = v => PREF.includes(v.modo);
    return [
      { id: 'modo', tipo: 'lista', etiqueta: 'Qué quieres enseñarle', opciones: modos, def: 'sft', full: true },
      ...notas,
      { id: 'datos', tipo: 'archivo', etiqueta: 'Datos', ext: ['jsonl', 'json', 'txt', 'md'], ayuda: 'JSONL con un ejemplo por línea. En modo texto también vale un .txt o .md.' },
      { id: 'base', tipo: 'lista', etiqueta: 'Modelo base', opciones: bases, vacio: 'Otro (Hugging Face)', ayuda: 'Los marcados ya están en Ollama. Se baja la versión original de Hugging Face para entrenar.' },
      { id: 'hf', tipo: 'texto', etiqueta: 'Repo de Hugging Face o carpeta', placeholder: 'unsloth/Qwen3-8B', si: v => !v.base, ayuda: 'Cualquier modelo que admita Unsloth. Se usa la plantilla de chat de su tokenizer.' },
      { id: 'params', tipo: 'numero', etiqueta: 'Tamaño (miles de millones)', min: 0.1, max: 700, paso: 0.1, si: v => !v.base, ayuda: 'Solo para estimar la memoria si el nombre no lo dice.' },
      { id: 'nombre', tipo: 'texto', etiqueta: 'Nombre del modelo nuevo', placeholder: 'zen-mio', ayuda: 'Así aparecerá en Ollama y en el chat.' },
      { id: 'sistema', tipo: 'area', etiqueta: 'Prompt de sistema', filas: 2, placeholder: 'Eres el asistente de…', si: v => v.modo !== 'texto', ayuda: 'El mismo que usarás después con el modelo.' },
      // --- Más opciones ---
      { id: 'nota_lora', tipo: 'nota', etiqueta: 'LoRA: cuánto puede cambiar el modelo.', avanzado: true },
      { id: 'rango', tipo: 'numero', etiqueta: 'Rango (r)', min: 1, max: 512, def: 16, avanzado: true, ayuda: '8-16 para estilo, 32-64 para aprender más.' },
      { id: 'alpha', tipo: 'numero', etiqueta: 'Alpha', min: 1, max: 2048, def: 16, avanzado: true, ayuda: 'Normalmente igual al rango (o el doble).' },
      { id: 'dropout', tipo: 'numero', etiqueta: 'Dropout', min: 0, max: 0.5, paso: 0.01, def: 0, avanzado: true, ayuda: '0 es lo más rápido con Unsloth.' },
      { id: 'modulos', tipo: 'texto', etiqueta: 'Capas', def: 'todos', avanzado: true, ayuda: 'q,k,v,o,gate,up,down o «todos».' },
      { id: 'bits', tipo: 'lista', etiqueta: 'Precisión del modelo base', opciones: [['4', '4 bits (QLoRA, poca memoria)'], ['8', '8 bits'], ['16', '16 bits (LoRA, más fiel)']], def: '4', avanzado: true },
      { id: 'checkpointing', tipo: 'lista', etiqueta: 'Gradient checkpointing', opciones: [['unsloth', 'Unsloth (menos memoria)'], ['si', 'Normal'], ['no', 'No (más rápido, mucha memoria)']], def: 'unsloth', avanzado: true },
      { id: 'rslora', tipo: 'interruptor', etiqueta: 'rsLoRA', ayuda: 'Estabiliza rangos altos (64 o más).', avanzado: true },
      { id: 'nota_ent', tipo: 'nota', etiqueta: 'Entrenamiento.', avanzado: true },
      { id: 'lr', tipo: 'texto', etiqueta: 'Learning rate', def: '2e-4', avanzado: true, ayuda: 'sft 2e-4 · texto 1e-4 · dpo 5e-6 · orpo 8e-6 · kto 5e-6' },
      { id: 'epocas', tipo: 'numero', etiqueta: 'Épocas', min: 0.05, max: 50, paso: 0.5, def: 2, avanzado: true },
      { id: 'pasos_max', tipo: 'numero', etiqueta: 'Pasos máximos', min: 0, def: 0, avanzado: true, ayuda: '0 = según las épocas.' },
      { id: 'lote', tipo: 'numero', etiqueta: 'Lote', min: 1, max: 128, def: 2, avanzado: true, ayuda: 'Ejemplos a la vez en la GPU.' },
      { id: 'acumular', tipo: 'numero', etiqueta: 'Acumulación', min: 1, max: 512, def: 4, avanzado: true, ayuda: 'Lote efectivo = lote × acumulación.' },
      { id: 'largo', tipo: 'numero', etiqueta: 'Largo máximo (tokens)', min: 128, max: 131072, paso: 128, def: 2048, avanzado: true },
      { id: 'calentamiento', tipo: 'numero', etiqueta: 'Calentamiento', min: 0, paso: 0.01, def: 0.05, avanzado: true, ayuda: 'Fracción (0,05) o número de pasos.' },
      { id: 'programa', tipo: 'lista', etiqueta: 'Programa del learning rate', opciones: [['cosine', 'Coseno'], ['linear', 'Lineal'], ['constant', 'Constante']], def: 'cosine', avanzado: true },
      { id: 'peso_decay', tipo: 'numero', etiqueta: 'Weight decay', min: 0, max: 1, paso: 0.01, def: 0.01, avanzado: true },
      { id: 'optim', tipo: 'lista', etiqueta: 'Optimizador', opciones: [['adamw_8bit', 'AdamW 8 bits'], ['paged_adamw_8bit', 'AdamW 8 bits paginado'], ['adamw_torch', 'AdamW (32 bits)']], def: 'adamw_8bit', avanzado: true },
      { id: 'beta', tipo: 'numero', etiqueta: 'Beta', min: 0.001, max: 10, paso: 0.01, def: 0.1, si: pref, avanzado: true, ayuda: 'Fuerza de las preferencias. Más alto = se aleja menos del original.' },
      { id: 'neftune', tipo: 'numero', etiqueta: 'NEFTune', min: 0, max: 20, def: 0, si: sft, avanzado: true, ayuda: 'Ruido que a veces mejora las respuestas (5). 0 = no.' },
      { id: 'empaquetar', tipo: 'interruptor', etiqueta: 'Empaquetar ejemplos cortos', ayuda: 'Más rápido con textos cortos.', si: v => v.modo === 'texto' || v.modo === 'sft', avanzado: true },
      { id: 'solo_respuestas', tipo: 'interruptor', etiqueta: 'Aprender solo de las respuestas', ayuda: 'No de las preguntas ni del sistema.', def: true, si: sft, avanzado: true },
      { id: 'semilla', tipo: 'numero', etiqueta: 'Semilla', min: 0, def: 3407, avanzado: true },
      { id: 'nota_val', tipo: 'nota', etiqueta: 'Validación y puntos de control.', avanzado: true },
      { id: 'val', tipo: 'archivo', etiqueta: 'Datos de validación', ext: ['jsonl', 'json'], avanzado: true, ayuda: 'Si no eliges, se separa un trozo de los datos.' },
      { id: 'pct_val', tipo: 'numero', etiqueta: '% para validar', min: 0, max: 50, def: 10, si: v => !v.val, avanzado: true },
      { id: 'eval_cada', tipo: 'numero', etiqueta: 'Evaluar cada (pasos)', min: 0, def: 0, avanzado: true, ayuda: '0 = al final de cada época.' },
      { id: 'parar_si_no_mejora', tipo: 'numero', etiqueta: 'Parar si no mejora en', min: 0, max: 100, def: 0, avanzado: true, ayuda: 'Evaluaciones seguidas sin mejorar. 0 = no parar.' },
      { id: 'guardar_cada', tipo: 'numero', etiqueta: 'Punto de control cada (pasos)', min: 0, avanzado: true, ayuda: 'Vacío = unas 5 veces; 0 = nunca.' },
      { id: 'reanudar', tipo: 'texto', etiqueta: 'Reanudar el trabajo', placeholder: 'afinar-…', avanzado: true, ayuda: 'Id de un trabajo anterior que se paró (está en su tarjeta).' },
      { id: 'desde_lora', tipo: 'carpeta', etiqueta: 'Seguir desde un LoRA', avanzado: true, ayuda: 'Carpeta «lora» de un entrenamiento anterior (p. ej. DPO después de un SFT).' },
      { id: 'nota_sal', tipo: 'nota', etiqueta: 'Al terminar.', avanzado: true },
      { id: 'cuant', tipo: 'lista', etiqueta: 'Cuantización en Ollama', opciones: [['q4_k_m', 'q4_K_M (ligero, lo normal)'], ['q4_k_s', 'q4_K_S'], ['q5_k_m', 'q5_K_M'], ['q6_k', 'q6_K'], ['q8_0', 'q8_0 (más fiel)'], ['f16', 'f16 (sin cuantizar)']], def: 'q4_k_m', avanzado: true },
      { id: 'sin_ollama', tipo: 'interruptor', etiqueta: 'No crear el modelo en Ollama', avanzado: true },
      { id: 'gguf', tipo: 'interruptor', etiqueta: 'Exportar también un .gguf', ayuda: 'La primera vez compila llama.cpp.', avanzado: true },
      { id: 'guardar_lora', tipo: 'interruptor', etiqueta: 'Conservar el LoRA', ayuda: 'Sirve para seguir entrenando.', def: true, avanzado: true },
    ];
  }

  // valores del formulario → opciones del trabajo (y del estimador)
  function opciones(v) {
    const o = { ...v };
    for (const k of Object.keys(o)) if (o[k] === '' || o[k] == null || k.startsWith('nota')) delete o[k];
    if (o.base) delete o.hf; else delete o.base;
    if (o.lr != null) { const n = Number(String(o.lr).replace(',', '.')); if (!Number.isFinite(n) || n <= 0) throw new Error('El learning rate debe ser un número, como 2e-4.'); o.lr = n; }
    if (o.bits != null) o.bits = +o.bits;
    return o;
  }
  function paraEstimar(o) { return { ...o, base: o.base || o.hf, params: o.params || C.paramsDeTexto(o.hf) || null }; }

  function pintarEstimador(el, o, eq) {
    const g = eq && eq.hw && eq.hw.gpu, vram = C.vramDe(eq), comp = C.compatible(g);
    if (!o.base && !o.hf) { el.innerHTML = '<p class="mut">Elige un modelo base para ver cuánta memoria hará falta.</p>'; return; }
    const e = paraEstimar(o), m = C.memoria(e), c = C.cabe(m, vram);
    const sinTam = !o.base && !e.params;
    let h = '<div class="zta-est ' + c.estado + '"><div class="zta-cifra">' + ico('memory') + '<b>≈ ' + C.gbTxt(m.gb) + '</b>' + (vram ? ' de ' + num(vram) + ' GB' : '') +
      ' <span class="mut">(' + num(m.min) + '–' + num(m.max) + ')</span> · <b class="zta-estado">' + ({ cabe: 'cabe', justo: 'muy justo', no: 'no cabe', desconocido: 'no sé tu VRAM' })[c.estado] + '</b></div>';
    if (vram) h += '<div class="zta-barra" title="' + esc(C.gbTxt(m.gb)) + '"><i style="width:' + Math.min(100, Math.round(m.gb / vram * 100)) + '%"></i></div>';
    const p = m.partes;
    h += '<p class="mut zta-partes">Pesos ' + num(p.pesos) + ' · LoRA y optimizador ' + num(p.lora, 2) + ' · activaciones ' + num(p.activaciones) + ' · salida ' + num(p.logits) + ' · CUDA ' + num(p.fijo) + ' GB' + (sinTam ? ' · tamaño supuesto: ' + num(m.arquitectura.p) + ' B' : '') + '</p>';
    if (c.estado !== 'cabe' && vram) {
      const aj = C.ajustar(e, vram);
      if (aj.cambios.length && aj.estado !== 'no') h += '<p class="zta-consejo">' + ico('info') + '<span>' + (c.estado === 'no' ? 'No cabe' : 'Va muy justo') + ': ' + esc(aj.cambios.join(', ')) + '.</span></p>';
      else if (c.estado === 'no') h += '<p class="zta-consejo">' + ico('alert') + '<span>No cabe ni con lo mínimo: elige un modelo de ' + num(C.maxParams(vram)) + ' B o menos, o usa el cuaderno de Google Colab.</span></p>';
    }
    if (!comp.ok) h += '<p class="zta-consejo">' + ico('alert') + '<span>' + esc(comp.motivo) + '</span></p>';
    else {
      const tk = C.tiempo({ ...e, ejemplos: 1000, tokMedia: 400, epocas: 1 }, g);
      h += '<p class="mut">' + ico('gauge') + ' Tiempo aproximado: ' + C.durTxt(tk.min) + '–' + C.durTxt(tk.max) + ' por cada 1.000 ejemplos de ~400 tokens y época en tu ' + esc(g.nombre) + '. Es una estimación: la primera vez se suma la descarga del modelo.</p>';
    }
    el.innerHTML = h + '</div>';
    return c.estado;
  }

  function pintarResultado(t, el) {
    const r = t.resultado || {};
    const filas = [['Pérdida final', fmtLoss(r.perdida)], ['Pérdida de validación', fmtLoss(r.perdida_val)], ['Pasos', r.pasos ?? '-'], ['Tiempo', r.minutos != null ? num(r.minutos) + ' min' : '-'], ['VRAM máxima', r.vram_max_gb != null ? num(r.vram_max_gb) + ' GB' : '-']];
    let h = ZT.tabla(['', ''], filas);
    const hist = (r.historial || []).filter(x => x.perdida != null || x.val != null);
    if (hist.length) h += '<details class="zta-hist"><summary>Pérdida paso a paso</summary>' + ZT.tabla(['Paso', 'Pérdida', 'Validación'], hist.map(x => [x.paso, fmtLoss(x.perdida), fmtLoss(x.val)])) + '</details>';
    if (r.perdida_val != null && r.perdida != null && r.perdida_val > r.perdida * 1.6) h += '<p class="note">' + ico('alert') + '<span>La validación está muy por encima del entrenamiento: puede que haya memorizado. Prueba con menos épocas o más datos.</span></p>';
    if (r.modelo) {
      h += '<div class="zta-probar"><p>Modelo listo en Ollama: <b class="mono">' + esc(r.modelo) + '</b>. Elígelo en el chat para usarlo.</p>' +
        '<div class="row"><input class="in grow" placeholder="Escribe algo para probarlo" value="Hola, ¿qué puedes hacer por mí?"><button type="button" class="btn sm">' + ico('play') + 'Probar</button></div><pre class="rlog" hidden></pre></div>';
    } else if (r.lora) h += '<p class="mut">LoRA guardado en <span class="mono">' + esc(r.lora) + '</span>.</p>';
    if (r.prueba) h += '<p class="mut">Primera respuesta al terminar: «' + esc(r.prueba.slice(0, 300)) + '»</p>';
    el.innerHTML = h;
    const pb = el.querySelector('.zta-probar');
    if (pb) {
      const inp = pb.querySelector('input'), b = pb.querySelector('button'), pre = pb.querySelector('pre');
      b.onclick = async () => {
        b.disabled = true; pre.hidden = false; pre.textContent = 'Pensando…';
        try {
          const op = await ZT.archivo(t.id, 'opciones.json').then(x => JSON.parse(x || '{}')).catch(() => ({}));
          const msgs = (op.sistema ? [{ role: 'system', content: op.sistema }] : []).concat({ role: 'user', content: inp.value || 'Hola' });
          const res = await window.api.call('ollama', '/api/chat', { model: r.modelo, messages: msgs, stream: false });
          pre.textContent = (res && res.message && res.message.content || '(sin respuesta)').trim();
        } catch (e) { pre.textContent = ZT.limpio(e); }
        finally { b.disabled = false; }
      };
    }
  }

  async function render(panel) {
    panel.innerHTML = ZT.cabecera('Afinar', 'Entrena un modelo con tus datos en tu gráfica (LoRA con Unsloth) y déjalo listo en Ollama. Elige un punto de partida y, si quieres, toca lo que necesites en «Más opciones».') +
      '<div class="zta-cuerpo"><p class="mut">Cargando…</p></div><h3 class="gt">Trabajos</h3><div class="zta-trab"></div>';
    ZT.trabajos(panel.querySelector('.zta-trab'), { seccion: 'afinar' });
    const [eq, inst] = await Promise.all([ZT.equipo(), ZT.modelos()]);
    const instTags = new Set(inst.map(m => C.normalizarTag(m)).filter(Boolean));
    const bases = Object.keys(C.BASES).map(k => [k, k + ' · ' + num(C.BASES[k].p) + ' B' + (instTags.has(k) ? ' · instalado' : '')]);
    const vram = C.vramDe(eq);
    const baseIni = [...instTags].filter(k => C.cabe(C.memoria({ base: k, bits: 4, lote: 1, largo: 2048 }), vram).estado === 'cabe').sort((a, b) => C.BASES[b].p - C.BASES[a].p)[0] || C.baseSugerida(vram);

    const extra = document.createElement('div'); extra.className = 'zta-extra';
    extra.innerHTML = '<div class="zta-presets" role="group" aria-label="Punto de partida"><span class="mut">Punto de partida:</span>' +
      Object.entries(C.NIVELES).map(([k, t]) => '<button type="button" class="btn sm" data-nivel="' + k + '" aria-pressed="false">' + esc(t) + '</button>').join('') +
      '</div><p class="mut zta-equipo"></p><p class="mut zta-cambios" hidden></p><div class="zta-estimador" aria-live="polite"></div>';
    const cuerpo = panel.querySelector('.zta-cuerpo');
    let estado = 'cabe', nivel = 'equilibrado', tocado = false;
    const b = ZT.bloque({
      titulo: 'Entrenar', campos: campos(bases), boton: 'Empezar a entrenar', tipo: 'afinar', extra,
      valores: { base: baseIni },
      onLanzar: async (v) => {
        const o = opciones(v);
        if (!o.datos) throw new Error('Elige el archivo de datos.');
        if (!o.nombre) throw new Error('Ponle un nombre al modelo nuevo.');
        if (!o.base && !o.hf) throw new Error('Elige el modelo base o escribe un repo de Hugging Face.');
        if (estado === 'no') {
          const aj = C.ajustar(paraEstimar(o), vram);
          const ok = await window.ZUI.confirmAt(b.boton, { text: 'Según la estimación no cabe en ' + num(vram) + ' GB' + (aj.cambios.length ? ' (prueba: ' + aj.cambios.join(', ') + ')' : '') + '. ¿Lanzarlo igualmente?', ok: 'Lanzar', icon: 'alert' });
          if (!ok) return false;
        }
        delete o.params;
        return o;
      },
    });
    cuerpo.innerHTML = ''; cuerpo.appendChild(b.el);
    const f = b.form, est = extra.querySelector('.zta-estimador'), camb = extra.querySelector('.zta-cambios');
    extra.querySelector('.zta-equipo').textContent = eq && eq.texto ? 'Tu equipo: ' + eq.texto : 'No he podido detectar tu gráfica: los valores son para 8 GB.';

    const actualizar = () => { try { estado = pintarEstimador(est, opciones(f.valores()), eq) || 'cabe'; } catch (e) { est.innerHTML = '<p class="zterr">' + esc(ZT.limpio(e)) + '</p>'; } };
    function aplicar(n) {
      nivel = n; tocado = false;
      const v = f.valores(), base = v.base || v.hf || null;
      const p = C.preset(n, eq, { modo: v.modo || 'sft', base });
      const cambios = p._cambios || []; delete p._cambios;
      p.lr = String(p.lr); p.bits = String(p.bits);
      if (p.empaquetar == null) p.empaquetar = false;
      f.poner(p);
      camb.hidden = !cambios.length; camb.textContent = cambios.length ? 'Ajustado para que quepa en tu gráfica: ' + cambios.join(', ') + '.' : '';
      extra.querySelectorAll('[data-nivel]').forEach(x => { const on = x.dataset.nivel === n; x.classList.toggle('pri', on); x.setAttribute('aria-pressed', on); });
      actualizar();
    }
    document.addEventListener('zt-usar-datos', e => { if (e.detail && e.detail.archivo) f.poner({ datos: e.detail.archivo }); });
    extra.querySelector('.zta-presets').addEventListener('click', e => { const x = e.target.closest('[data-nivel]'); if (x) aplicar(x.dataset.nivel); });
    // cambiar el modo o la base vuelve a calcular el punto de partida, salvo que ya hayas tocado «Más opciones»
    let ultimo = '';
    const alCambiar = e => {
      if (e && e.target.closest('.ztmas')) tocado = true;
      const v = f.valores(), clave = v.modo + '|' + (v.base || v.hf || '');
      if (clave !== ultimo) { ultimo = clave; if (!tocado) return aplicar(nivel); }
      actualizar();
    };
    b.el.addEventListener('input', alCambiar); b.el.addEventListener('change', alCambiar);
    aplicar('equilibrado'); ultimo = (f.valores().modo) + '|' + (f.valores().base || '');
  }

  ZT.resultado('afinar', pintarResultado);
  ZT.seccion({ id: 'afinar', titulo: 'Afinar', icono: 'sliders', orden: 30, render: p => { render(p).catch(e => { p.insertAdjacentHTML('beforeend', '<p class="note">' + ico('alert') + '<span>' + esc(ZT.limpio(e)) + '</span></p>'); }); } });
  // para las pruebas
  window.ZTAfinar = { campos, opciones, paraEstimar };
})();
