'use strict';
// Entrenar › Fusionar y exportar: mezclar modelos (mergekit), cuantizar, LoRA → modelo, exportar a GGUF y subir a Hugging Face.
// Los trabajos los define cli/zenai.js (bloque «trabajos:fusionar»); aquí solo van los formularios y la lista.
(() => {
  // ---------- lógica pura (la prueba app/test/zt-fusionar.test.js) ----------
  const METODOS = [
    ['linear', 'Lineal', 'Media ponderada de los pesos. La más sencilla y estable para mezclar afinados del mismo modelo.'],
    ['slerp', 'SLERP', 'Interpolación esférica entre dos modelos (t = 0 el primero, t = 1 el segundo). Suele conservar lo mejor de ambos.'],
    ['task_arithmetic', 'Aritmética de tareas', 'Suma al modelo base lo que cada afinado ha cambiado, con su peso. Útil para combinar habilidades.'],
    ['ties', 'TIES', 'Como la aritmética de tareas, pero se queda con los cambios más grandes (densidad) y resuelve choques de signo. Bueno con 3 o más.'],
    ['dare_ties', 'DARE-TIES', 'Como TIES, pero descarta cambios al azar y reescala el resto. Suele ir mejor con muchos afinados.'],
    ['model_stock', 'Model Stock', 'Calcula solo cuánto pesa cada afinado a partir de su parecido con el base. Sin pesos que ajustar; necesita 2 o más.'],
  ];
  const USA = {   // qué pide cada método
    linear: { base: false, peso: true, densidad: false }, slerp: { base: false, peso: false, densidad: false },
    task_arithmetic: { base: true, peso: true, densidad: false }, ties: { base: true, peso: true, densidad: true },
    dare_ties: { base: true, peso: true, densidad: true }, model_stock: { base: true, peso: false, densidad: false },
  };
  // bits por peso aproximados de cada cuantización de llama.cpp, y qué se pierde
  const CUANTS = [
    ['q4_K_S', 4.6, 'La más pequeña razonable. Pierde algo de finura en tareas difíciles.'],
    ['q4_K_M', 4.85, 'El punto dulce: casi igual que el original y cabe en gráficas modestas.'],
    ['q5_K_M', 5.7, 'Algo más fiel que q4, un 15 % más grande.'],
    ['q6_K', 6.6, 'Prácticamente indistinguible del original.'],
    ['q8_0', 8.5, 'Igual que el original a efectos prácticos, pero el doble de grande que q4 y más lento.'],
  ];
  const SEGURAS = ['q4_K_S', 'q4_K_M', 'q8_0'];
  // miles de millones de parámetros a partir de /api/show
  function paramsDe(show) {
    const mi = show && show.model_info || {};
    const n = mi['general.parameter_count']; if (n) return n / 1e9;
    const p = String(show && show.details && show.details.parameter_size || '').trim(), m = /^([\d.]+)\s*([BMK])/i.exec(p);
    if (!m) return 0;
    return +m[1] * ({ B: 1, M: 1e-3, K: 1e-6 }[m[2].toUpperCase()]);
  }
  const tamQuant = (paramsB, q) => { const c = CUANTS.find(x => x[0] === q); return c && paramsB ? +(paramsB * c[1] / 8 + 0.1).toFixed(2) : 0; };
  const yaCuantizado = nivel => !!nivel && !/^(f16|f32|bf16|fp16|fp32)$/i.test(String(nivel));
  const fmtTps = n => (n >= 10 ? Math.round(n) : String(n).replace('.', ',')) + ' tok/s';
  const resumenVelocidad = filas => filas.filter(f => f.tps).map(f => f.q + ' ≈ ' + fmtTps(f.tps)).join(' · ');
  window.ZTFusionar = { METODOS, USA, CUANTS, paramsDe, tamQuant, yaCuantizado, resumenVelocidad };
  if (!window.ZT) return;

  const { esc, ico } = ZT, call = window.api.call;
  const explica = m => (METODOS.find(x => x[0] === m) || [])[2] || '';

  // ---------- editor de la lista de modelos (modelo + peso + densidad) ----------
  function listaModelos() {
    const el = document.createElement('div'); el.className = 'ztfz-lista';
    el.innerHTML = '<div class="ztfz-cab mut"><span>Modelos (repo de Hugging Face o carpeta)</span><span class="ztfz-p">Peso</span><span class="ztfz-d">Densidad</span><span></span></div><div class="ztfz-filas"></div>' +
      '<button type="button" class="btn sm ztfz-mas">' + ico('plus') + 'Añadir modelo</button>';
    const filas = el.querySelector('.ztfz-filas');
    let metodo = 'linear';
    function fila(v = {}) {
      const f = document.createElement('div'); f.className = 'ztfz-fila';
      f.innerHTML = '<div class="row"><input class="in grow ztfz-m" spellcheck="false" placeholder="Qwen/Qwen2.5-3B-Instruct o /ruta/a/la/carpeta" aria-label="Modelo">' +
        '<button type="button" class="ibtn sm ztfz-dir" title="Elegir carpeta" aria-label="Elegir carpeta">' + ico('folder') + '</button></div>' +
        '<input class="in ztfz-p" type="number" step="0.05" min="-2" max="5" aria-label="Peso">' +
        '<input class="in ztfz-d" type="number" step="0.05" min="0.05" max="1" aria-label="Densidad">' +
        '<button type="button" class="ibtn sm ztfz-q" title="Quitar" aria-label="Quitar">' + ico('trash') + '</button>';
      f.querySelector('.ztfz-m').value = v.modelo || '';
      f.querySelector('input.ztfz-p').value = v.peso ?? 1;
      f.querySelector('input.ztfz-d').value = v.densidad ?? 0.5;
      f.querySelector('.ztfz-dir').onclick = async () => { try { const r = await call('pick', 'dir'); if (r) f.querySelector('.ztfz-m').value = r.dir; } catch (e) { ZUI.toast(ZT.limpio(e)); } };
      f.querySelector('.ztfz-q').onclick = () => { if (filas.children.length > 1) f.remove(); else f.querySelector('.ztfz-m').value = ''; };
      filas.appendChild(f); pintar();
    }
    function pintar() {
      const u = USA[metodo] || {};
      el.querySelectorAll('.ztfz-p').forEach(x => { x.hidden = !u.peso; });
      el.querySelectorAll('.ztfz-d').forEach(x => { x.hidden = !u.densidad; });
      el.querySelector('.ztfz-mas').hidden = metodo === 'slerp' && filas.children.length >= 2;
    }
    el.querySelector('.ztfz-mas').onclick = () => fila();
    fila(); fila();
    return {
      el,
      metodo(m) { metodo = m; pintar(); },
      valores: () => [...filas.children].map(f => ({ modelo: f.querySelector('.ztfz-m').value.trim(), peso: f.querySelector('input.ztfz-p').value, densidad: f.querySelector('input.ztfz-d').value })).filter(x => x.modelo),
    };
  }

  function bloqueFusionar(hw) {
    const lista = listaModelos(), nota = document.createElement('p'); nota.className = 'ztnota mut ztfz-exp';
    const extra = document.createElement('div'); extra.append(nota, lista.el);
    const poca = hw && hw.ram && hw.ram.total_gb < 24;
    const b = ZT.bloque({
      titulo: 'Fusionar modelos', tipo: 'fusionar-modelos', boton: 'Fusionar',
      desc: 'Mezcla varios afinados del mismo modelo base en uno solo con mergekit. Va en la CPU y carga las capas poco a poco, así que no necesita gráfica; sí espacio en disco (unas 3 veces el tamaño del modelo).',
      campos: [
        { id: 'metodo', tipo: 'lista', etiqueta: 'Método', def: 'ties', opciones: METODOS.map(m => [m[0], m[1]]) },
        { id: 'base', tipo: 'texto', etiqueta: 'Modelo base', placeholder: 'Qwen/Qwen2.5-3B-Instruct o /ruta', ayuda: 'El original del que salen los afinados.', si: v => (USA[v.metodo] || {}).base },
        { id: 't', tipo: 'rango', etiqueta: 't (cuánto del segundo modelo)', def: 0.5, min: 0, max: 1, paso: 0.05, si: v => v.metodo === 'slerp' },
        { id: 'nombre', tipo: 'texto', etiqueta: 'Nombre en Ollama', def: 'zen-mezcla', placeholder: 'zen-mezcla' },
        { id: 'cuant', tipo: 'lista', etiqueta: 'Cuantización al importar', def: 'q4_K_M', opciones: [['q4_K_M', 'q4_K_M (recomendada)'], ['q4_K_S', 'q4_K_S (más pequeña)'], ['q8_0', 'q8_0 (casi sin pérdida)'], ['f16', 'Sin cuantizar (16 bits)']] },
        { id: 'dtype', tipo: 'lista', etiqueta: 'Precisión de la fusión', def: 'bfloat16', avanzado: true, opciones: [['bfloat16', 'bfloat16 (recomendada)'], ['float16', 'float16'], ['float32', 'float32 (el doble de RAM y disco)']] },
        { id: 'normalizar', tipo: 'interruptor', etiqueta: 'Normalizar los pesos', ayuda: 'Que sumen 1 (linear, TIES y DARE).', def: true, avanzado: true, si: v => ['linear', 'ties', 'dare_ties'].includes(v.metodo) },
        { id: 'sistema', tipo: 'area', etiqueta: 'Prompt de sistema (opcional)', avanzado: true, filas: 3 },
        ...(poca ? [{ id: 'aviso', tipo: 'nota', etiqueta: 'Con ' + Math.round(hw.ram.total_gb) + ' GB de RAM, mejor modelos de hasta 7B: la fusión carga capa a capa, pero la importación en Ollama necesita algo más del tamaño del modelo.' }] : []),
      ],
      extra,
      onLanzar: v => {
        const o = { ...v, modelos: lista.valores() }; delete o.aviso;
        if (!o.modelos.length) throw new Error('Añade al menos dos modelos a la lista.');
        return o;
      },
    });
    const sel = b.form.el.querySelector('select'), cambia = () => { lista.metodo(sel.value); nota.textContent = explica(sel.value); };
    sel.addEventListener('change', cambia); cambia();
    return b.el;
  }

  // ---------- cuantizar, con estimación de tamaño y velocidad ----------
  function bloqueCuantizar() {
    const est = document.createElement('div'); est.className = 'ztfz-est';
    const b = ZT.bloque({
      titulo: 'Cuantizar', tipo: 'cuantizar', boton: 'Crear variantes',
      desc: 'Crea copias del modelo con menos bits por peso: ocupan menos y van más rápido, a cambio de algo de calidad. Ollama solo cuantiza desde 16 o 32 bits (las versiones «fp16» o una carpeta safetensors).',
      campos: [
        { id: 'origen', tipo: 'lista', etiqueta: 'Desde', def: 'ollama', opciones: [['ollama', 'Un modelo de Ollama (fp16)'], ['carpeta', 'Una carpeta safetensors'], ['gguf', 'Un archivo .gguf en 16 bits']] },
        { id: 'modelo', tipo: 'modelo', etiqueta: 'Modelo', si: v => v.origen === 'ollama' },
        { id: 'ruta_dir', tipo: 'carpeta', etiqueta: 'Carpeta del modelo', si: v => v.origen === 'carpeta' },
        { id: 'ruta_gguf', tipo: 'archivo', etiqueta: 'Archivo .gguf', ext: ['gguf'], si: v => v.origen === 'gguf' },
        ...CUANTS.map(([q, , d]) => ({ id: 'c_' + q, tipo: 'interruptor', etiqueta: q + (SEGURAS.includes(q) ? '' : ' (según tu versión de Ollama)'), ayuda: d, def: q === 'q4_K_M' || q === 'q8_0' })),
        { id: 'prefijo', tipo: 'texto', etiqueta: 'Nombre (opcional)', placeholder: 'Se pone :q4_k_m, :q8_0… detrás', avanzado: true },
      ],
      extra: est,
      onLanzar: v => {
        const o = { origen: v.origen, modelo: v.modelo, ruta: v.origen === 'carpeta' ? v.ruta_dir : v.ruta_gguf, prefijo: v.prefijo, cuants: CUANTS.map(c => c[0]).filter(q => v['c_' + q]) };
        if (o.origen === 'ollama' && est.dataset.cuantizado) throw new Error('«' + o.modelo + '» ya está cuantizado (' + est.dataset.cuantizado + '). Elige su versión fp16 o una carpeta safetensors.');
        return o;
      },
    });
    let pedido = 0;
    async function estimar() {
      const v = b.form.valores(), n = ++pedido;
      delete est.dataset.cuantizado;
      if (v.origen !== 'ollama' || !v.modelo) { est.innerHTML = '<p class="ztnota mut">' + esc(CUANTS.map(c => c[0] + ': ' + c[2]).join(' ')) + '</p>'; return; }
      est.innerHTML = '<p class="ztnota mut">Calculando…</p>';
      let show = null; try { show = await call('ollama', '/api/show', { model: v.modelo }); } catch {}
      if (n !== pedido) return;
      const pb = paramsDe(show), nivel = show && show.details && show.details.quantization_level;
      if (yaCuantizado(nivel)) est.dataset.cuantizado = nivel;
      const filas = CUANTS.map(([q, bpw, d]) => ({ q, bpw, d, gb: tamQuant(pb, q) }));
      let tps = []; try { tps = await call('equipo:estimar', filas.map(f => ({ tag: v.modelo, disco_gb: f.gb, params: pb ? pb + 'B' : '' }))); } catch {}
      if (n !== pedido) return;
      filas.forEach((f, i) => { const e = tps && tps[i]; f.tps = e && e.cabe ? e.tps : 0; f.cabe = !e || e.cabe; });
      const aviso = est.dataset.cuantizado ? '<p class="note">' + ico('alert') + '<span>Este modelo ya está en ' + esc(nivel) + '. Para cuantizarlo hace falta la versión en 16 bits (busca su etiqueta «-fp16» en Modelos).</span></p>' : '';
      const vel = resumenVelocidad(filas);
      est.innerHTML = aviso + (pb ? '<p class="ztnota">' + (vel ? 'En tu equipo: ' + esc(vel) : 'Sin datos de tu equipo para estimar la velocidad.') + '</p>' +
        ZT.tabla(['Tipo', 'Tamaño', 'Velocidad', 'Qué se pierde'], filas.map(f => [f.q, f.gb ? String(f.gb).replace('.', ',') + ' GB' : '—', f.tps ? '≈ ' + fmtTps(f.tps) : f.cabe ? '—' : 'no cabe', f.d])) +
        '<p class="ztnota mut">Menos bits: menos memoria y más velocidad (cada palabra lee todo el modelo de la memoria), con algo menos de precisión. q4_K_M es la opción por defecto en casi todo; q8_0 si te sobra memoria.</p>' : '<p class="ztnota mut">No sé cuántos parámetros tiene este modelo para estimarlo.</p>');
    }
    b.form.el.addEventListener('change', e => { if (e.target.tagName === 'SELECT') estimar(); });
    ZT.modelos().then(() => setTimeout(estimar, 50));
    return b.el;
  }

  function bloqueLora() {
    return ZT.bloque({
      titulo: 'LoRA → modelo', tipo: 'lora-a-modelo', boton: 'Crear modelo',
      desc: 'Pone un adaptador LoRA encima de su modelo base y lo deja listo en Ollama. Sirve la carpeta «lora» de un entrenamiento (PEFT) o un .gguf.',
      campos: [
        { id: 'formato', tipo: 'lista', etiqueta: 'Adaptador', def: 'peft', opciones: [['peft', 'Carpeta de PEFT (safetensors)'], ['gguf', 'Archivo .gguf']] },
        { id: 'dir', tipo: 'carpeta', etiqueta: 'Carpeta del LoRA', si: v => v.formato === 'peft' },
        { id: 'archivo', tipo: 'archivo', etiqueta: 'LoRA .gguf', ext: ['gguf'], si: v => v.formato === 'gguf' },
        { id: 'base', tipo: 'modelo', etiqueta: 'Modelo base', ayuda: 'El mismo con el que se entrenó. Si no, saldrá basura.' },
        { id: 'nombre', tipo: 'texto', etiqueta: 'Nombre del modelo nuevo', placeholder: 'zen-mi-lora' },
        { id: 'escala', tipo: 'rango', etiqueta: 'Fuerza del LoRA', def: 1, min: 0.25, max: 2, paso: 0.05, ayuda: '1 = como se entrenó. Menos si exagera; más si apenas se nota.', si: v => v.formato === 'peft' },
        { id: 'sistema', tipo: 'area', etiqueta: 'Prompt de sistema', ayuda: 'Si lo dejas vacío, se usa el del entrenamiento (zenai.json) si lo hay.', avanzado: true, filas: 3 },
      ],
      onLanzar: v => ({ adaptador: v.formato === 'peft' ? v.dir : v.archivo, base: v.base, nombre: v.nombre, escala: v.formato === 'peft' ? v.escala : 1, sistema: v.sistema }),
    }).el;
  }

  function bloqueGguf() {
    return ZT.bloque({
      titulo: 'Exportar a GGUF', tipo: 'exportar-gguf', boton: 'Exportar',
      desc: 'Copia un modelo de Ollama a un archivo .gguf con nombre legible y su Modelfile, para llevarlo a otro equipo, a LM Studio o a llama.cpp.',
      campos: [
        { id: 'modelo', tipo: 'modelo', etiqueta: 'Modelo' },
        { id: 'carpeta', tipo: 'carpeta', etiqueta: 'Guardar en' },
      ],
    }).el;
  }

  function bloqueHF() {
    const b = ZT.bloque({
      titulo: 'Subir a Hugging Face', tipo: 'exportar-hf', boton: 'Subir',
      desc: 'Sube una carpeta de modelo (safetensors, LoRA o .gguf) a tu cuenta. Si no tiene README, se crea una ficha en español con lo que se sabe del entrenamiento o la fusión.',
      campos: [
        { id: 'carpeta', tipo: 'carpeta', etiqueta: 'Carpeta del modelo' },
        { id: 'repo', tipo: 'texto', etiqueta: 'Repositorio', placeholder: 'tu-usuario/mi-modelo-3b' },
        { id: 'token', tipo: 'texto', etiqueta: 'Token de escritura', placeholder: 'hf_…', ayuda: 'Se usa solo para esta subida: no se guarda en disco ni en el registro.' },
        { id: 'privado', tipo: 'interruptor', etiqueta: 'Repositorio privado', def: true },
        { id: 'tarjeta', tipo: 'interruptor', etiqueta: 'Crear la ficha del modelo (README) si falta', def: true, avanzado: true },
        { id: 'descripcion', tipo: 'area', etiqueta: 'Descripción para la ficha', avanzado: true, filas: 3 },
      ],
    });
    const tok = [...b.form.el.querySelectorAll('input.in')].find(i => i.placeholder === 'hf_…');
    if (tok) { tok.type = 'password'; tok.autocomplete = 'off'; }
    // el token se borra del formulario en cuanto la subida arranca
    if (tok) new MutationObserver(() => { if (/^En marcha/.test(b.estado.textContent)) tok.value = ''; }).observe(b.estado, { childList: true, characterData: true, subtree: true });
    return b.el;
  }

  // ---------- resultados ----------
  const usar = m => '<p class="ztnota">Listo: <b class="mono">' + esc(m) + '</b>. Ya aparece en la lista de modelos del chat.</p>';
  ZT.resultado('fusionar-modelos', (t, el) => { const r = t.resultado || {}; el.innerHTML = r.modelo ? usar(r.modelo) : '<p class="ztnota mut">Pesos en ' + esc(r.carpeta || '') + '</p>'; });
  ZT.resultado('lora-a-modelo', (t, el) => { const r = t.resultado || {}; el.innerHTML = usar(r.modelo); });
  ZT.resultado('cuantizar', (t, el) => { const r = t.resultado || {}; el.innerHTML = ZT.tabla(['Modelo', 'Tipo', 'Tamaño'], (r.variantes || []).map(v => [v.nombre, v.cuant, v.tam_gb ? String(v.tam_gb).replace('.', ',') + ' GB' : '—'])); });
  ZT.resultado('exportar-gguf', (t, el) => { const r = t.resultado || {}; el.innerHTML = '<p class="ztnota">Guardado en <span class="mono">' + esc(r.carpeta || '') + '</span>' + (r.tam_gb ? ' (' + String(r.tam_gb).replace('.', ',') + ' GB)' : '') + '.</p>'; });
  ZT.resultado('exportar-hf', (t, el) => { const r = t.resultado || {}; el.innerHTML = '<p class="ztnota">Subido a <span class="mono">' + esc(r.url || r.repo || '') + '</span>' + (r.privado ? ' (privado)' : '') + '.</p>'; });

  ZT.seccion({
    id: 'fusionar', titulo: 'Fusionar y exportar', icono: 'merge', orden: 60,
    async render(p) {
      p.innerHTML = ZT.cabecera('Fusionar y exportar', 'Junta varios modelos en uno, crea versiones más ligeras, convierte un LoRA en modelo y saca tus modelos de Ollama: a un .gguf o a Hugging Face.');
      let eq = null; try { eq = await ZT.equipo(); } catch {}
      const h = n => { const x = document.createElement('h3'); x.className = 'gt'; x.textContent = n; return x; };
      const lista = document.createElement('div');
      p.append(bloqueFusionar(eq && eq.hw), bloqueCuantizar(), bloqueLora(), h('Exportar'), bloqueGguf(), bloqueHF(), h('Trabajos'), lista);
      ZT.trabajos(lista, { seccion: 'fusionar' });
    },
  });
})();
