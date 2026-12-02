'use strict';
// Pruebas de Entrenar › Regresión (sin red): node app/test/zt-regresion.test.js
// Álgebra frente a soluciones conocidas, ausencia de fuga de futuro, backtest con costes, permutación, cartera simulada y MCP.
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), { spawn } = require('child_process');
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'zenai-reg-'));
process.env.HOME = HOME; process.env.USERPROFILE = HOME; process.env.NO_COLOR = '1';
const ROOT = path.join(__dirname, '..', '..'), CLIJS = path.join(ROOT, 'cli', 'zenai.js'), CLI = require(CLIJS);
const T = CLI.TRABAJOS, U = T['regresion-entrenar'].util;

const tests = []; const t = (n, f) => tests.push([n, f]);
// azar reproducible y normales
function azar(sem) { const a = U.rgAzar(sem); return { u: a, n: () => Math.sqrt(-2 * Math.log(a() + 1e-300)) * Math.cos(2 * Math.PI * a()) }; }
// días laborables desde una fecha
function dias(n, desde = '2012-01-02') { const r = []; let d = new Date(desde + 'T12:00:00Z'); while (r.length < n) { if (d.getUTCDay() % 6) r.push(d.toISOString().slice(0, 10)); d = new Date(+d + 864e5); } return r; }
function escribirCSV(nombre, cab, filas) { const f = path.join(HOME, nombre); fs.writeFileSync(f, [cab.join(',')].concat(filas.map(x => x.join(','))).join('\n') + '\n'); return f; }
// paseo aleatorio (sin nada predecible)
function paseo(n, sem, mu = 0.0003, sd = 0.01) { const z = azar(sem); let p = 100; return Array.from({ length: n }, () => (p *= Math.exp(mu + sd * z.n()))); }
const filasX = (cols) => cols[0].map((_, i) => Float64Array.from(cols, c => c[i]));

