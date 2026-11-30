// Fecha y hora: usa solo Date e Intl (sin permisos).
function leerFecha(texto) {
  if (!texto) return new Date();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(texto).trim());
  if (!m) throw new Error('Formato de fecha no válido, usa AAAA-MM-DD');
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  if (isNaN(d.getTime())) throw new Error('Fecha no válida');
  return d;
}

function largo(d, zona) {
  const opciones = { dateStyle: 'full', timeZone: zona, timeZoneName: undefined };
  if (!zona) delete opciones.timeZone;
  return new Intl.DateTimeFormat('es-ES', opciones).format(d);
}

zenai.herramienta('fecha_hora_actual', async (args) => {
  const ahora = new Date();
  const zona = (args && args.zona_horaria) || Intl.DateTimeFormat().resolvedOptions().timeZone;
  try {
    const hora = new Intl.DateTimeFormat('es-ES', { timeStyle: 'medium', timeZone: zona }).format(ahora);
    return { fecha: largo(ahora, zona), hora, zona_horaria: zona, iso: ahora.toISOString() };
  } catch (err) {
    return { error: 'Zona horaria no válida: ' + zona };
  }
});

zenai.herramienta('calcular_fechas', async (args) => {
  try {
    const a = args || {};
    const inicio = leerFecha(a.fecha);
    const dia = 86400000;
    if (a.hasta) {
      const fin = leerFecha(a.hasta);
      const dias = Math.round((fin - inicio) / dia);
      return { dias, desde: inicio.toISOString().slice(0, 10), hasta: fin.toISOString().slice(0, 10) };
    }
    if (typeof a.sumar_dias === 'number') {
      const r = new Date(inicio.getTime() + a.sumar_dias * dia);
      return { resultado: r.toISOString().slice(0, 10), texto: largo(r, 'UTC') };
    }
    return { error: 'Indica «hasta» o «sumar_dias»' };
  } catch (err) {
    return { error: err.message };
  }
});
