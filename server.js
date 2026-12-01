// Prueba local: node server.js (usa memoria si no hay Upstash)
const http = require('http'), h = require('./lib/app').createApp(), port = process.env.PORT || 8788;
http.createServer(h).listen(port, () => console.log('Chaty Host en http://localhost:' + port + ' (' + h.store.kind + ')'));
