// Demo-only front door on :3000 (does the job Nginx does on the real server):
// /api/v1/* (including the live WebSocket) → API on :4000, everything else → admin web on :3001.
const http = require('http'), net = require('net');
const API = 4000, WEB = 3001, PORT = 3000; // fixed: PORT in demo.env belongs to the API
const target = (url) => (url.startsWith('/api/v1') ? API : WEB);
http
  .createServer((req, res) => {
    const up = http.request({ host: '127.0.0.1', port: target(req.url), path: req.url, method: req.method, headers: req.headers }, (r) => {
      res.writeHead(r.statusCode, r.headers); r.pipe(res);
    });
    up.on('error', () => { res.writeHead(502, { 'content-type': 'text/plain' }); res.end('Demo is still starting – refresh in a few seconds'); });
    req.pipe(up);
  })
  .on('upgrade', (req, sock, head) => {
    const up = net.connect(target(req.url), '127.0.0.1', () => {
      up.write(`${req.method} ${req.url} HTTP/1.1\r\n` + Object.entries(req.headers).map(([k, v]) => `${k}: ${v}`).join('\r\n') + '\r\n\r\n');
      if (head?.length) up.write(head);
      up.pipe(sock); sock.pipe(up);
    });
    up.on('error', () => sock.destroy()); sock.on('error', () => up.destroy());
  })
  .listen(PORT, () => console.log(`demo front door on :${PORT}`));