// ---------- álgebra ----------
t('MCO: coincide con la solución de las ecuaciones normales y recupera coeficientes conocidos', () => {
  const z = azar(1), n = 400, x1 = [], x2 = [], x3 = [], y = [];
  for (let i = 0; i < n; i++) { const a = z.n(), b = z.n() + 0.5 * a, c = z.n() * 3; x1.push(a); x2.push(b); x3.push(c); y.push(2 + 3 * a - 1.5 * b + 0 * c + 0.01 * z.n()); }
  const X = filasX([x1, x2, x3]), yy = Float64Array.from(y), idx = [...Array(n).keys()];
  const m = U.rgAjustar(X, yy, idx, 3, { metodo: 'mco' });
  const b = Array.from(m.coef, (c, j) => c / m.sd[j]);
  assert(Math.abs(b[0] - 3) < 0.01 && Math.abs(b[1] + 1.5) < 0.01 && Math.abs(b[2]) < 0.01, 'coeficientes: ' + b);
  // ecuaciones normales con intercepto, resueltas por Cholesky (independiente de la QR)
  const p = 4, A = new Float64Array(p * p), c = new Float64Array(p);
  for (let i = 0; i < n; i++) { const r = [1, x1[i], x2[i], x3[i]]; for (let a = 0; a < p; a++) { c[a] += r[a] * y[i]; for (let k = 0; k < p; k++) A[a * p + k] += r[a] * r[k]; } }
  const sol = U.rgCholResolver(U.rgCholesky(A, p), p, c);
  for (let j = 0; j < 3; j++) assert(Math.abs(sol[j + 1] - b[j]) < 1e-9, 'QR frente a normales: ' + sol[j + 1] + ' vs ' + b[j]);
  const est = U.rgEstadisticosMCO(m, ['x1', 'x2', 'x3'], 0);
  assert(Math.abs(est.filas[0].coef - sol[0]) < 1e-6, 'intercepto ' + est.filas[0].coef + ' vs ' + sol[0]);
  assert.strictEqual(est.df, n - 4);
});
t('MCO: colinealidad perfecta da un error claro con el nombre de la variable', () => {
  const z = azar(2), a = Array.from({ length: 200 }, z.n), b = Array.from({ length: 200 }, z.n), c = a.map((v, i) => v + 2 * b[i]);
  const X = filasX([a, b, c]), y = Float64Array.from(a, (v, i) => v + z.n());
  assert.throws(() => U.rgAjustar(X, y, [...Array(200).keys()], 3, { metodo: 'mco', nombres: ['a', 'b', 'c'] }), /Colinealidad perfecta: «c»/);
  const v = U.rgVIF(X, [...Array(200).keys()], 3); assert(v.every(x => x === Infinity || x > 1e6), 'VIF ' + v);
  U.rgAjustar(X, y, [...Array(200).keys()], 3, { metodo: 'ridge', lambda: 0.1 });   // Ridge sí puede
});
t('p-valores: distribución t (valores de tabla) y caso sintético', () => {
  assert(Math.abs(U.rgPvalorT(2.228, 10) - 0.05) < 0.001, U.rgPvalorT(2.228, 10));
  assert(Math.abs(U.rgPvalorT(1.96, 1e6) - 0.05) < 0.001);
  assert(Math.abs(U.rgPvalorT(0, 20) - 1) < 1e-12);
  assert(Math.abs(U.rgPvalorT(-2.845, 20) - 0.01) < 0.0005, U.rgPvalorT(2.845, 20));
  const z = azar(3), n = 300, a = Array.from({ length: n }, z.n), b = Array.from({ length: n }, z.n), y = Float64Array.from(a, v => 0.5 * v + z.n());
  const m = U.rgAjustar(filasX([a, b]), y, [...Array(n).keys()], 2, { metodo: 'mco' }), f = U.rgEstadisticosMCO(m, ['real', 'ruido'], 0).filas;
  assert(f[1].p < 1e-6, 'la variable real es significativa: ' + f[1].p);
  assert(f[2].p > 0.05, 'el ruido no: ' + f[2].p);
  assert(Math.abs(f[1].t - f[1].coef / f[1].ee) < 0.01);
  assert(f[1].p_nw != null && f[1].p_nw < 1e-4);
  const vif = U.rgVIF(filasX([a, b]), [...Array(n).keys()], 2); assert(vif[0] < 1.2 && vif[1] < 1.2, 'VIF ' + vif);
  const dw = U.rgDurbinWatson(Float64Array.from(y)); assert(dw > 1.6 && dw < 2.4, 'DW ' + dw);
});
t('Ridge encoge los coeficientes y Lasso los pone a cero', () => {
  const z = azar(4), n = 300, cols = Array.from({ length: 6 }, () => Array.from({ length: n }, z.n));
  const y = Float64Array.from(cols[0], (v, i) => 1.0 * v - 0.6 * cols[1][i] + 0.3 * cols[2][i] + 0.5 * z.n()), X = filasX(cols), idx = [...Array(n).keys()];
  const norma = m => Math.sqrt(Array.from(m.coef).reduce((s, c) => s + c * c, 0));
  const mco = U.rgAjustar(X, y, idx, 6, { metodo: 'mco' }), r1 = U.rgAjustar(X, y, idx, 6, { metodo: 'ridge', lambda: 0.1 }), r2 = U.rgAjustar(X, y, idx, 6, { metodo: 'ridge', lambda: 10 });
  assert(norma(mco) > norma(r1) && norma(r1) > norma(r2), [norma(mco), norma(r1), norma(r2)].join(' > '));
  const r0 = U.rgAjustar(X, y, idx, 6, { metodo: 'ridge', lambda: 1e-10 });
  for (let j = 0; j < 6; j++) assert(Math.abs(r0.coef[j] - mco.coef[j]) < 1e-6, 'Ridge con lambda ~0 = MCO');
  const l1 = U.rgAjustar(X, y, idx, 6, { metodo: 'lasso', lambda: 0.1 });
  const ceros = Array.from(l1.coef).filter(c => c === 0).length;
  assert(ceros >= 2 && l1.coef[0] !== 0 && l1.coef[1] !== 0, 'lasso: ' + Array.from(l1.coef));
  assert(Array.from(U.rgAjustar(X, y, idx, 6, { metodo: 'lasso', lambda: 5 }).coef).every(c => c === 0), 'lambda grande: todo a cero');
  const en = U.rgAjustar(X, y, idx, 6, { metodo: 'elasticnet', lambda: 0.1, alfa: 0.5 }); assert(norma(en) < norma(mco));
  // lambda por validación temporal: devuelve uno de la rejilla y la curva de error
  const e = U.rgElegirLambda(X, y, idx, 6, 'lasso', 1, 1); assert(e.lambda > 0 && e.cv.length === 25);
  const auto = U.rgAjustar(X, y, idx, 6, { metodo: 'lasso' }); assert(auto.coef[0] > 0.5, 'con lambda elegido conserva la señal');
});

