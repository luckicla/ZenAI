'use strict';
// ZenAI · Entrenar · Inicio: cuánto se puede entrenar con la memoria que hay. Función pura, sin dependencias.
// Se usa en el navegador (window.ZTPlan) y en las pruebas (require).
//
// Cómo se estima la VRAM (en GB, 1 GB = 2^30 bytes):
//   pesos       QLoRA 4 bits: ~0,57 bytes por parámetro (NF4 + constantes de cuantización; embeddings en 16 bits).
//               LoRA 16 bits: 2 bytes por parámetro (bf16/fp16).
//   LoRA        parámetros del adaptador ≈ capas × 21,5 × ancho × rango (q, k, v, o, gate, up y down con r = 16).
//               Cada uno guarda peso y gradiente en fp32 (8 bytes) y el optimizador adamw de 8 bits (2 bytes).
//   activaciones con gradient checkpointing (el modo de Unsloth) solo se guarda la entrada de cada capa
//               (contexto × ancho × 2 bytes × capas, con el desvío a RAM de Unsloth, la mitad), más una capa
//               recalculándose (~24 × contexto × ancho × 2 bytes) y los logits (contexto × vocabulario × 3 bytes).
//   fijo        ~0,7 GB del contexto de CUDA y fragmentación.
//   Abliteration: carga el modelo entero en 16 bits (2 bytes por parámetro) con frases cortas; lo que no cabe
//               en la gráfica pasa a la RAM (device_map="auto"), más lento pero funciona.
// Es una estimación con lote de 1 y acumulación de gradiente: dentro del 15 % en las pruebas con Unsloth,
// pero el consumo real cambia con el modelo, el rango de LoRA y la versión de la librería.

// capas, ancho, vocabulario de un modelo típico de cada tamaño (Qwen2.5 / Llama 3)
(() => {   // en una función: en la app, «api» ya es window.api y no se puede redeclarar en el ámbito global
const TAMANOS = [
  { id: '0.5b', nombre: '0,5B', params: 0.5, capas: 24, ancho: 896, vocab: 152000 },
  { id: '1.5b', nombre: '1,5B', params: 1.5, capas: 28, ancho: 1536, vocab: 152000 },
  { id: '3b', nombre: '3B', params: 3.1, capas: 36, ancho: 2048, vocab: 152000 },
  { id: '8b', nombre: '7-8B', params: 8, capas: 32, ancho: 4096, vocab: 128000 },
  { id: '14b', nombre: '14B', params: 14.7, capas: 48, ancho: 5120, vocab: 152000 },
  { id: '32b', nombre: '32B', params: 32.5, capas: 64, ancho: 5120, vocab: 152000 },
  { id: '70b', nombre: '70B', params: 70.6, capas: 80, ancho: 8192, vocab: 128000 },
];
const CONTEXTOS = [512, 1024, 2048, 4096, 8192, 16384, 32768];
const GB = 1073741824, FIJO = 0.7, RANGO = 16;

function vramEntrenar(tam, metodo, ctx, rango) {
  const r = rango || RANGO, pesos = tam.params * 1e9 * (metodo === 'qlora' ? 0.57 : 2) / GB;
  const lora = tam.capas * 21.5 * tam.ancho * r * 10 / GB;
  const act = ctx * (tam.capas * tam.ancho * 2 * 0.5 + 24 * tam.ancho * 2 + tam.vocab * 3) / GB;
  return pesos + lora + act + FIJO;
}
const vramAblit = tam => tam.params * 1e9 * 2 / GB + 1.5;

// hw = { gpu: { marca, vram_gb, unificada }, ram: { total_gb } } (lo que devuelve ZT.equipo().hw); sin gpu = solo CPU
// → { motivo: 'nvidia' | 'mac' | 'sin-nvidia', vram, ram, filas: [{ tam, qlora, lora, ablit }] }
//   cada celda: { nivel: 'si' | 'justo' | 'no', ctx (máximo cómodo, 0 si no cabe), vram (GB para ese contexto, o los mínimos si no cabe) }
function planificar(hw) {
  const g = hw && hw.gpu, ram = (hw && hw.ram && hw.ram.total_gb) || 0;
  const nvidia = !!(g && !g.unificada && (g.marca === 'nvidia' || /nvidia|geforce|rtx|gtx|quadro|tesla/i.test(g.nombre || '')) && g.vram_gb > 0);
  const motivo = nvidia ? 'nvidia' : g && g.unificada ? 'mac' : 'sin-nvidia';
  const vram = nvidia ? g.vram_gb : 0, util = vram * 0.95;       // el escritorio y el controlador se quedan un poco
  const filas = TAMANOS.map(tam => {
    const celda = metodo => {
      if (!nvidia) return { nivel: 'no', ctx: 0, vram: +vramEntrenar(tam, metodo, 512).toFixed(1) };
      // «cómodo»: con un 10 % de margen; si solo cabe pegado al límite, es «justo»
      let comodo = 0, limite = 0;
      for (const c of CONTEXTOS) { const v = vramEntrenar(tam, metodo, c); if (v <= util * 0.9) comodo = c; if (v <= util) limite = c; }
      const ctx = comodo >= 2048 ? comodo : limite;
      return { nivel: comodo >= 2048 ? 'si' : limite >= 512 ? 'justo' : 'no', ctx, vram: +vramEntrenar(tam, metodo, ctx || 512).toFixed(1) };
    };
    const necesita = vramAblit(tam);
    let ablit;
    if (nvidia) ablit = necesita <= util ? { nivel: 'si', ctx: 0, vram: +necesita.toFixed(1) } : necesita <= util + ram * 0.6 ? { nivel: 'justo', ctx: 0, vram: +necesita.toFixed(1) } : { nivel: 'no', ctx: 0, vram: +necesita.toFixed(1) };
    else ablit = necesita - 1.5 <= ram * 0.6 ? { nivel: 'justo', ctx: 0, vram: +necesita.toFixed(1) } : { nivel: 'no', ctx: 0, vram: +necesita.toFixed(1) };   // por CPU: sin gráfica va, muy lento
    return { tam, qlora: celda('qlora'), lora: celda('lora'), ablit };
  });
  return { motivo, vram, ram, filas };
}
// frase corta para una celda
const textoCelda = (c, ablit) => c.nivel === 'no' ? 'No' : ablit ? (c.nivel === 'si' ? 'Sí' : 'Justo (usa la RAM, lento)') : (c.nivel === 'si' ? 'Sí' : 'Justo') + ' · ' + (c.ctx >= 1024 ? c.ctx / 1024 + 'k' : c.ctx) + ' de contexto';

const api = { TAMANOS, CONTEXTOS, vramEntrenar, vramAblit, planificar, textoCelda };
if (typeof module === 'object' && module.exports) module.exports = api; else window.ZTPlan = api;
})();
