'use strict';
// Entrenar · Inicio: qué puedes entrenar con tu equipo, por dónde empezar, estado del entorno y trabajos recientes.
(() => {
  if (!window.ZT) return;
  const { esc, ico } = ZT, P = window.ZTPlan;

  const CAMINOS = [
    { id: 'recetas', icono: 'wand', titulo: 'Quiero un experto en un tema', txt: 'Una receta prepara los datos, entrena y te deja un modelo listo en Ollama.', btn: 'Ir a Recetas' },
    { id: 'datos', icono: 'table', titulo: 'Tengo mis propios datos', txt: 'Primero prepáralos en Datos y después afina un modelo con ellos en Afinar.', btn: 'Ir a Datos' },
    { id: 'limites', icono: 'unlock', titulo: 'Quiero quitar rechazos', txt: 'Reduce los «no puedo ayudarte con eso» de un modelo sin volver a entrenarlo.', btn: 'Ir a Quitar límites' },
    { id: 'evaluar', icono: 'scale', titulo: 'Quiero comparar modelos', txt: 'Enfrenta dos modelos con las mismas preguntas y mira cuál responde mejor.', btn: 'Ir a Evaluar' },
  ];
  const NIVEL = { si: 'Sí', justo: 'Justo', no: 'No' };
  const ctxTxt = c => c >= 1024 ? c / 1024 + 'k' : String(c);

  function celda(c, ablit) {
    const det = ablit ? (c.nivel === 'justo' ? 'usa la RAM, va lento' : c.nivel === 'si' ? c.vram + ' GB' : 'necesita ' + c.vram + ' GB')
      : c.nivel === 'no' ? 'necesita ' + c.vram + ' GB' : ctxTxt(c.ctx) + ' de contexto · ' + c.vram + ' GB';
    return '<td class="zp-' + c.nivel + '">' + NIVEL[c.nivel] + '<small>' + esc(det) + '</small></td>';
  }

  function pintarEquipo(cont, eq) {
    if (!eq || !eq.hw) { cont.innerHTML = '<p class="note">' + ico('alert') + '<span>No se pudo leer el equipo.</span></p>'; return; }
    const hw = eq.hw, g = hw.gpu, plan = P.planificar(hw), r = hw.ram;
    let h = '<p class="zpe">' + esc(eq.texto || '') + '</p>';
    h += '<p class="mut">GPU: <b>' + esc(g ? g.nombre : 'ninguna') + '</b>' + (g && g.vram_gb && !g.unificada ? ' · ' + g.vram_gb + ' GB de VRAM' : '') + ' · RAM: <b>' + Math.round(r.total_gb) + ' GB</b> a ~' + r.bw_gbs + ' GB/s' + (g && g.bw_gbs ? ' · VRAM a ' + g.bw_gbs + ' GB/s' : '') + '</p>';
    if (plan.motivo === 'mac') h += '<p class="note zpn">' + ico('info') + '<span>Este Mac tiene memoria unificada pero no CUDA, y Unsloth necesita una gráfica NVIDIA: aquí no se puede afinar con ZenAI. Sí puedes preparar los datos (Datos), entrenar en Google Colab con el cuaderno de la carpeta <code>training</code>, comparar modelos (Evaluar) y quitar límites en la CPU, que funciona con modelos pequeños (la tabla de abajo lo indica).</span></p>';
    else if (plan.motivo === 'sin-nvidia') h += '<p class="note zpn">' + ico('info') + '<span>No hay una gráfica NVIDIA y Unsloth no entrena sin ella. Alternativas: preparar los datos aquí (Datos) y entrenar en Google Colab con el cuaderno de la carpeta <code>training</code>, comparar modelos (Evaluar) y quitar límites en la CPU con modelos pequeños.</span></p>';
    const filas = plan.filas.map(f => '<tr><td>' + esc(f.tam.nombre) + '</td>' + celda(f.qlora) + celda(f.lora) + celda(f.ablit, true) + '</tr>').join('');
    h += '<div class="ztt zpq"><table><thead><tr><th>Modelo</th><th>QLoRA 4 bits</th><th>LoRA 16 bits</th><th>Quitar límites</th></tr></thead><tbody>' + filas + '</tbody></table></div>';
    h += '<p class="mut zpn">' + (plan.motivo === 'nvidia' ? 'Calculado con ' + plan.vram + ' GB de VRAM, adaptador de rango 16 y lote de 1. El contexto es el máximo con margen.' : 'Sin GPU NVIDIA, afinar queda en «No»; quitar límites se calcula con la RAM.') + ' Son estimaciones: cambian algo según el modelo.</p>';
    if ((eq.consejos || []).length) h += '<ul class="mut zpn">' + eq.consejos.map(c => '<li>' + esc(c) + '</li>').join('') + '</ul>';
    cont.innerHTML = h;
  }

  function pintarEntorno(cont, t) {
    const cab = '<p class="mut">Python con PyTorch, Unsloth y bitsandbytes, aislado en <code>~/.zenai/py</code>. Se prepara solo al entrenar; aquí puedes comprobarlo o repararlo.</p>';
    let h = cab;
    if (!t) h += '<p class="mut">Aún no se ha comprobado.</p>';
    else if (t.en_marcha) h += '<p class="mut">' + esc(t.fase || 'En marcha') + '… ' + Math.round((t.progreso || 0) * 100) + ' %' + (t.detalle ? ' · ' + esc(t.detalle) : '') + '</p>';
    else if (t.resultado && t.resultado.comprobaciones) h += '<ul class="zpv">' + t.resultado.comprobaciones.map(x => '<li class="' + esc(x.estado) + '">' + esc(x.texto) + '</li>').join('') + '</ul>';
    else if (t.error) h += '<p class="zterr">' + esc(t.error) + '</p>';
    cont.innerHTML = h;
  }

  ZT.seccion({
    id: 'inicio', titulo: 'Inicio', icono: 'home', orden: 10,
    render(panel) {
      panel.innerHTML = ZT.cabecera('Inicio', 'Qué puedes hacer con tu equipo y por dónde empezar.');
      if (!P) { panel.insertAdjacentHTML('beforeend', '<p class="note">' + ico('alert') + '<span>Falta zt-planificar-calc.js.</span></p>'); return; }

      // 1. equipo
      const gEq = document.createElement('div'); gEq.className = 'group';
      gEq.innerHTML = '<div class="ztb-h"><h3>Tu equipo para entrenar</h3><p class="mut">Lo que cabe en tu memoria, con la VRAM estimada para cada caso.</p></div><div class="zpeq"><p class="mut">Mirando el equipo…</p></div>';
      panel.appendChild(gEq);
      ZT.equipo().then(eq => pintarEquipo(gEq.querySelector('.zpeq'), eq));

      // 2. caminos
      const gC = document.createElement('div'); gC.className = 'group';
      gC.innerHTML = '<div class="ztb-h"><h3>Por dónde empiezo</h3></div><div class="zpc">' + CAMINOS.map(c =>
        '<button type="button" data-ir="' + c.id + '">' + ico(c.icono) + '<span><b>' + esc(c.titulo) + '</b><span>' + esc(c.txt) + '</span></span><span class="zpir">' + esc(c.btn) + '</span></button>').join('') + '</div>';
      gC.addEventListener('click', e => { const b = e.target.closest('[data-ir]'); if (b) ZT.abrir(b.dataset.ir); });
      panel.appendChild(gC);

      // 3. entorno
      const gE = document.createElement('div'); gE.className = 'group';
      gE.innerHTML = '<div class="ztb-h"><h3>Entorno de entrenamiento</h3></div><div class="zpen"></div><div class="gfoot"><button type="button" class="btn pri zp-prep">Preparar o comprobar</button><button type="button" class="btn zp-re">Reinstalar desde cero</button><span class="mut grow" role="status"></span></div>';
      const cuerpo = gE.querySelector('.zpen'), st = gE.querySelector('[role=status]');
      const refrescarEntorno = async () => {
        let ls = []; try { ls = await window.api.call('trabajo:lista'); } catch {}
        const u = ls.filter(t => t.tipo === 'entorno').sort((a, b) => String(b.creado).localeCompare(String(a.creado)))[0];
        let t = u; if (u) { try { t = await window.api.call('trabajo:estado', u.id); } catch {} }
        pintarEntorno(cuerpo, t);
        return t;
      };
      const lanzarEntorno = async (reinstalar, boton) => {
        boton.disabled = true; st.textContent = 'Arrancando…';
        try { await ZT.lanzar('entorno', reinstalar ? { reinstalar: true } : {}); st.textContent = 'En marcha. Tarda unos minutos la primera vez.'; refrescarEntorno(); }
        catch (e) { st.textContent = ZT.limpio(e); } finally { boton.disabled = false; }
      };
      gE.querySelector('.zp-prep').onclick = e => lanzarEntorno(false, e.currentTarget);
      gE.querySelector('.zp-re').onclick = e => {
        const b = e.currentTarget;
        ZUI.confirmAt(b, { text: 'Se borra ~/.zenai/py y se vuelve a instalar todo (unos 5 GB de descarga). ¿Seguir?', ok: 'Reinstalar', danger: true, icon: 'refresh' }).then(ok => ok && lanzarEntorno(true, b));
      };
      panel.appendChild(gE);
      refrescarEntorno();
      const t = setInterval(() => { if (!gE.isConnected) return clearInterval(t); if (!panel.hidden) refrescarEntorno(); }, 4000);
      document.addEventListener('zt-trabajo', () => setTimeout(refrescarEntorno, 600));

      // 4. trabajos recientes
      panel.insertAdjacentHTML('beforeend', '<h3 class="gt">Trabajos recientes</h3>');
      const dt = document.createElement('div'); panel.appendChild(dt); ZT.trabajos(dt, {});
    },
  });
})();
