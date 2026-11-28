#!/usr/bin/env node
import { cp, mkdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { Issue } from '@arkiviz/core';
import { loadModelFile } from './load.ts';

const USAGE = `arkiviz <command> <dir...>

  check <dir...>            validate model.yaml in each dir
  build <dir...> -o <out>   validate, then write the site (viewer + model.json) to <out>
  dev <dir...>              open the viewer on these dirs, reloading on every save`;

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { out: { type: 'string', short: 'o', default: 'out' } },
});
const [command, ...dirs] = positionals;

if (!command || !['check', 'build', 'dev'].includes(command) || dirs.length === 0) {
  console.error(USAGE);
  process.exit(2);
}

if (command === 'dev') {
  // ponytail: dev needs the viewer workspace (vite); fine in the monorepo, revisit when publishing to npm
  const viewer = resolve(import.meta.dirname, '../viewer');
  process.env.ARKIVIZ_DIRS = JSON.stringify(dirs.map((d) => resolve(d)));
  const { createServer } = await import('vite');
  const server = await createServer({ root: viewer, configFile: join(viewer, 'vite.config.ts') });
  await server.listen();
  server.printUrls();
} else {
  const model = await loadModelFile(dirs);
  report(model.issues, `${model.elements.length} elements, ${model.relations.length} relations`);
  if (model.issues.some((i) => i.severity === 'error')) process.exit(1);

  if (command === 'build') {
    const dist = resolve(import.meta.dirname, '../viewer/dist');
    if (existsSync(dist)) await cp(dist, values.out, { recursive: true });
    else console.error('⚠ viewer not built (npm run build -w @arkiviz/viewer), writing model.json only');
    await mkdir(values.out, { recursive: true });
    await writeFile(join(values.out, 'model.json'), JSON.stringify(model));
    console.log(`wrote ${values.out}`);
  }
}

function report(issues: Issue[], summary: string) {
  for (const i of issues) console.error(`${i.severity === 'error' ? '✘' : '⚠'} ${i.scope}: ${i.message}`);
  const errors = issues.filter((i) => i.severity === 'error').length;
  console.error(errors ? `${errors} error(s)` : `✔ ${summary}`);
}
