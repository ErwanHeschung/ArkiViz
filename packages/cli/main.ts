#!/usr/bin/env node
import { cp, mkdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { Issue } from '@arkiviz/core';
import { load, loadModelFile } from './load.ts';
import { query } from './query.ts';

const USAGE = `arkiviz <command> <dir...>

  check <dir...>            validate model.yaml in each dir
  build <dir...> -o <out>   validate, then write the site (viewer + model.json) to <out>
  dev <dir...>              open the viewer on these dirs, reloading on every save
  query <what> <args> [--in <dir>]... [--json]
    element <id>            what it is, what it calls, what calls it, flows through it
    dependents <id>         everything that depends on it, with distance
    path <from> <to>        shortest chain of calls
    flow <id> [--pick k=v]  the steps of a flow (first branch unless picked)

  --local <name>=<path>     use a local checkout for one of the workspace's repos (repeatable)

A dir is a repo (model.yaml) or a workspace (arkiviz.yaml). A workspace lists its repos:
  repos:
    web: { path: ../web }                              a local checkout
    payments: { git: git@github.com:acme/payments }    its arkiviz branch, fetched into .arkiviz/repos/
    shipping: {}                                       described by the workspace in repos/shipping.yaml`;

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    out: { type: 'string', short: 'o', default: 'out' },
    in: { type: 'string', short: 'i', multiple: true, default: ['.'] },
    json: { type: 'boolean', default: false },
    pick: { type: 'string', multiple: true, default: [] },
    local: { type: 'string', multiple: true, default: [] },
  },
});
const local = Object.fromEntries(
  values.local.map((l) => {
    const at = l.indexOf('=');
    if (at < 1) {
      console.error(`--local needs name=path, got ${l}`);
      process.exit(2);
    }
    return [l.slice(0, at), l.slice(at + 1)];
  }),
);
const [command, ...dirs] = positionals;

if (!command || !['check', 'build', 'dev', 'query'].includes(command) || dirs.length === 0) {
  console.error(USAGE);
  process.exit(2);
}

if (command === 'query') {
  const { graph, flows } = await load(values.in, { local });
  const picks = Object.fromEntries(values.pick.map((p) => p.split('=') as [string, string]));
  const out = query(graph, flows, dirs, picks);
  if (!out.ok) {
    console.error(out.error);
    process.exit(out.usage ? 2 : 1);
  }
  console.log(values.json ? JSON.stringify(out.data, null, 2) : out.text);
} else if (command === 'dev') {
  // ponytail: dev needs the viewer workspace (vite); fine in the monorepo, revisit when publishing to npm
  const viewer = resolve(import.meta.dirname, '../viewer');
  process.env.ARKIVIZ_DIRS = JSON.stringify(dirs.map((d) => resolve(d)));
  process.env.ARKIVIZ_LOCAL = JSON.stringify(Object.fromEntries(Object.entries(local).map(([k, v]) => [k, resolve(v)])));
  const { createServer } = await import('vite');
  const server = await createServer({ root: viewer, configFile: join(viewer, 'vite.config.ts') });
  await server.listen();
  server.printUrls();
} else {
  const model = await loadModelFile(dirs, { local });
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
