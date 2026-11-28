import { watch } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer, type ServerResponse } from 'node:http';
import { basename, extname, join, normalize, sep } from 'node:path';
import { loadModelFile } from './load.ts';

/** What `arkiviz dev` serves next to the viewer: the model, and with --compare a second one posing as the default branch. */
export function modelRoutes(dirs: string[], local: Record<string, string>, compare?: string) {
  return async (path: string): Promise<unknown> => {
    if (path === '/model.json') return loadModelFile(dirs, { local });
    if (!compare) return undefined;
    if (path === '/__compare/model.json') return loadModelFile([compare]);
    if (path === '/branches.json') {
      const here = (await loadModelFile(dirs, { local })).meta.branch ?? 'working copy';
      const there = (await loadModelFile([compare])).meta.branch ?? basename(compare);
      return [{ name: there === here ? `${there} (compare)` : there, dir: '__compare', default: true }, { name: here, dir: '' }];
    }
    return undefined;
  };
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff',
};
/** Reloads the page when the server says a model file changed. */
const RELOAD = `<script>new EventSource('/__reload').onmessage = () => location.reload();</script>`;

/**
 * The built viewer (an npm install has no viewer source), the model from `dirs`, and a reload on every save.
 * Resolves with the URL, on the first free port from 5173.
 */
export async function serve(o: { dist: string; dirs: string[]; local: Record<string, string>; compare?: string }): Promise<string> {
  const routes = modelRoutes(o.dirs, o.local, o.compare);
  const clients = new Set<ServerResponse>();
  for (const dir of [...o.dirs, ...Object.values(o.local), ...(o.compare ? [o.compare] : [])]) {
    watch(dir, { recursive: true }, (_e, file) => {
      if (file && /\.(ya?ml|json)$/.test(file)) for (const c of clients) c.write('data: reload\n\n');
    });
  }
  const server = createServer(async (req, res) => {
    try {
      const path = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
      if (path === '/__reload') {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
        clients.add(res);
        req.on('close', () => clients.delete(res));
        return;
      }
      const data = await routes(path);
      if (data !== undefined) {
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(JSON.stringify(data));
      }
      const file = normalize(join(o.dist, path === '/' ? 'index.html' : path));
      if (!file.startsWith(o.dist + sep)) return res.writeHead(403).end();
      let body: Buffer | string = await readFile(file);
      if (file.endsWith('index.html')) body = body.toString().replace('</body>', `${RELOAD}</body>`);
      res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
      res.end(body);
    } catch (e) {
      const missing = (e as NodeJS.ErrnoException).code === 'ENOENT';
      res.writeHead(missing ? 404 : 500, { 'content-type': 'text/plain' }).end(missing ? 'Not found' : (e as Error).message);
    }
  });
  for (let port = 5173; ; port++) {
    const ok = await new Promise<boolean>((resolve, reject) => {
      server.once('error', (e: NodeJS.ErrnoException) => (e.code === 'EADDRINUSE' ? resolve(false) : reject(e)));
      server.listen(port, '127.0.0.1', () => resolve(true));
    });
    if (ok) return `http://localhost:${port}/`;
  }
}
