// A pocket static server for local play.
//
//   node serve.ts [port]
//
// then open the printed address in a desktop browser. It serves only
// the game/ directory beside this file, refuses anything that tries
// to climb out of it, and sends no-cache headers so edits to the game
// show up on a plain refresh while developing. Query switches such as
// ?demo=1 and ?shot=race pass straight through to the page.

import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const root = resolve(join(here, 'game'));
const port = Number(process.argv[2] ?? process.env.PORT ?? 8080);

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

function send(res: import('node:http').ServerResponse, status: number,
              body: string | Buffer, type = 'text/plain; charset=utf-8'): void {
  res.writeHead(status, {
    'content-type': type,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  res.end(body);
}

const server = createServer((req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    send(res, 405, 'method not allowed');
    return;
  }
  let pathname: string;
  try {
    pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname);
  } catch {
    send(res, 400, 'bad request');
    return;
  }
  const relative = normalize(pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, ''));
  const file = resolve(join(root, relative));
  // Anything resolving outside game/ is refused, however it is spelled.
  if (file !== root && !file.startsWith(root + sep)) {
    send(res, 403, 'forbidden');
    return;
  }
  if (!existsSync(file) || !statSync(file).isFile()) {
    send(res, 404, 'not found: ' + pathname);
    return;
  }
  const type = MIME[extname(file).toLowerCase()] ?? 'application/octet-stream';
  if (req.method === 'HEAD') {
    send(res, 200, '', type);
    return;
  }
  send(res, 200, readFileSync(file), type);
});

server.listen(port, () => {
  console.log(`Prism Coast Grand Prix at http://localhost:${port}`);
  console.log('Add ?demo=1 to watch the autopilot race. Ctrl+C stops the server.');
});
