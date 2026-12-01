'use strict';
// Copia los bloques «sync:*» de app/{memoria,web,skills,errores,rendimiento,miinfo,datasets}.js a cli/zenai.js (el CLI es un solo archivo sin dependencias).
// Úsalo tras tocar uno de esos bloques:  node app/test/sync-cli.js   (backend.test.js comprueba que sigan idénticos)
const fs = require('fs'), path = require('path');
const APP = path.join(__dirname, '..'), CLI = path.join(APP, '..', 'cli', 'zenai.js');
let cli = fs.readFileSync(CLI, 'utf8');
const bloque = (t, n) => { const a = t.indexOf('// <<sync:' + n + '\n'), b = t.indexOf('// sync:' + n + '>>'); if (a < 0 || b < a) throw new Error('falta el bloque ' + n); return [a, b + ('// sync:' + n + '>>').length]; };
for (const [f, n] of [['memoria.js', 'memoria'], ['web.js', 'web'], ['skills.js', 'skill'], ['errores.js', 'errores'], ['rendimiento.js', 'rendimiento'], ['miinfo.js', 'yo'], ['datasets.js', 'datos']]) {
  const src = fs.readFileSync(path.join(APP, f), 'utf8'), [a, b] = bloque(src, n), [c, d] = bloque(cli, n);
  cli = cli.slice(0, c) + src.slice(a, b) + cli.slice(d);
}
fs.writeFileSync(CLI, cli);
console.log('cli/zenai.js actualizado');
