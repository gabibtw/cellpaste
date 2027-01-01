// Small local server for the demo: npm run demo
import { createReadStream, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = normalize(fileURLToPath(new URL('..', import.meta.url)));
const PORT = Number(process.env.PORT) || 4174;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript' };

createServer((request, response) => {
  try {
    const { pathname } = new URL(request.url, 'http://local');
    if (pathname === '/' || pathname === '/demo') return response.writeHead(302, { location: '/demo/' }).end();
    let path = normalize(join(ROOT, decodeURIComponent(pathname)));
    if (!['demo', 'dist'].some((folder) => path.startsWith(join(ROOT, folder) + sep))) throw new Error('not allowed');
    if (statSync(path).isDirectory()) path = join(path, 'index.html');
    statSync(path);
    response.writeHead(200, { 'content-type': `${TYPES[extname(path)] ?? 'application/octet-stream'}; charset=utf-8`, 'cache-control': 'no-store' });
    createReadStream(path).pipe(response);
  } catch {
    response.writeHead(404).end('Not found');
  }
}).listen(PORT, '127.0.0.1', () => console.log(`Demo: http://localhost:${PORT}/demo/`));