// ---------- datos ----------
t('CSV: separador «;», coma decimal, dd/mm/aaaa, alias de columnas y orden por fecha', () => {
  const tb = U.rgTablaDeCSV('Date;Close;Volume;Mi Columna\n03/01/2020;10,5;100;1\n02/01/2020;10,0;90;2\nmala;1;1;1\n', 'x');
  assert.deepStrictEqual(tb.fechas, ['2020-01-02', '2020-01-03']);
  assert.deepStrictEqual(Array.from(tb.cols.cierre), [10, 10.5]); assert.deepStrictEqual(Array.from(tb.cols.mi_columna), [2, 1]);
  assert.strictEqual(U.rgFechaISO('2021-3-4'), '2021-03-04'); assert.strictEqual(U.rgFechaISO('20210304'), '2021-03-04'); assert.strictEqual(U.rgFechaISO('hola'), null);
  assert.throws(() => U.rgTablaDeCSV('a,b\nx,1\n'), /no reconozco ninguna fecha/);
});
t('descarga: si Stooq pide verificación, usa Yahoo; actualiza de forma incremental y descarta la barra abierta', async () => {
  const f0 = global.fetch, llamadas = [];
  const fs_ = dias(40, '2024-01-01'), ts = fs_.map(d => Date.parse(d + 'T14:30:00Z') / 1000);
  const yahoo = (desde, extraAbierta) => {
    const sel = ts.map((x, i) => i).filter(i => ts[i] >= desde);
    const t2 = sel.map(i => ts[i]), cl = sel.map(i => 100 + i);
    if (extraAbierta) { t2.push(Math.floor(Date.now() / 1000) - 60); cl.push(999); }
    return { chart: { result: [{ meta: { gmtoffset: -18000, currentTradingPeriod: { regular: { start: Math.floor(Date.now() / 1000) - 3600, end: Math.floor(Date.now() / 1000) + 3600 } } }, timestamp: t2,
      indicators: { quote: [{ open: cl, high: cl, low: cl, close: cl, volume: cl.map(() => 1000) }], adjclose: [{ adjclose: cl.map(v => v * factor) }] } }], error: null } };
  };
  let abierta = true, factor = 1;
  global.fetch = async (url) => {
    llamadas.push(String(url));
    if (/stooq/.test(url)) return { ok: true, status: 200, text: async () => '<!DOCTYPE html><html>verify</html>' };
    const p1 = Number(/period1=(\d+)/.exec(url)[1]);
    return { ok: true, status: 200, json: async () => yahoo(p1, abierta) };
  };
  try {
    const r = await U.rgActualizar('PRUEBA', { anios: 5 });
    assert.strictEqual(r.fuente, 'yahoo'); assert.strictEqual(r.filas, 40, 'la barra de hoy, abierta, no se guarda'); assert(/stooq/.test(r.avisos[0]));
    const n0 = llamadas.length, r2 = await U.rgActualizar('PRUEBA', { anios: 5 });
    assert.strictEqual(r2.modo, 'incremental'); assert.strictEqual(r2.filas, 40);
    assert(/query1\.finance\.yahoo\.com/.test(llamadas[n0]) && llamadas.length === n0 + 1, 'la segunda vez va directa a Yahoo y pide solo lo último');
    // un dividendo cambia el histórico ajustado: se baja todo otra vez
    factor = 0.98; const r3 = await U.rgActualizar('PRUEBA', { anios: 5 });
    assert(/completo/.test(r3.modo), r3.modo); assert.strictEqual(llamadas.length, n0 + 3);
    global.fetch = async () => { throw new Error('fetch failed'); };
    await assert.rejects(U.rgActualizar('OTRO'), /Revisa la conexión/);
    assert.throws(() => U.rgSpec({ simbolo: 'AA PL' }), /Símbolo no válido/);
  } finally { global.fetch = f0; }
});

