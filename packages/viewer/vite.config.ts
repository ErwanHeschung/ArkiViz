import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { loadModelFile } from '../cli/load.ts';

const example = ['web', 'payments', 'catalog'].map((r) => resolve(import.meta.dirname, '../../examples/shop', r));

/** Serves /model.json from the dirs given by `arkiviz dev` (the shop example otherwise) and reloads on save. */
function model(): Plugin {
  const dirs: string[] = process.env.ARKIVIZ_DIRS ? JSON.parse(process.env.ARKIVIZ_DIRS) : example;
  return {
    name: 'arkiviz-model',
    configureServer(server) {
      server.watcher.add(dirs.map((d) => resolve(d, 'model.yaml')));
      server.watcher.on('change', (file) => {
        if (file.endsWith('model.yaml')) server.ws.send({ type: 'full-reload' });
      });
      server.middlewares.use('/model.json', async (_req, res) => {
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify(await loadModelFile(dirs)));
      });
    },
  };
}

export default defineConfig({ base: './', plugins: [react(), model()] });
