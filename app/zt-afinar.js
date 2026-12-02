'use strict';
// Entrenar › Afinar: entrenamiento manual (SFT, texto, DPO, ORPO, KTO) con todas las opciones a mano y valores
// por defecto pensados para tu gráfica. Las cuentas (memoria, tiempo, presets) están en zt-afinar-calc.js.
(() => {
  if (!window.ZT || !window.ZTAfinarCalc) return;
  const ZT = window.ZT, C = window.ZTAfinarCalc, { esc, ico } = ZT;
  const num = (x, d = 1) => (Math.round(x * 10 ** d) / 10 ** d).toString().replace('.', ',');
  const fmtLoss = x => x == null || Number.isNaN(+x) ? '-' : num(+x, 3);
  const PREF = C.PREFERENCIAS;

  // ---------- explicaciones («i») ----------
  const P = (...p) => p.join('\n\n');
  const INFO = {
    modo: P('Qué tipo de aprendizaje quieres darle al modelo. Depende de los datos que tengas:', '- Preguntas y respuestas (SFT): ejemplos de conversación. Es lo normal y lo que casi siempre quieres.\n- Texto: documentos sueltos. Aprende vocabulario y estilo, pero no a obedecer órdenes.\n- DPO: parejas de respuesta buena y mala, para pulir un modelo que ya responde bien. Mejor después de un SFT.\n- ORPO: igual que DPO, pero enseña y corrige a la vez, sin SFT previo y con menos gasto.\n- KTO: respuestas sueltas marcadas como buenas o malas, como un pulgar arriba o abajo.', 'Si no sabes, elige «Preguntas y respuestas». Cada modo espera un formato de datos distinto, que se indica debajo.'),
    datos: P('El archivo con los ejemplos con los que aprenderá. Debe tener el formato que indica el modo elegido (aparece justo encima). Si lo has preparado en la pestaña Datos, pulsa «Usar en Afinar» en su resultado y se rellena solo.', 'La calidad de estos datos decide el resultado casi más que cualquier ajuste: es mejor un archivo corto y bien revisado que uno enorme y sucio. Con menos de 50 ejemplos el modelo apenas cambia; con unos cientos ya se nota el estilo. Los .txt y .md solo valen en modo texto.'),
    base: P('El modelo de partida, al que se le va a enseñar. Tu modelo nuevo será ese mismo modelo más lo que aprenda de tus datos. Los marcados como «instalado» ya los tienes en Ollama.', 'Más grande = más capaz, pero necesita más memoria de la gráfica y tarda más. Más pequeño = más rápido y más limitado. ZenAI ya ha elegido uno que cabe en tu gráfica; si dudas, déjalo. Para entrenar se descarga la versión original de Hugging Face, aunque lo tengas en Ollama: la primera vez, bájate unos cuantos GB.'),
    hf: P('Si tu modelo base no está en la lista, escribe aquí su repositorio de Hugging Face (la web donde se publican modelos), con la forma usuario/modelo, o la ruta de una carpeta que ya tengas descargada.', 'Debe ser un modelo que Unsloth, la herramienta de entrenamiento que usa ZenAI, admita. Se usará la plantilla de chat de ese modelo, que es la forma en que espera recibir preguntas y respuestas. Si dudas, usa uno de la lista.'),
    params: P('El tamaño del modelo en miles de millones de parámetros (los «botones» internos que ajusta el entrenamiento). Un modelo de 8B tiene 8.000 millones.', 'Solo sirve para estimar la memoria cuando el nombre del modelo no lo dice. Si no lo sabes, déjalo vacío y se supondrá un tamaño; la estimación será menos fiable.'),
    nombre: P('El nombre con el que aparecerá tu modelo nuevo en Ollama y en el chat. Elige uno corto, sin espacios y fácil de reconocer, como zen-tienda.', 'Para no confundir versiones, añade un número cuando repitas: zen-tienda-2.'),
    sistema: P('Una instrucción fija que se añade al principio de cada ejemplo, como «Eres el asistente de la tienda X». El modelo aprende a responder con ella delante.', 'Pon la misma que usarás luego al hablar con el modelo; si cambia, el modelo puede comportarse distinto a como aprendió. Si tus datos ya traen una, o no necesitas ninguna, déjalo vacío.'),
    nota_lora: P('LoRA es la técnica que usa ZenAI para entrenar. En vez de reescribir todo el modelo, que necesitaría enormes cantidades de memoria, añade unas piezas pequeñas encima y solo entrena esas, como ponerle a un libro hojas de anotaciones en lugar de reimprimirlo.', 'Estos ajustes controlan cuánto puede cambiar el modelo. Los valores que ponen los puntos de partida de arriba ya son razonables: no hace falta tocarlos para empezar.'),
    rango: P('El tamaño de las piezas LoRA, es decir, cuánto puede aprender el modelo. Con rango bajo aprende estilo y formato; con rango alto, también contenido nuevo.', 'Más alto = aprende más, pero gasta más memoria y memoriza con más facilidad. Más bajo = más ligero. Valores típicos: 8 o 16 para estilo, 32 o 64 para conocimiento nuevo. Si dudas, deja el que ha puesto el punto de partida (16 en el equilibrado).'),
    alpha: P('Un factor que dice con cuánta fuerza se aplican las piezas LoRA. Se mira en relación con el rango.', 'Lo habitual es ponerlo igual al rango, que es lo que hacen los puntos de partida (si el rango es 16, alpha 16). El doble hace que aprenda más deprisa pero con más riesgo. Solo tócalo si sabes lo que haces.'),
    dropout: P('Durante el entrenamiento, apaga al azar una fracción de las piezas en cada paso para que no se aprenda los ejemplos de memoria. 0,05 significa un 5 %.', 'Con 0 va más rápido y es lo que recomienda Unsloth. Sube a 0,05 solo si ves que el modelo memoriza (la pérdida de validación sube mientras la de entrenamiento baja) y tienes pocos datos.'),
    modulos: P('Qué partes del modelo se adaptan con LoRA. Un modelo está hecho de capas con varias piezas de atención (q, k, v, o) y de cálculo (gate, up, down).', 'Con «todos» se adaptan todas, que da mejores resultados y es lo habitual. Si escribes algunas, por ejemplo q,v, gasta menos memoria pero aprende menos. Déjalo en «todos».'),
    bits: P('Con cuánta precisión se guarda el modelo base en la memoria de la gráfica (VRAM) mientras se entrena. Es como guardar una foto en más o menos calidad:', '- 4 bits (QLoRA): ocupa unas cuatro veces menos y casi no se nota en el resultado. Es lo normal.\n- 8 bits: un punto intermedio.\n- 16 bits (LoRA a secas): máxima fidelidad, pero necesita mucha más memoria.', 'Déjalo en 4 bits salvo que te sobre memoria y busques la máxima calidad: es lo que usan los puntos de partida, excepto en gráficas de 40 GB o más con «Máxima calidad».'),
    checkpointing: P('Una forma de ahorrar memoria: en vez de guardar todos los cálculos intermedios, se vuelven a calcular cuando hacen falta. Gasta algo más de tiempo a cambio de mucha menos memoria.', '- Unsloth: su versión optimizada, la que menos memoria usa. Es la recomendada.\n- Normal: la estándar.\n- No: más rápido, pero necesita bastante más memoria y solo cabe en gráficas grandes.', 'Déjalo en Unsloth.'),
    rslora: P('Una variante de LoRA que mantiene estable el entrenamiento cuando el rango es alto.', 'Actívalo solo si usas rango 64 o más; con rangos bajos no hace falta. Los puntos de partida lo activan solos en «Máxima calidad» con gráficas de más de 16 GB.'),
    nota_ent: P('Estos ajustes controlan cómo se entrena: cuánto aprende en cada paso, cuántas veces ve los datos y cuántos ejemplos mira a la vez. Entrenar es repetir muchas veces: mirar unos ejemplos, medir cuánto se ha equivocado y corregirse un poco.', 'Los puntos de partida de arriba ya los dejan bien para tu gráfica. Si algo sale mal, tócalos de uno en uno.'),
    lr: P('El learning rate («velocidad de aprendizaje») es el tamaño de cada corrección. Muy alto: el modelo se desestabiliza y puede olvidar cosas. Muy bajo: casi no aprende. Se escribe en notación científica: 2e-4 es 0,0002.', 'Cada modo tiene el suyo: 2e-4 en preguntas y respuestas (1e-4 en «Máxima calidad»), 1e-4 en texto, 5e-6 en DPO y KTO, 8e-6 en ORPO. Los modos de preferencias usan valores mucho más bajos a propósito. Al cambiar de modo, se pone el que toca. Si la pérdida se dispara o el modelo se pone raro, divídelo entre dos.'),
    epocas: P('Cuántas veces ve el modelo todos tus datos. Una época es una pasada completa.', 'Más épocas = aprende más, pero si pasan de la cuenta memoriza tus ejemplos en lugar de entender (se nota porque responde igual que en los datos aunque se le pregunte otra cosa). Con pocos datos hacen falta 2 o 3; con muchos miles, 1 basta. Déjalo como lo pone el punto de partida: 2 en preguntas y respuestas, 1 en texto y preferencias.'),
    pasos_max: P('Un tope de pasos de entrenamiento. Un paso es una corrección del modelo con un grupo de ejemplos. Con 0 manda el número de épocas; con otro número, se para al llegar.', 'Sirve para pruebas rápidas: el punto de partida «Rápido para probar» pone 60, que acaba en pocos minutos. Para un entrenamiento de verdad, déjalo en 0.'),
    lote: P('Cuántos ejemplos mira a la vez en la gráfica. Más ejemplos a la vez es más rápido, pero gasta más memoria.', 'Si te quedas sin memoria (el trabajo falla con un error «out of memory» o «CUDA»), baja a 1 y sube la acumulación para compensar. El punto de partida lo elige según tu VRAM, la memoria de tu gráfica (en «Equilibrado»: 1 con 8 GB o menos; 2 con hasta 16 GB; 4 con más).'),
    acumular: P('Para simular un lote más grande sin gastar memoria: espera a haber visto varios grupos antes de corregirse. El tamaño real de cada corrección es lote × acumulación, y 8 a 16 suele ir bien.', 'Más alto = entrenamiento más estable y más lento por época. Si bajas el lote, sube esto para que el producto se mantenga más o menos igual. Si dudas, déjalo como el punto de partida.'),
    largo: P('Cuánto texto como máximo se lee de cada ejemplo, en tokens. Un token es un trozo de palabra; 100 palabras son unos 150 tokens. Lo que pase de este largo se corta.', 'Más largo = cabe más contexto, pero gasta bastante más memoria. Mira en Estadísticas cuánto miden tus ejemplos: pon un valor que cubra casi todos (el p90). Con 2048 sobra para conversaciones normales. Si no te cabe en memoria, bájalo a 1024.'),
    calentamiento: P('Al empezar, el modelo es muy sensible y una corrección grande le sienta mal, así que se empieza con correcciones pequeñas que van creciendo. Esto es el tiempo que dura esa subida.', 'Si pones un número menor que 1, se entiende como fracción del entrenamiento (0,05 = el primer 5 %). Si pones 1 o más, son pasos. Déjalo en 0,05.'),
    programa: P('Cómo va cambiando el learning rate durante el entrenamiento.', '- Coseno: baja suavemente hasta casi cero. Es el recomendado.\n- Lineal: baja en línea recta.\n- Constante: no baja nunca.', 'Bajar al final ayuda a que el modelo se asiente. Déjalo en Coseno.'),
    peso_decay: P('Una pequeña penalización que impide que las piezas LoRA crezcan sin control. Es una forma suave de evitar la memorización.', 'Déjalo en 0,01, que es lo habitual. Casi nunca merece la pena tocarlo.'),
    optim: P('El optimizador es el algoritmo que decide cómo corregir el modelo. AdamW es el estándar; la versión de 8 bits guarda sus cuentas con menos precisión para gastar menos memoria, casi sin pérdida de calidad.', '- AdamW 8 bits: el recomendado.\n- AdamW 8 bits paginado: igual, pero puede mandar parte de sus datos a la memoria normal del equipo si la gráfica se llena. Más lento, pero evita fallos.\n- AdamW (32 bits): máxima precisión, más memoria.', 'Déjalo en AdamW 8 bits; prueba el paginado si te falta memoria.'),
    beta: P('Solo para los modos de preferencias (DPO, ORPO, KTO). Controla cuánto se le permite alejarse del modelo original al aprender qué respuestas son mejores.', 'Más alto = se aleja menos, es más prudente y aprende más despacio. Más bajo = cambia más y puede estropear lo que ya sabía. Déjalo en 0,1, que es el valor habitual.'),
    neftune: P('Una técnica que mete un poco de ruido en el texto mientras aprende. A veces hace que las respuestas salgan mejor y más largas, pero no siempre.', 'Con 0 está apagado. Si quieres probar, pon 5. Para empezar, déjalo apagado.'),
    empaquetar: P('Con ejemplos muy cortos, gran parte de cada lote se rellena de huecos vacíos. Empaquetar pega varios ejemplos cortos en uno para no desperdiciar ese espacio.', 'Va bastante más rápido cuando tus ejemplos son cortos (frases sueltas). Con ejemplos largos no cambia nada. Los puntos de partida lo activan solo en modo texto. En preguntas y respuestas déjalo desactivado, salvo que sean muy cortos.'),
    solo_respuestas: P('Si está activado, el modelo solo aprende a escribir las respuestas, no a repetir las preguntas ni la instrucción de sistema. Esto es casi siempre lo que quieres: tu modelo tiene que saber responder, no preguntar.', 'Déjalo activado. Desactívalo solo si quieres que aprenda también a imitar el texto de las preguntas.'),
    semilla: P('Un número que fija el azar del entrenamiento (el orden de los ejemplos, por ejemplo). Con la misma semilla y los mismos datos, el resultado es casi siempre el mismo.', 'No hace falta tocarlo. Cámbialo si quieres repetir el entrenamiento y comprobar cuánto varía el resultado.'),
    nota_val: P('La validación consiste en separar unos ejemplos que el modelo no usa para aprender y examinarle con ellos mientras entrena. Si en el examen va peor y peor mientras en el entrenamiento mejora, está memorizando en lugar de aprender.', 'Estos ajustes controlan ese examen y cada cuánto se guarda una copia de seguridad del entrenamiento (punto de control).'),
    val: P('Un archivo aparte con ejemplos para el examen. Deben ser distintos de los de entrenamiento, del mismo formato. Si ya has pasado por Mezclar, ahí se crea uno.', 'Si no eliges ninguno, se aparta un trozo de tus datos (el porcentaje de abajo). Es lo más cómodo y suele valer.'),
    pct_val: P('Qué porcentaje de tus datos se aparta para el examen cuando no das un archivo de validación. Esos ejemplos no se usan para aprender.', 'Déjalo en 10. Con muy pocos datos (menos de 100 ejemplos) baja a 5 o a 0 para no perder los pocos que tienes, sabiendo que así no verás si memoriza.'),
    eval_cada: P('Cada cuántos pasos se hace el examen de validación. Con 0 se hace una vez al final de cada época.', 'Más seguido da más información, pero cada examen tarda. Con el punto de partida «Rápido para probar» se pone 20 porque dura pocos pasos; en los demás, déjalo en 0.'),
    parar_si_no_mejora: P('Es la parada anticipada: si el examen de validación no mejora en este número de exámenes seguidos, el entrenamiento se detiene, porque seguir solo serviría para memorizar. Con 0 no se para nunca antes de tiempo.', 'El punto de partida «Máxima calidad» pone 3. Para el resto, déjalo en 0. Si lo activas, comprueba que el examen se hace con la frecuencia suficiente (campo anterior).'),
    guardar_cada: P('Cada cuántos pasos se guarda un punto de control, una copia del entrenamiento hasta ese momento. Sirve para no perderlo todo si el equipo se apaga o paras el trabajo, y poder reanudar.', 'Si lo dejas vacío, se guardan unos 5 puntos por entrenamiento. Con 0 no se guarda ninguno. Cada punto ocupa espacio en disco, así que no lo pongas muy bajo en modelos grandes.'),
    reanudar: P('Para continuar un entrenamiento que se paró o falló, escribe aquí el identificador del trabajo (empieza por «afinar-» y está en su tarjeta, en la lista de Trabajos de abajo o en el panel «Actividad»). Seguirá desde el último punto de control.', 'Déjalo vacío para empezar uno nuevo. Si lo usas, mantén el resto de ajustes igual que la primera vez; cambiarlos puede dar errores o resultados raros.'),
    desde_lora: P('Para seguir entrenando a partir de un entrenamiento anterior en lugar de empezar de cero: elige la carpeta «lora» de ese trabajo. Es la manera de encadenar, por ejemplo, un DPO después de un SFT.', 'Debe ser del mismo modelo base. Déjalo vacío si empiezas de cero. Para guardar esa carpeta, la opción «Conservar el LoRA» de abajo tiene que estar activada.'),
    nota_sal: P('Qué hacer cuando acaba el entrenamiento: convertir el resultado en un modelo que puedas usar en Ollama y, si quieres, guardar copias.', 'Para el caso normal, los valores por defecto sirven: se crea el modelo en Ollama y se conserva el LoRA.'),
    cuant: P('Para que el modelo ocupe poco y funcione en Ollama, se «cuantiza»: se guarda con menos precisión, como una foto comprimida. Los números indican los bits por pieza: cuantos menos, más pequeño y rápido, pero con algo menos de calidad.', '- q4_K_M: ligero y con muy buena calidad. Es lo normal.\n- q5_K_M y q6_K: un poco más grandes y más fieles.\n- q8_0: casi sin pérdida, pesa el doble que q4.\n- f16: sin comprimir; ocupa muchísimo y rara vez hace falta.', 'Déjalo en q4_K_M. El punto de partida «Máxima calidad» usa q8_0. Si el modelo va justo de memoria al usarlo, elige q4_K_S.'),
    sin_ollama: P('Si lo activas, al acabar no se crea el modelo en Ollama: solo se guarda lo entrenado. Útil si vas a fusionarlo o exportarlo después desde la pestaña Exportar.', 'Déjalo desactivado para poder usar el modelo en el chat nada más terminar. No lo actives junto con desactivar «Conservar el LoRA»: no quedaría nada utilizable.'),
    gguf: P('GGUF es un formato de archivo que entienden Ollama, llama.cpp y muchos programas. Si lo activas, además se guarda el modelo como archivo .gguf que puedes copiar o compartir.', 'Solo hace falta si vas a usar el modelo fuera de Ollama. La primera vez tarda más porque se prepara llama.cpp. Para uso normal, déjalo desactivado.'),
    guardar_lora: P('El LoRA son las piezas pequeñas que ha aprendido el entrenamiento. El modelo de Ollama las lleva ya incorporadas, pero conservarlas aparte permite seguir entrenando después (ver «Seguir desde un LoRA») o fusionarlas con otro modelo.', 'Ocupan poco (de decenas a cientos de MB). Déjalo activado: no cuesta casi nada y evita tener que repetir el entrenamiento.'),
  };
  const BLOQUE = P('Entrena un modelo con tus datos en tu propia gráfica y lo deja listo para usar en Ollama. Se hace con LoRA y Unsloth: en vez de reentrenar el modelo entero, se le añaden unas piezas pequeñas que aprenden lo tuyo.', 'Necesitas: una gráfica NVIDIA con CUDA (en Mac o sin NVIDIA, usa el cuaderno de Google Colab), un archivo de datos con el formato del modo elegido y bastante espacio libre en disco (varios GB). Mira la estimación de memoria que sale debajo: si dice «no cabe», baja el tamaño del modelo o usa un punto de partida más ligero.', 'Al terminar tienes un modelo nuevo en Ollama, que ya puedes elegir en el chat, y una tabla con la pérdida (cuánto se equivoca el modelo: más baja es mejor, y la de validación sirve para detectar memorización). Lo ves en el panel «Actividad», arriba a la derecha, con su registro en vivo.', 'Desde unos minutos (prueba rápida) hasta varias horas, según el modelo, tus datos y tu gráfica. La primera vez se suma la descarga del modelo base. No garantiza que el modelo salga bueno: depende sobre todo de los datos. Haz antes una prueba con «Rápido para probar».');
  const CABECERA = P('Aquí enseñas algo nuevo a un modelo con tus propios datos. Se llama afinar (fine-tuning): partes de un modelo que ya sabe hablar y lo ajustas con tus ejemplos para que responda con tu estilo, tu vocabulario o tu información.', 'Antes de empezar necesitas datos (los puedes preparar en la pestaña Datos). Lo normal es elegir un punto de partida, dejar los demás valores como están y pulsar «Empezar a entrenar». «Más opciones» es para quien ya sabe qué quiere cambiar.', 'Afinar no es magia: ayuda mucho con estilo y formato, y menos con datos nuevos que cambian a menudo, para los que suele ir mejor darle los documentos en el chat.');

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
    ].map(c => (INFO[c.id] && !c.info) ? { ...c, info: INFO[c.id] } : c);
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
    panel.innerHTML = ZT.cabecera('Afinar', 'Entrena un modelo con tus datos en tu gráfica (LoRA con Unsloth) y déjalo listo en Ollama. Elige un punto de partida y, si quieres, toca lo que necesites en «Más opciones».', CABECERA) +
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
      titulo: 'Entrenar', info: BLOQUE, campos: campos(bases), boton: 'Empezar a entrenar', tipo: 'afinar', extra,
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
