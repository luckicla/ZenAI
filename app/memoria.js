'use strict';
// ZenAI: gestión de RAM. Lógica pura (sin Electron) del contrato v1.1 › Memoria.
// El CLI (cli/zenai.js) lleva una copia idéntica de estas funciones; mismas reglas, mismos resultados.
const GB = 1024 ** 3;                              // «GB» de RAM = GiB (lo que muestra el sistema)
const KV_B = { f16: 2, q8: 1, q4: 0.5 };           // bytes por valor de la caché KV
const KV_ENV = { f16: 'f16', q8: 'q8_0', q4: 'q4_0' };
const kvOk = k => (k === 'q4' || k === 'f16' ? k : 'q8');

// parámetros del modelo a partir de /api/show (model_info)
function leerModelo(info) {
  info = info || {};
  const arch = info['general.architecture'];
  const get = suf => {
    const pre = arch && info[arch + '.' + suf];
    if (pre != null) return pre;
    const k = Object.keys(info).find(x => x.endsWith('.' + suf));
    return k ? info[k] : undefined;
  };
  const num = v => (Array.isArray(v) ? Math.max(...v.map(Number).filter(Number.isFinite), 0) : Number(v)) || 0;
  const capas = num(get('block_count')), heads = num(get('attention.head_count'));
  const kvHeads = num(get('attention.head_count_kv')) || heads, emb = num(get('embedding_length'));
  const kl = num(get('attention.key_length')), vl = num(get('attention.value_length'));
  const hd = emb && heads ? emb / heads : 0;
  return { capas, heads, kvHeads, emb, ctxMax: num(get('context_length')), kLen: kl || hd, vLen: vl || kl || hd, params: Number(info['general.parameter_count']) || 0 };
}
// bytes de KV por token = 2·capas·kv_heads·(emb/heads)·B   (con key/value_length propios si el modelo los trae)
function kvBytesToken(m, kv) {
  if (!m.capas || !m.kvHeads || !m.kLen) return 0;
  return m.capas * m.kvHeads * (m.kLen + m.vLen) * KV_B[kvOk(kv)];
}
// RAM utilizable para modelo + caché: total·0.8 (o MemAvailable si es mayor) − margen del sistema (1.5 GB)
function ramUtil(ramTotal, memAvail) { return Math.max(ramTotal * 0.8, memAvail || 0) - 1.5 * GB; }
// num_ctx = min(context_length, disponible/bytes_por_token), a múltiplo de 1024 hacia abajo, mínimo 2048; Ahorro: tope 8192
function numCtx({ m, kv, ramTotal, memAvail, modeloBytes, ahorro }) {
  const bt = kvBytesToken(m, kv);
  if (!bt) return null;
  const disp = ramUtil(ramTotal, memAvail) - (modeloBytes || 0);
  let n = Math.floor(Math.min(m.ctxMax || 4096, disp / bt) / 1024) * 1024;
  n = Math.max(2048, n);
  return ahorro ? Math.min(n, 8192) : n;
}
// «Cabe / Justo / No cabe» de una variante del catálogo (ram_gb = RAM aprox. con contexto 4k en q4)
function encaja(ramGb, ramTotal, memAvail) {
  const u = ramUtil(ramTotal, memAvail) / GB;
  if (!(ramGb > 0)) return 'justo';
  return ramGb <= u * 0.75 ? 'cabe' : ramGb <= u ? 'justo' : 'nocabe';
}
module.exports = { GB, KV_B, KV_ENV, kvOk, leerModelo, kvBytesToken, ramUtil, numCtx, encaja };
