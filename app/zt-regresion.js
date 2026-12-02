'use strict';
// Entrenar › Regresión: modelos lineales (MCO, Ridge, Lasso, Elastic Net) para investigar señales de inversión, backtest
// walk-forward frente a comprar y mantener, cartera SIMULADA y uso desde Claude Code por MCP. No es asesoramiento financiero.
// Los trabajos los define cli/zenai.js (bloque trabajos:regresion).
(() => {
  if (!window.ZT) return;
  const { esc, ico } = ZT;
  const num = (x, d = 3) => (x == null || !Number.isFinite(+x) ? '—' : (+x).toFixed(d).replace('.', ','));
  const pct = (x, d = 1) => (x == null || !Number.isFinite(+x) ? '—' : ((+x) * 100).toFixed(d).replace('.', ',') + ' %');
  const lista = s => String(s || '').split(/[\s,;]+/).map(x => x.trim()).filter(Boolean);
  const formas = {};   // formularios de los bloques, para rellenar uno desde el resultado de otro

  // ---------- explicaciones («i») ----------
  const AVISO = '\n\nRecuerda: esto no es asesoramiento financiero. Sirve para investigar y simular, no para decidir con dinero real.';
  const IN = {
    cab: 'Esta pestaña sirve para comprobar, con números y sin arriesgar dinero, si algo del pasado de un activo (una acción, un ETF, una criptomoneda…) ayuda a adivinar su rentabilidad futura.\n\nUn «modelo lineal» es una fórmula sencilla: coge unos cuantos datos (por ejemplo, cuánto ha subido el precio esta semana) y los multiplica por unos pesos para dar una predicción. No es un modelo de lenguaje como el del chat, no usa la GPU y funciona en cualquier equipo.\n\nEl orden normal es: 1) Datos, 2) Entrenar, 3) Backtest, 4) Señal de hoy y 5) Cartera simulada. Lo importante es el paso 3: la mayoría de las ideas parecen buenas en el pasado y luego no funcionan, y el backtest está pensado para enseñártelo sin adornos.\n\nNunca se conecta a un bróker ni mueve dinero.' + AVISO,
    datos: {
      bloque: 'Para qué sirve: baja los precios diarios del activo que quieras estudiar (y de otros que quieras usar como pistas, como el índice del mercado) y los guarda en tu equipo.\n\nQué necesitas antes: conexión a internet. No hace falta cuenta ni clave; los datos vienen de Stooq o Yahoo.\n\nQué obtienes: una tabla con cada serie, cuántas filas tiene y desde qué fecha. Los datos quedan en ~/.zenai/regresion/datos y la próxima vez solo se bajan los días nuevos. El trabajo aparece en el panel «Actividad», arriba a la derecha.\n\nCuánto tarda: unos segundos por símbolo.',
      simbolos: 'Lista de lo que quieres descargar, separado por comas. Usa el código de Yahoo Finance: AAPL (Apple), SAN.MC (Santander en la bolsa de Madrid), SPY (un fondo que copia el S&P 500, es decir, las 500 grandes empresas de EE. UU.), ^VIX (el «índice del miedo»: sube cuando los inversores están nerviosos), BTC-USD (bitcoin), EURUSD=X (euro frente a dólar).\n\nSi no sabes qué poner, déjalo en «AAPL, SPY, ^VIX». Tiene que estar aquí tanto el activo que vas a predecir como las series que luego quieras usar como pistas.',
      csv: 'Si tienes tus propios datos (por ejemplo, un indicador que has apuntado tú), puedes traerlos en un archivo CSV: una tabla de texto con una columna de fechas y el resto de columnas con números.\n\nSi una columna se llama cierre, close o precio, podrás predecir y simular con ese activo. Si no, esos datos solo sirven como pistas extra para otro activo.\n\nDéjalo vacío si te basta con la descarga automática.',
      nombre_csv: 'El nombre con el que se guardará tu CSV, en mayúsculas y sin espacios (por ejemplo MISDATOS). Es el «símbolo» que escribirás luego en Entrenar.\n\nSolo hace falta si importas un CSV; si no, déjalo vacío.',
      anios: 'Cuántos años de historia se bajan la primera vez. Más años dan más ejemplos para aprender, pero los datos muy antiguos pueden parecerse poco al mercado de hoy.\n\nDéjalo en 20. Bájalo a 10 si el activo es muy diferente de lo que era hace décadas. Solo afecta a la primera descarga; después solo se añaden los días nuevos.',
      completo: 'Si lo activas, se tira lo guardado y se baja todo de nuevo desde cero.\n\nTócalo solo si sospechas que los datos guardados están mal (por ejemplo, tras un reparto de acciones que no se reflejó). Lo normal es dejarlo desactivado: es más rápido y hace lo mismo.',
    },
    entrenar: {
      bloque: 'Para qué sirve: crea el modelo. Le enseña a relacionar unas pistas (cuánto ha subido el precio, qué volatilidad tiene, etc.) con lo que pasó después, y mide cuánto acierta.\n\nQué necesitas antes: haber descargado en «Datos» el activo y las series extra.\n\nQué obtienes: una tabla con dos columnas. «Entrenamiento» mide cuánto acierta con los datos con los que aprendió, y eso no vale como prueba (es como corregir un examen que ya has visto). «Fuera de muestra» usa el último tramo, que el modelo no ha visto, y esa es la que debes mirar. El modelo se guarda con su nombre y se rellena solo en Backtest y Señal. El trabajo aparece en «Actividad».\n\nCuánto tarda: segundos.\n\nUn aviso honesto: en bolsa casi todo es ruido. Es normal que el acierto fuera de muestra sea muy bajo, incluso cero.' + AVISO,
      simbolo: 'El activo cuyo futuro quieres intentar predecir, con su código de Yahoo (AAPL, SPY, BTC-USD…). Tiene que estar descargado en «Datos».\n\nSi no sabes qué poner, deja AAPL como ejemplo y cámbialo cuando entiendas el resto.',
      extra: 'Otras series que se usan como pistas, además del propio activo. Por ejemplo SPY (cómo va el mercado entero) y ^VIX (cuánto miedo hay). Se miran con el último dato que hubiera en cada fecha.\n\nMás pistas no siempre es mejor: con muchas, el modelo se puede aprender el pasado de memoria y fallar con lo nuevo. Déjalo en «SPY, ^VIX» o vacío; como mucho caben 6.',
      metodo: 'Cómo se calculan los pesos del modelo.\n\n- MCO (mínimos cuadrados): la fórmula clásica. Es la única que da p-valores, que dicen si cada pista parece de verdad útil o puede ser casualidad (menos de 0,05 se suele leer como «probablemente útil»). Con muchas pistas parecidas entre sí se vuelve inestable.\n- Ridge: igual, pero castiga los pesos grandes para que el modelo no se obsesione con detalles. Es la opción más segura para empezar.\n- Lasso: castiga tanto que algunas pistas se quedan con peso cero, es decir, las descarta. Útil para ver cuáles sobreviven.\n- Elastic Net: un punto intermedio entre Ridge y Lasso.\n\nEl castigo se llama lambda (mira el campo Lambda). Si no sabes cuál, deja Ridge.',
      objetivo: 'Qué le pides adivinar.\n\n- Rentabilidad (log): cuánto subirá o bajará el precio en el horizonte, como un porcentaje. Da una predicción numérica, más informativa.\n- Dirección: solo si sube o baja. Ignora el tamaño del movimiento, así que un día enorme pesa como uno minúsculo.\n\nSi no sabes, deja «Rentabilidad».',
      horizonte: 'A cuántos días vista predice el modelo (días de mercado, no naturales). 5 es más o menos una semana.\n\nHorizontes cortos (1 día) son puro ruido y los costes se comen cualquier ventaja. Los largos (60 o más) dan pocos ejemplos independientes y el modelo aprende menos. Déjalo en 5; prueba con 20 si quieres algo más tranquilo.',
      variables: 'Qué pistas se calculan a partir del precio. Cada grupo es una familia:\n\n- ret: cuánto ha subido en 1, 5 y 20 días.\n- mm: distancia del precio a su media de 20, 50 y 200 días («medias móviles»).\n- vol: volatilidad, es decir, cuánto se mueve de un día a otro.\n- rsi: un indicador de si ha subido o bajado «demasiado deprisa» en 14 días.\n- volumen: si hoy se ha negociado más o menos de lo habitual.\n- rango52: lo cerca que está del máximo y del mínimo del último año.\n- calendario: día de la semana y mes.\n- extra: las pistas de las series extra (SPY, ^VIX…).\n- propias: columnas de tu CSV.\n\nDéjalo como está. Si quieres comprobar la utilidad de un grupo, quítalo y compara los resultados fuera de muestra.',
      excluir: 'Nombres de variables concretas que quieres sacar del modelo (por ejemplo, dist_mm200, vol_60d). Se ven en la tabla de «Coeficientes» del resultado.\n\nÚsalo si una variable parece repetir a otra, o si el aviso VIF indica que dos pistas son casi la misma cosa. Vacío por defecto.',
      lambda: 'Lambda es la «fuerza del freno» de Ridge, Lasso y Elastic Net. Con lambda alto el modelo es prudente, con pesos pequeños y poco sensibles; con lambda cercano a 0 se parece al MCO y se puede aprender el ruido de memoria.\n\nSi lo dejas vacío, el programa elige el mejor valor probando con tramos del pasado en orden cronológico (validación temporal), que es lo correcto. Déjalo vacío. Solo ponlo a mano para repetir un resultado concreto. Con MCO no se usa.',
      alfa: 'Solo para Elastic Net: cuánto Lasso (que descarta pistas) y cuánto Ridge (que solo las encoge) se mezcla. Cerca de 0,95 se comporta casi como Lasso; cerca de 0,05, casi como Ridge.\n\nDéjalo en 0,5.',
      retraso: 'Cuántas sesiones pasan entre que el modelo ve los datos y se ejecuta la operación. Con 1, decides con el cierre de hoy y operas al cierre de mañana, que es lo que podrías hacer de verdad. Con 0 se supone que operas al mismo cierre que ya has visto, lo cual es demasiado optimista.\n\nDéjalo en 1. Ponerlo en 0 sirve sobre todo para ver cuánto se infla un resultado con esa trampa.',
      desde: 'Fecha (aaaa-mm-dd) a partir de la cual se usan los datos, por ejemplo 2010-01-01. Sirve para ignorar épocas que ya no se parecen a la actual.\n\nVacío usa todo lo descargado. Mejor no recortar mucho: con pocos años el modelo tiene pocos ejemplos.',
      prueba: 'Qué parte final de los datos se aparta para el examen del modelo. Con 20 %, el modelo aprende con el 80 % antiguo y se evalúa con el 20 % más reciente, que no ha visto.\n\nMás examen da una nota más fiable pero deja menos datos para aprender. Déjalo en 20 %.',
      umbral: 'La predicción tiene que superar este número para que la señal sea «largo» (comprar). Con 0, basta con que el modelo prediga una subida cualquiera.\n\nSubirlo hace que opere menos y solo cuando el modelo está más convencido, lo que ahorra costes. Los valores son pequeños (por ejemplo 0,002 es un 0,2 %). Déjalo en 0 si no sabes.',
      corto: 'Un «corto» es apostar a que un activo baja: vendes algo que tomas prestado y lo recompras más barato. Si el activo sube, pierdes, y en teoría la pérdida no tiene límite.\n\nSi lo activas, el modelo puede ponerse corto cuando predice bajada. Déjalo desactivado: es más difícil de llevar a la práctica y la cartera simulada solo hace largos.',
      nombre: 'El nombre con el que se guarda el modelo, para llamarlo luego en Backtest, Señal y Cartera. Solo letras, números y guiones.\n\nSi lo dejas vacío se crea uno automático como aapl-ridge-h5 (activo, método y horizonte). Si repites el nombre, se sustituye el modelo anterior.',
      actualizar: 'Si está activo, antes de entrenar se bajan los últimos datos del activo y de las series extra.\n\nDéjalo activo. Desactívalo solo si estás sin conexión o quieres repetir exactamente un entrenamiento anterior con los mismos datos.',
    },
    bt: {
      bloque: 'Para qué sirve: es la prueba de verdad. Simula qué habría pasado si hubieras seguido las señales del modelo en el pasado, día a día, usando solo lo que se sabía entonces, con costes, y lo compara con no hacer nada (comprar y mantener).\n\nQué necesitas antes: un modelo entrenado.\n\nQué obtienes: un veredicto en una frase, una gráfica con las dos curvas (empiezan en 1; si acaban en 2, el dinero se ha duplicado), una tabla de métricas y la prueba de permutación. Pulsa la «i» de «Cómo leer el resultado» tras terminarlo. Aparece en «Actividad».\n\nCuánto tarda: de segundos a un par de minutos; cada permutación repite todo el backtest.\n\nEs un buen modelo si supera a comprar y mantener después de costes y la prueba de permutación dice que no es suerte. Lo más probable es que no pase. Eso es un resultado válido, no un fallo.' + AVISO,
      modelo: 'El nombre del modelo ya entrenado cuyo ajuste quieres probar. Se rellena solo al terminar un entrenamiento.\n\nEl backtest usa la misma configuración (variables, método, horizonte), pero vuelve a entrenar el modelo muchas veces por dentro, siempre solo con el pasado.',
      ventana: 'Con qué datos del pasado se reentrena el modelo en cada fecha.\n\n- Expansiva: con todo el pasado disponible, que cada vez es más largo. Es lo habitual.\n- Deslizante: solo con los últimos años (el tamaño se fija abajo), olvidando lo antiguo. Útil si crees que el mercado cambia y lo viejo ya no sirve.\n\nDéjala en Expansiva.',
      cada: 'Cada cuántas sesiones se vuelve a entrenar el modelo durante la simulación. 21 es aproximadamente un mes.\n\nMenos días dan un modelo más al día, pero el backtest tarda mucho más. Más días es más rápido y algo menos realista. Déjalo en 21.',
      coste_pb: 'La comisión que cobra el bróker cada vez que compras o vendes. Se mide en «pb», puntos básicos: 1 pb es el 0,01 %, y 100 pb son el 1 %. Con 5 pb, mover 10.000 euros cuesta 5 euros.\n\nParece poco, pero un modelo que opera mucho paga ese coste una y otra vez, y es la causa más común de que una estrategia que gana «en teoría» pierda en la práctica. Déjalo en 5 para un bróker barato; sube a 10 o 20 si operas con algo poco líquido.',
      desliz_pb: 'El «deslizamiento» es la diferencia entre el precio que esperabas y el que consigues de verdad, porque el precio se mueve o el comprador y el vendedor piden cifras distintas. También se mide en pb (1 pb = 0,01 %).\n\nSe suma a la comisión en cada operación. Déjalo en 2 para activos muy negociados como AAPL o SPY; sube a 10 o más en activos poco líquidos o criptomonedas.',
      permutaciones: 'Es la «prueba de humildad». Se repite el backtest entero muchas veces, pero con la respuesta correcta barajada al azar, como mezclar las etiquetas de un examen. Esas versiones no pueden tener ningún talento real. Si tu modelo real no se distingue de ellas, su buen resultado era suerte.\n\nEl resultado es un p-valor: la probabilidad de que el azar iguale o supere tu resultado. Por debajo de 0,05 se considera creíble. Por encima, probablemente suerte.\n\n20 es rápido y orientativo; sube a 100 o más para una conclusión firme (tarda 5 veces más). 0 la salta, no recomendable.',
      tam_ventana: 'Solo para la ventana deslizante: cuántas sesiones de pasado se usan cada vez. 756 son unos 3 años de mercado (252 sesiones al año).\n\nPoco (por ejemplo 250) da un modelo ágil pero muy ruidoso; mucho se parece a la expansiva. Déjalo en 756.',
      min_entreno: 'Cuántas sesiones de datos necesita el modelo antes de empezar a decidir. 504 son unos 2 años.\n\nSi lo bajas, el backtest empieza antes pero las primeras decisiones se basan en poca información. Déjalo en 504.',
      semilla: 'Un número que fija el azar de la prueba de permutación para que, si repites el backtest, salga lo mismo. No cambia la calidad del modelo.\n\nDéjalo en 7. Cámbialo (por ejemplo a 8) para comprobar que la conclusión no depende de una tirada afortunada de la prueba.',
    },
    pred: {
      bloque: 'Para qué sirve: pide al modelo su opinión de hoy con los datos más recientes. Te dice si la señal es «largo» (comprar), «corto» (apostar a la bajada, si lo permitiste) o «fuera» (no hacer nada).\n\nQué necesitas antes: un modelo entrenado, y conviene haberlo pasado por Backtest. Una señal de un modelo que no supera a comprar y mantener no vale nada.\n\nQué obtienes: la señal, qué significa y el veredicto del backtest del modelo. No opera ni apunta nada: para eso está la cartera simulada. Aparece en «Actividad». Tarda segundos.' + AVISO,
      modelo: 'El nombre del modelo entrenado que quieres consultar. Se rellena solo al terminar un entrenamiento.',
      actualizar: 'Si está activo, se bajan primero los últimos precios para que la señal use los datos de hoy.\n\nDéjalo activo. Desactívalo solo si no tienes conexión.',
    },
    cartera: {
      bloque: 'Para qué sirve: es una cartera de mentira para practicar («paper trading»). Empieza con un saldo ficticio y apunta compras y ventas con su fecha, precio y motivo, para ver cómo te habría ido sin arriesgar dinero.\n\nQué necesitas antes: nada para crearla. Para aplicar la señal de un modelo, haber entrenado uno.\n\nQué obtienes: valor total, efectivo, posiciones y una comparación con comprar y mantener. Se guarda en ~/.zenai/regresion/cartera.json y nada sale de tu equipo. Aparece en «Actividad». Tarda segundos.\n\nLímites: solo hace largos y no usa precios en tiempo real, sino el último cierre. La simulación real tiene más fricciones (impuestos, disponibilidad), así que no te fíes de ella para decidir con dinero.' + AVISO,
      accion: 'Lo que quieres hacer con la cartera.\n\n- Ver: enseña el estado actual.\n- Valorar: calcula cuánto vale hoy y guarda ese valor en el diario.\n- Aplicar la señal de un modelo: consulta al modelo y compra o vende según diga.\n- Comprar o vender: operaciones simuladas a mano.\n- Crear o reiniciar: empieza de cero con un saldo nuevo.\n\nEmpieza por «Crear o reiniciar» si es la primera vez, y luego usa «Aplicar la señal».',
      modelo: 'El modelo cuya señal se va a aplicar. Con señal «largo» se compra, con «fuera» se vende lo que haya de ese activo. Si ya aplicaste la señal con los mismos datos, no repite la operación. Se rellena solo al entrenar.',
      peso: 'Qué parte del valor de la cartera se usa para comprar cuando la señal es «largo». Con 100 % entras con todo; con 50 %, con la mitad y el resto queda en efectivo, lo cual es más prudente.\n\nDéjalo en 100 % para comparar de forma limpia con comprar y mantener. Bájalo si quieres menos riesgo.',
      simbolo: 'El código del activo que quieres comprar o vender de forma simulada (por ejemplo AAPL). Tiene que estar descargado en «Datos» para tener su precio.',
      cantidad: 'Cuántas unidades (acciones, por ejemplo) compras o vendes. Se admiten decimales.\n\nAl vender, si lo dejas vacío se vende todo lo que tengas. Al comprar, usa este campo o el importe, no los dos.',
      importe: 'Alternativa a la cantidad: cuánto dinero quieres gastar, y la cartera calcula cuántas unidades salen al último precio. Útil si piensas en euros y no en acciones.',
      motivo: 'Una nota libre para el diario (por ejemplo «prueba a mano»). Se guarda con la operación y ayuda a recordar por qué la hiciste. Opcional.',
      saldo: 'El dinero ficticio con el que empieza la cartera. Da igual la cifra: todo se compara en porcentajes. 10.000 es un buen número redondo.\n\nSe guarda la cartera anterior como copia antes de empezar de nuevo.',
      coste_pb: 'La comisión simulada por operación, en puntos básicos (1 pb = 0,01 %; 5 pb = 0,05 %). Es el mismo concepto que en Backtest: cada compra o venta cuesta ese porcentaje del importe.\n\nDéjalo en 5. Pon 0 solo si quieres ver el caso ideal sin costes.',
      confirmar: 'Seguro para que no borres una cartera por error. Si ya tienes una con operaciones, hay que marcarlo para empezar de cero: la actual se guarda como copia y se crea una nueva con el saldo indicado.\n\nSin marcarlo, avisa con un error y no toca nada.',
    },
    claude: 'Claude Code es una herramienta de terminal de Anthropic que puede usar programas de tu equipo. Aquí se conecta con ZenAI mediante un protocolo llamado MCP, que le da botones para descargar datos, entrenar, hacer backtests y apuntar operaciones simuladas, sin que tengas que pulsar nada.\n\nSirve para automatizar una revisión diaria. Necesitas tener Claude Code instalado y una cuenta suya. Obtienes un resumen corto cada día.\n\nEs una opción avanzada: puedes ignorar este bloque sin perder nada. Y sigue sin ser asesoramiento financiero; la cartera es simulada.',
  };
  // cómo leer los resultados (se muestra con una «i» bajo cada resultado)
  const LEER = {
    entrenar: 'Las dos columnas comparan cómo le va al modelo con datos que ya conocía (Entrenamiento) y con datos que no ha visto (Fuera de muestra). Fíate solo de la segunda.\n\n- R²: del 0 al 1, cuánta parte de las subidas y bajadas explica el modelo. 0 es nada, 1 es todo. En bolsa, un 0,01 (1 %) ya sería llamativo. Si en entrenamiento es alto y fuera de muestra es cercano a 0 o negativo, el modelo ha memorizado el pasado.\n- R² ajustado: igual que R², pero resta puntos por usar muchas pistas, para no premiar al modelo por añadir variables.\n- R² frente a la media: compara con el modelo más tonto posible, que siempre predice la media. Si es negativo, el modelo lo hace peor que eso.\n- RMSE y MAE: error típico de las predicciones, en las mismas unidades que lo que se predice. Cuanto más bajos, mejor, pero solo tienen sentido comparados con otro modelo.\n- Acierto de dirección: porcentaje de veces que acertó si subía o bajaba. 50 % es lanzar una moneda. Un 52 % ya es mucho.\n- Durbin-Watson: cerca de 2 es normal; muy lejos de 2 indica que los errores de un día se parecen a los del siguiente, y los p-valores serán demasiado optimistas.\n- Filas: cuántos días se usaron.\n\nCoeficientes (desplegable): el peso de cada pista. «Coef. estandarizado» permite compararlas entre sí. «VIF» mide si una pista repite a otra: por encima de 10, mejor quitar una. Con MCO, «t» y «p» dicen si el peso es distinto de cero. «p» por debajo de 0,05 se lee como «probablemente útil». «p (Newey-West)» es lo mismo con una corrección que es más honesta en series de precios.',
    backtest: 'Muestra cómo habría ido la estrategia del modelo y la compara con comprar y mantener: comprar el activo el primer día y no tocarlo hasta el final, sin hacer nada más. Esa es la vara de medir; si no la superas, no merece la pena complicarse.\n\n- CAGR: la rentabilidad media por año, con el interés compuesto. Un 8 % significa que el dinero crece como si ganara un 8 % cada año.\n- Sharpe: rentabilidad obtenida por cada unidad de riesgo (los vaivenes). Más alto es mejor. Menos de 0,5 es flojo, 1 es bueno, y por encima de 2 en bolsa hay que sospechar.\n- Sortino: como Sharpe, pero solo cuenta como riesgo los vaivenes hacia abajo, que son los que duelen. Se lee igual.\n- Caída máxima (drawdown): el peor tramo desde un máximo hasta el mínimo posterior. Un -30 % significa que en algún momento habrías visto tu dinero bajar un 30 % desde su punto más alto. Es la cifra que más se siente en la vida real.\n- Volatilidad: cuánto se mueve de un día a otro, en porcentaje anual. Más volatilidad es más montaña rusa.\n- Rentabilidad total: ganancia acumulada de principio a fin.\n- Exposición: porcentaje del tiempo que estuvo con dinero dentro del activo. Una exposición baja explica menos caída, pero también menos ganancia.\n- Operaciones y aciertos: cuántas veces compró y vendió, y cuántas de ellas ganaron.\n\nPrueba de permutación: mismo backtest con la respuesta correcta barajada al azar. El p-valor es la probabilidad de que el azar iguale tu resultado. Menos de 0,05 hace creíble que el modelo tenga algo; más de 0,05 sugiere suerte.\n\nLa gráfica va en escala logarítmica (los mismos porcentajes ocupan la misma altura) y empieza en 1.\n\nLímites: aunque salga bien, el pasado no garantiza el futuro, y probar muchas configuraciones hasta que una funcione es otra forma de engañarse.' + AVISO,
    predecir: 'La señal es lo que dice el modelo hoy: «largo» (comprar), «corto» (apostar a la bajada) o «fuera» (no hacer nada). La predicción es un porcentaje esperado pequeño y con mucho margen de error.\n\nMira siempre la línea del backtest del modelo: si dice que no supera a comprar y mantener, la señal no tiene valor práctico.' + AVISO,
    cartera: 'Valor es lo que valdría hoy la cartera simulada, efectivo es el dinero sin invertir, y la rentabilidad compara con el saldo inicial. «Comprar y mantener» enseña cuánto habrías ganado simplemente comprando ese activo el primer día y esperando: es con lo que tienes que compararte.\n\nLa columna «Resultado» de las posiciones es la ganancia o pérdida respecto al precio medio de compra.' + AVISO,
  };
  const leer = (k, t) => ' ' + ZT.info(LEER[k], t || 'Cómo leer el resultado');

  const PROMPT = 'Usa las herramientas de ZenAI (MCP) para mi seguimiento diario de AAPL. Esto es solo simulación, no inviertas dinero real.\n' +
    '1. Actualiza los datos de AAPL, SPY y ^VIX con zenai_regresion_datos.\n' +
    '2. Si el modelo aapl-ridge-h5 no existe o tiene más de 30 días, reentrénalo con zenai_regresion_entrenar (simbolo AAPL, extra SPY y ^VIX, metodo ridge, horizonte 5) y repite el backtest con zenai_regresion_backtest.\n' +
    '3. Aplica su señal en la cartera simulada con zenai_regresion_cartera (accion senal, modelo aapl-ridge-h5) y valórala (accion valorar).\n' +
    '4. Termina con zenai_regresion_informe y avísame con un resumen corto: señal de hoy, operación apuntada (si la hay), valor de la cartera frente a comprar y mantener y el veredicto del backtest, tal cual, aunque sea malo.';

  // ---------- curva de capital en SVG (estrategia frente a comprar y mantener) ----------
  function curvaSVG(curva) {
    if (!curva || curva.length < 2) return '';
    const W = 640, H = 200, iz = 44, de = 8, ar = 10, ab = 22;
    const vs = curva.flatMap(c => [c[1], c[2]]).filter(Number.isFinite), lo = Math.min(...vs), hi = Math.max(...vs);
    const ly = v => Math.log(v), y0 = ly(lo), y1 = ly(hi) === y0 ? y0 + 1e-6 : ly(hi);
    const X = i => iz + (i / (curva.length - 1)) * (W - iz - de), Y = v => ar + (1 - (ly(v) - y0) / (y1 - y0)) * (H - ar - ab);
    const linea = k => curva.map((c, i) => X(i).toFixed(1) + ',' + Y(c[k]).toFixed(1)).join(' ');
    const marcas = [lo, Math.sqrt(lo * hi), hi].map(v => '<text x="' + (iz - 6) + '" y="' + (Y(v) + 4).toFixed(1) + '" text-anchor="end">' + num(v, 2) + '</text><line x1="' + iz + '" x2="' + (W - de) + '" y1="' + Y(v).toFixed(1) + '" y2="' + Y(v).toFixed(1) + '" class="zrg-rej"/>').join('');
    const uno = lo < 1 && hi > 1 ? '<line x1="' + iz + '" x2="' + (W - de) + '" y1="' + Y(1).toFixed(1) + '" y2="' + Y(1).toFixed(1) + '" class="zrg-uno"/>' : '';
    return '<figure class="zrg-curva"><svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Curva de capital: estrategia frente a comprar y mantener (escala logarítmica)">' + marcas + uno +
      '<polyline points="' + linea(2) + '" class="zrg-bh"/><polyline points="' + linea(1) + '" class="zrg-est"/>' +
      '<text x="' + iz + '" y="' + (H - 6) + '">' + esc(curva[0][0]) + '</text><text x="' + (W - de) + '" y="' + (H - 6) + '" text-anchor="end">' + esc(curva[curva.length - 1][0]) + '</text></svg>' +
      '<figcaption class="mut"><span class="zrg-ley zrg-ley-est"></span>Estrategia <span class="zrg-ley zrg-ley-bh"></span>Comprar y mantener · capital inicial 1, escala logarítmica</figcaption></figure>';
  }
  const avisosHTML = avs => (avs || []).map(a => '<p class="note">' + ico('alert') + '<span>' + esc(a) + '</span></p>').join('');

  // ---------- resultados ----------
  ZT.resultado('regresion-datos', (t, el) => {
    const s = (t.resultado || {}).series || [];
    el.innerHTML = ZT.tabla(['Serie', 'Fuente', 'Filas', 'Desde', 'Hasta', 'Estado'], s.map(x => [x.simbolo, x.fuente || '—', x.filas != null ? String(x.filas) : '—', x.desde || '—', x.hasta || '—', x.error ? x.error : x.aviso ? x.aviso : (x.nuevas != null ? x.nuevas + ' nuevas' : 'Importado')]));
  });
  function tablaCoef(cs) {
    const mco = cs.some(c => c.p != null);
    return ZT.tabla(mco ? ['Variable', 'Coeficiente', 'Error est.', 't', 'p', 'p (Newey-West)', 'VIF'] : ['Variable', 'Coeficiente', 'Coef. estandarizado', 'VIF'],
      cs.map(c => mco ? [c.variable, num(c.coef, 6), num(c.ee, 6), num(c.t, 2), num(c.p, 4), num(c.p_nw, 4), c.vif == null ? '' : num(c.vif, 1)] : [c.variable, num(c.coef, 6), c.coef_std == null ? '' : num(c.coef_std, 6), c.vif == null ? '' : num(c.vif, 1)]));
  }
  ZT.resultado('regresion-entrenar', (t, el) => {
    const r = t.resultado || {}, m = r.metricas || {}, e = m.entrenamiento || {}, f = m.fuera_de_muestra || {};
    el.innerHTML = '<p class="mut">Modelo <b>' + esc(r.nombre) + '</b> · ' + esc(r.metodo) + (r.lambda ? ' · lambda ' + num(r.lambda, 5) : '') + ' · datos ' + esc((r.datos || {}).desde) + ' a ' + esc((r.datos || {}).hasta) + '</p>' +
      ZT.tabla(['', 'Entrenamiento', 'Fuera de muestra'], [
        ['R²', num(e.r2, 4), num(f.r2, 4)], ['R² ajustado', num(e.r2_ajustado, 4), num(f.r2_ajustado, 4)], ['R² frente a la media', '', num(f.r2_frente_a_media, 4)],
        ['RMSE', num(e.rmse, 5), num(f.rmse, 5)], ['MAE', num(e.mae, 5), num(f.mae, 5)], ['Acierto de dirección', pct(e.acierto_direccion), pct(f.acierto_direccion)], ['Durbin-Watson', num(e.durbin_watson, 2), ''], ['Filas', String(e.n || ''), String(f.n || '')]]) +
      '<details class="ztmas"><summary>Coeficientes</summary>' + tablaCoef(r.coeficientes || []) + '</details>' + '<p class="mut">¿Qué significa cada número?' + leer('entrenar', 'Cómo leer las métricas') + '</p>' + avisosHTML(r.avisos);
    if (formas.bt && r.nombre) formas.bt.poner({ modelo: r.nombre });
    if (formas.pred && r.nombre) formas.pred.poner({ modelo: r.nombre });
  });
  ZT.resultado('regresion-backtest', (t, el) => {
    const r = t.resultado || {}, e = r.estrategia || {}, b = r.comprar_y_mantener || {}, p = r.permutacion;
    const filas = [['CAGR', pct(e.cagr), pct(b.cagr)], ['Sharpe', num(e.sharpe, 2), num(b.sharpe, 2)], ['Sortino', num(e.sortino, 2), num(b.sortino, 2)], ['Caída máxima', pct(e.drawdown_max), pct(b.drawdown_max)],
      ['Volatilidad', pct(e.volatilidad), pct(b.volatilidad)], ['Rentabilidad total', pct(e.rentabilidad_total), pct(b.rentabilidad_total)], ['Exposición', pct(e.exposicion, 0), '100 %'], ['Operaciones', String(e.operaciones ?? '—'), '1'], ['Aciertos por operación', pct(e.aciertos, 0), '']];
    el.innerHTML = '<p class="zrg-veredicto"><b>' + esc(r.veredicto) + '</b>' + leer('backtest') + '</p>' + avisosHTML(r.avisos) +
      '<p class="mut">' + esc(r.nombre) + ' · ' + esc(r.desde) + ' a ' + esc(r.hasta) + ' · ' + esc(r.reentrenos) + ' reentrenos · ' + esc(r.segundos) + ' s</p>' +
      curvaSVG(r.curva) + ZT.tabla(['', 'Estrategia', 'Comprar y mantener'], filas) +
      (p ? '<p class="mut">Prueba de permutación' + ZT.info('Se repite el backtest con la respuesta correcta barajada al azar, para ver qué resultados da el puro azar. «Sharpe real» es el del modelo. «Barajado medio» y «máximo» son lo que sacó el azar. El p-valor es la fracción de repeticiones al azar que igualaron o superaron al modelo: por debajo de 0,05 el resultado es creíble; por encima, probablemente suerte.\n\nCon pocas repeticiones (menos de 100) el p-valor es orientativo.', 'Prueba de permutación') + ': Sharpe real ' + num(p.sharpe_real, 2) + ' · con el objetivo barajado, media ' + num(p.sharpe_barajado_medio, 2) + ' y máximo ' + num(p.sharpe_barajado_max, 2) + ' en ' + p.n + ' repeticiones · <b>p = ' + num(p.p_valor, 3) + '</b>. ' + esc(p.explicacion) + '</p>' : '') +
      '<p class="mut">' + esc(r.supuestos) + '</p>';
  });
  ZT.resultado('regresion-predecir', (t, el) => {
    const r = t.resultado || {};
    el.innerHTML = '<p>Señal de <b>' + esc(r.modelo) + '</b> con datos del ' + esc(r.fecha_datos) + ': <b>' + esc(r.senal) + '</b></p><p class="mut">' + esc(r.significado) + ' · ' + esc(r.cuando) + leer('predecir', 'Qué es la señal') + '</p>' +
      (r.backtest ? '<p class="mut">Su backtest: ' + esc(r.backtest.veredicto) + '</p>' : '') + avisosHTML(r.avisos);
  });
  ZT.resultado('regresion-cartera', (t, el) => {
    const r = t.resultado || {}, bh = r.comprar_y_mantener;
    let h = '<p>Valor <b>' + num(r.valor_total, 2) + '</b> (' + pct(r.rentabilidad, 2) + ') · efectivo ' + num(r.efectivo, 2) + ' · saldo inicial ' + num(r.saldo_inicial, 2) + leer('cartera', 'Cómo leer la cartera') + '</p>';
    if (bh) h += '<p class="mut">Comprar y mantener ' + esc(bh.simbolo) + ' desde ' + esc(bh.desde) + ': ' + pct(bh.rentabilidad, 2) + '</p>';
    if (typeof r.hecho === 'string') h += '<p class="mut">' + esc(r.hecho) + '</p>';
    if ((r.posiciones || []).length) h += ZT.tabla(['Símbolo', 'Cantidad', 'Precio medio', 'Precio', 'Valor', 'Resultado'], r.posiciones.map(p => [p.simbolo, num(p.cantidad, 4), num(p.precio_medio, 2), num(p.precio, 2) + (p.fecha_precio ? ' (' + p.fecha_precio + ')' : ''), num(p.valor, 2), pct(p.resultado_pct, 2)]));
    const ops = (r.ultimas_operaciones || []).slice().reverse();
    if (ops.length) h += '<details class="ztmas"><summary>Últimas operaciones</summary>' + ZT.tabla(['Fecha', 'Operación', 'Símbolo', 'Cantidad', 'Precio', 'Motivo'], ops.map(o => [String(o.fecha).slice(0, 10), o.tipo, o.simbolo, num(o.cantidad, 4), num(o.precio, 2), o.motivo || ''])) + '</details>';
    el.innerHTML = h + avisosHTML(r.avisos);
  });

  // ---------- pestaña ----------
  const METODOS = [['ridge', 'Ridge (recomendado)'], ['mco', 'MCO, con p-valores'], ['lasso', 'Lasso (deja variables a cero)'], ['elasticnet', 'Elastic Net']];
  ZT.seccion({
    id: 'regresion', titulo: 'Regresión', icono: 'scale', orden: 55,
    render(panel) {
      panel.innerHTML = ZT.cabecera('Regresión para inversión', 'Modelos lineales (no son LLM) para investigar si unas variables predicen la rentabilidad de un activo: datos gratis, entrenamiento, backtest honesto y una cartera <b>simulada</b>. Funciona en cualquier equipo: no usa la GPU.', IN.cab) +
        '<p class="note">' + ico('alert') + '<span><b>No es asesoramiento financiero.</b> Es para investigar y simular: nunca se conecta a un bróker. La mayoría de las señales no superan a comprar y mantener después de costes; el backtest lo compara siempre y repite la prueba con el objetivo barajado para ver si el resultado es suerte.</span></p>';

      // Datos
      const datos = ZT.bloque({
        titulo: 'Datos', desc: 'Precios diarios gratis (Stooq o Yahoo, sin clave), con el formato de símbolo de Yahoo. Se guardan en ~/.zenai/regresion/datos y se actualizan solo con lo nuevo.', info: IN.datos.bloque, tipo: 'regresion-datos', boton: 'Descargar o actualizar',
        campos: [
          { id: 'simbolos', info: IN.datos.simbolos, tipo: 'texto', etiqueta: 'Símbolos', def: 'AAPL, SPY, ^VIX', full: true, ayuda: 'Acciones (AAPL, SAN.MC), ETF (SPY, QQQ), índices (^VIX, ^GSPC), cripto (BTC-USD), divisas (EURUSD=X).' },
          { id: 'csv', info: IN.datos.csv, tipo: 'archivo', etiqueta: 'O importa un CSV propio', ext: ['csv', 'txt'], avanzado: true, ayuda: 'Una columna de fecha y el resto numéricas. Con una columna cierre/close/precio se puede predecir y operar; si no, sirve como variables extra.' },
          { id: 'nombre', info: IN.datos.nombre_csv, tipo: 'texto', etiqueta: 'Nombre del CSV importado', placeholder: 'MISDATOS', avanzado: true },
          { id: 'anios', info: IN.datos.anios, tipo: 'numero', etiqueta: 'Años de historia (primera descarga)', def: 20, min: 1, max: 60, avanzado: true },
          { id: 'completo', info: IN.datos.completo, tipo: 'interruptor', etiqueta: 'Volver a bajar toda la historia', avanzado: true },
        ],
        onLanzar: v => ({ ...v, simbolos: lista(v.simbolos) }),
      });

      // Entrenar
      const entrenar = ZT.bloque({
        titulo: 'Entrenar', desc: 'Se reserva el último tramo para evaluar fuera de muestra (sin solapes con el entrenamiento) y después se reentrena con todo para predecir hoy.', info: IN.entrenar.bloque, tipo: 'regresion-entrenar', boton: 'Entrenar',
        campos: [
          { id: 'simbolo', info: IN.entrenar.simbolo, tipo: 'texto', etiqueta: 'Activo', def: 'AAPL' },
          { id: 'extra', info: IN.entrenar.extra, tipo: 'texto', etiqueta: 'Series extra como variables', def: 'SPY, ^VIX', ayuda: 'Se alinean con el último dato disponible en cada fecha.' },
          { id: 'metodo', info: IN.entrenar.metodo, tipo: 'lista', etiqueta: 'Modelo', def: 'ridge', opciones: METODOS },
          { id: 'objetivo', info: IN.entrenar.objetivo, tipo: 'lista', etiqueta: 'Objetivo', def: 'rentabilidad', opciones: [['rentabilidad', 'Rentabilidad (log)'], ['direccion', 'Dirección (sube o baja)']] },
          { id: 'horizonte', info: IN.entrenar.horizonte, tipo: 'numero', etiqueta: 'Horizonte (días)', def: 5, min: 1, max: 120 },
          { id: 'variables', info: IN.entrenar.variables, tipo: 'texto', etiqueta: 'Grupos de variables', def: 'ret, mm, vol, rsi, volumen, rango52', full: true, avanzado: true, ayuda: 'ret, mm, vol, rsi, volumen, rango52, calendario, extra, propias (columnas de tu CSV).' },
          { id: 'excluir', info: IN.entrenar.excluir, tipo: 'texto', etiqueta: 'Variables a quitar', placeholder: 'dist_mm200, vol_60d', avanzado: true },
          { id: 'lambda', info: IN.entrenar.lambda, tipo: 'numero', etiqueta: 'Lambda (vacío: validación temporal)', min: 0, paso: 'any', avanzado: true, si: v => v.metodo !== 'mco' },
          { id: 'alfa', info: IN.entrenar.alfa, tipo: 'rango', etiqueta: 'Mezcla L1/L2', min: 0.05, max: 0.95, paso: 0.05, def: 0.5, avanzado: true, si: v => v.metodo === 'elasticnet' },
          { id: 'retraso', info: IN.entrenar.retraso, tipo: 'numero', etiqueta: 'Sesiones hasta ejecutar', def: 1, min: 0, max: 5, avanzado: true, ayuda: '1: se opera al cierre siguiente (realista). 0 es más optimista.' },
          { id: 'desde', info: IN.entrenar.desde, tipo: 'texto', etiqueta: 'Usar datos desde', placeholder: 'aaaa-mm-dd', avanzado: true },
          { id: 'prueba', info: IN.entrenar.prueba, tipo: 'rango', etiqueta: 'Parte final para evaluar', min: 0.1, max: 0.5, paso: 0.05, def: 0.2, avanzado: true, formato: x => Math.round(x * 100) + ' %' },
          { id: 'umbral', info: IN.entrenar.umbral, tipo: 'numero', etiqueta: 'Umbral de la señal', def: 0, paso: 'any', avanzado: true, ayuda: 'Largo si la predicción lo supera.' },
          { id: 'corto', info: IN.entrenar.corto, tipo: 'interruptor', etiqueta: 'Permitir cortos', avanzado: true },
          { id: 'nombre', info: IN.entrenar.nombre, tipo: 'texto', etiqueta: 'Nombre del modelo', placeholder: 'aapl-ridge-h5', avanzado: true },
          { id: 'actualizar', info: IN.entrenar.actualizar, tipo: 'interruptor', etiqueta: 'Actualizar los datos antes de entrenar', def: true, avanzado: true },
        ],
        onLanzar: v => ({ ...v, extra: lista(v.extra), variables: lista(v.variables), excluir: lista(v.excluir), lambda: v.lambda === null ? undefined : v.lambda, desde: v.desde || undefined, nombre: v.nombre || undefined }),
      });

      // Backtest
      const bt = ZT.bloque({
        titulo: 'Backtest walk-forward', desc: 'Reentrena cada N sesiones solo con el pasado, descuenta costes y compara con comprar y mantener en el mismo periodo. Las permutaciones repiten todo con el objetivo barajado: si eso sale igual de bien, era suerte.', info: IN.bt.bloque, tipo: 'regresion-backtest', boton: 'Hacer backtest',
        campos: [
          { id: 'modelo', info: IN.bt.modelo, tipo: 'texto', etiqueta: 'Modelo', placeholder: 'aapl-ridge-h5', ayuda: 'Usa su misma configuración. Se rellena solo al terminar un entrenamiento.' },
          { id: 'ventana', info: IN.bt.ventana, tipo: 'lista', etiqueta: 'Ventana', def: 'expansiva', opciones: [['expansiva', 'Expansiva (todo el pasado)'], ['deslizante', 'Deslizante']] },
          { id: 'cada', info: IN.bt.cada, tipo: 'numero', etiqueta: 'Reentrenar cada (sesiones)', def: 21, min: 1, max: 504 },
          { id: 'coste_pb', info: IN.bt.coste_pb, tipo: 'numero', etiqueta: 'Comisión (pb por operación)', def: 5, min: 0, max: 500, paso: 'any' },
          { id: 'desliz_pb', info: IN.bt.desliz_pb, tipo: 'numero', etiqueta: 'Deslizamiento (pb)', def: 2, min: 0, max: 500, paso: 'any' },
          { id: 'permutaciones', info: IN.bt.permutaciones, tipo: 'numero', etiqueta: 'Permutaciones', def: 20, min: 0, max: 500, ayuda: 'Más es más fiable y más lento (cada una repite el backtest entero).' },
          { id: 'tam_ventana', info: IN.bt.tam_ventana, tipo: 'numero', etiqueta: 'Tamaño de la ventana deslizante (sesiones)', def: 756, min: 120, avanzado: true, si: v => v.ventana === 'deslizante' },
          { id: 'min_entreno', info: IN.bt.min_entreno, tipo: 'numero', etiqueta: 'Sesiones mínimas antes de empezar', def: 504, min: 120, avanzado: true },
          { id: 'semilla', info: IN.bt.semilla, tipo: 'numero', etiqueta: 'Semilla', def: 7, min: 0, avanzado: true },
        ],
        onLanzar: v => { if (!v.modelo) throw new Error('Escribe el nombre de un modelo entrenado (o entrena uno primero).'); return v; },
      });

      // Señal de hoy
      const pred = ZT.bloque({
        titulo: 'Señal de hoy', desc: 'Predicción del modelo con los últimos datos. No opera: para apuntarla usa la cartera simulada.', info: IN.pred.bloque, tipo: 'regresion-predecir', boton: 'Calcular señal',
        campos: [
          { id: 'modelo', info: IN.pred.modelo, tipo: 'texto', etiqueta: 'Modelo', placeholder: 'aapl-ridge-h5' },
          { id: 'actualizar', info: IN.pred.actualizar, tipo: 'interruptor', etiqueta: 'Actualizar datos antes', def: true },
        ],
      });

      // Cartera simulada
      const cartera = ZT.bloque({
        titulo: 'Cartera simulada', desc: 'Paper trading en ~/.zenai/regresion/cartera.json: saldo, posiciones y diario con fecha, precio, motivo y modelo. Solo largos. Nada sale de tu equipo.', info: IN.cartera.bloque, tipo: 'regresion-cartera', boton: 'Hacer',
        campos: [
          { id: 'accion', info: IN.cartera.accion, tipo: 'lista', etiqueta: 'Qué hacer', def: 'ver', opciones: [['ver', 'Ver'], ['valorar', 'Valorar y guardar el valor de hoy'], ['senal', 'Aplicar la señal de un modelo'], ['comprar', 'Comprar (simulado)'], ['vender', 'Vender (simulado)'], ['crear', 'Crear o reiniciar']] },
          { id: 'modelo', info: IN.cartera.modelo, tipo: 'texto', etiqueta: 'Modelo', placeholder: 'aapl-ridge-h5', si: v => v.accion === 'senal' },
          { id: 'peso', info: IN.cartera.peso, tipo: 'rango', etiqueta: 'Parte de la cartera si la señal es larga', min: 0.1, max: 1, paso: 0.05, def: 1, formato: x => Math.round(x * 100) + ' %', si: v => v.accion === 'senal' },
          { id: 'simbolo', info: IN.cartera.simbolo, tipo: 'texto', etiqueta: 'Símbolo', placeholder: 'AAPL', si: v => v.accion === 'comprar' || v.accion === 'vender' },
          { id: 'cantidad', info: IN.cartera.cantidad, tipo: 'numero', etiqueta: 'Cantidad', min: 0, paso: 'any', si: v => v.accion === 'comprar' || v.accion === 'vender', ayuda: 'Al vender, vacío = todo.' },
          { id: 'importe', info: IN.cartera.importe, tipo: 'numero', etiqueta: 'O importe', min: 0, paso: 'any', si: v => v.accion === 'comprar' },
          { id: 'motivo', info: IN.cartera.motivo, tipo: 'texto', etiqueta: 'Motivo', full: true, si: v => v.accion === 'comprar' || v.accion === 'vender' },
          { id: 'saldo', info: IN.cartera.saldo, tipo: 'numero', etiqueta: 'Saldo inicial', def: 10000, min: 1, si: v => v.accion === 'crear' },
          { id: 'coste_pb', info: IN.cartera.coste_pb, tipo: 'numero', etiqueta: 'Comisión (pb)', def: 5, min: 0, si: v => v.accion === 'crear' },
          { id: 'confirmar', info: IN.cartera.confirmar, tipo: 'interruptor', etiqueta: 'Sí, empezar de cero (se guarda una copia de la anterior)', si: v => v.accion === 'crear' },
        ],
        onLanzar: v => { const o = { ...v }; for (const k of Object.keys(o)) if (o[k] === null || o[k] === '') delete o[k]; if (o.accion === 'senal') o.actualizar = true; return o; },
      });
      formas.bt = bt.form; formas.pred = pred.form;

      // Con Claude Code
      const claude = document.createElement('div'); claude.className = 'group ztb';
      claude.innerHTML = '<div class="ztb-h"><h3>Con Claude Code</h3><p class="mut">Claude Code se conecta a ZenAI por MCP y puede descargar datos, entrenar, hacer backtests, predecir y apuntar en la cartera simulada por su cuenta.</p></div>' +
        '<div class="zrg-claude"><p><b>1. Conéctalo</b> una vez: en una terminal, <code>zenai mcp instalar</code> te da la línea exacta (<code>claude mcp add zenai --scope user -- …</code>).</p>' +
        '<p><b>2. Pídeselo</b> con palabras normales: «Con ZenAI, descarga AAPL, SPY y ^VIX, entrena una Ridge a 5 días y haz el backtest con permutaciones. Dime si supera a comprar y mantener». Las herramientas le explican el flujo y le piden contar el veredicto tal cual.</p>' +
        '<p><b>3. Tarea diaria</b>: en Claude Desktop, pestaña Code › <i>Scheduled</i> › <i>New task</i>, con «Only on this computer» activado (las tareas en la nube no llegan a tu ZenAI local), frecuencia diaria (mejor un día laborable después del cierre) y este prompt. También puedes pedírselo en cualquier sesión: «programa esta tarea todos los días laborables a las 23:00».</p>' +
        '<textarea class="in zrg-prompt" rows="7" readonly spellcheck="false"></textarea>' +
        '<div class="row"><button type="button" class="btn sm">' + ico('code') + 'Copiar el prompt</button><span class="mut" role="status"></span></div>' +
        '<p class="mut">Las tareas locales solo corren con la app abierta y el equipo despierto; si se salta un día, hace una sola puesta al día. La cartera no repite una señal ya aplicada con los mismos datos.</p></div>';
      claude.querySelector('textarea').value = PROMPT;
      const st = claude.querySelector('[role=status]');
      claude.querySelector('button').onclick = async () => {
        try { await navigator.clipboard.writeText(PROMPT); st.textContent = 'Copiado.'; } catch { claude.querySelector('textarea').select(); st.textContent = 'No se pudo copiar: está seleccionado, pulsa Ctrl+C.'; }
        setTimeout(() => { st.textContent = ''; }, 4000);
      };

      const h = document.createElement('h3'); h.className = 'gt'; h.textContent = 'Trabajos';
      const lst = document.createElement('div');
      panel.append(datos.el, entrenar.el, bt.el, pred.el, cartera.el, claude, h, lst);
      ZT.trabajos(lst, { seccion: 'regresion' });
    },
  });
})();
