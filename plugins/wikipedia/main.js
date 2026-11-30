// Wikipedia en español. Solo usa api.fetch hacia es.wikipedia.org.
async function obtenerJson(api, url) {
  const r = await api.fetch(url);
  if (r && typeof r.json === 'function') {
    if (r.ok === false) throw new Error('Wikipedia respondió ' + r.status);
    return r.json();
  }
  if (typeof r === 'string') return JSON.parse(r);
  return r;
}

const limpiar = (html) => String(html || '').replace(/<[^>]+>/g, '').replace(/&quot;/g, '"').replace(/&amp;/g, '&');

zenai.herramienta('buscar_wikipedia', async (args, api) => {
  const consulta = String((args && args.consulta) || '').trim();
  if (!consulta) return { error: 'Falta la consulta' };
  const limite = Math.min(10, Math.max(1, Math.round(Number(args.limite) || 5)));
  try {
    const j = await obtenerJson(api,
      'https://es.wikipedia.org/w/api.php?action=query&list=search&format=json&origin=*&utf8=1&srlimit=' + limite +
      '&srsearch=' + encodeURIComponent(consulta));
    const lista = (j.query && j.query.search) || [];
    return { resultados: lista.map((x) => ({ titulo: x.title, fragmento: limpiar(x.snippet) })) };
  } catch (err) {
    return { error: 'No se pudo buscar: ' + err.message };
  }
});

zenai.herramienta('resumen_wikipedia', async (args, api) => {
  const titulo = String((args && args.titulo) || '').trim();
  if (!titulo) return { error: 'Falta el título' };
  try {
    const j = await obtenerJson(api,
      'https://es.wikipedia.org/api/rest_v1/page/summary/' + encodeURIComponent(titulo.replace(/ /g, '_')));
    if (j.type === 'https://mediawiki.org/wiki/HyperSwitch/errors/not_found') return { error: 'No existe el artículo «' + titulo + '»' };
    return {
      titulo: j.title, descripcion: j.description || '', resumen: j.extract || '',
      url: j.content_urls && j.content_urls.desktop ? j.content_urls.desktop.page : undefined,
    };
  } catch (err) {
    return { error: 'No se pudo obtener el artículo: ' + err.message };
  }
});
