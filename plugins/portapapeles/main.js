// Portapapeles: solo lectura mediante api.portapapeles.leer().
zenai.herramienta('leer_portapapeles', async (args, api) => {
  const max = Math.min(50000, Math.max(100, Math.round(Number(args && args.max_caracteres) || 8000)));
  try {
    const texto = await api.portapapeles.leer();
    if (!texto || !String(texto).trim()) return { vacio: true, aviso: 'El portapapeles está vacío o no tiene texto' };
    const t = String(texto);
    return { texto: t.slice(0, max), caracteres: t.length, recortado: t.length > max };
  } catch (err) {
    return { error: 'No se pudo leer el portapapeles: ' + err.message };
  }
});
