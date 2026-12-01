'use strict';
// ZenAI · qué hay en este equipo (gráfica, VRAM, RAM y su velocidad) y cuánto correría cada modelo.
// Generar texto está limitado por la memoria: por cada palabra hay que leer los pesos «activos» del modelo.
// tokens/s ≈ eficiencia / (bytes en VRAM / ancho de banda de la VRAM + bytes en RAM / ancho de banda de la RAM).
const os = require('os');
const { execFile } = require('child_process');

const run = (cmd, args, timeout = 8000) => new Promise(res => {
  try { execFile(cmd, args, { windowsHide: true, timeout, maxBuffer: 4 * 1024 * 1024 }, (e, so) => res(e ? '' : String(so || ''))); } catch { res(''); }
});

// ancho de banda de la memoria de vídeo (GB/s) de las gráficas más comunes; las de portátil, un 80 % (Max-Q, menos)
const BW_GPU = [
  [/5090/, 1792], [/5080/, 960], [/5070 ?ti/, 896], [/5070/, 672], [/5060 ?ti/, 448], [/5060/, 448],
  [/4090/, 1008], [/4080 ?super/, 736], [/4080/, 717], [/4070 ?ti ?super/, 672], [/4070 ?ti/, 504], [/4070 ?super/, 504], [/4070/, 504], [/4060 ?ti/, 288], [/4060/, 272], [/4050/, 192],
  [/3090 ?ti/, 1008], [/3090/, 936], [/3080 ?ti/, 912], [/3080/, 760], [/3070 ?ti/, 608], [/3070/, 448], [/3060 ?ti/, 448], [/3060/, 360], [/3050/, 224],
  [/2080 ?ti/, 616], [/2080 ?super/, 496], [/2080/, 448], [/2070 ?super/, 448], [/2070/, 448], [/2060 ?super/, 448], [/2060/, 336],
  [/1660 ?ti/, 288], [/1660 ?super/, 336], [/1660/, 192], [/1650/, 128], [/1080 ?ti/, 484], [/1080/, 320], [/1070/, 256], [/1060/, 192],
  [/a100/, 1555], [/h100/, 2000], [/l4\b/, 300], [/t4\b/, 320], [/a4000/, 448], [/a5000/, 768], [/a6000/, 768],
  [/7900 ?xtx/, 960], [/7900/, 800], [/7800/, 624], [/7700/, 432], [/7600/, 288], [/6950/, 576], [/6900/, 512], [/6800/, 512], [/6700/, 384], [/6600/, 224],
  [/arc a770/, 512], [/arc a750/, 512], [/arc b580/, 456],
];
// Apple: memoria unificada (GB/s)
const BW_APPLE = [[/m4 max/, 546], [/m4 pro/, 273], [/m4/, 120], [/m3 max/, 400], [/m3 pro/, 150], [/m3/, 100], [/m2 ultra/, 800], [/m2 max/, 400], [/m2 pro/, 200], [/m2/, 100], [/m1 ultra/, 800], [/m1 max/, 400], [/m1 pro/, 200], [/m1/, 68]];

function bwGpu(nombre, vramGb) {
  const n = String(nombre || '').toLowerCase();
  const f = BW_GPU.find(([re]) => re.test(n));
  let bw = f ? f[1] : Math.min(300, Math.max(100, (vramGb || 4) * 40));
  if (/laptop|mobile|max-q|notebook/.test(n)) bw *= /max-q/.test(n) ? 0.75 : 0.85;
  return Math.round(bw);
}
const bwApple = chip => { const n = String(chip || '').toLowerCase(), f = BW_APPLE.find(([re]) => re.test(n)); return f ? f[1] : 100; };
// RAM: MT/s × 8 bytes × canales
const bwRam = (mts, canales) => Math.round((mts || 2666) * 8 * Math.max(1, Math.min(canales || 2, 8)) / 1000 * 10) / 10;
const TIPO_RAM = { 20: 'DDR', 21: 'DDR2', 24: 'DDR3', 26: 'DDR4', 34: 'DDR5', 35: 'LPDDR5' };

