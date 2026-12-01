import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
const root = path.resolve('.pages-dist');
const types = { '.html':'text/html; charset=utf-8', '.css':'text/css; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.json':'application/json; charset=utf-8', '.svg':'image/svg+xml', '.png':'image/png', '.jpg':'image/jpeg', '.webp':'image/webp', '.woff2':'font/woff2', '.txt':'text/plain; charset=utf-8', '.xml':'application/xml', '.md':'text/markdown; charset=utf-8' };
const server = http.createServer((req, res) => {
  let pathname = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const candidates = [];
  if (pathname === '/') candidates.push('index.html');
  else if (path.extname(pathname)) candidates.push(pathname.slice(1));
  else { candidates.push(pathname.slice(1) + '.html'); candidates.push(path.join(pathname.slice(1), 'index.html')); }
  for (const rel of candidates) {
    const file = path.join(root, rel);
    if (!file.startsWith(root) || !fs.existsSync(file) || !fs.statSync(file).isFile()) continue;
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    fs.createReadStream(file).pipe(res);
    return;
  }
  const notFound = path.join(root, '404-internal.html');
  const file = fs.existsSync(notFound) ? notFound : path.join(root, '404.html');
  res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
  if (fs.existsSync(file)) fs.createReadStream(file).pipe(res); else res.end('not found');
});
server.listen(8799, '127.0.0.1', () => console.log('static ready 8799'));
