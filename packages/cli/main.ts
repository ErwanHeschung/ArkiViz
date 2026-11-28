#!/usr/bin/env node
import { cp, mkdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { Issue } from '@arkiviz/core';
import { load, loadModelFile } from './load.ts';
import { query } from './query.ts';
import { init } from './init.ts';
import { publish } from './publish.ts';
import { runApply, runPropose, runSweep } from './agent/run.ts';

const USAGE = `arkiviz <command> <dir...>

  init [dir]                set a code repo up: orphan arkiviz branch checked out in .arkiviz/
  check <dir...>            validate the model in each dir
  build <dir...> -o <out>   validate, then write the site (viewer + model.json) to <out>
    --branch <name>         the site for this branch: repos use arkiviz-on/<name> when they have it
  dev <dir...>              open the viewer on these dirs, reloading on every save
    --compare <dir>         show what changed against the model in <dir> (another branch's checkout)
  publish <built> --site <dir> --branch <name> [--default <name>] [--remove]
                            put a built branch into a multi-branch site (GitHub Pages), listed in branches.json
  query <what> <args> [--in <dir>]... [--json]
    element <id>            what it is, what it calls, what calls it, flows through it
    dependents <id>         everything that depends on it, with distance
    path <from> <to>        shortest chain of calls
    flow <id> [--pick k=v]  the steps of a flow (first branch unless picked)

  propose [dir] --base <ref> [--head <ref>] [--pr <n>] [--preview <url>] [--dry-run]
                            what a change does to the map: a free filter, then one Claude call when it's structural;
                            with --pr (and GITHUB_REPOSITORY), keeps one comment on the pull request up to date
  apply [dir] (--pr <n> | --patch <file>)
                            after a merge: write the pull request's patch into .arkiviz/model.yaml (the caller commits)
  sweep [dir] [--since <git date>] [--dry-run]
                            nightly: what the branch changed since then that the map doesn't show
  The agent uses Claude (ANTHROPIC_API_KEY) unless ARKIVIZ_LLM_URL names an OpenAI-compatible server
  (ARKIVIZ_LLM_MODEL, ARKIVIZ_LLM_KEY, ARKIVIZ_LLM_PRICE="in,out" in $ per million tokens).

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
    branch: { type: 'string' },
    compare: { type: 'string' },
    site: { type: 'string' },
    default: { type: 'string' },
    remove: { type: 'boolean', default: false },
    base: { type: 'string' },
    head: { type: 'string' },
    pr: { type: 'string' },
    preview: { type: 'string' },
    patch: { type: 'string' },
    since: { type: 'string' },
    'dry-run': { type: 'boolean', default: false },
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
const [command, ...given] = positionals;
// init and dev work on the current dir by default.
const AGENT = ['propose', 'apply', 'sweep'];
const dirs = given.length || !['init', 'dev', ...AGENT].includes(command ?? '') ? given : ['.'];

if (!command || !['init', 'check', 'build', 'dev', 'query', 'publish', ...AGENT].includes(command) || (dirs.length === 0 && command !== 'publish')) {
  console.error(USAGE);
  process.exit(2);
}

if (AGENT.includes(command)) {
  const pr = values.pr ? Number(values.pr) : undefined;
  const repo = process.env.GITHUB_REPOSITORY;
  try {
    if (command === 'propose') {
      if (!values.base) {
        console.error('propose [dir] --base <ref> [--head <ref>] [--pr <n>] [--preview <url>] [--dry-run]');
        process.exit(2);
      }
      const out = await runPropose(dirs[0]!, { base: values.base, head: values.head, pr, repo, preview: values.preview, dryRun: values['dry-run'] });
      if (values.json) console.log(JSON.stringify({ state: out.state, usage: out.proposal?.usage }, null, 2));
      else console.log(out.text);
      const u = out.proposal?.usage;
      if (u) console.error(`${out.proposal!.calls} call(s) · ${u.input} in, ${u.output} out, ${u.cacheRead} from cache${u.dollars === undefined ? '' : ` · ≈ $${u.dollars.toFixed(3)}`}`);
    } else if (command === 'apply') {
      if (!pr && !values.patch) {
        console.error('apply [dir] (--pr <n> | --patch <file>)');
        process.exit(2);
      }
      const out = await runApply(dirs[0]!, { pr, repo, patchFile: values.patch, base: values.base });
      console.log(values.json ? JSON.stringify(out) : out.summary);
    } else {
      const out = await runSweep(dirs[0]!, { since: values.since, dryRun: values['dry-run'] });
      if (values.json) console.log(JSON.stringify(out));
      else console.log(out.body ?? out.text);
    }
  } catch (e) {
    console.error(`✘ ${(e as Error).message}`);
    process.exit(1);
  }
} else if (command === 'init') {
  try {
    for (const line of init(dirs[0]!)) console.log(line);
  } catch (e) {
    console.error(`✘ ${(e as Error).message}`);
    process.exit(1);
  }
} else if (command === 'publish') {
  if (!values.site || !values.branch || (!values.remove && !dirs[0])) {
    console.error('publish <built> --site <dir> --branch <name> [--default <name>] [--remove]');
    process.exit(2);
  }
  const entries = publish(values.site, values.branch, { built: dirs[0], defaultBranch: values.default, remove: values.remove });
  console.log(`${values.remove ? 'removed' : 'published'} ${values.branch}; the site lists ${entries.map((e) => e.name).join(', ') || 'no branch'}`);
} else if (command === 'query') {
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
  if (values.compare) process.env.ARKIVIZ_COMPARE = resolve(values.compare);
  const { createServer } = await import('vite');
  const server = await createServer({ root: viewer, configFile: join(viewer, 'vite.config.ts') });
  await server.listen();
  server.printUrls();
} else {
  const model = await loadModelFile(dirs, { local, branch: values.branch });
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
