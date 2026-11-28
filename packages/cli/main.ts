#!/usr/bin/env node
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import type { Issue } from '@arkiviz/core';
import { load } from './load.ts';

const USAGE = `arkiviz <command> <dir...>

  check <dir...>            validate model.yaml in each dir
  build <dir...> -o <out>   validate, then write <out>/model.json`;

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { out: { type: 'string', short: 'o', default: 'out' } },
});
const [command, ...dirs] = positionals;

if (!command || !['check', 'build'].includes(command) || dirs.length === 0) {
  console.error(USAGE);
  process.exit(2);
}

const { graph, issues } = await load(dirs);
report(issues);
if (issues.some((i) => i.severity === 'error')) process.exit(1);

if (command === 'build') {
  await mkdir(values.out, { recursive: true });
  const file = join(values.out, 'model.json');
  await writeFile(file, JSON.stringify({ elements: [...graph.elements.values()], relations: graph.relations }, null, 2));
  console.log(`wrote ${file}`);
}

function report(issues: Issue[]) {
  for (const i of issues) console.error(`${i.severity === 'error' ? '✘' : '⚠'} ${i.scope}: ${i.message}`);
  const errors = issues.filter((i) => i.severity === 'error').length;
  console.error(errors ? `${errors} error(s)` : `✔ ${graph.elements.size} elements, ${graph.relations.length} relations`);
}