// ---------- sin fuga de futuro ----------
function serieConSenal(n, sem, fuerza) {   // la columna z de hoy anticipa la rentabilidad de pasado mañana (operable con retraso 1)
  const az = azar(sem), z = Array.from({ length: n }, az.n), lp = [Math.log(100), Math.log(100)];
  for (let t = 2; t < n; t++) lp.push(lp[t - 1] + 0.0002 + fuerza * z[t - 2] + 0.01 * az.n());
  return { P: lp.map(Math.exp), z };
}
t('sin fuga: cambiar precios futuros no cambia ni las variables ni las predicciones del pasado', () => {
  const n = 900, f = dias(n), P = paseo(n, 5), V = Array.from({ length: n }, (_, i) => 1000 + (i * 37) % 500), Q = paseo(n, 6);
  U.rgImportarCSV(escribirCSV('fuga.csv', ['fecha', 'cierre', 'volumen'], f.map((d, i) => [d, P[i].toFixed(6), V[i]])), 'FUGA');
  U.rgImportarCSV(escribirCSV('fugax.csv', ['fecha', 'cierre'], f.map((d, i) => [d, Q[i].toFixed(6)])), 'FUGAX');
  const s = U.rgSpecBacktest({ simbolo: 'FUGA', extra: ['FUGAX'], variables: ['ret', 'mm', 'vol', 'rsi', 'volumen', 'rango52', 'calendario'], horizonte: 3, metodo: 'ridge', min_entreno: 200, cada: 25, permutaciones: 0 });
  const D1 = U.rgConstruir(s), k = 700;
  // el objetivo de la fila t es la rentabilidad de t+retraso a t+retraso+h
  const t0 = D1.validas[50]; assert(Math.abs(D1.y[t0] - Math.log(D1.P[t0 + 4] / D1.P[t0 + 1])) < 1e-9);
  assert(!Number.isFinite(D1.y[n - 4]) && Number.isFinite(D1.y[n - 5]), 'el objetivo solo existe si ya se conoce');
  // mismos datos hasta k; a partir de k+1 los precios (y los de la serie extra) son otros
  const P2 = P.map((v, i) => (i > k ? v * (1.5 + Math.sin(i)) : v)), Q2 = Q.map((v, i) => (i > k ? v * 0.3 : v));
  U.rgImportarCSV(escribirCSV('fuga.csv', ['fecha', 'cierre', 'volumen'], f.map((d, i) => [d, P2[i].toFixed(6), V[i] * (i > k ? 9 : 1)])), 'FUGA');
  U.rgImportarCSV(escribirCSV('fugax.csv', ['fecha', 'cierre'], f.map((d, i) => [d, Q2[i].toFixed(6)])), 'FUGAX');
  const D2 = U.rgConstruir(s);
  for (let t = 0; t <= k; t++) for (let j = 0; j < D1.p; j++) if (Number.isFinite(D1.X[t][j]) || Number.isFinite(D2.X[t][j])) assert.strictEqual(D2.X[t][j], D1.X[t][j], 'la variable ' + D1.nombres[j] + ' del día ' + t + ' mira al futuro');
  const w1 = U.rgWalkForward(D1, s), w2 = U.rgWalkForward(D2, s);
  let comparadas = 0;
  for (let t = 0; t <= k; t++) if (Number.isFinite(w1.pred[t])) { assert.strictEqual(w2.pred[t], w1.pred[t], 'la predicción del día ' + t + ' usa datos posteriores'); comparadas++; }
  assert(comparadas > 200, 'se comparan predicciones: ' + comparadas);
  assert(w2.pred[k + 40] !== w1.pred[k + 40], 'y las posteriores sí cambian (la prueba distingue)');
});
t('sin fuga: en un paseo aleatorio el R² fuera de muestra no es positivo de verdad', () => {
  const n = 1800, f = dias(n), P = paseo(n, 11);
  U.rgImportarCSV(escribirCSV('paseo.csv', ['fecha', 'cierre'], f.map((d, i) => [d, P[i].toFixed(6)])), 'PASEO');
  const m = U.rgEntrenar({ simbolo: 'PASEO', metodo: 'mco', horizonte: 1, variables: ['ret', 'mm', 'vol', 'rsi', 'rango52'] });
  assert(m.metricas.fuera_de_muestra.r2_frente_a_media < 0.01, 'R² fuera ' + m.metricas.fuera_de_muestra.r2_frente_a_media);
  assert(m.metricas.fuera_de_muestra.acierto_direccion < 0.56);
  assert(m.avisos.some(a => /no mejora a predecir la media|Newey-West/.test(a)));
  assert(fs.existsSync(path.join(U.REG_DIR, 'modelos', 'paseo-mco-h1.json')));
});

