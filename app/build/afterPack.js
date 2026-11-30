// Firma ad-hoc en macOS (sin certificado de Apple): hace falta para que arranque en Apple Silicon.
const { execFileSync } = require('child_process');
const path = require('path');
exports.default = async function (ctx) {
  if (ctx.electronPlatformName !== 'darwin') return;
  const app = path.join(ctx.appOutDir, ctx.packager.appInfo.productFilename + '.app');
  try { execFileSync('codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' }); }
  catch (e) { console.warn('codesign ad-hoc falló:', e.message); }
};
