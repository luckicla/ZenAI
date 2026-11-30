try {
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('api', {
  platform: process.platform,
  call: (n, ...a) => ipcRenderer.invoke('call', n, ...a),
  on: (ch, cb) => { const f = (_, d) => cb(d); ipcRenderer.on(ch, f); return () => ipcRenderer.removeListener(ch, f); },
});
} catch (e) { console.error('preload falló: ' + (e && e.stack || e)); }