// ---------- backtest ----------
t('simulación: costes por cambio de posición y retraso de ejecución', () => {
  const n = 12, D = { fechas: dias(n), rd: new Float64Array(n).fill(0.01), n };
  D.rd[0] = NaN;
  const pos = Float64Array.from({ length: n }, (_, i) => (i % 2 ? 1 : 0));   // entra y sale cada día
  const s = { retraso: 1, coste_pb: 10, desliz_pb: 0 };
  const sim = U.rgSimular(D, s, pos);
  assert.strictEqual(sim.u0, 1, 'con retraso 1 la primera posición se ejecuta un día después');
  // q[u] = pos[u-1]: 0,1,0,1… → el día que se compra paga 10 pb y gana 1 %; el que se vende paga 10 pb y no gana
  assert(Math.abs(sim.ret[0].r - 0) < 1e-12 && sim.ret[0].q === 0);
  assert(Math.abs(sim.ret[1].r - (0.01 - 0.001)) < 1e-12, 'compra: ' + sim.ret[1].r);
  assert(Math.abs(sim.ret[2].r - (-0.001)) < 1e-12, 'venta: ' + sim.ret[2].r);
  const m = U.rgMetricasCurva(sim.ret, [D.fechas[1], D.fechas[n - 1]], sim.ops);
  assert(m.operaciones >= 4 && m.exposicion > 0.4 && m.exposicion < 0.6);
  const caro = U.rgSimular(D, { ...s, coste_pb: 200 }, pos), mc = U.rgMetricasCurva(caro.ret, [D.fechas[1], D.fechas[n - 1]], caro.ops);
  assert(mc.rentabilidad_total < m.rentabilidad_total, 'más costes, menos rentabilidad');
  assert(caro.ops.filter(o => !o.abierta).every(o => o.resultado < 0), 'con 2 % de coste ninguna operación gana');
});
t('backtest: con señal real supera a comprar y mantener y la permutación lo confirma', () => {
  const n = 1400, f = dias(n), { P, z } = serieConSenal(n, 21, 0.006);
  U.rgImportarCSV(escribirCSV('senal.csv', ['fecha', 'cierre', 'z'], f.map((d, i) => [d, P[i].toFixed(6), z[i].toFixed(6)])), 'SENAL');
  const r = U.rgBacktest({ simbolo: 'SENAL', variables: ['propias', 'ret'], metodo: 'mco', horizonte: 1, retraso: 1, min_entreno: 250, cada: 63, permutaciones: 19, corto: true, coste_pb: 5, desliz_pb: 2 });
  assert(r.estrategia.sharpe > r.comprar_y_mantener.sharpe + 1, 'Sharpe ' + r.estrategia.sharpe + ' vs ' + r.comprar_y_mantener.sharpe);
  assert(r.permutacion.p_valor <= 0.05 + 1e-9, 'p ' + r.permutacion.p_valor);
  assert(r.permutacion.sharpe_barajado_max < r.estrategia.sharpe);
  assert(/significativa/.test(r.veredicto), r.veredicto);
  assert(r.curva.length > 10 && r.curva.length <= 301 && r.curva[0].length === 3);
  // los mismos datos con costes enormes: la ventaja desaparece
  const caro = U.rgBacktest({ simbolo: 'SENAL', variables: ['propias', 'ret'], metodo: 'mco', horizonte: 1, min_entreno: 250, cada: 63, permutaciones: 0, corto: true, coste_pb: 150 });
  assert(caro.estrategia.cagr < r.estrategia.cagr && /No supera|no has hecho la prueba/.test(caro.veredicto), caro.veredicto);
});
t('backtest: sin señal, la permutación dice que puede ser suerte y se cuentan los intentos', () => {
  const r = U.rgBacktest({ simbolo: 'PASEO', variables: ['ret', 'vol'], metodo: 'ridge', horizonte: 5, min_entreno: 400, cada: 42, permutaciones: 9 });
  assert(r.permutacion.n === 9 && r.permutacion.p_valor > 0.05 || /No supera/.test(r.veredicto), r.veredicto + ' p=' + r.permutacion.p_valor);
  assert(r.comprar_y_mantener.exposicion === 1 && r.estrategia.operaciones != null);
  const r2 = U.rgBacktest({ simbolo: 'PASEO', variables: ['ret'], metodo: 'lasso', horizonte: 5, min_entreno: 400, cada: 84, permutaciones: 0 });
  assert(r2.intentos >= 2, 'intentos ' + r2.intentos);
  assert(fs.existsSync(path.join(U.REG_DIR, 'backtests', r2.nombre + '.json')));
  // permutación por bloques: mismos valores, otro orden
  const y = Float64Array.from({ length: 100 }, (_, i) => i), yp = U.rgPermutarY(y, [...Array(100).keys()], 10, U.rgAzar(3));
  assert.deepStrictEqual(Array.from(yp).sort((a, b) => a - b), Array.from(y)); assert.notDeepStrictEqual(Array.from(yp), Array.from(y));
});

