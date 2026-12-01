'use strict';
// Traduce los errores de Ollama (/api/chat, /api/pull, /api/create…) a mensajes en español con qué hacer.
// traducir(mensaje, { status, accion: 'chat'|'pull'|'create', modelo }) → { error, code, detalle }
// El texto original queda en «detalle». OJO: el aviso de «think» conserva esa palabra: la interfaz la usa para reintentar sin pensar.

// <<sync:errores
const num = s => String(s || '').replace(',', '.');

function traducir(msg, o = {}) {
  const raw = String(msg == null ? '' : (msg.message != null ? msg.message : msg)).trim();
  const causa = msg && msg.cause ? ' ' + (msg.cause.code || '') + ' ' + (msg.cause.message || '') : '';
  const t = raw + causa, modelo = o.modelo || '', pull = o.accion === 'pull', st = o.status || (msg && msg.status) || 0;
  const q = modelo ? '«' + modelo + '»' : 'el modelo';
  const r = (error, code) => ({ error, code, detalle: raw });
  let m;

  if (/AbortError|context canceled|aborted|cancelled by user/i.test(t) && !/memory|timeout|timed out/i.test(t)) return r('Cancelado.', 'cancelado');
  if (/no space left|disk full|not enough space|ENOSPC/i.test(t)) return r('No queda espacio en el disco. Libera espacio y vuelve a intentarlo.', 'disco_lleno');
  if (/does not support thinking|think.*not supported|\bthink\b.*(unsupported|not support)/i.test(t)) return r('Este modelo no admite el modo «think» (razonamiento). Prueba sin él.', 'sin_think');
  if (/does not support tools|tools? (are )?not supported|doesn'?t support tools/i.test(t)) return r('Este modelo no admite herramientas. Elige uno con herramientas (qwen2.5, llama3.1, qwen3…).', 'sin_herramientas');
  if ((m = /requires more system memory \(([\d.,]+ ?\w+)\) than is available \(([\d.,]+ ?\w+)\)/i.exec(t)))
    return r('Al modelo le falta memoria: necesita ' + num(m[1]) + ' y hay ' + num(m[2]) + ' libres. Cierra otras apps, baja el contexto o elige un modelo más pequeño.', 'sin_memoria');
  if (/more (system )?memory|out of memory|failed to allocate|cudaMalloc|insufficient memory|not enough memory|unable to allocate|ggml_(backend_)?alloc|oom/i.test(t))
    return r('Se ha quedado sin memoria. Cierra otras apps, baja el contexto o elige un modelo más pequeño.', 'sin_memoria');
  if (/image|vision|multimodal|clip/i.test(t) && /(not support|does not|missing|unsupported|cannot|can't|failed)/i.test(t)) return r('Este modelo no sabe ver imágenes. Elige uno con visión (llava, llama3.2-vision, qwen2.5vl…).', 'sin_vision');
  if (/invalid (model )?name|invalid model|repository name must|invalid.*reference/i.test(t)) return r('El nombre del modelo no es válido. Revisa que esté bien escrito (ejemplo: llama3.2:3b).', 'nombre_invalido');
  if (/unauthorized|pull access denied|\b40[13]\b|forbidden|denied/i.test(t) && !/No such file/i.test(t)) return r('No tienes permiso para bajar ' + q + ' (puede ser privado o necesitar inicio de sesión).', 'sin_permiso');

  // el motor (Ollama) no responde: «fetch failed» + ECONNREFUSED, o se cortó la conexión con él
  const redRegistro = /registry\.ollama|dial tcp|no such host|lookup .*(registry|ollama\.com|huggingface|hf\.co)|TLS handshake|i\/o timeout|network is unreachable|certificate|proxy|x509|connection reset by peer|unexpected EOF|EOF$|\bEOF\b.*(pull|download|blob)|stalled/i.test(t);
  if (pull && redRegistro) return r('No hay conexión con internet o con el servidor de modelos. Se reintentará al volver la red.', 'sin_red');
  if (!pull && /\bEOF\b/.test(t)) return r('El modelo se ha parado. Suele ser falta de memoria: prueba con un contexto menor, cierra otras apps o elige un modelo más pequeño.', 'modelo_parado');
  if (/ECONNREFUSED|ECONNRESET|EPIPE|connection refused|fetch failed|socket hang up|other side closed|UND_ERR_(SOCKET|CONNECT|CLOSED)|ENOTFOUND 127|network error/i.test(t))
    return r('El motor no responde. Comprueba que Ollama está encendido (el indicador de la barra lateral) y vuelve a intentarlo.', 'motor');
  if (/TimeoutError|timed out|timeout|deadline exceeded/i.test(t)) return r(pull ? 'La descarga tardó demasiado en responder. Inténtalo de nuevo.' : 'El motor tardó demasiado en responder. Puede estar cargando el modelo: espera un poco y reintenta.', 'tiempo');

  // modelo inexistente
  if ((m = /model ['"“]?([^'"”\s]+(?:\s[^'"”\s]+)*?)['"”]? not found|pull model manifest: file does not exist|try pulling it first|manifest.*(not found|unknown)|file does not exist/i.exec(t)) || (st === 404 && /model/i.test(t))) {
    const nom = (m && m[1] && !/^pull/.test(m[1]) ? m[1] : modelo) || '';
    const qq = nom ? '«' + nom + '»' : 'El modelo';
    return pull
      ? r('No existe ' + qq + ' en la biblioteca de Ollama. Revisa el nombre y la etiqueta (por ejemplo llama3.2:3b).', 'modelo_no_encontrado')
      : r(qq + ' no está instalado. Bájalo desde «Modelos» (o con «zenai bajar ' + (nom || 'modelo') + '»).', 'modelo_no_encontrado');
  }
  // el proceso del modelo murió a mitad (casi siempre por memoria)
  if (/runner has unexpectedly stopped|runner process (has terminated|no longer running)|exit status|signal: (killed|abort|segmentation)|terminated unexpectedly|llama runner|model runner|SIGKILL|segfault/i.test(t))
    return r('El modelo se ha parado. Suele ser falta de memoria: prueba con un contexto menor, cierra otras apps o elige un modelo más pequeño.', 'modelo_parado');
  if (/context length|exceeds (the )?(context|max)|too long|prompt.*too large|input length/i.test(t)) return r('La conversación es demasiado larga para el contexto del modelo. Empieza un chat nuevo o resume lo anterior.', 'contexto');
  if (st === 503 || /server busy|too many requests|overloaded|\b429\b/i.test(t)) return r('Ollama está ocupado con otra petición. Espera unos segundos y reintenta.', 'ocupado');
  if (/unsupported|not implemented/i.test(t) && /architecture|model|format|gguf/i.test(t)) return r('Esta versión de Ollama no puede cargar ese modelo. Actualiza Ollama.', 'modelo_no_soportado');
  if (/(invalid|unknown|unsupported).*(gguf|adapter|architecture)|bad (magic|gguf)|failed to (load|read).*(gguf|model)|unable to load model/i.test(t))
    return r('No se pudo cargar el modelo (archivo dañado o formato no compatible). Prueba a bajarlo de nuevo.', 'modelo_corrupto');

  if (!raw) return r(st ? 'El motor respondió con un error (' + st + ').' : 'Error desconocido del motor.', 'desconocido');
  // ya está en español (nuestros propios mensajes): se deja tal cual
  if (/[áéíóúñ¿¡]|^(No |El |La |Falta|Elige|Sin )/.test(raw) && !/\b(error|failed|invalid)\b/i.test(raw)) return r(raw, 'desconocido');
  return r('Error del motor: ' + raw.replace(/\s+/g, ' ').slice(0, 300), 'desconocido');
}
// sync:errores>>

module.exports = { traducir };
