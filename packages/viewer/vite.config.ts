import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { modelRoutes } from '../cli/serve.ts';

const example = [resolve(import.meta.dirname, '../../examples/shop/workspace')];

/** Serves /model.json from the dirs given by `arkiviz dev` (the shop workspace otherwise) and reloads on save. */
function model(): Plugin {
  const dirs: string[] = process.env.ARKIVIZ_DIRS ? JSON.parse(process.env.ARKIVIZ_DIRS) : example;
  const local: Record<string, string> = JSON.parse(process.env.ARKIVIZ_LOCAL ?? '{}');
  return {
    name: 'arkiviz-model',
    configureServer(server) {
      // Any YAML or JSON under the model dirs: slices, workspace, flows, contracts.
      server.watcher.add([...dirs, ...Object.values(local)]);
      server.watcher.on('change', (file) => {
        if ([...dirs, ...Object.values(local)].some((d) => file.startsWith(d)) && /\.(ya?ml|json)$/.test(file)) server.ws.send({ type: 'full-reload' });
      });
      // --compare <dir>: pose as a two-branch site, the other dir as the default branch the viewer diffs against.
      const compare = process.env.ARKIVIZ_COMPARE;
      if (compare) server.watcher.add(compare);
      const routes = modelRoutes(dirs, local, compare);
      server.middlewares.use(async (req, res, next) => {
        const data = await routes((req.url ?? '').split('?')[0]!);
        if (data === undefined) return next();
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify(data));
      });
    },
  };
}

export default defineConfig({ base: './', plugins: [react(), model()] });