async function detectar() {
  const plat = process.platform, cpus = os.cpus() || [];
  const hw = { cpu: { nombre: (cpus[0] && cpus[0].model || '').replace(/\s+/g, ' ').trim(), hilos: cpus.length }, gpu: null, ram: { total_gb: +(os.totalmem() / 1073741824).toFixed(1), mts: 0, tipo: '', modulos: 0, canales: 0, bw_gbs: 0, estimada: true } };
  // NVIDIA (Windows y Linux)
  const nv = await run('nvidia-smi', ['--query-gpu=name,memory.total', '--format=csv,noheader,nounits']);
  if (nv.trim()) {
    const [nombre, mem] = nv.trim().split(/\r?\n/)[0].split(',').map(s => s.trim());
    const vram = +(Number(mem) / 1024).toFixed(1);
    hw.gpu = { nombre, marca: 'nvidia', vram_gb: vram, bw_gbs: bwGpu(nombre, vram), aceleracion: true };
  }
  if (plat === 'darwin') {
    const chip = (await run('sysctl', ['-n', 'machdep.cpu.brand_string'])).trim();
    if (/apple/i.test(chip)) { hw.gpu = { nombre: chip + ' (memoria unificada)', marca: 'apple', vram_gb: hw.ram.total_gb, bw_gbs: bwApple(chip), aceleracion: true, unificada: true }; hw.ram.bw_gbs = bwApple(chip); hw.ram.estimada = false; }
    else if (!hw.gpu) hw.gpu = null;           // Mac Intel: sin aceleración útil en Ollama
  }
  if (plat === 'win32') {
    const ps = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      'Get-CimInstance Win32_PhysicalMemory | Select-Object Capacity,Speed,ConfiguredClockSpeed,SMBIOSMemoryType | ConvertTo-Json -Compress; "@@"; Get-CimInstance Win32_VideoController | Select-Object Name | ConvertTo-Json -Compress'], 15000);
    const [mem, vid] = ps.split('@@');
    try {
      const l = [].concat(JSON.parse(mem.trim()) || []);
      if (l.length) {
        hw.ram.modulos = l.length;
        hw.ram.mts = Math.max(...l.map(m => +m.ConfiguredClockSpeed || +m.Speed || 0));
        hw.ram.tipo = TIPO_RAM[l[0].SMBIOSMemoryType] || '';
        hw.ram.max_mts = Math.max(...l.map(m => +m.Speed || 0));
        hw.ram.estimada = !hw.ram.mts;
      }
    } catch {}
    if (!hw.gpu) { try { const v = [].concat(JSON.parse((vid || '').trim()) || []).map(x => x.Name).filter(n => n && !/basic|remote|virtual/i.test(n)); if (v.length) hw.gpu = { nombre: v[0], marca: /radeon|amd/i.test(v[0]) ? 'amd' : /intel/i.test(v[0]) ? 'intel' : 'otra', vram_gb: 0, bw_gbs: 0, aceleracion: false }; } catch {} }
  }
  if (plat === 'linux' && !hw.gpu) {
    const l = await run('sh', ['-c', 'lspci 2>/dev/null | grep -iE "vga|3d controller"']);
    const m = l.split('\n').map(s => s.split(': ').slice(1).join(': ')).find(Boolean);
    if (m) hw.gpu = { nombre: m.trim(), marca: /amd|radeon/i.test(m) ? 'amd' : /intel/i.test(m) ? 'intel' : 'otra', vram_gb: 0, bw_gbs: 0, aceleracion: false };
  }
  if (!hw.ram.bw_gbs) {
    hw.ram.canales = hw.ram.modulos ? Math.min(2, hw.ram.modulos) : 2;   // en un PC normal, 2 o 4 módulos = doble canal
    hw.ram.bw_gbs = bwRam(hw.ram.mts || (hw.ram.tipo === 'DDR5' ? 4800 : 2666), hw.ram.canales);
  }
  return hw;
}

