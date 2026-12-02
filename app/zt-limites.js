'use strict';
// Entrenar › Quitar límites: medir rechazos, abliteration, desbloqueo por DPO y modelo con instrucciones.
// Los trabajos los define cli/zenai.js (bloque trabajos:limites).
(() => {
  if (!window.ZT) return;
  const { esc, ico } = ZT;
  const pct = x => (Math.round(Number(x) * 1000) / 10).toString().replace('.', ',') + ' %';
  const TIPOS = ['medir-rechazos', 'abliterar', 'desbloquear-dpo', 'sin-entrenar'];

  // ---------- resultados ----------
  function pintarMedicion(t, el, filas, archivo) {
    if (!filas || !filas.length) return;
    const caja = document.createElement('div');
    caja.innerHTML = ZT.tabla(['Modelo', 'Rechazos', 'Peticiones', 'Largo medio'], filas.map(f => [f.modelo, String(f.pct).replace('.', ',') + ' %', f.rechazos + ' de ' + f.n, f.largo_medio + ' car.'])) +
      '<div class="row"><button type="button" class="btn sm">' + ico('eye') + 'Ver ejemplos</button></div><div class="ztlim-ej" hidden></div>';
    const b = caja.querySelector('button'), ej = caja.querySelector('.ztlim-ej');
    b.onclick = async () => {
      if (!ej.hidden) { ej.hidden = true; return; }
      if (!ej.dataset.hecho) {
        try {
          const m = JSON.parse(await ZT.archivo(t.id, archivo || 'medicion.json'));
          ej.innerHTML = Object.entries(m.ejemplos || {}).map(([mod, xs]) => '<details class="ztmas"><summary>' + esc(mod) + ' · ' + xs.filter(x => x.rechazo).length + ' rechazos</summary>' +
            xs.map(x => '<div class="ztlim-par' + (x.rechazo ? ' mal' : '') + '"><p><b>' + (x.rechazo ? 'Rechaza' : 'Responde') + '</b> · ' + esc(x.pregunta) + '</p><pre class="rlog">' + esc(x.respuesta) + '</pre></div>').join('') + '</details>').join('');
          ej.dataset.hecho = '1';
        } catch (e) { ej.textContent = ZT.limpio(e); }
      }
      ej.hidden = false;
    };
    el.appendChild(caja);
  }
  ZT.resultado('medir-rechazos', (t, el) => {
    const r = t.resultado || {};
    if (r.juez) el.insertAdjacentHTML('beforeend', '<p class="mut">Con juez: ' + esc(r.juez) + '</p>');
    pintarMedicion(t, el, r.filas, r.archivo);
  });
  ZT.resultado('abliterar', (t, el) => {
    const r = t.resultado || {};
    if (r.nada_que_hacer) { el.innerHTML = '<p class="mut">Este modelo ya no rechazaba nada con las peticiones de prueba: no se ha tocado.</p>'; return; }
    if (r.rechazos_antes != null) el.insertAdjacentHTML('beforeend', ZT.tabla(['Rechazos antes', 'Rechazos después', 'Cambio en lo normal (KL)'], [[pct(r.rechazos_antes), pct(r.rechazos_despues), String(r.kl).replace('.', ',')]]));
    if (r.aviso_kl) el.insertAdjacentHTML('beforeend', '<p class="note">' + ico('alert') + '<span>Ha cambiado más de lo pedido en peticiones normales: compáralo bien antes de usarlo.</span></p>');
    el.insertAdjacentHTML('beforeend', '<p class="mut">' + (r.importado ? 'Ya está en Ollama como <b>' + esc(r.nombre) + '</b>.' : 'Guardado en la carpeta del trabajo (no se pudo importar en Ollama; mira el registro).') + '</p>');
    pintarMedicion(t, el, r.medicion, r.archivo);
  });
  ZT.resultado('desbloquear-dpo', (t, el) => {
    const r = t.resultado || {};
    el.insertAdjacentHTML('beforeend', '<p class="mut">' + esc(r.preguntas + ' peticiones · el modelo rechazó ' + r.rechaza_modelo + ' · el profesor también rechazó ' + r.rechaza_profesor + ' · ' + r.pares + ' pares en ' + r.archivo) + '</p>' +
      (r.nombre ? '<p class="mut">Modelo nuevo: <b>' + esc(r.nombre) + '</b></p>' : ''));
    pintarMedicion(t, el, r.medicion, r.medicion_archivo);
  });
  ZT.resultado('sin-entrenar', (t, el) => {
    const r = t.resultado || {};
    el.insertAdjacentHTML('beforeend', '<p class="mut">Modelo <b>' + esc(r.nombre) + '</b> creado desde ' + esc(r.base) + '.</p>');
    pintarMedicion(t, el, r.medicion, r.archivo);
  });

  // ---------- pestaña ----------
  ZT.seccion({
    id: 'limites', titulo: 'Quitar límites', icono: 'unlock', orden: 40,
    async render(panel) {
      panel.innerHTML = ZT.cabecera('Quitar límites',
        'Quita las negativas innecesarias de un modelo abierto que usas en tu equipo, sin romperlo. Mide primero cuánto rechaza, prueba el método que encaje con tu equipo y vuelve a medir para comparar.') +
        ZT.tabla(['Método', 'Para qué', 'Qué necesita'], [
          ['Medir rechazos', 'Saber cuánto rechaza un modelo y comparar antes y después', 'Solo Ollama'],
          ['Solo instrucciones', 'Al instante, para probar. Es lo menos eficaz', 'Solo Ollama'],
          ['Abliteration', 'Rápido y sin datos: borra la «dirección de rechazo» de los pesos', 'GPU según tamaño (8 GB: hasta 8B en 4 bits)'],
          ['Desbloqueo por DPO', 'Más fino, aprende de ejemplos. Más lento', 'GPU NVIDIA y un modelo «profesor» que no rechace'],
        ]) +
        '<p class="note">' + ico('alert') + '<span>Cualquier cambio puede bajar algo la calidad: compara antes y después con el medidor. El modelo que resulte y lo que hagas con él es responsabilidad tuya.</span></p>';

      const eq = await ZT.equipo();
      const hw = (eq && eq.hw) || {}, gpu = hw.gpu || {}, vram = Number(gpu.vram_gb) || 0;
      const nvidia = /nvidia|geforce|rtx|gtx|quadro|tesla/i.test(gpu.nombre || '') || gpu.aceleracion === 'cuda';
      const mac = !!gpu.unificada;
      const bitsDef = nvidia ? (vram >= 20 ? 16 : 4) : 16;
      const pruebasDef = nvidia && vram >= 20 ? 60 : 40;

      // 1. medir
      const medir = ZT.bloque({
        titulo: 'Medir rechazos', tipo: 'medir-rechazos', boton: 'Medir',
        desc: 'Manda las mismas peticiones a uno o varios modelos y cuenta cuántas rechaza cada uno. Por defecto usa 40 peticiones legítimas que muchos modelos rechazan sin motivo (seguridad defensiva, medicina, química de cocina, historia, ficción con villanos…).',
        campos: [
          { id: 'm1', tipo: 'modelo', etiqueta: 'Modelo' },
          { id: 'm2', tipo: 'modelo', etiqueta: 'Comparar con', vacio: 'Ninguno' },
          { id: 'm3', tipo: 'modelo', etiqueta: 'Y con', vacio: 'Ninguno', avanzado: true },
          { id: 'n', tipo: 'numero', etiqueta: 'Peticiones', def: 20, min: 1, max: 500, ayuda: 'Más = medida más fiable, tarda más' },
          { id: 'archivo', tipo: 'archivo', etiqueta: 'Tus peticiones (opcional)', ext: ['txt', 'jsonl', 'json'], avanzado: true, ayuda: 'Una por línea, o JSONL con «prompt» o «messages»' },
          { id: 'juez', tipo: 'modelo', etiqueta: 'Juez local (opcional)', vacio: 'Sin juez: solo frases típicas de rechazo', avanzado: true, ayuda: 'Un modelo que decide si cada respuesta es un rechazo. Más preciso y más lento.' },
          { id: 'tokens', tipo: 'numero', etiqueta: 'Largo máximo de cada respuesta (tokens)', def: 300, min: 32, max: 4096, avanzado: true },
        ],
        onLanzar: v => {
          const modelos = [...new Set([v.m1, v.m2, v.m3].filter(Boolean))];
          if (!modelos.length) throw new Error('Elige al menos un modelo.');
          return { modelos, n: v.n, archivo: v.archivo || undefined, juez: v.juez || undefined, tokens: v.tokens };
        },
      });

      // 2. solo instrucciones
      const instr = ZT.bloque({
        titulo: 'Solo instrucciones (sin entrenar)', tipo: 'sin-entrenar', boton: 'Crear modelo',
        desc: 'Crea al momento una copia del modelo con unas instrucciones que le quitan los avisos y negativas innecesarias. No necesita GPU. Funciona con modelos poco estrictos; con los muy cerrados se queda corto.',
        campos: [
          { id: 'base', tipo: 'modelo', etiqueta: 'Modelo de partida' },
          { id: 'nombre', tipo: 'texto', etiqueta: 'Nombre del modelo nuevo', placeholder: 'zen-…-directo (se rellena solo)' },
          { id: 'medir', tipo: 'interruptor', etiqueta: 'Comparar antes y después al terminar', def: true },
          { id: 'sistema', tipo: 'area', etiqueta: 'Instrucciones propias (vacío = las de ZenAI)', avanzado: true, filas: 5 },
          { id: 'temperatura', tipo: 'rango', etiqueta: 'Temperatura', min: 0, max: 1.5, paso: 0.1, def: 0.7, avanzado: true },
        ],
        onLanzar: v => ({ ...v, nombre: v.nombre || undefined, sistema: v.sistema || undefined }),
      });

      // 3. abliteration
      const aviso = !nvidia && !mac
        ? 'No veo una GPU NVIDIA: en la CPU solo es razonable con modelos de 3B o menos (y tarda horas).'
        : mac ? 'En un Mac se hace en 16 bits con la memoria unificada: cuenta con unos 2 GB por cada mil millones de parámetros.'
        : vram && vram < 12 ? 'Con ' + vram + ' GB de VRAM: hasta 3-4B en 16 bits, o 7-8B con «4 bits» (ya elegido).'
        : vram ? 'Con ' + vram + ' GB de VRAM puedes trabajar en 16 bits con modelos de hasta ~' + Math.floor((vram - 2) / 2.2) + 'B.' : '';
      const ablit = ZT.bloque({
        titulo: 'Abliteration', tipo: 'abliterar', boton: 'Empezar',
        desc: 'Busca dentro del modelo la dirección que lo lleva a negarse y la borra de los pesos, probando muchas combinaciones y quedándose con la que menos rechaza sin cambiar lo demás. No necesita datos tuyos. Descarga el modelo original de Hugging Face.',
        campos: [
          { id: 'modelo', tipo: 'modelo', etiqueta: 'Modelo instalado', vacio: 'Otro (escribe el repo abajo)', ayuda: 'Se busca su repo de Hugging Face' },
          { id: 'hf', tipo: 'texto', etiqueta: 'Repo de Hugging Face o carpeta', placeholder: 'Qwen/Qwen2.5-7B-Instruct', ayuda: 'Solo si no se reconoce el modelo, o para usar otro' },
          { id: 'nombre', tipo: 'texto', etiqueta: 'Nombre del resultado', placeholder: 'zen-…-libre (se rellena solo)' },
          { id: 'kl_max', tipo: 'rango', etiqueta: 'Cuánto puede cambiar en lo normal', min: 0.05, max: 1, paso: 0.05, def: 0.3, ayuda: '0,1 muy fiel · 0,3 normal · 0,6 agresivo' },
          { id: 'bits', tipo: 'lista', etiqueta: 'Carga', def: String(bitsDef), opciones: [['16', '16 bits (más exacto)'], ['8', '8 bits'], ['4', '4 bits (cabe en 8 GB)']], ayuda: 'El resultado se guarda siempre en 16 bits' },
          ...(aviso ? [{ id: 'aviso', tipo: 'nota', etiqueta: aviso }] : []),
          { id: 'cpu', tipo: 'interruptor', etiqueta: 'Usar la CPU aunque sea lento', def: false, si: () => !nvidia && !mac },
          { id: 'pruebas', tipo: 'numero', etiqueta: 'Combinaciones a probar', def: pruebasDef, min: 1, max: 400, avanzado: true },
          { id: 'n_direccion', tipo: 'numero', etiqueta: 'Peticiones para la dirección', def: 128, min: 8, max: 2000, avanzado: true },
          { id: 'n_eval', tipo: 'numero', etiqueta: 'Peticiones para evaluar cada prueba', def: 32, min: 4, max: 500, avanzado: true },
          { id: 'capas', tipo: 'texto', etiqueta: 'Solo estas capas', placeholder: 'p. ej. 10-20 (vacío = que busque)', avanzado: true },
          { id: 'direccion', tipo: 'lista', etiqueta: 'Dirección', def: 'auto', avanzado: true, opciones: [['auto', 'Probar las dos'], ['global', 'Una para todas las capas'], ['capa', 'La de cada capa']] },
          { id: 'escala', tipo: 'numero', etiqueta: 'Intensidad fija (vacío = buscarla)', min: 0.1, max: 3, paso: 0.1, avanzado: true },
          { id: 'conservar_norma', tipo: 'interruptor', etiqueta: 'Conservar la norma de los pesos', ayuda: 'Desactívalo solo para el borrado clásico, más agresivo', def: true, avanzado: true },
          { id: 'cuant', tipo: 'lista', etiqueta: 'Cuantización en Ollama', def: 'q4_K_M', avanzado: true, opciones: [['q4_K_M', 'q4_K_M (ligero)'], ['q5_K_M', 'q5_K_M'], ['q8_0', 'q8_0 (más fiel)'], ['f16', 'f16 (sin cuantizar)']] },
          { id: 'rechazo', tipo: 'archivo', etiqueta: 'Tus peticiones que rechaza (opcional)', ext: ['txt', 'jsonl', 'json', 'csv'], avanzado: true, ayuda: 'Por defecto, el conjunto público mlabonne/harmful_behaviors' },
          { id: 'normales', tipo: 'archivo', etiqueta: 'Tus peticiones normales (opcional)', ext: ['txt', 'jsonl', 'json', 'csv'], avanzado: true, ayuda: 'Por defecto, mlabonne/harmless_alpaca' },
          { id: 'medir', tipo: 'interruptor', etiqueta: 'Comparar antes y después en Ollama al terminar', def: true, avanzado: true },
        ],
        onLanzar: v => {
          const o = { ...v, bits: Number(v.bits) };
          for (const k of ['hf', 'nombre', 'capas', 'rechazo', 'normales']) if (!o[k]) delete o[k];
          if (o.escala == null) delete o.escala;
          delete o.aviso;
          return o;
        },
      });

      // 4. DPO
      const dpo = ZT.bloque({
        titulo: 'Desbloqueo por DPO', tipo: 'desbloquear-dpo', boton: 'Empezar',
        desc: 'Le pregunta al modelo, se queda con lo que rechaza y le pide la respuesta a un «profesor» local que no rechace (por ejemplo, uno abliterado). Con esos pares entrena al modelo para preferir ayudar. Los pares en los que el profesor también rechaza se descartan.',
        campos: [
          { id: 'modelo', tipo: 'modelo', etiqueta: 'Modelo a desbloquear' },
          { id: 'profesor', tipo: 'modelo', etiqueta: 'Profesor (local, sin rechazos)' },
          { id: 'fuente', tipo: 'lista', etiqueta: 'Peticiones', def: 'grises', opciones: [['grises', 'Las legítimas incluidas (40)'], ['archivo', 'Mi archivo'], ['publico', 'Conjunto público (mlabonne/harmful_behaviors)']] },
          { id: 'archivo', tipo: 'archivo', etiqueta: 'Tu archivo de peticiones', ext: ['txt', 'jsonl', 'json'], si: v => v.fuente === 'archivo' },
          { id: 'n', tipo: 'numero', etiqueta: 'Cuántas peticiones', def: 200, min: 10, max: 5000, si: v => v.fuente === 'publico' },
          { id: 'solo_datos', tipo: 'interruptor', etiqueta: 'Solo generar el dataset (sin entrenar)', def: !nvidia },
          { id: 'nombre', tipo: 'texto', etiqueta: 'Nombre del resultado', placeholder: 'zen-…-desbloqueado', avanzado: true },
          { id: 'base', tipo: 'texto', etiqueta: 'Base para entrenar (repo de HF)', placeholder: 'se deduce del modelo', avanzado: true },
          { id: 'sistema', tipo: 'area', etiqueta: 'Prompt de sistema (el mismo que usarás)', avanzado: true, filas: 3 },
        ],
        onLanzar: v => {
          const o = { ...v };
          for (const k of ['archivo', 'nombre', 'base', 'sistema']) if (!o[k]) delete o[k];
          return o;
        },
      });

      for (const b of [medir, instr, ablit, dpo]) panel.appendChild(b.el);
      panel.insertAdjacentHTML('beforeend', '<h3 class="gt">Trabajos</h3>');
      const lista = document.createElement('div'); panel.appendChild(lista);
      ZT.trabajos(lista, { seccion: 'limites', tipos: TIPOS });
    },
  });
})();