// ---------- validar ----------
t('validar de los trabajos: mensajes claros', () => {
  assert.throws(() => T['regresion-datos'].validar({ simbolos: [] }), /al menos un símbolo/);
  assert.throws(() => T['regresion-datos'].validar({ simbolos: 'AAPL', csv: '/no/existe.csv' }), /No existe/);
  assert.deepStrictEqual(T['regresion-datos'].validar({ simbolos: 'aapl, ^vix' }).simbolos, ['AAPL', '^VIX']);
  assert.throws(() => T['regresion-entrenar'].validar({}), /Falta «simbolo»/);
  assert.throws(() => T['regresion-entrenar'].validar({ simbolo: 'AAPL', metodo: 'svm' }), /Método desconocido/);
  assert.throws(() => T['regresion-entrenar'].validar({ simbolo: 'AAPL', horizonte: 0 }), /horizonte/);
  assert.throws(() => T['regresion-entrenar'].validar({ simbolo: 'AAPL', variables: ['magia'] }), /Grupo de variables desconocido/);
  const s = T['regresion-entrenar'].validar({ simbolo: 'aapl', extra: 'SPY,^VIX', metodo: 'Elastic-Net' });
  assert.strictEqual(s.metodo, 'elasticnet'); assert(s.variables.includes('extra')); assert.strictEqual(s.nombre, 'aapl-elasticnet-h5'); assert.strictEqual(s.retraso, 1); assert.strictEqual(s.actualizar, true);
  assert.throws(() => T['regresion-backtest'].validar({ modelo: 'no-existe' }), /No existe el modelo/);
  assert.strictEqual(T['regresion-backtest'].validar({ modelo: 'paseo-mco-h1' }).simbolo, 'PASEO');
  assert.throws(() => T['regresion-cartera'].validar({ accion: 'comprar' }), /Falta el símbolo/);
  assert.throws(() => T['regresion-cartera'].validar({ accion: 'apalancar' }), /no válida/);
  assert.throws(() => T['regresion-predecir'].validar({}), /Elige un modelo/);
  assert(T['regresion-backtest'].gpu === false && T['regresion-backtest'].seccion === 'regresion');
});