// ---------- estimación por modelo ----------
const ACTIVOS = [[/gpt-oss.*120b/i, 5.1 / 117], [/gpt-oss/i, 3.6 / 21], [/qwen3[^:]*:30b|a3b/i, 3.3 / 30.5], [/qwen3[^:]*:235b|a22b/i, 22 / 235], [/mixtral/i, 13 / 47], [/deepseek-v|deepseek-r1:671/i, 37 / 671]];
function fraccionActiva(v) {
  const t = String((v && v.tag) || ''), p = String((v && v.params) || '');
  const a = ACTIVOS.find(([re]) => re.test(t));
  if (a) return a[1];
  const m = /a(\d+(?:\.\d+)?)b/i.exec(t), tot = /(\d+(?:\.\d+)?)\s*b/i.exec(p || t);
  if (m && tot) return Math.min(1, +m[1] / +tot[1]);
  return /moe/i.test(p) ? 0.2 : 1;
}
// → { tps, gpu_pct, cabe, nivel: 'rapido'|'fluido'|'lento'|'nocabe' }
function estimar(v, hw) {
  const gb = +(v && (v.disco_gb || v.ram_gb)) || 0;
  if (!gb || !hw) return null;
  const g = hw.gpu && hw.gpu.aceleracion ? hw.gpu : null;
  const ramUtil = hw.ram.total_gb * (g && g.unificada ? 0.7 : 0.8) - 1.5;
  const vramUtil = g ? (g.unificada ? ramUtil : Math.max(0, g.vram_gb - 1.2)) : 0;
  const cabe = gb + 0.8 <= (g && g.unificada ? ramUtil : vramUtil + ramUtil);
  const fg = g ? Math.max(0, Math.min(1, vramUtil / (gb + 0.5))) : 0;
  const bpt = gb * fraccionActiva(v);                 // GB que se leen por cada palabra
  const t = (fg > 0 ? bpt * fg / g.bw_gbs : 0) + bpt * (1 - fg) / Math.max(5, hw.ram.bw_gbs || 30);
  let tps = 0.6 / Math.max(t, 1e-4);
  if (!g) tps = Math.min(tps, 4 + (hw.cpu.hilos || 4) * 0.8);   // solo CPU: también limita el cálculo
  tps = Math.max(0.5, Math.round(tps * (tps < 10 ? 10 : 1)) / (tps < 10 ? 10 : 1));
  const nivel = !cabe ? 'nocabe' : tps >= 25 ? 'rapido' : tps >= 10 ? 'fluido' : 'lento';
  return { tps, gpu_pct: Math.round(fg * 100), cabe, nivel };
}
// los mejores modelos que van fluidos en este equipo: el más grande que pase de minTps por modelo, los más capaces primero
function recomendar(modelos, hw, { minTps = 12, max = 3 } = {}) {
  const out = [];
  for (const m of modelos || []) {
    const ok = (m.variantes || []).map(v => ({ v, e: estimar(v, hw) })).filter(x => x.e && x.e.cabe && x.e.tps >= minTps);
    if (!ok.length) continue;
    ok.sort((a, b) => (b.v.disco_gb || 0) - (a.v.disco_gb || 0));
    const mejor = ok[0], cap = (mejor.v.disco_gb || 0) * (fraccionActiva(mejor.v) < 1 ? 0.6 : 1);   // un MoE rinde algo menos que un denso del mismo peso
    out.push({ id: m.id, tag: mejor.v.tag, tps: mejor.e.tps, puntos: cap + (typeof m.prioridad === 'number' ? m.prioridad / 200 : 0) });
  }
  return out.sort((a, b) => b.puntos - a.puntos).slice(0, max);
}
function resumen(hw) {
  if (!hw) return '';
  const g = hw.gpu, r = hw.ram, partes = [];
  if (g && g.unificada) partes.push(g.nombre.replace(' (memoria unificada)', '') + ' · ' + r.total_gb + ' GB de memoria unificada (' + g.bw_gbs + ' GB/s)');
  else {
    if (g) partes.push(g.nombre + (g.vram_gb ? ' · ' + g.vram_gb + ' GB de VRAM (' + g.bw_gbs + ' GB/s)' : g.aceleracion ? '' : ' (sin aceleración en Ollama)'));
    else partes.push('Sin gráfica compatible: los modelos van por la CPU');
    partes.push(Math.round(r.total_gb) + ' GB de RAM' + (r.tipo || r.mts ? ' ' + [r.tipo, r.mts ? r.mts : ''].filter(Boolean).join('-') : '') + (r.canales === 2 ? ' en doble canal' : r.canales === 1 ? ' en un canal' : '') + ' (' + (r.estimada ? '~' : '') + String(r.bw_gbs).replace('.', ',') + ' GB/s)');
  }
  return partes.join(' · ');
}
// consejo si la RAM va más lenta de lo que puede (XMP/EXPO sin activar) o en un solo canal
function consejos(hw) {
  const r = hw && hw.ram, c = [];
  if (!r || (hw.gpu && hw.gpu.unificada)) return c;
  if (r.max_mts && r.mts && r.max_mts > r.mts + 100) c.push('Tu RAM admite ' + r.max_mts + ' MT/s y va a ' + r.mts + ': activa el perfil XMP/EXPO en la BIOS y los modelos que no caben en la gráfica irán más rápido.');
  if (r.modulos === 1) c.push('Tienes un solo módulo de RAM (un canal): con dos módulos iguales la memoria va al doble de rápido.');
  return c;
}
module.exports = { detectar, estimar, recomendar, resumen, consejos, bwGpu, bwRam, fraccionActiva };
