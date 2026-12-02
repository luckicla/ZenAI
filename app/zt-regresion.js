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
      '<details class="ztmas"><summary>Coeficientes</summary>' + tablaCoef(r.coeficientes || []) + '</details>' + avisosHTML(r.avisos);
    if (formas.bt && r.nombre) formas.bt.poner({ modelo: r.nombre });
    if (formas.pred && r.nombre) formas.pred.poner({ modelo: r.nombre });
  });
  ZT.resultado('regresion-backtest', (t, el) => {
    const r = t.resultado || {}, e = r.estrategia || {}, b = r.comprar_y_mantener || {}, p = r.permutacion;
    const filas = [['CAGR', pct(e.cagr), pct(b.cagr)], ['Sharpe', num(e.sharpe, 2), num(b.sharpe, 2)], ['Sortino', num(e.sortino, 2), num(b.sortino, 2)], ['Caída máxima', pct(e.drawdown_max), pct(b.drawdown_max)],
      ['Volatilidad', pct(e.volatilidad), pct(b.volatilidad)], ['Rentabilidad total', pct(e.rentabilidad_total), pct(b.rentabilidad_total)], ['Exposición', pct(e.exposicion, 0), '100 %'], ['Operaciones', String(e.operaciones ?? '—'), '1'], ['Aciertos por operación', pct(e.aciertos, 0), '']];
    el.innerHTML = '<p class="zrg-veredicto"><b>' + esc(r.veredicto) + '</b></p>' + avisosHTML(r.avisos) +
      '<p class="mut">' + esc(r.nombre) + ' · ' + esc(r.desde) + ' a ' + esc(r.hasta) + ' · ' + esc(r.reentrenos) + ' reentrenos · ' + esc(r.segundos) + ' s</p>' +
      curvaSVG(r.curva) + ZT.tabla(['', 'Estrategia', 'Comprar y mantener'], filas) +
      (p ? '<p class="mut">Prueba de permutación: Sharpe real ' + num(p.sharpe_real, 2) + ' · con el objetivo barajado, media ' + num(p.sharpe_barajado_medio, 2) + ' y máximo ' + num(p.sharpe_barajado_max, 2) + ' en ' + p.n + ' repeticiones · <b>p = ' + num(p.p_valor, 3) + '</b>. ' + esc(p.explicacion) + '</p>' : '') +
      '<p class="mut">' + esc(r.supuestos) + '</p>';
  });
  ZT.resultado('regresion-predecir', (t, el) => {
    const r = t.resultado || {};
    el.innerHTML = '<p>Señal de <b>' + esc(r.modelo) + '</b> con datos del ' + esc(r.fecha_datos) + ': <b>' + esc(r.senal) + '</b></p><p class="mut">' + esc(r.significado) + ' · ' + esc(r.cuando) + '</p>' +
      (r.backtest ? '<p class="mut">Su backtest: ' + esc(r.backtest.veredicto) + '</p>' : '') + avisosHTML(r.avisos);
  });
  ZT.resultado('regresion-cartera', (t, el) => {
    const r = t.resultado || {}, bh = r.comprar_y_mantener;
    let h = '<p>Valor <b>' + num(r.valor_total, 2) + '</b> (' + pct(r.rentabilidad, 2) + ') · efectivo ' + num(r.efectivo, 2) + ' · saldo inicial ' + num(r.saldo_inicial, 2) + '</p>';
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
      panel.innerHTML = ZT.cabecera('Regresión para inversión', 'Modelos lineales (no son LLM) para investigar si unas variables predicen la rentabilidad de un activo: datos gratis, entrenamiento, backtest honesto y una cartera <b>simulada</b>. Funciona en cualquier equipo: no usa la GPU.') +
        '<p class="note">' + ico('alert') + '<span><b>No es asesoramiento financiero.</b> Es para investigar y simular: nunca se conecta a un bróker. La mayoría de las señales no superan a comprar y mantener después de costes; el backtest lo compara siempre y repite la prueba con el objetivo barajado para ver si el resultado es suerte.</span></p>';

      // Datos
      const datos = ZT.bloque({
        titulo: 'Datos', desc: 'Precios diarios gratis (Stooq o Yahoo, sin clave), con el formato de símbolo de Yahoo. Se guardan en ~/.zenai/regresion/datos y se actualizan solo con lo nuevo.', tipo: 'regresion-datos', boton: 'Descargar o actualizar',
        campos: [
          { id: 'simbolos', tipo: 'texto', etiqueta: 'Símbolos', def: 'AAPL, SPY, ^VIX', full: true, ayuda: 'Acciones (AAPL, SAN.MC), ETF (SPY, QQQ), índices (^VIX, ^GSPC), cripto (BTC-USD), divisas (EURUSD=X).' },
          { id: 'csv', tipo: 'archivo', etiqueta: 'O importa un CSV propio', ext: ['csv', 'txt'], avanzado: true, ayuda: 'Una columna de fecha y el resto numéricas. Con una columna cierre/close/precio se puede predecir y operar; si no, sirve como variables extra.' },
          { id: 'nombre', tipo: 'texto', etiqueta: 'Nombre del CSV importado', placeholder: 'MISDATOS', avanzado: true },
          { id: 'anios', tipo: 'numero', etiqueta: 'Años de historia (primera descarga)', def: 20, min: 1, max: 60, avanzado: true },
          { id: 'completo', tipo: 'interruptor', etiqueta: 'Volver a bajar toda la historia', avanzado: true },
        ],
        onLanzar: v => ({ ...v, simbolos: lista(v.simbolos) }),
      });

      // Entrenar
      const entrenar = ZT.bloque({
        titulo: 'Entrenar', desc: 'Se reserva el último tramo para evaluar fuera de muestra (sin solapes con el entrenamiento) y después se reentrena con todo para predecir hoy.', tipo: 'regresion-entrenar', boton: 'Entrenar',
        campos: [
          { id: 'simbolo', tipo: 'texto', etiqueta: 'Activo', def: 'AAPL' },
          { id: 'extra', tipo: 'texto', etiqueta: 'Series extra como variables', def: 'SPY, ^VIX', ayuda: 'Se alinean con el último dato disponible en cada fecha.' },
          { id: 'metodo', tipo: 'lista', etiqueta: 'Modelo', def: 'ridge', opciones: METODOS },
          { id: 'objetivo', tipo: 'lista', etiqueta: 'Objetivo', def: 'rentabilidad', opciones: [['rentabilidad', 'Rentabilidad (log)'], ['direccion', 'Dirección (sube o baja)']] },
          { id: 'horizonte', tipo: 'numero', etiqueta: 'Horizonte (días)', def: 5, min: 1, max: 120 },
          { id: 'variables', tipo: 'texto', etiqueta: 'Grupos de variables', def: 'ret, mm, vol, rsi, volumen, rango52', full: true, avanzado: true, ayuda: 'ret, mm, vol, rsi, volumen, rango52, calendario, extra, propias (columnas de tu CSV).' },
          { id: 'excluir', tipo: 'texto', etiqueta: 'Variables a quitar', placeholder: 'dist_mm200, vol_60d', avanzado: true },
          { id: 'lambda', tipo: 'numero', etiqueta: 'Lambda (vacío: validación temporal)', min: 0, paso: 'any', avanzado: true, si: v => v.metodo !== 'mco' },
          { id: 'alfa', tipo: 'rango', etiqueta: 'Mezcla L1/L2', min: 0.05, max: 0.95, paso: 0.05, def: 0.5, avanzado: true, si: v => v.metodo === 'elasticnet' },
          { id: 'retraso', tipo: 'numero', etiqueta: 'Sesiones hasta ejecutar', def: 1, min: 0, max: 5, avanzado: true, ayuda: '1: se opera al cierre siguiente (realista). 0 es más optimista.' },
          { id: 'desde', tipo: 'texto', etiqueta: 'Usar datos desde', placeholder: 'aaaa-mm-dd', avanzado: true },
          { id: 'prueba', tipo: 'rango', etiqueta: 'Parte final para evaluar', min: 0.1, max: 0.5, paso: 0.05, def: 0.2, avanzado: true, formato: x => Math.round(x * 100) + ' %' },
          { id: 'umbral', tipo: 'numero', etiqueta: 'Umbral de la señal', def: 0, paso: 'any', avanzado: true, ayuda: 'Largo si la predicción lo supera.' },
          { id: 'corto', tipo: 'interruptor', etiqueta: 'Permitir cortos', avanzado: true },
          { id: 'nombre', tipo: 'texto', etiqueta: 'Nombre del modelo', placeholder: 'aapl-ridge-h5', avanzado: true },
          { id: 'actualizar', tipo: 'interruptor', etiqueta: 'Actualizar los datos antes de entrenar', def: true, avanzado: true },
        ],
        onLanzar: v => ({ ...v, extra: lista(v.extra), variables: lista(v.variables), excluir: lista(v.excluir), lambda: v.lambda === null ? undefined : v.lambda, desde: v.desde || undefined, nombre: v.nombre || undefined }),
      });

      // Backtest
      const bt = ZT.bloque({
        titulo: 'Backtest walk-forward', desc: 'Reentrena cada N sesiones solo con el pasado, descuenta costes y compara con comprar y mantener en el mismo periodo. Las permutaciones repiten todo con el objetivo barajado: si eso sale igual de bien, era suerte.', tipo: 'regresion-backtest', boton: 'Hacer backtest',
        campos: [
          { id: 'modelo', tipo: 'texto', etiqueta: 'Modelo', placeholder: 'aapl-ridge-h5', ayuda: 'Usa su misma configuración. Se rellena solo al terminar un entrenamiento.' },
          { id: 'ventana', tipo: 'lista', etiqueta: 'Ventana', def: 'expansiva', opciones: [['expansiva', 'Expansiva (todo el pasado)'], ['deslizante', 'Deslizante']] },
          { id: 'cada', tipo: 'numero', etiqueta: 'Reentrenar cada (sesiones)', def: 21, min: 1, max: 504 },
          { id: 'coste_pb', tipo: 'numero', etiqueta: 'Comisión (pb por operación)', def: 5, min: 0, max: 500, paso: 'any' },
          { id: 'desliz_pb', tipo: 'numero', etiqueta: 'Deslizamiento (pb)', def: 2, min: 0, max: 500, paso: 'any' },
          { id: 'permutaciones', tipo: 'numero', etiqueta: 'Permutaciones', def: 20, min: 0, max: 500, ayuda: 'Más es más fiable y más lento (cada una repite el backtest entero).' },
          { id: 'tam_ventana', tipo: 'numero', etiqueta: 'Tamaño de la ventana deslizante (sesiones)', def: 756, min: 120, avanzado: true, si: v => v.ventana === 'deslizante' },
          { id: 'min_entreno', tipo: 'numero', etiqueta: 'Sesiones mínimas antes de empezar', def: 504, min: 120, avanzado: true },
          { id: 'semilla', tipo: 'numero', etiqueta: 'Semilla', def: 7, min: 0, avanzado: true },
        ],
        onLanzar: v => { if (!v.modelo) throw new Error('Escribe el nombre de un modelo entrenado (o entrena uno primero).'); return v; },
      });

      // Señal de hoy
      const pred = ZT.bloque({
        titulo: 'Señal de hoy', desc: 'Predicción del modelo con los últimos datos. No opera: para apuntarla usa la cartera simulada.', tipo: 'regresion-predecir', boton: 'Calcular señal',
        campos: [
          { id: 'modelo', tipo: 'texto', etiqueta: 'Modelo', placeholder: 'aapl-ridge-h5' },
          { id: 'actualizar', tipo: 'interruptor', etiqueta: 'Actualizar datos antes', def: true },
        ],
      });

      // Cartera simulada
      const cartera = ZT.bloque({
        titulo: 'Cartera simulada', desc: 'Paper trading en ~/.zenai/regresion/cartera.json: saldo, posiciones y diario con fecha, precio, motivo y modelo. Solo largos. Nada sale de tu equipo.', tipo: 'regresion-cartera', boton: 'Hacer',
        campos: [
          { id: 'accion', tipo: 'lista', etiqueta: 'Qué hacer', def: 'ver', opciones: [['ver', 'Ver'], ['valorar', 'Valorar y guardar el valor de hoy'], ['senal', 'Aplicar la señal de un modelo'], ['comprar', 'Comprar (simulado)'], ['vender', 'Vender (simulado)'], ['crear', 'Crear o reiniciar']] },
          { id: 'modelo', tipo: 'texto', etiqueta: 'Modelo', placeholder: 'aapl-ridge-h5', si: v => v.accion === 'senal' },
          { id: 'peso', tipo: 'rango', etiqueta: 'Parte de la cartera si la señal es larga', min: 0.1, max: 1, paso: 0.05, def: 1, formato: x => Math.round(x * 100) + ' %', si: v => v.accion === 'senal' },
          { id: 'simbolo', tipo: 'texto', etiqueta: 'Símbolo', placeholder: 'AAPL', si: v => v.accion === 'comprar' || v.accion === 'vender' },
          { id: 'cantidad', tipo: 'numero', etiqueta: 'Cantidad', min: 0, paso: 'any', si: v => v.accion === 'comprar' || v.accion === 'vender', ayuda: 'Al vender, vacío = todo.' },
          { id: 'importe', tipo: 'numero', etiqueta: 'O importe', min: 0, paso: 'any', si: v => v.accion === 'comprar' },
          { id: 'motivo', tipo: 'texto', etiqueta: 'Motivo', full: true, si: v => v.accion === 'comprar' || v.accion === 'vender' },
          { id: 'saldo', tipo: 'numero', etiqueta: 'Saldo inicial', def: 10000, min: 1, si: v => v.accion === 'crear' },
          { id: 'coste_pb', tipo: 'numero', etiqueta: 'Comisión (pb)', def: 5, min: 0, si: v => v.accion === 'crear' },
          { id: 'confirmar', tipo: 'interruptor', etiqueta: 'Sí, empezar de cero (se guarda una copia de la anterior)', si: v => v.accion === 'crear' },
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
