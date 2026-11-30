// Calculadora: analizador propio (sin eval ni Function).
const FUNCIONES = {
  sqrt: Math.sqrt, abs: Math.abs, sin: Math.sin, cos: Math.cos, tan: Math.tan,
  ln: Math.log, log: Math.log10, exp: Math.exp, round: Math.round,
  floor: Math.floor, ceil: Math.ceil, min: Math.min, max: Math.max,
};
const CONSTANTES = { pi: Math.PI, e: Math.E };

function tokenizar(texto) {
  const tokens = [];
  const re = /\s*(\d+(?:[.,]\d+)?(?:e[+-]?\d+)?|[a-zA-Z_]+|[-+*\/%^(),])/gy;
  let pos = 0;
  while (pos < texto.length) {
    re.lastIndex = pos;
    const m = re.exec(texto);
    if (!m) {
      if (/^\s*$/.test(texto.slice(pos))) break;
      throw new Error('Carácter no válido cerca de «' + texto.slice(pos, pos + 5).trim() + '»');
    }
    tokens.push(m[1]);
    pos = re.lastIndex;
  }
  return tokens;
}

function evaluar(texto) {
  const t = tokenizar(texto.replace(/×/g, '*').replace(/÷/g, '/'));
  let i = 0;
  const ver = () => t[i];
  const tomar = () => t[i++];

  function expr() {
    let v = term();
    while (ver() === '+' || ver() === '-') {
      const op = tomar();
      const d = term();
      v = op === '+' ? v + d : v - d;
    }
    return v;
  }
  function term() {
    let v = unario();
    while (ver() === '*' || ver() === '/' || ver() === '%') {
      const op = tomar();
      const d = unario();
      if ((op === '/' || op === '%') && d === 0) throw new Error('División entre cero');
      v = op === '*' ? v * d : op === '/' ? v / d : v % d;
    }
    return v;
  }
  function unario() {
    if (ver() === '-') { tomar(); return -unario(); }
    if (ver() === '+') { tomar(); return unario(); }
    return potencia();
  }
  function potencia() {
    const base = atomo();
    if (ver() === '^') { tomar(); return Math.pow(base, unario()); }
    return base;
  }
  function atomo() {
    const x = tomar();
    if (x === undefined) throw new Error('Expresión incompleta');
    if (/^\d/.test(x)) return parseFloat(x.replace(',', '.'));
    if (x === '(') {
      const v = expr();
      if (tomar() !== ')') throw new Error('Falta cerrar un paréntesis');
      return v;
    }
    const nombre = x.toLowerCase();
    if (nombre in CONSTANTES && ver() !== '(') return CONSTANTES[nombre];
    if (nombre in FUNCIONES) {
      if (tomar() !== '(') throw new Error('Falta «(» tras ' + nombre);
      const args = [];
      if (ver() !== ')') {
        args.push(expr());
        while (ver() === ',') { tomar(); args.push(expr()); }
      }
      if (tomar() !== ')') throw new Error('Falta cerrar un paréntesis');
      return FUNCIONES[nombre](...args);
    }
    throw new Error('No entiendo «' + x + '»');
  }

  const resultado = expr();
  if (i < t.length) throw new Error('Sobra «' + t[i] + '»');
  return resultado;
}

zenai.herramienta('calcular', async (args) => {
  const texto = String((args && args.expresion) || '').trim();
  if (!texto) return { error: 'Falta la expresión' };
  if (texto.length > 500) return { error: 'Expresión demasiado larga' };
  try {
    const valor = evaluar(texto);
    if (!Number.isFinite(valor)) return { error: 'El resultado no es un número finito' };
    return { expresion: texto, resultado: Number(valor.toPrecision(14)) };
  } catch (err) {
    return { error: err.message };
  }
});