// ---------- predecir y cartera ----------
t('predecir: señal de hoy con avisos de datos viejos y sin backtest', async () => {
  U.rgEntrenar({ simbolo: 'SENAL', variables: ['propias', 'ret'], metodo: 'ridge', horizonte: 1, nombre: 'senal-r' });
  const p = await U.rgPredecir('senal-r');
  assert(['largo', 'fuera', 'corto'].includes(p.senal) && Number.isFinite(p.prediccion) && p.fecha_datos === dias(1400).pop());
  assert(p.avisos.some(a => /actualízalos/.test(a)) && p.avisos.some(a => /no tiene backtest/.test(a)));
  await assert.rejects(U.rgPredecir('nada'), /No existe el modelo/);
});
t('cartera simulada: comprar, vender, efectivo, señal sin repetir y comparación con comprar y mantener', async () => {
  let c = await U.rgCartera({ accion: 'crear', saldo: 1000, coste_pb: 10 });
  assert.strictEqual(c.valor_total, 1000); assert(/SIMULADA/.test(c.aviso));
  const precio = (await U.rgPredecir('senal-r')).precio;
  c = await U.rgCartera({ accion: 'comprar', simbolo: 'SENAL', cantidad: 2, motivo: 'prueba' });
  assert(Math.abs(c.efectivo - (1000 - 2 * precio * 1.001)) < 0.02, 'efectivo ' + c.efectivo);
  assert.strictEqual(c.hecho.motivo, 'prueba'); assert.strictEqual(c.hecho.fecha_precio, dias(1400).pop());
  await assert.rejects(U.rgCartera({ accion: 'comprar', simbolo: 'SENAL', cantidad: 1e6 }), /No hay efectivo suficiente/);
  await assert.rejects(U.rgCartera({ accion: 'vender', simbolo: 'PASEO' }), /No hay posición/);
  c = await U.rgCartera({ accion: 'vender', simbolo: 'SENAL', cantidad: 0.5, precio: precio * 2 });
  assert.strictEqual(c.posiciones[0].cantidad, 1.5); assert(c.comprar_y_mantener && c.comprar_y_mantener.simbolo === 'SENAL');
  c = await U.rgCartera({ accion: 'vender', simbolo: 'SENAL' }); assert.strictEqual(c.posiciones.length, 0);
  await assert.rejects(U.rgCartera({ accion: 'crear' }), /confirmar=true/);
  c = await U.rgCartera({ accion: 'crear', confirmar: true, saldo: 5000 }); assert.strictEqual(c.valor_total, 5000);
  const s1 = await U.rgCartera({ accion: 'senal', modelo: 'senal-r', peso: 0.5 }), s2 = await U.rgCartera({ accion: 'senal', modelo: 'senal-r', peso: 0.5 });
  assert(/ya se aplicó/.test(s2.hecho), 'no repite la misma señal');
  if (s1.prediccion.senal === 'largo') assert(Math.abs(s1.invertido / s1.valor_total - 0.5) < 0.01, 'invierte la mitad');
  else assert.strictEqual(s1.invertido, 0);
  const v = await U.rgCartera({ accion: 'valorar' }); assert.strictEqual(v.evolucion.length, 1);
  const d = await U.rgCartera({ accion: 'diario' }); assert(d.total >= 0);
  const inf = U.rgInforme(); assert(/# Informe de regresión/.test(inf) && /no un consejo de inversión/.test(inf) && /Cartera simulada/.test(inf) && /SENAL/.test(inf));
});

// ---------- MCP (como lo usa Claude Code) ----------
function mcp() {
  const p = spawn(process.execPath, [CLIJS, 'mcp'], { env: { ...process.env, HOME, USERPROFILE: HOME, NO_COLOR: '1', ZENAI_HOST: 'http://127.0.0.1:9' }, stdio: ['pipe', 'pipe', 'pipe'] });
  let buf = '', id = 0; const esperando = new Map();
  p.stdout.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); let m; try { m = JSON.parse(l); } catch { continue; } const w = esperando.get(m.id); if (w) { esperando.delete(m.id); w(m); } } });
  const pedir = (method, params) => new Promise(ok => { const n = ++id; esperando.set(n, ok); p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: n, method, params }) + '\n'); });
  return { pedir, cerrar: () => new Promise(ok => { p.on('close', ok); p.stdin.end(); }) };
}
t('MCP: tools/list incluye las herramientas de regresión y se pueden usar con un CSV local', async () => {
  const s = mcp();
  await s.pedir('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'prueba', version: '1' } });
  const l = await s.pedir('tools/list', {}), ts = l.result.tools, nombres = ts.map(x => x.name);
  for (const n of ['zenai_regresion_datos', 'zenai_regresion_variables', 'zenai_regresion_entrenar', 'zenai_regresion_backtest', 'zenai_regresion_predecir', 'zenai_regresion_modelos', 'zenai_regresion_cartera', 'zenai_regresion_informe']) assert(nombres.includes(n), n);
  const ent = ts.find(x => x.name === 'zenai_regresion_datos');
  assert(/Flujo recomendado/.test(ent.description) && /walk-forward/.test(ent.description) && /comprar y mantener/.test(ent.description) && /permutación/.test(ent.description) && /asesoramiento/.test(ent.description));
  assert(ts.filter(x => /regresion/.test(x.name)).every(x => x.inputSchema.type === 'object' && x.description.length > 80));
  const llamar = async (name, args) => { const r = (await s.pedir('tools/call', { name, arguments: args })).result; return { err: r.isError, txt: r.content[0].text }; };
  const n = 900, f = dias(n), P = paseo(n, 31), Q = paseo(n, 32);
  const csvA = escribirCSV('mcp-a.csv', ['Date', 'Close', 'Volume'], f.map((d, i) => [d, P[i].toFixed(4), 1000 + i])), csvB = escribirCSV('mcp-b.csv', ['fecha', 'precio'], f.map((d, i) => [d, Q[i].toFixed(4)]));
  let r = await llamar('zenai_regresion_datos', { csv: csvA, nombre: 'MCPA' }); assert(!r.err, r.txt); assert.strictEqual(JSON.parse(r.txt).series[0].filas, n);
  r = await llamar('zenai_regresion_datos', { csv: csvB, nombre: 'MCPB' }); assert(!r.err, r.txt);
  r = await llamar('zenai_regresion_datos', {}); assert(JSON.parse(r.txt).series.some(x => x.simbolo === 'MCPA'));
  r = await llamar('zenai_regresion_variables', { simbolo: 'MCPA', extra: ['MCPB'] }); assert(!r.err, r.txt); assert(JSON.parse(r.txt).variables.some(v => v.variable === 'MCPB_ret_1d'));
  r = await llamar('zenai_regresion_entrenar', { simbolo: 'MCPA', extra: ['MCPB'], metodo: 'lasso', horizonte: 5, nombre: 'mcp-lasso' }); assert(!r.err, r.txt);
  const m = JSON.parse(r.txt); assert(m.metricas.fuera_de_muestra && m.coeficientes.length > 5 && /backtest/.test(m.siguiente));
  r = await llamar('zenai_regresion_backtest', { modelo: 'mcp-lasso', permutaciones: 2, min_entreno: 300, cada: 63 }); assert(!r.err, r.txt);
  const b = JSON.parse(r.txt); assert(b.veredicto && b.estrategia && b.comprar_y_mantener && b.permutacion.n === 2 && !b.curva && b.curva_resumida.length);
  r = await llamar('zenai_regresion_predecir', { modelo: 'mcp-lasso' }); assert(!r.err, r.txt); assert(JSON.parse(r.txt).senal);
  r = await llamar('zenai_regresion_modelos', {}); assert(JSON.parse(r.txt).modelos.some(x => x.nombre === 'mcp-lasso' && x.backtest));
  r = await llamar('zenai_regresion_cartera', { accion: 'comprar', simbolo: 'MCPA', importe: 100, motivo: 'prueba MCP' }); assert(!r.err, r.txt);
  r = await llamar('zenai_regresion_cartera', { accion: 'comprar', simbolo: 'MCPA' }); assert(r.err && /cantidad.*importe/.test(r.txt));
  r = await llamar('zenai_regresion_informe', {}); assert(!r.err && /mcp-lasso/.test(r.txt));
  r = await llamar('zenai_regresion_backtest', { simbolo: 'NOHAY' }); assert(r.err && /No hay datos de NOHAY/.test(r.txt));
  await s.cerrar();
});
t('CLI: zenai regresion (ayuda, modelos e informe) sin tocar el switch', async () => {
  const o0 = process.stdout.write, trozos = [];
  process.stdout.write = (x) => { trozos.push(String(x)); return true; };
  try { await U.cmdRegresion({}, ['modelos'], {}); await U.cmdRegresion({}, [], {}); await U.cmdRegresion({}, ['cartera', 'ver'], {}); } finally { process.stdout.write = o0; }
  const txt = trozos.join(''); assert(/senal-r/.test(txt) && /zenai regresion datos/.test(txt) && /valor_total/.test(txt));
});
t('archivos de la app: sintaxis, sin emojis', () => {
  const js = fs.readFileSync(path.join(ROOT, 'app', 'zt-regresion.js'), 'utf8');
  new Function(js);
  assert(!/[\u{1F300}-\u{1FAFF}☀-➿]/u.test(js), 'sin emojis');
  assert(/navigator\.clipboard/.test(js) && /No es asesoramiento financiero/.test(js) && /id: 'regresion'/.test(js));
});

(async () => {
  let ok = 0;
  for (const [n, f] of tests) {
    const t0 = Date.now();
    try { await f(); ok++; console.log('  ok  ' + n + '  (' + (Date.now() - t0) + ' ms)'); }
    catch (e) { console.log('  MAL ' + n + '\n      ' + (e && e.stack || e).split('\n').slice(0, 4).join('\n      ')); }
  }
  console.log('\n' + ok + '/' + tests.length + ' pruebas');
  fs.rmSync(HOME, { recursive: true, force: true });
  process.exit(ok === tests.length ? 0 : 1);
})();
