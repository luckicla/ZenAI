'use strict';
// Arranque de la interfaz: se carga el último, cuando app.js, menus, web y skills ya existen.
(async () => {
  [CFG, UI, chats] = await Promise.all([call('cfg:get'), call('ui:get'), call('chats:get')]);
  CFG = CFG || {}; UI = UI || {}; chats = Array.isArray(chats) ? chats : [];
  chats.forEach(c => { if (!Array.isArray(c.msgs)) c.msgs = []; });
  chats = chats.filter(c => c.msgs.length);           // los chats vacíos de sesiones anteriores no se acumulan
  (UI.noThink || []).forEach(m => NOTHINK.add(m));
  eco = !!CFG.ahorro; window.ZTheme.apply(UI, eco);
  matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => window.ZTheme.apply(UI, eco));
  setSidebar(UI.sb !== false, false); applyLogo(); if (window.__narrowInit) window.__narrowInit();
  renderEx(); renderModels(); fillSelects(); cur = null; renderList(); renderChat(); syncEco(); setBusy(false); syncRanges(); syncHint();
  ZUI.trackComposer(); if (window.ZMenus) ZMenus.init(); if (window.ZSK) ZSK.init();
  // cabecera de las vistas con sombra fina solo cuando hay contenido por debajo; el compositor que crece no tapa el final del chat
  document.addEventListener('scroll', e => { const t = e.target; if (t && t.classList && t.classList.contains('vscroll')) { const h = t.parentElement.querySelector('.vhead'); if (h) h.classList.toggle('scrolled', t.scrollTop > 4); } }, true);
  if (window.ResizeObserver) {
    const m = $('#msgs'); let lastH = $('#composer').offsetHeight;
    new ResizeObserver(() => {
      const h = $('#composer').offsetHeight, d = h - lastH; lastH = h;
      if (d && m && streaming && streaming.stick) m.scrollTop = 1e9;
      else if (d > 0 && m && m.scrollHeight - m.scrollTop - m.clientHeight < 80 + d) m.scrollTop = 1e9;
    }).observe($('#composer'));
  }
  requestAnimationFrame(() => requestAnimationFrame(() => document.documentElement.classList.remove('boot')));
  if (!UI.onboarded) { obSelect(UI.style === 'pixel' || UI.style === 'cyber' ? UI.style : 'normal'); $('#onboard').hidden = false; $('.scard.on').focus(); }
  showEngine(await call('engine:status'));
  try { PULLS = (await call('pull:list')) || []; paintPulls(true); } catch {}
  setTimeout(checkUpd, 5000); setInterval(checkUpd, 6 * 3600 * 1000);   // al abrir y cada 6 h
})();
