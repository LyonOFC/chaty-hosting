// Genera lib/ui.js (la página como texto) desde public/index.html. Ejecuta: node build-ui.js
const fs = require('fs'), path = require('path');
const html = fs.readFileSync(path.join(__dirname, 'public/index.html'), 'utf8');
fs.writeFileSync(path.join(__dirname, 'lib/ui.js'), "// ARCHIVO GENERADO por build-ui.js (no lo edites)\nmodule.exports = " + JSON.stringify(html) + ";\n");
console.log('lib/ui.js listo (' + html.length + ' caracteres)');
