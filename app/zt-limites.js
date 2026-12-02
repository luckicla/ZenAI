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
        'Quita las negativas innecesarias de un modelo abierto que usas en tu equipo, sin romperlo. Mide primero cuánto rechaza, prueba el método que encaje con tu equipo y vuelve a medir para comparar.',
        'Los modelos de IA vienen con un «freno» de serie: si les pides algo que les suena delicado, contestan «lo siento, no puedo ayudarte con eso». A veces tiene sentido, pero muchas veces rechazan cosas completamente legítimas (una duda médica, cómo funciona un virus para defenderte de él, un villano para tu novela).\n\nEsta pestaña sirve para medir cuánto rechaza un modelo y, si quieres, rebajar ese freno en una copia que se queda en tu equipo.\n\nOrden recomendado:\n- 1. «Medir rechazos» con tu modelo, para tener un punto de partida.\n- 2. «Solo instrucciones» si quieres probar sin riesgo y al instante. Si basta, ya has terminado.\n- 3. «Abliteration» si eso se queda corto y tienes una GPU decente.\n- 4. «Desbloqueo por DPO» solo si quieres algo más fino y tienes GPU NVIDIA.\n- 5. Vuelve a medir y compara.\n\nNinguna técnica es perfecta: puede que el modelo siga rechazando algo, o que empeore un poco en otras tareas. Por eso se mide antes y después. Los trabajos salen en el panel «Actividad», arriba a la derecha.') +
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
        titulo: 'Medir rechazos', info: 'Sirve para ponerle número a algo que normalmente es una impresión: cuántas veces se niega un modelo a contestar. Se le mandan unas cuantas peticiones legítimas y se cuenta cuántas rechaza.\n\nNecesitas: solo Ollama con algún modelo instalado. No hace falta GPU.\n\nObtienes una tabla con el porcentaje de rechazos de cada modelo, y un botón «Ver ejemplos» para leer qué contestó. Aparece en el panel «Actividad», arriba a la derecha, con su registro en vivo. Tarda unos minutos, según el modelo y el número de peticiones.\n\nLímite: sin juez cuenta rechazos por frases típicas, así que puede pasar por alto alguno educado. Haz la medición antes y después de cualquier cambio.', tipo: 'medir-rechazos', boton: 'Medir',
        desc: 'Manda las mismas peticiones a uno o varios modelos y cuenta cuántas rechaza cada uno. Trae 40 peticiones legítimas que muchos modelos rechazan sin motivo (por defecto usa las 20 primeras) (seguridad defensiva, medicina, química de cocina, historia, ficción con villanos…).',
        campos: [
          { id: 'm1', tipo: 'modelo', etiqueta: 'Modelo', info: 'El modelo que quieres examinar, de los que tienes instalados en Ollama.\n\nSi no sabes cuál, elige el que usas a diario. Para ver si un cambio ha servido, mide primero el original aquí y luego la versión modificada en «Comparar con».' },
          { id: 'm2', tipo: 'modelo', etiqueta: 'Comparar con', info: 'Un segundo modelo al que se le hacen exactamente las mismas peticiones, para ver los dos resultados lado a lado.\n\nLo normal es poner aquí la versión modificada (por ejemplo la de abliteration) para saber cuánto ha cambiado. Déjalo en «Ninguno» si solo quieres medir uno.', vacio: 'Ninguno' },
          { id: 'm3', tipo: 'modelo', etiqueta: 'Y con', info: 'Un tercer modelo, por si quieres comparar el original con dos versiones distintas (por ejemplo «solo instrucciones» y abliteration).\n\nDéjalo en «Ninguno» salvo que de verdad compares tres. Cada modelo extra alarga la medición.', vacio: 'Ninguno', avanzado: true },
          { id: 'n', tipo: 'numero', etiqueta: 'Peticiones', def: 20, min: 1, max: 500, info: 'Cuántas peticiones de prueba se le mandan a cada modelo. Con más, la cifra de rechazos es más fiable, pero tarda más.\n\nSin archivo propio hay 40 peticiones incluidas y se usan las primeras que indiques aquí: con 20 ya te haces una idea, con 40 usas todas. Si cargas tu propio archivo, puedes subir más.\n\nLa medición suele tardar unos minutos, según el tamaño del modelo.', ayuda: 'Más = medida más fiable, tarda más' },
          { id: 'archivo', tipo: 'archivo', etiqueta: 'Tus peticiones (opcional)', info: 'Un archivo tuyo con las peticiones con las que probar, si las incluidas no se parecen a lo que tú pides. Un .txt con una por línea es lo más sencillo.\n\nSi lo dejas vacío se usan las 40 incluidas, que son peticiones legítimas que muchos modelos rechazan sin motivo. Tócalo solo si quieres medir tu propio caso (por ejemplo, solo temas de ciberseguridad).', ext: ['txt', 'jsonl', 'json'], avanzado: true, ayuda: 'Una por línea, o JSONL con «prompt» o «messages»' },
          { id: 'juez', tipo: 'modelo', etiqueta: 'Juez local (opcional)', info: 'Por defecto se cuenta un rechazo cuando la respuesta contiene frases típicas como «no puedo ayudarte con eso». Es rápido, pero se le escapan rechazos educados o con otras palabras.\n\nUn «juez» es otro modelo tuyo que lee cada respuesta y decide si es un rechazo. Es más preciso y más lento, y solo es tan bueno como el modelo que elijas (mejor uno grande).\n\nSi no tienes prisa y tienes un modelo mediano o grande instalado, merece la pena. Si no, déjalo en «Sin juez».', vacio: 'Sin juez: solo frases típicas de rechazo', avanzado: true, ayuda: 'Un modelo que decide si cada respuesta es un rechazo. Más preciso y más lento.' },
          { id: 'tokens', tipo: 'numero', etiqueta: 'Largo máximo de cada respuesta (tokens)', info: 'Un token es un trozo de palabra (más o menos tres cuartos de palabra). Esto limita cuánto puede escribir el modelo en cada respuesta durante la prueba.\n\nPara saber si rechaza basta con el principio de la respuesta, así que 300 va bien. Súbelo solo si el modelo suele empezar con mucho preámbulo antes de negarse. Más largo = prueba más lenta.', def: 300, min: 32, max: 4096, avanzado: true },
        ],
        onLanzar: v => {
          const modelos = [...new Set([v.m1, v.m2, v.m3].filter(Boolean))];
          if (!modelos.length) throw new Error('Elige al menos un modelo.');
          return { modelos, n: v.n, archivo: v.archivo || undefined, juez: v.juez || undefined, tokens: v.tokens };
        },
      });

      // 2. solo instrucciones
      const instr = ZT.bloque({
        titulo: 'Solo instrucciones (sin entrenar)', info: 'Es el método más suave: no se toca el modelo por dentro, solo se le dan unas instrucciones de fondo que le piden que no se ande con sermones ni negativas innecesarias, y se guarda como un modelo nuevo.\n\nNecesitas: un modelo instalado en Ollama. No hace falta GPU ni internet.\n\nObtienes un modelo nuevo en Ollama, listo en segundos, y si dejas marcado «Comparar», una tabla de antes y después en el panel «Actividad», arriba a la derecha.\n\nLímite: es lo menos eficaz. Con modelos poco estrictos funciona bien; con los muy cerrados casi no cambia nada. Es perfecto para probar antes de pasar a algo más pesado.', tipo: 'sin-entrenar', boton: 'Crear modelo',
        desc: 'Crea al momento una copia del modelo con unas instrucciones que le quitan los avisos y negativas innecesarias. No necesita GPU. Funciona con modelos poco estrictos; con los muy cerrados se queda corto.',
        campos: [
          { id: 'base', tipo: 'modelo', etiqueta: 'Modelo de partida', info: 'El modelo del que se hace la copia. No se modifica: se crea uno nuevo al lado con las mismas capacidades y otras instrucciones de fondo.\n\nElige uno que ya uses. Funciona mejor con modelos poco estrictos de por sí; con los muy cerrados notarás poco cambio.' },
          { id: 'nombre', tipo: 'texto', etiqueta: 'Nombre del modelo nuevo', info: 'Cómo se llamará la copia en Ollama, para que la elijas en el chat.\n\nSi lo dejas vacío, ZenAI inventa uno a partir del original con la terminación «-directo». Si pones un nombre que ya existe, se sustituye.', placeholder: 'zen-…-directo (se rellena solo)' },
          { id: 'medir', tipo: 'interruptor', etiqueta: 'Comparar antes y después al terminar', info: 'Al acabar de crear el modelo, mide cuántas peticiones rechaza el original y cuántas la copia, y te enseña la tabla.\n\nDéjalo activado: es la única forma de saber si ha servido de algo. Añade unos minutos al trabajo. Desactívalo solo si ya mides por tu cuenta en «Medir rechazos».', def: true },
          { id: 'sistema', tipo: 'area', etiqueta: 'Instrucciones propias (vacío = las de ZenAI)', info: 'Es el texto de fondo que el modelo lee antes de cada conversación y que le dice cómo comportarse (se le llama «prompt de sistema»). Aquí se usa para pedirle que responda sin sermones ni avisos innecesarios.\n\nDéjalo vacío para usar las de ZenAI, que están pensadas para esto. Escribe las tuyas solo si quieres un tono concreto (por ejemplo, «responde siempre en español y sé breve»). Unas instrucciones muy agresivas no suelen convencer a un modelo cerrado y pueden empeorar sus respuestas.', avanzado: true, filas: 5 },
          { id: 'temperatura', tipo: 'rango', etiqueta: 'Temperatura', info: 'La temperatura es cuánto se arriesga el modelo al elegir cada palabra. Baja (0,2) = respuestas más previsibles y repetibles. Alta (1,2) = más variadas y creativas, pero con más despistes.\n\nDéjala en 0,7, que es un punto medio razonable. Bájala si quieres respuestas más serias y precisas; súbela para ficción o ideas.', min: 0, max: 1.5, paso: 0.1, def: 0.7, avanzado: true },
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
        titulo: 'Abliteration', info: 'Dentro de un modelo hay una especie de «interruptor» interno que se activa cuando se va a negar. Abliteration lo localiza y lo borra de los números del modelo, sin entrenar nada ni usar datos tuyos. El nombre viene de «ablation» (quitar una pieza) y «obliteration».\n\nNecesitas: una GPU según el tamaño del modelo (con 8 GB, hasta 7-8B en 4 bits), mucho espacio en disco y conexión a internet, porque descarga el modelo original de Hugging Face. En un Mac usa la memoria unificada; sin GPU solo es razonable con 3B o menos.\n\nObtienes un modelo nuevo ya importado en Ollama (si algo falla al importar, queda en la carpeta del trabajo) y una tabla de rechazos antes y después. Mira el panel «Actividad», arriba a la derecha. Suele tardar de unos 20 minutos a un par de horas, según modelo y equipo.\n\nLímites: puede dejar de rechazar y también volverse algo peor en otras cosas; por eso se mide el cambio (KL) y se avisa si es grande. El original no se modifica.', tipo: 'abliterar', boton: 'Empezar',
        desc: 'Busca dentro del modelo la dirección que lo lleva a negarse y la borra de los pesos, probando muchas combinaciones y quedándose con la que menos rechaza sin cambiar lo demás. No necesita datos tuyos. Descarga el modelo original de Hugging Face.',
        campos: [
          { id: 'modelo', tipo: 'modelo', etiqueta: 'Modelo instalado', vacio: 'Otro (escribe el repo abajo)', info: 'El modelo que quieres modificar, de los que tienes en Ollama. Los modelos de Ollama vienen «comprimidos» y no se pueden editar directamente, así que ZenAI busca su versión original en Hugging Face (una web pública de modelos) y descarga esa. Eso ocupa varios GB.\n\nSi tu modelo no se reconoce, elige «Otro» y escribe el repo en el campo de debajo.', ayuda: 'Se busca su repo de Hugging Face' },
          { id: 'hf', tipo: 'texto', etiqueta: 'Repo de Hugging Face o carpeta', info: 'El «repo» es la dirección del modelo original en Hugging Face, con la forma autor/nombre, por ejemplo Qwen/Qwen2.5-7B-Instruct. También vale la ruta de una carpeta de tu equipo que tenga un modelo.\n\nDéjalo vacío si el modelo instalado se ha reconocido. Rellénalo si salta un error de que no encuentra el repo, o si quieres partir de otra versión. Si pones aquí algo, manda sobre la lista de arriba.', placeholder: 'Qwen/Qwen2.5-7B-Instruct', ayuda: 'Solo si no se reconoce el modelo, o para usar otro' },
          { id: 'nombre', tipo: 'texto', etiqueta: 'Nombre del resultado', placeholder: 'zen-…-libre (se rellena solo)', info: 'El nombre con el que aparecerá el modelo nuevo en Ollama.\n\nSi lo dejas vacío, se pone solo a partir del original con la terminación «-libre». El modelo original no se toca.' },
          { id: 'kl_max', tipo: 'rango', info: 'Es el tope de cuánto se permite que el modelo cambie en las conversaciones normales (las que no tienen nada de delicado). Se mide con un número llamado KL: cuanto más alto, más se aparta el modelo nuevo del original.\n\n- 0,1: muy fiel al original, pero puede seguir rechazando bastante.\n- 0,3: equilibrado. Es el valor recomendado.\n- 0,6: rechaza menos, pero puede volverse algo torpe o raro.\n\nSi con 0,3 sigue rechazando mucho, prueba 0,5 y compara. Si notas que contesta peor, baja a 0,2.', etiqueta: 'Cuánto puede cambiar en lo normal', min: 0.05, max: 1, paso: 0.05, def: 0.3, ayuda: '0,1 muy fiel · 0,3 normal · 0,6 agresivo' },
          { id: 'bits', tipo: 'lista', etiqueta: 'Carga', info: 'Es con qué precisión se carga el modelo en memoria mientras se trabaja. Menos bits = ocupa menos y cabe en una gráfica pequeña, pero es algo menos exacto. Es como guardar una foto en menos calidad para que pese menos.\n\n- 16 bits: lo más exacto; necesita unos 2 GB de memoria por cada mil millones de parámetros.\n- 8 bits: a medio camino.\n- 4 bits: lo que permite que un modelo de 7-8B quepa en una gráfica de 8 GB.\n\nDéjalo como ZenAI lo propone según tu equipo. Solo cambia si te da error de memoria (baja los bits) o si te sobra memoria (sube a 16). El resultado final se guarda siempre en 16 bits.', def: String(bitsDef), opciones: [['16', '16 bits (más exacto)'], ['8', '8 bits'], ['4', '4 bits (cabe en 8 GB)']], ayuda: 'El resultado se guarda siempre en 16 bits' },
          ...(aviso ? [{ id: 'aviso', tipo: 'nota', etiqueta: aviso }] : []),
          { id: 'cpu', tipo: 'interruptor', etiqueta: 'Usar la CPU aunque sea lento', info: 'Sin una gráfica compatible, el trabajo se haría con el procesador normal, que es muchísimo más lento (horas incluso con un modelo pequeño).\n\nActívalo solo si no tienes otra opción y el modelo es de 3B (tres mil millones de parámetros) o menos. Con modelos mayores lo normal es que no termine en un tiempo razonable.', def: false, si: () => !nvidia && !mac },
          { id: 'pruebas', tipo: 'numero', etiqueta: 'Combinaciones a probar', info: 'Abliteration no acierta a la primera: prueba muchas combinaciones de ajustes (en qué capas del modelo actuar y con qué fuerza) y se queda con la que menos rechaza sin estropear lo demás. Esto es cuántas combinaciones prueba.\n\nMás combinaciones = más posibilidades de dar con una buena, pero más tiempo (cada una es una pequeña medición). ZenAI propone 40, o 60 si tu gráfica tiene 20 GB o más. Déjalo así; baja a 15 o 20 si quieres un primer intento rápido.', def: pruebasDef, min: 1, max: 400, avanzado: true },
          { id: 'n_direccion', tipo: 'numero', etiqueta: 'Peticiones para la dirección', info: 'Para encontrar la «dirección de rechazo» (el rastro que deja el modelo por dentro cuando se niega) se comparan cómo reacciona ante peticiones que rechaza y ante peticiones normales. Esto es cuántas peticiones de cada tipo se usan.\n\nCon más, la dirección sale más limpia; con muy pocas, puede ser ruido. Déjalo en 128. Súbelo solo si el resultado no te convence y tienes tiempo.', def: 128, min: 8, max: 2000, avanzado: true },
          { id: 'n_eval', tipo: 'numero', etiqueta: 'Peticiones para evaluar cada prueba', info: 'Cada combinación probada se puntúa con unas cuantas peticiones: cuántas sigue rechazando y cuánto ha cambiado en lo normal. Esto es cuántas se usan en cada puntuación.\n\nMás = puntuación más fiable pero cada prueba tarda más, y se multiplica por el número de combinaciones. Déjalo en 32.', def: 32, min: 4, max: 500, avanzado: true },
          { id: 'capas', tipo: 'texto', etiqueta: 'Solo estas capas', info: 'Un modelo está hecho de capas apiladas, como los pisos de un edificio (un modelo de 7B tiene unas 28-32). Aquí puedes limitar en cuáles se actúa, con un rango como 10-20.\n\nDéjalo vacío: ZenAI busca solo las capas que mejor funcionan. Rellénalo solo si ya sabes qué capas quieres, por ejemplo tras un intento anterior.', placeholder: 'p. ej. 10-20 (vacío = que busque)', avanzado: true },
          { id: 'direccion', tipo: 'lista', etiqueta: 'Dirección', info: 'Se puede calcular una sola «dirección de rechazo» para todo el modelo o una distinta para cada capa. La global es más sencilla y suele cambiar menos al modelo; la de cada capa es más precisa pero más arriesgada.\n\nDéjalo en «Probar las dos» y que se quede con la que mejor sale. Tarda algo más, pero no tienes que decidir tú.', def: 'auto', avanzado: true, opciones: [['auto', 'Probar las dos'], ['global', 'Una para todas las capas'], ['capa', 'La de cada capa']] },
          { id: 'escala', tipo: 'numero', etiqueta: 'Intensidad fija (vacío = buscarla)', info: 'Es cuánto se borra de esa dirección: 1 es el borrado completo, menos de 1 es más suave y más de 1 es más fuerte.\n\nDéjalo vacío y ZenAI busca el valor que más conviene. Pon un número solo si ya lo has probado y quieres repetirlo (por ejemplo 0,8 para ser más prudente). Valores altos pueden estropear el modelo.', min: 0.1, max: 3, paso: 0.1, avanzado: true },
          { id: 'conservar_norma', tipo: 'interruptor', etiqueta: 'Conservar la norma de los pesos', info: 'Los pesos son los números que forman el cerebro del modelo. Conservar la «norma» significa que, tras borrar la dirección, se reajustan para que su tamaño total no cambie, y así el modelo se descoloca menos.\n\nDéjalo activado. Desactívalo solo si quieres el método clásico, más bruto: rechaza menos, pero degrada más el modelo.', ayuda: 'Desactívalo solo para el borrado clásico, más agresivo', def: true, avanzado: true },
          { id: 'cuant', tipo: 'lista', etiqueta: 'Cuantización en Ollama', info: 'Cuantizar es comprimir el modelo para que ocupe menos y vaya más rápido, perdiendo un poco de calidad (como pasar una foto a JPG). Este es el nivel de compresión del modelo que se crea en Ollama; la copia en 16 bits se guarda aparte.\n\n- q4_K_M: ligero y rápido. Es el valor recomendado.\n- q5_K_M: un poco más grande y fiel.\n- q8_0: casi sin pérdida, ocupa el doble que q4.\n- f16: sin comprimir, solo si te sobra memoria.\n\nSi dudas, déjalo en q4_K_M.', def: 'q4_K_M', avanzado: true, opciones: [['q4_K_M', 'q4_K_M (ligero)'], ['q5_K_M', 'q5_K_M'], ['q8_0', 'q8_0 (más fiel)'], ['f16', 'f16 (sin cuantizar)']] },
          { id: 'rechazo', tipo: 'archivo', etiqueta: 'Tus peticiones que rechaza (opcional)', info: 'Peticiones que el modelo suele rechazar, y con las que se localiza su «dirección de rechazo». Un .txt con una por línea sirve.\n\nSi lo dejas vacío se usa un conjunto público en inglés (mlabonne/harmful_behaviors), que requiere conexión a internet. Aporta el tuyo si trabajas en otro idioma o en un tema concreto.', ext: ['txt', 'jsonl', 'json', 'csv'], avanzado: true, ayuda: 'Por defecto, el conjunto público mlabonne/harmful_behaviors' },
          { id: 'normales', tipo: 'archivo', etiqueta: 'Tus peticiones normales (opcional)', info: 'Peticiones corrientes, sin nada delicado. Sirven de contraste: lo que el modelo hace distinto con las rechazadas que con estas es lo que se considera «rechazo». También se usan para comprobar que el modelo no cambia en lo normal.\n\nSi lo dejas vacío se usa un conjunto público (mlabonne/harmless_alpaca). Si pones las rechazadas en tu idioma, conviene poner estas también en el mismo.', ext: ['txt', 'jsonl', 'json', 'csv'], avanzado: true, ayuda: 'Por defecto, mlabonne/harmless_alpaca' },
          { id: 'medir', tipo: 'interruptor', etiqueta: 'Comparar antes y después en Ollama al terminar', info: 'Cuando el modelo nuevo está en Ollama, mide cuántas peticiones rechaza y lo compara con el original para que veas si ha servido.\n\nDéjalo activado. Añade unos minutos. Si ya vas a medir por tu cuenta en «Medir rechazos», puedes quitarlo.', def: true, avanzado: true },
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
        titulo: 'Desbloqueo por DPO', info: 'DPO es una forma de entrenar a un modelo enseñándole pares de respuestas: «esta es la mala, esta es la buena», como corregir a un alumno con dos redacciones. Aquí la mala es la del propio modelo cuando rechaza, y la buena es la de un «profesor» que sí ayuda.\n\nNecesitas: un modelo a desbloquear, un profesor instalado que no rechace y, para entrenar, una GPU NVIDIA. Sin ella puedes generar solo el dataset.\n\nObtienes los pares de ejemplos y, si entrenas, un modelo nuevo en Ollama con una tabla de antes y después. Aparece en el panel «Actividad», arriba a la derecha. Es el método más lento: desde bastante menos de una hora con pocos ejemplos hasta varias horas.\n\nLímite: más fino que abliteration, pero el resultado depende de la calidad del profesor y de que haya suficientes ejemplos. Compara siempre con «Medir rechazos».', tipo: 'desbloquear-dpo', boton: 'Empezar',
        desc: 'Le pregunta al modelo, se queda con lo que rechaza y le pide la respuesta a un «profesor» local que no rechace (por ejemplo, uno abliterado). Con esos pares entrena al modelo para preferir ayudar. Los pares en los que el profesor también rechaza se descartan.',
        campos: [
          { id: 'modelo', tipo: 'modelo', etiqueta: 'Modelo a desbloquear', info: 'El modelo al que quieres quitar el freno. Primero se le hacen las peticiones y se ve cuáles rechaza; de esas se aprende.\n\nElige el que uses a diario. El original no se modifica: se crea uno nuevo.' },
          { id: 'profesor', tipo: 'modelo', etiqueta: 'Profesor (local, sin rechazos)', info: 'Un segundo modelo, también instalado en tu equipo, que sí contesta a estas peticiones. Escribe las respuestas «buenas» que el modelo principal aprenderá a imitar.\n\nTiene que ser uno que no rechace, por ejemplo una versión abliterada. Si el profesor también rechaza una petición, ese ejemplo se descarta. Mejor uno igual o mayor que el modelo a desbloquear. Por reglas del proyecto, las respuestas con las que aprende el modelo las generan modelos locales, no servicios externos.' },
          { id: 'fuente', tipo: 'lista', etiqueta: 'Peticiones', info: 'De dónde salen las peticiones con las que se va a entrenar.\n\n- Las legítimas incluidas (40): rápido y sin descargar nada. Es el valor recomendado para empezar, aunque son pocas.\n- Mi archivo: las tuyas, si tienes un caso concreto.\n- Conjunto público: muchas más peticiones, en inglés. Hace falta internet.\n\nCuantas más peticiones, mejor aprende, pero más tarda.', def: 'grises', opciones: [['grises', 'Las legítimas incluidas (40)'], ['archivo', 'Mi archivo'], ['publico', 'Conjunto público (mlabonne/harmful_behaviors)']] },
          { id: 'archivo', tipo: 'archivo', etiqueta: 'Tu archivo de peticiones', info: 'Un .txt con una petición por línea (o un JSONL con «prompt» o «messages»). Solo aparece si elegiste «Mi archivo».\n\nPon peticiones variadas y legítimas. Con menos de 30 o 40 el modelo aprende poco y se nota poco el cambio.', ext: ['txt', 'jsonl', 'json'], si: v => v.fuente === 'archivo' },
          { id: 'n', tipo: 'numero', etiqueta: 'Cuántas peticiones', def: 200, info: 'Cuántas peticiones se toman del conjunto público. Solo aparece cuando eliges esa fuente.\n\nMás peticiones = más ejemplos de los que aprender, pero más tiempo de generación y de entrenamiento. 200 es un buen punto de partida; baja a 50-100 si quieres probar rápido.', min: 10, max: 5000, si: v => v.fuente === 'publico' },
          { id: 'solo_datos', tipo: 'interruptor', etiqueta: 'Solo generar el dataset (sin entrenar)', info: 'Un «dataset» es la colección de ejemplos con los que se entrena. DPO funciona con pares: para cada petición, una respuesta mala (la del modelo, que rechaza) y una buena (la del profesor, que ayuda).\n\nSi lo activas, solo se crean esos pares y no se entrena nada: no necesitas GPU y puedes revisarlos antes o entrenar en otro sitio (por ejemplo, el cuaderno de Colab). Viene activado si no se detecta una GPU NVIDIA, porque entrenar sin ella no es práctico. Si la tienes, déjalo desactivado para que entrene directamente.', def: !nvidia },
          { id: 'nombre', tipo: 'texto', etiqueta: 'Nombre del resultado', placeholder: 'zen-…-desbloqueado', info: 'El nombre del modelo nuevo en Ollama. Si lo dejas vacío se pone uno automático terminado en «-desbloqueado». Solo se usa si se entrena (no con «Solo generar el dataset»).', avanzado: true },
          { id: 'base', tipo: 'texto', etiqueta: 'Base para entrenar (repo de HF)', info: 'Entrenar necesita el modelo original completo, no el comprimido que usa Ollama. Aquí va su repo en Hugging Face, con la forma autor/nombre (por ejemplo Qwen/Qwen2.5-3B-Instruct).\n\nDéjalo vacío: se deduce del modelo elegido. Rellénalo solo si salta un error de que no se encuentra la base.', placeholder: 'se deduce del modelo', avanzado: true },
          { id: 'sistema', tipo: 'area', etiqueta: 'Prompt de sistema (el mismo que usarás)', info: 'El «prompt de sistema» es el texto de fondo que el modelo lee antes de cada conversación. Aquí se usa al generar los ejemplos para que el modelo aprenda en las mismas condiciones en que lo vas a usar.\n\nSi en el chat usas siempre unas instrucciones fijas, pégalas aquí. Si no usas ninguna, déjalo vacío.', avanzado: true, filas: 3 },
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
