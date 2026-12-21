import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { resolve, extname, sep, join } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const base = join(root, 'dist');
const port = Number(process.env.PORT || 4387);
const types = {
  '.html': 'text/html; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.zip': 'application/zip',
  '.txt': 'text/plain; charset=utf-8',
};
const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, 'http://localhost');
    const name =
      decodeURIComponent(url.pathname) === '/'
        ? 'preview.html'
        : decodeURIComponent(url.pathname).slice(1);
    const path = resolve(base, name);
    if (!path.startsWith(base + sep) || !(await stat(path)).isFile())
      throw new Error('Not found');
    response.writeHead(200, {
      'Content-Type': types[extname(path)] || 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    response.end(await readFile(path));
  } catch {
    response.writeHead(404);
    response.end('Not found');
  }
});
server.on('error', (error) => {
  console.error(
    error.code === 'EADDRINUSE'
      ? `Port ${port} is already used. Set PORT to another number.`
      : error,
  );
  process.exitCode = 1;
});
server.listen(port, '127.0.0.1', () =>
  console.log(`Acceptance preview: http://127.0.0.1:${port}/ (isolated demo data)`),
);
