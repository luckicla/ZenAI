// El tiempo: Open-Meteo (gratis, sin clave). Solo usa api.fetch.
const CODIGOS = {
  0: 'despejado', 1: 'mayormente despejado', 2: 'parcialmente nublado', 3: 'nublado',
  45: 'niebla', 48: 'niebla con escarcha', 51: 'llovizna ligera', 53: 'llovizna', 55: 'llovizna intensa',
  61: 'lluvia ligera', 63: 'lluvia', 65: 'lluvia fuerte', 71: 'nieve ligera', 73: 'nieve', 75: 'nieve fuerte',
  80: 'chubascos ligeros', 81: 'chubascos', 82: 'chubascos fuertes', 95: 'tormenta', 96: 'tormenta con granizo', 99: 'tormenta fuerte con granizo',
};

// api.fetch puede devolver una respuesta tipo fetch o ya el JSON: se admiten ambas.
async function obtenerJson(api, url) {
  const r = await api.fetch(url);
  if (r && typeof r.json === 'function') {
    if (r.ok === false) throw new Error('El servicio respondió ' + r.status);
    return r.json();
  }
  if (typeof r === 'string') return JSON.parse(r);
  return r;
}

zenai.herramienta('tiempo_ciudad', async (args, api) => {
  const ciudad = String((args && args.ciudad) || '').trim();
  if (!ciudad) return { error: 'Falta la ciudad' };
  const dias = Math.min(7, Math.max(1, Math.round(Number(args.dias) || 3)));
  try {
    const geo = await obtenerJson(api,
      'https://geocoding-api.open-meteo.com/v1/search?count=1&language=es&format=json&name=' + encodeURIComponent(ciudad));
    const lugar = geo && geo.results && geo.results[0];
    if (!lugar) return { error: 'No encuentro la ciudad «' + ciudad + '»' };
    const url = 'https://api.open-meteo.com/v1/forecast?latitude=' + lugar.latitude + '&longitude=' + lugar.longitude +
      '&current=temperature_2m,apparent_temperature,relative_humidity_2m,precipitation,weather_code,wind_speed_10m' +
      '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum' +
      '&timezone=auto&forecast_days=' + dias;
    const t = await obtenerJson(api, url);
    const c = t.current || {};
    const d = t.daily || {};
    return {
      lugar: [lugar.name, lugar.admin1, lugar.country].filter(Boolean).join(', '),
      ahora: {
        temperatura_c: c.temperature_2m, sensacion_c: c.apparent_temperature, humedad_pct: c.relative_humidity_2m,
        viento_kmh: c.wind_speed_10m, lluvia_mm: c.precipitation, cielo: CODIGOS[c.weather_code] || 'desconocido',
      },
      prevision: (d.time || []).map((dia, i) => ({
        dia, cielo: CODIGOS[d.weather_code[i]] || 'desconocido',
        max_c: d.temperature_2m_max[i], min_c: d.temperature_2m_min[i], lluvia_mm: d.precipitation_sum[i],
      })),
    };
  } catch (err) {
    return { error: 'No se pudo consultar el tiempo: ' + err.message };
  }
});
