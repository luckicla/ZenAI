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

  // ---------- explicaciones («i») ----------
  const IN = {
    cab: 'Esta pestaña es para lo que haces cuando ya tienes modelos: mezclar varios en uno, hacerlos más pequeños y rápidos, convertir un «LoRA» (un parche de entrenamiento) en un modelo completo, y sacarlos de Ollama para llevarlos a otro sitio.\n\nNo entrena nada nuevo: trabaja con modelos que ya existen. Todos los trabajos aparecen en el panel «Actividad», arriba a la derecha, con su registro en vivo.\n\nSi nunca has hecho nada de esto, lo más útil para empezar suele ser «Cuantizar» (para que un modelo grande te quepa) y «LoRA → modelo» (para usar lo que has afinado en Entrenar).',
    fus: {
      bloque: 'Para qué sirve: mezcla varios modelos en uno. Por ejemplo, si afinaste dos versiones de un mismo modelo, una para escribir mejor y otra para programar, la fusión intenta quedarse con lo bueno de las dos sin entrenar nada de nuevo. Se hace con una herramienta llamada mergekit.\n\nQué necesitas antes: dos o más modelos que partan del mismo modelo base (por ejemplo, todos afinados desde Qwen2.5-3B), como repos de Hugging Face o carpetas. Mezclar modelos de familias distintas no funciona. Y espacio en disco: unas 3 veces el tamaño del modelo.\n\nQué obtienes: un modelo nuevo con el nombre que elijas, que aparece en la lista de modelos del chat. Va en la CPU, no necesita gráfica.\n\nCuánto tarda: de varios minutos a un par de horas, según el tamaño y la descarga.\n\nLímites: la mezcla es un experimento, no una garantía. A veces sale mejor que los originales y a veces peor; pruébalo en el chat y en Evaluar.',
      metodo: 'La receta con la que se combinan los modelos. Debajo del desplegable se explica la que elijas. En resumen:\n\n- Lineal: media de los pesos de los modelos. La más sencilla.\n- SLERP: mezcla de solo dos modelos siguiendo un arco, en vez de una línea recta.\n- Aritmética de tareas, TIES, DARE-TIES: parten de un modelo base y le suman lo que cada afinado ha cambiado, evitando que los cambios se estorben entre sí.\n- Model Stock: calcula solos los pesos.\n\nSi no sabes cuál, deja TIES con tres o más modelos, o SLERP con dos.',
      base: 'El modelo original del que salieron todos los afinados, el «punto de partida». Los métodos TIES, DARE y aritmética de tareas miden lo que cada afinado cambió respecto a él.\n\nTiene que ser exactamente el mismo con el que se afinaron, o el resultado será confuso. Pon su nombre de Hugging Face (por ejemplo Qwen/Qwen2.5-3B-Instruct) o la ruta de una carpeta.',
      t: 'Solo para SLERP: cuánto se parece el resultado al segundo modelo. 0 es el primer modelo tal cual, 1 el segundo, 0,5 una mezcla a partes iguales.\n\nDéjalo en 0,5. Muévelo hacia el modelo que quieras que mande, y prueba a ver cómo queda.',
      nombre: 'El nombre con el que aparecerá el modelo ya mezclado en Ollama y en el chat. Mejor en minúsculas y sin espacios.\n\nDéjalo en zen-mezcla o ponle algo que te sirva para reconocerlo. Si ya existe uno con ese nombre, se sustituye.',
      cuant: 'Cuantizar es guardar los números del modelo con menos precisión, como pasar una foto de alta resolución a una más ligera. Ocupa menos y va más rápido, a cambio de perder un poquito de calidad. Aquí se aplica al importar el modelo mezclado a Ollama.\n\n- q4_K_M: el punto dulce. Déjalo en este.\n- q4_K_S: algo más pequeña, algo menos fina.\n- q8_0: casi sin pérdida, pero el doble de grande.\n- Sin cuantizar (16 bits): el máximo de calidad y el mayor tamaño. Solo si te sobra memoria.',
      dtype: 'Cómo se guardan los números mientras se mezcla, antes de cuantizar. bfloat16 y float16 usan 16 bits por número; float32 usa 32 y ocupa el doble de RAM y de disco.\n\nbfloat16 aguanta bien los números grandes y es lo que usan casi todos los modelos modernos; déjalo. Cambia a float16 solo si la fuente del modelo lo pide. float32 apenas mejora nada y es más lento.',
      normalizar: 'Hace que los pesos de los modelos sumen 1 en la mezcla. Es como asegurarte de que los porcentajes de una receta sumen 100 %: con 0,7 y 0,7 el resultado se «pasaría de rosca» y saldría un modelo raro.\n\nDéjalo activado. Desactívalo solo si sabes por qué quieres que los pesos no sumen 1.',
      sistema: 'Un texto fijo que se le da al modelo al principio de cada conversación para decirle cómo comportarse («Eres un asistente que responde en español y con brevedad»). Se guarda dentro del modelo creado.\n\nOpcional. Déjalo vacío si no tienes uno claro: el modelo se comporta como los originales.',
      aviso: 'Este equipo tiene poca RAM para modelos grandes. La mezcla se hace por capas y aguanta, pero al importar a Ollama hace falta bastante más memoria.',
      lista: 'Aquí van los modelos que se mezclan, uno por fila. Pon su nombre en Hugging Face (por ejemplo Qwen/Qwen2.5-3B-Instruct) o la ruta de una carpeta, que puedes elegir con el botón de la carpeta.\n\nNecesitas al menos dos. Todos deben partir del mismo modelo base. Con SLERP, solo caben dos.',
      peso: 'Cuánto cuenta este modelo en la mezcla. 1 es un voto normal; 2, el doble que otro de peso 1; 0,5, la mitad. Con «Normalizar» activado lo que importa es la proporción entre ellos.\n\nSi no tienes preferencia, deja 1 en todos. Sube el de aquel que quieras que mande más.',
      densidad: 'Para TIES y DARE: qué fracción de los cambios de este modelo se conserva (los más grandes). 0,5 significa quedarse con la mitad de los cambios y descartar la otra, que suele ser ruido.\n\nCon menos (por ejemplo 0,3) la mezcla es más limpia pero se pierde parte de la habilidad. Con 1 se conserva todo y los modelos se estorban más. Déjalo en 0,5.',
    },
    cuant: {
      bloque: 'Para qué sirve: crea copias del modelo con menos precisión por número (menos «bits»). Ocupan menos disco y memoria y van más rápido, a cambio de perder un poco de calidad. Es la forma de que un modelo grande te quepa en tu gráfica o tu RAM.\n\nQué necesitas antes: el modelo en 16 o 32 bits, porque no se puede cuantizar uno que ya lo está. En Ollama son las etiquetas «fp16»; también vale una carpeta safetensors o un .gguf de 16 bits. Si eliges uno ya cuantizado, te avisa.\n\nQué obtienes: una variante por cada tipo marcado, con su nombre y tamaño, que aparece en la lista de modelos del chat. La tabla de debajo del formulario estima el tamaño y la velocidad de cada tipo en tu equipo. Los trabajos salen en «Actividad».\n\nCuánto tarda: unos minutos por variante.\n\nLímites: las velocidades son una estimación, y cuantizar siempre pierde algo.',
      origen: 'De dónde sale el modelo que vas a cuantizar.\n\n- Un modelo de Ollama (fp16): uno que ya tienes descargado en 16 bits.\n- Una carpeta safetensors: un modelo en formato de Hugging Face, por ejemplo el que sale de una fusión o de un entrenamiento.\n- Un archivo .gguf en 16 bits: el formato de archivo único que usa llama.cpp.\n\nSi no sabes, el primero es el más fácil, siempre que tengas la versión fp16.',
      modelo: 'El modelo de Ollama que se va a cuantizar. Tiene que estar en 16 bits: si ya está cuantizado (q4, q8…), el programa lo detecta y te avisa en vez de empezar.\n\nTras elegirlo, la tabla de abajo estima cuánto ocupará cada variante y a qué velocidad iría en tu equipo.',
      ruta_dir: 'La carpeta que contiene el modelo en formato safetensors (con archivos como model.safetensors y config.json). Es lo que produce, por ejemplo, la fusión de modelos de esta misma pestaña.',
      ruta_gguf: 'El archivo .gguf del modelo en 16 bits. Un .gguf que ya esté cuantizado no sirve para volver a cuantizar.',
      q: 'Marca cada tipo de variante que quieres crear. El número indica los bits por peso: menos bits, menos tamaño y más velocidad, a costa de algo de calidad.\n\n- q4_K_S: la más pequeña razonable.\n- q4_K_M: el punto dulce.\n- q5_K_M: algo más fiel, un 15 % más grande.\n- q6_K: casi igual que el original.\n- q8_0: igual a efectos prácticos, pero el doble de grande que q4.\n\nPor defecto están marcadas q4_K_M y q8_0. Los tipos sin la etiqueta de seguridad dependen de tu versión de Ollama y pueden fallar.',
      prefijo: 'Nombre base para las variantes. Se le añade detrás el tipo, por ejemplo :q4_k_m o :q8_0.\n\nVacío usa el nombre del modelo de origen. Cámbialo solo si quieres que las variantes tengan otro nombre.',
    },
    lora: {
      bloque: 'Para qué sirve: un LoRA es un «parche» pequeño que se obtiene al afinar un modelo: guarda solo lo que has cambiado, no el modelo entero. Aquí lo pegas sobre su modelo base para dejar un modelo completo listo en Ollama.\n\nQué necesitas antes: el LoRA (la carpeta «lora» de un entrenamiento hecho en Entrenar, o un archivo .gguf) y el modelo base exacto con el que se entrenó, ya descargado en Ollama.\n\nQué obtienes: un modelo nuevo que aparece en la lista del chat con el nombre que le pongas. Aparece en «Actividad».\n\nCuánto tarda: de un minuto a unos pocos.\n\nLímites: con un modelo base distinto al del entrenamiento, el resultado será texto sin sentido.',
      formato: 'En qué formato está tu LoRA.\n\n- Carpeta de PEFT (safetensors): lo que sale de un entrenamiento en ZenAI. Es la opción normal.\n- Archivo .gguf: un LoRA ya convertido, por ejemplo uno que te hayas descargado.\n\nSi lo has entrenado aquí, deja PEFT.',
      dir: 'La carpeta «lora» que dejó el entrenamiento (la ves desde el panel «Actividad» con el icono de carpeta del trabajo). Dentro hay archivos como adapter_model.safetensors.',
      archivo: 'El archivo .gguf del LoRA. Tiene que estar hecho para el modelo base que elijas.',
      base: 'El modelo de Ollama sobre el que se pega el LoRA. Debe ser el mismo con el que se entrenó; si no, saldrá basura. Con el modelo base distinto, aunque sea de la misma familia, no hay garantía.\n\nSi lo afinaste en Entrenar, mira en el registro del entrenamiento qué modelo base usaste.',
      nombre: 'El nombre del modelo resultante en Ollama (por ejemplo zen-mi-lora). Mejor minúsculas y sin espacios.',
      escala: 'La fuerza con la que se aplica el LoRA. 1 es tal como se entrenó. Menos de 1 lo suaviza si el modelo exagera su nuevo estilo o ha perdido capacidades; más de 1 lo acentúa si apenas se nota.\n\nDéjalo en 1. Si tocas, hazlo en pasos pequeños (0,8 o 1,2) y compara.',
      sistema: 'Un texto fijo que el modelo recibe al empezar cada conversación para saber cómo comportarse. Se guarda dentro del modelo.\n\nSi lo dejas vacío, se usa el del entrenamiento (el archivo zenai.json) si lo hay. Normalmente es lo que quieres.',
    },
    gguf: {
      bloque: 'Para qué sirve: GGUF es un formato de archivo único para modelos de IA que entienden programas como LM Studio o llama.cpp. Aquí sacas un modelo de Ollama a un archivo normal, para llevarlo a otro equipo o usarlo con otro programa.\n\nQué necesitas antes: el modelo en Ollama y una carpeta donde guardarlo, con espacio libre del tamaño del modelo.\n\nQué obtienes: el archivo .gguf con un nombre legible, junto a su Modelfile (las instrucciones de Ollama), en la carpeta elegida. Aparece en «Actividad».\n\nCuánto tarda: segundos o pocos minutos, según el tamaño.',
      modelo: 'El modelo de Ollama que quieres exportar. Se copia tal como está, con la cuantización que ya tenga.',
      carpeta: 'La carpeta donde se guardará el archivo .gguf y su Modelfile. Elige una con espacio libre suficiente para el tamaño del modelo.',
    },
    hf: {
      bloque: 'Para qué sirve: sube un modelo a Hugging Face, una web donde la gente comparte modelos, para guardarlo en la nube, compartirlo o usarlo desde otro equipo.\n\nQué necesitas antes: una cuenta gratuita en Hugging Face, un token de escritura (se crea en Ajustes › Access Tokens de tu cuenta) y la carpeta del modelo.\n\nQué obtienes: un repositorio con tus archivos y, si falta, una ficha en español con lo que se sabe del entrenamiento o la fusión. Aparece en «Actividad».\n\nCuánto tarda: depende de tu conexión; los modelos pesan varios GB.\n\nCuidado: si el repositorio es público, lo verá cualquiera. Y no subas modelos entrenados con datos privados o con licencias que lo prohíban.',
      carpeta: 'La carpeta del modelo que se sube: pesos safetensors, un LoRA o un .gguf. Se sube su contenido.',
      repo: 'El nombre del repositorio de destino, con el formato tu-usuario/nombre-del-modelo. Si no existe, se crea.',
      token: 'Una contraseña especial de tu cuenta de Hugging Face que permite escribir en ella. Se crea en tu perfil, en Settings › Access Tokens, con permiso de escritura. Empieza por hf_.\n\nSolo se usa en esta subida: no se guarda en disco ni en el registro, y el campo se vacía al empezar. No se lo des a nadie.',
      privado: 'Si está activo, solo tú ves el repositorio. Si no, es público y cualquiera puede verlo y descargarlo.\n\nDéjalo activo y hazlo público después desde la web si estás seguro.',
      tarjeta: 'La ficha (README) es la página de presentación del modelo en Hugging Face. Si la carpeta no tiene una, se crea una en español con lo que se sabe: de dónde viene, cómo se entrenó o mezcló.\n\nDéjalo activo. Desactívalo si ya tienes tu propio README.',
      descripcion: 'Un párrafo opcional que se incluye en la ficha: para qué sirve el modelo, qué puede y qué no puede hacer. Si lo dejas vacío, solo salen los datos automáticos.',
    },
  };

  // ---------- editor de la lista de modelos (modelo + peso + densidad) ----------
  function listaModelos() {
    const el = document.createElement('div'); el.className = 'ztfz-lista';
    el.innerHTML = '<div class="ztfz-cab mut"><span>Modelos (repo de Hugging Face o carpeta)' + ZT.info(IN.fus.lista, 'Lista de modelos') + '</span><span class="ztfz-p">Peso' + ZT.info(IN.fus.peso, 'Peso') + '</span><span class="ztfz-d">Densidad' + ZT.info(IN.fus.densidad, 'Densidad') + '</span><span></span></div><div class="ztfz-filas"></div>' +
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
      titulo: 'Fusionar modelos', info: IN.fus.bloque, tipo: 'fusionar-modelos', boton: 'Fusionar',
      desc: 'Mezcla varios afinados del mismo modelo base en uno solo con mergekit. Va en la CPU y carga las capas poco a poco, así que no necesita gráfica; sí espacio en disco (unas 3 veces el tamaño del modelo).',
      campos: [
        { id: 'metodo', info: IN.fus.metodo, tipo: 'lista', etiqueta: 'Método', def: 'ties', opciones: METODOS.map(m => [m[0], m[1]]) },
        { id: 'base', info: IN.fus.base, tipo: 'texto', etiqueta: 'Modelo base', placeholder: 'Qwen/Qwen2.5-3B-Instruct o /ruta', ayuda: 'El original del que salen los afinados.', si: v => (USA[v.metodo] || {}).base },
        { id: 't', info: IN.fus.t, tipo: 'rango', etiqueta: 't (cuánto del segundo modelo)', def: 0.5, min: 0, max: 1, paso: 0.05, si: v => v.metodo === 'slerp' },
        { id: 'nombre', info: IN.fus.nombre, tipo: 'texto', etiqueta: 'Nombre en Ollama', def: 'zen-mezcla', placeholder: 'zen-mezcla' },
        { id: 'cuant', info: IN.fus.cuant, tipo: 'lista', etiqueta: 'Cuantización al importar', def: 'q4_K_M', opciones: [['q4_K_M', 'q4_K_M (recomendada)'], ['q4_K_S', 'q4_K_S (más pequeña)'], ['q8_0', 'q8_0 (casi sin pérdida)'], ['f16', 'Sin cuantizar (16 bits)']] },
        { id: 'dtype', info: IN.fus.dtype, tipo: 'lista', etiqueta: 'Precisión de la fusión', def: 'bfloat16', avanzado: true, opciones: [['bfloat16', 'bfloat16 (recomendada)'], ['float16', 'float16'], ['float32', 'float32 (el doble de RAM y disco)']] },
        { id: 'normalizar', info: IN.fus.normalizar, tipo: 'interruptor', etiqueta: 'Normalizar los pesos', ayuda: 'Que sumen 1 (linear, TIES y DARE).', def: true, avanzado: true, si: v => ['linear', 'ties', 'dare_ties'].includes(v.metodo) },
        { id: 'sistema', info: IN.fus.sistema, tipo: 'area', etiqueta: 'Prompt de sistema (opcional)', avanzado: true, filas: 3 },
        ...(poca ? [{ id: 'aviso', info: IN.fus.aviso, tipo: 'nota', etiqueta: 'Con ' + Math.round(hw.ram.total_gb) + ' GB de RAM, mejor modelos de hasta 7B: la fusión carga capa a capa, pero la importación en Ollama necesita algo más del tamaño del modelo.' }] : []),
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
      titulo: 'Cuantizar', info: IN.cuant.bloque, tipo: 'cuantizar', boton: 'Crear variantes',
      desc: 'Crea copias del modelo con menos bits por peso: ocupan menos y van más rápido, a cambio de algo de calidad. Ollama solo cuantiza desde 16 o 32 bits (las versiones «fp16» o una carpeta safetensors).',
      campos: [
        { id: 'origen', info: IN.cuant.origen, tipo: 'lista', etiqueta: 'Desde', def: 'ollama', opciones: [['ollama', 'Un modelo de Ollama (fp16)'], ['carpeta', 'Una carpeta safetensors'], ['gguf', 'Un archivo .gguf en 16 bits']] },
        { id: 'modelo', info: IN.cuant.modelo, tipo: 'modelo', etiqueta: 'Modelo', si: v => v.origen === 'ollama' },
        { id: 'ruta_dir', info: IN.cuant.ruta_dir, tipo: 'carpeta', etiqueta: 'Carpeta del modelo', si: v => v.origen === 'carpeta' },
        { id: 'ruta_gguf', info: IN.cuant.ruta_gguf, tipo: 'archivo', etiqueta: 'Archivo .gguf', ext: ['gguf'], si: v => v.origen === 'gguf' },
        ...CUANTS.map(([q, , d]) => ({ id: 'c_' + q, info: IN.cuant.q, tipo: 'interruptor', etiqueta: q + (SEGURAS.includes(q) ? '' : ' (según tu versión de Ollama)'), ayuda: d, def: q === 'q4_K_M' || q === 'q8_0' })),
        { id: 'prefijo', info: IN.cuant.prefijo, tipo: 'texto', etiqueta: 'Nombre (opcional)', placeholder: 'Se pone :q4_k_m, :q8_0… detrás', avanzado: true },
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
      titulo: 'LoRA → modelo', info: IN.lora.bloque, tipo: 'lora-a-modelo', boton: 'Crear modelo',
      desc: 'Pone un adaptador LoRA encima de su modelo base y lo deja listo en Ollama. Sirve la carpeta «lora» de un entrenamiento (PEFT) o un .gguf.',
      campos: [
        { id: 'formato', info: IN.lora.formato, tipo: 'lista', etiqueta: 'Adaptador', def: 'peft', opciones: [['peft', 'Carpeta de PEFT (safetensors)'], ['gguf', 'Archivo .gguf']] },
        { id: 'dir', info: IN.lora.dir, tipo: 'carpeta', etiqueta: 'Carpeta del LoRA', si: v => v.formato === 'peft' },
        { id: 'archivo', info: IN.lora.archivo, tipo: 'archivo', etiqueta: 'LoRA .gguf', ext: ['gguf'], si: v => v.formato === 'gguf' },
        { id: 'base', info: IN.lora.base, tipo: 'modelo', etiqueta: 'Modelo base', ayuda: 'El mismo con el que se entrenó. Si no, saldrá basura.' },
        { id: 'nombre', info: IN.lora.nombre, tipo: 'texto', etiqueta: 'Nombre del modelo nuevo', placeholder: 'zen-mi-lora' },
        { id: 'escala', info: IN.lora.escala, tipo: 'rango', etiqueta: 'Fuerza del LoRA', def: 1, min: 0.25, max: 2, paso: 0.05, ayuda: '1 = como se entrenó. Menos si exagera; más si apenas se nota.', si: v => v.formato === 'peft' },
        { id: 'sistema', info: IN.lora.sistema, tipo: 'area', etiqueta: 'Prompt de sistema', ayuda: 'Si lo dejas vacío, se usa el del entrenamiento (zenai.json) si lo hay.', avanzado: true, filas: 3 },
      ],
      onLanzar: v => ({ adaptador: v.formato === 'peft' ? v.dir : v.archivo, base: v.base, nombre: v.nombre, escala: v.formato === 'peft' ? v.escala : 1, sistema: v.sistema }),
    }).el;
  }

  function bloqueGguf() {
    return ZT.bloque({
      titulo: 'Exportar a GGUF', info: IN.gguf.bloque, tipo: 'exportar-gguf', boton: 'Exportar',
      desc: 'Copia un modelo de Ollama a un archivo .gguf con nombre legible y su Modelfile, para llevarlo a otro equipo, a LM Studio o a llama.cpp.',
      campos: [
        { id: 'modelo', info: IN.gguf.modelo, tipo: 'modelo', etiqueta: 'Modelo' },
        { id: 'carpeta', info: IN.gguf.carpeta, tipo: 'carpeta', etiqueta: 'Guardar en' },
      ],
    }).el;
  }

  function bloqueHF() {
    const b = ZT.bloque({
      titulo: 'Subir a Hugging Face', info: IN.hf.bloque, tipo: 'exportar-hf', boton: 'Subir',
      desc: 'Sube una carpeta de modelo (safetensors, LoRA o .gguf) a tu cuenta. Si no tiene README, se crea una ficha en español con lo que se sabe del entrenamiento o la fusión.',
      campos: [
        { id: 'carpeta', info: IN.hf.carpeta, tipo: 'carpeta', etiqueta: 'Carpeta del modelo' },
        { id: 'repo', info: IN.hf.repo, tipo: 'texto', etiqueta: 'Repositorio', placeholder: 'tu-usuario/mi-modelo-3b' },
        { id: 'token', info: IN.hf.token, tipo: 'texto', etiqueta: 'Token de escritura', placeholder: 'hf_…', ayuda: 'Se usa solo para esta subida: no se guarda en disco ni en el registro.' },
        { id: 'privado', info: IN.hf.privado, tipo: 'interruptor', etiqueta: 'Repositorio privado', def: true },
        { id: 'tarjeta', info: IN.hf.tarjeta, tipo: 'interruptor', etiqueta: 'Crear la ficha del modelo (README) si falta', def: true, avanzado: true },
        { id: 'descripcion', info: IN.hf.descripcion, tipo: 'area', etiqueta: 'Descripción para la ficha', avanzado: true, filas: 3 },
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
    id: 'fusionar', titulo: 'Exportar', icono: 'merge', orden: 60,
    async render(p) {
      p.innerHTML = ZT.cabecera('Fusionar y exportar', 'Junta varios modelos en uno, crea versiones más ligeras, convierte un LoRA en modelo y saca tus modelos de Ollama: a un .gguf o a Hugging Face.', IN.cab);
      let eq = null; try { eq = await ZT.equipo(); } catch {}
      const h = n => { const x = document.createElement('h3'); x.className = 'gt'; x.textContent = n; return x; };
      const lista = document.createElement('div');
      p.append(bloqueFusionar(eq && eq.hw), bloqueCuantizar(), bloqueLora(), h('Exportar'), bloqueGguf(), bloqueHF(), h('Trabajos'), lista);
      ZT.trabajos(lista, { seccion: 'fusionar' });
    },
  });
})();
