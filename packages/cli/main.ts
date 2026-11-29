#!/usr/bin/env node
import { cp, mkdir, writeFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { parseArgs, styleText } from 'node:util';
import * as p from '@clack/prompts';
import type { Issue } from '@arkiviz/core';
import { load, loadModelFile } from './load.ts';
import { query } from './query.ts';
import { init } from './init.ts';
import { publish } from './publish.ts';
import { runApply, runPropose, runSweep, type Dry } from './agent/run.ts';
import { fromEnv } from './agent/llm.ts';
import { runDraft } from './agent/draft.ts';
import { runFlows } from './agent/flows.ts';
import { says } from './agent/comment.ts';
import { serve } from './serve.ts';
import { configPath, detect, direct, readConfig, ready, setup, terminal, writeConfig } from './agent/setup.ts';

const USAGE = `arkiviz <command> <dir...>        (no command, in a terminal: a menu)

  init [dir]                set a code repo up: orphan arkiviz branch checked out in .arkiviz/
  draft [dir] [--replace] [--dry-run] [--show]
                            the first map, written by the AI from the committed code (one call, checked)
    --show                  print exactly what would be sent, secrets hidden; no call
  flows [dir] [--replace] [--dry-run] [--show]
                            the main journeys through the map, written by the AI from the code's entry points:
                            each step points at a line of the code and follows a relation (one call, then one per flow)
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
  setup                     choose the AI the agent uses and save it for next time: your Claude subscription through
                            Claude Code (no API key), Claude by API key, or any OpenAI-compatible API
    --key <key>             no questions: save this key (Claude, unless --url); --key - reads it from stdin,
                            out of your shell history
    --url <url> --model <name> [--price in,out]   an OpenAI-compatible server instead
    --auto                  no questions: use the first AI this computer already has (a key in ANTHROPIC_API_KEY,
                            OPENAI_API_KEY, MISTRAL_API_KEY or OPENROUTER_API_KEY with --model, or a local Ollama)
  The environment wins over setup: ARKIVIZ_LLM_PROVIDER=claude-code for Claude Code (on your own machine),
  ANTHROPIC_API_KEY for Claude by API, or ARKIVIZ_LLM_URL for an OpenAI-compatible server
  (ARKIVIZ_LLM_MODEL, ARKIVIZ_LLM_KEY, ARKIVIZ_LLM_PRICE="in,out" in $ per million tokens).

  --local <name>=<path>     use a local checkout for one of the workspace's repos (repeatable)

A dir is a repo (model.yaml) or a workspace (arkiviz.yaml). A workspace lists its repos:
  repos:
    web: { path: ../web }                              a local checkout
    payments: { git: git@github.com:acme/payments }    its arkiviz branch, fetched into .arkiviz/repos/
    shipping: {}                                       described by the workspace in repos/shipping.yaml`;

/** One line per command, for "you forgot something" errors. */
const SYNOPSIS: Record<string, string> = {
  init: 'init [dir]',
  draft: 'draft [dir] [--replace] [--dry-run] [--show]',
  flows: 'flows [dir] [--replace] [--dry-run] [--show]',
  check: 'check <dir...>',
  build: 'build <dir...> -o <out> [--branch <name>]',
  dev: 'dev [dir...] [--compare <dir>]',
  publish: 'publish <built> --site <dir> --branch <name> [--default <name>] [--remove]',
  query: 'query element|dependents|path|flow <args> [--in <dir>]... [--json]',
  propose: 'propose [dir] --base <ref> [--head <ref>] [--pr <n>] [--preview <url>] [--dry-run]',
  apply: 'apply [dir] (--pr <n> | --patch <file>)',
  sweep: 'sweep [dir] [--since <git date>] [--dry-run]',
  setup: 'setup [--auto | --key <key> | --url <url> --model <name> [--price in,out]]',
};
const AGENT = ['propose', 'apply', 'sweep'];

// A person at a terminal gets clack; pipes, scripts, CI and --json get the plain text they always had.
let human = !!process.stdout.isTTY;
let framed = false; // the ┌ line is out

/** Stop with a message: clack's red line for people, `✘ …` on stderr for scripts. */
function fail(message: string, code = 1): never {
  if (human && !framed) p.intro(styleText('inverse', ' arkiviz '));
  if (human) p.log.error(message);
  else console.error(`✘ ${message}`);
  process.exit(code);
}
function usage(command: string): never {
  return fail(`Usage: arkiviz ${SYNOPSIS[command]}\n${styleText('dim', 'arkiviz --help lists every command and option')}`, 2);
}

/** Ctrl+C or Esc in a prompt: stop, nothing done. */
function answered(v: string | symbol): string {
  if (typeof v === 'symbol' || p.isCancel(v)) {
    p.cancel('Cancelled.');
    process.exit(130);
  }
  return v;
}

let parsed;
try {
  parsed = parseArgs({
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
      show: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
      key: { type: 'string' },
      model: { type: 'string' },
      url: { type: 'string' },
      price: { type: 'string' },
      auto: { type: 'boolean', default: false },
      replace: { type: 'boolean', default: false },
    },
  });
} catch (e) {
  fail(`${(e as Error).message.split('. ')[0]}. arkiviz --help lists the options.`, 2);
}
const { positionals, values } = parsed;
if (values.help) {
  console.log(USAGE);
  process.exit(0);
}
human &&= !values.json;

const local = Object.fromEntries(
  values.local.map((l) => {
    const at = l.indexOf('=');
    if (at < 1) fail(`--local needs name=path, got ${l}`, 2);
    return [l.slice(0, at), l.slice(at + 1)];
  }),
);

let [command, ...given] = positionals;

// No command at a terminal: ask what to do, like a framework's create tool.
if (!command && human && process.stdin.isTTY) {
  p.intro(styleText('inverse', ' arkiviz '));
  framed = true;
  command = answered(
    await p.select({
      message: 'What do you want to do?',
      options: [
        { value: 'dev', label: 'See the map', hint: 'arkiviz dev' },
        { value: 'init', label: 'Set up a repo', hint: 'its model on the orphan arkiviz branch' },
        { value: 'draft', label: 'Let the AI write the first map', hint: 'from the code, one call' },
        { value: 'flows', label: 'Let the AI write the flows', hint: 'from the code\'s entry points, each step at a line' },
        { value: 'check', label: 'Check a model', hint: 'arkiviz check' },
        { value: 'build', label: 'Build the site', hint: 'arkiviz build' },
        { value: 'propose', label: 'What does my branch change on the map?', hint: 'a free estimate, no AI call' },
        { value: 'setup', label: 'Choose the AI the agent uses', hint: 'arkiviz setup' },
        { value: 'help', label: 'Every command', hint: 'arkiviz --help' },
      ],
    }),
  );
  if (command === 'help') {
    p.outro('arkiviz --help');
    console.log(USAGE);
    process.exit(0);
  }
  if (command !== 'setup') given = [answered(await p.text({ message: 'Which folder?', initialValue: '.', validate: (v) => (v?.trim() ? undefined : 'A folder') })).trim()];
  if (command === 'build') values.out = answered(await p.text({ message: 'Write the site to', initialValue: values.out })).trim();
  if (command === 'propose') {
    values.base = answered(await p.text({ message: 'Compared with which branch?', initialValue: 'main', validate: (v) => (v?.trim() ? undefined : 'A branch') })).trim();
    values['dry-run'] = true;
  }
}

if (!command) {
  console.error(USAGE);
  process.exit(2);
}
if (!SYNOPSIS[command]) fail(`No command "${command}". arkiviz --help lists them.`, 2);
// init, dev and the agent work on the current dir by default.
const dirs = given.length || !['init', 'dev', 'draft', 'flows', ...AGENT].includes(command) ? given : ['.'];
if (dirs.length === 0 && !['publish', 'setup'].includes(command)) usage(command);

const title = (name: string) => {
  if (human && !framed) p.intro(styleText('inverse', ` arkiviz ${name} `));
  framed = true;
};
const done = (message: string) => (human ? p.outro(message) : console.log(message));

if (command === 'setup' && values.auto) {
  const path = configPath();
  const found = (await detect()).map((f) => (values.model && f.config.ARKIVIZ_LLM_URL ? { ...f, config: { ...f.config, ARKIVIZ_LLM_MODEL: values.model } } : f));
  const f = found.find(ready);
  if (!f) {
    fail(
      found.length
        ? `Found ${found.map((x) => x.label).join(', ')}, but no model to call: add --model <name>`
        : 'No AI found: no ANTHROPIC_API_KEY, OPENAI_API_KEY, MISTRAL_API_KEY or OPENROUTER_API_KEY, and no Ollama running. Run arkiviz setup.',
    );
  }
  writeConfig(f.config, path);
  if (human) p.log.success(`${f.label} (${f.hint}). Saved to ${path}, readable only by you.`);
  else console.log(`${f.label} (${f.hint}): saved to ${path}`);
} else if (command === 'setup' && [values.key, values.model, values.url, values.price].some((v) => v !== undefined)) {
  const path = configPath();
  try {
    const key = values.key === '-' ? readFileSync(0, 'utf8').trim() : values.key;
    const config = direct({ key, model: values.model, url: values.url, price: values.price }, readConfig(path));
    writeConfig(config, path);
    const model = config.ARKIVIZ_LLM_MODEL ?? 'claude-opus-5-5';
    if (human) p.log.success(`Saved to ${path}, readable only by you. propose, apply and sweep now use ${model}.`);
    else console.log(`saved to ${path}: ${model}`);
  } catch (e) {
    fail((e as Error).message, 2);
  }
} else if (command === 'setup') {
  if (!process.stdin.isTTY || !process.stdout.isTTY) fail('setup asks questions: run it in a terminal, or give the answers: arkiviz setup --key - < key.txt, or --auto.', 2);
  const path = configPath();
  try {
    title('setup');
    const config = await setup(terminal, readConfig(path), await detect());
    writeConfig(config, path);
    p.log.success(`Saved to ${path}, readable only by you.`);
    p.outro(`propose, apply and sweep now use ${config.ARKIVIZ_LLM_MODEL ?? 'claude-opus-5-5'}. Environment variables still win.`);
  } catch (e) {
    fail((e as Error).message);
  }
} else if (AGENT.includes(command)) {
  if (command === 'propose' && !values.base) usage('propose');
  if (command === 'apply' && !values.pr && !values.patch) usage('apply');
  title(command);
  // The spinner goes to stderr: stdout stays the comment or patch text for scripts.
  const spin = human ? p.spinner({ output: process.stderr }) : undefined;
  spin?.start(command === 'propose' ? 'Looking at the change' : command === 'apply' ? 'Updating the map' : 'Sweeping recent commits');
  const pr = values.pr ? Number(values.pr) : undefined;
  const repo = process.env.GITHUB_REPOSITORY;
  try {
    if (command === 'propose') {
      const out = await runPropose(dirs[0]!, { base: values.base!, head: values.head, pr, repo, preview: values.preview, dryRun: values['dry-run'] });
      spin?.stop(out.dry ? 'Structural change' : out.proposal ? 'Proposed' : 'Looked at the change');
      if (values.json) console.log(JSON.stringify({ state: out.state, usage: out.proposal?.usage, dry: out.dry }, null, 2));
      else if (!human) console.log(out.text);
      else if (out.dry) dryRun(out.dry, 'uncached with Claude Opus 5.5');
      else if (out.proposal || out.state?.patch.ops.length) {
        p.note(readable(out.text), 'On the pull request');
        const u = out.proposal?.usage;
        if (u) p.log.info(`${out.proposal!.calls} call(s) · ${u.input + u.cacheWrite + u.cacheRead} in (${u.cacheRead} from cache), ${u.output} out${u.dollars === undefined ? '' : ` · ≈ $${u.dollars.toFixed(3)}`}`);
        p.outro(pr ? `Comment updated on #${pr}` : 'Nothing posted: add --pr <n> on a pull request');
      } else done(out.text);
      if (!human && out.proposal) {
        const u = out.proposal.usage;
        console.error(`${out.proposal.calls} call(s) · ${u.input + u.cacheWrite + u.cacheRead} in (${u.cacheRead} from cache), ${u.output} out${u.dollars === undefined ? '' : ` · ≈ $${u.dollars.toFixed(3)}`}`);
      }
    } else if (command === 'apply') {
      const out = await runApply(dirs[0]!, { pr, repo, patchFile: values.patch, base: values.base });
      spin?.stop(out.changed ? 'Map updated' : 'Nothing to change');
      if (values.json) console.log(JSON.stringify(out));
      else done(out.summary);
    } else {
      const out = await runSweep(dirs[0]!, { since: values.since, dryRun: values['dry-run'] });
      spin?.stop(out.dry ? 'Structural changes' : out.changed ? 'The map was behind' : 'Swept');
      if (values.json) console.log(JSON.stringify(out));
      else if (!human) console.log(out.body ?? out.text);
      else if (out.dry) dryRun(out.dry, "through Claude's Batch API");
      else if (out.body) {
        p.note(readable(out.body), 'The pull request');
        p.outro('.arkiviz/model.yaml updated: commit it on the arkiviz branch, or let the action open the pull request');
      } else done(out.text);
    }
  } catch (e) {
    spin?.error('Failed');
    fail((e as Error).message);
  }
} else if (command === 'draft') {
  title('draft');
  await draft(dirs[0]!);
} else if (command === 'flows') {
  title('flows');
  await flows(dirs[0]!);
} else if (command === 'init') {
  title('init');
  try {
    const ask = human && process.stdin.isTTY
      ? async (guess: { name: string; owner: string }) => ({
          name: answered(await p.text({ message: 'What is the system called?', initialValue: guess.name, validate: (v) => (v?.trim() ? undefined : 'A name') })).trim(),
          owner: answered(await p.text({ message: 'Which team owns it?', initialValue: guess.owner, validate: (v) => (v?.trim() ? undefined : 'A team') })).trim(),
        })
      : undefined;
    const out = await init(dirs[0]!, ask);
    if (!human) {
      for (const line of [...out.done, ...out.next]) console.log(line);
    } else {
      for (const line of out.done) p.log.step(line[0]!.toUpperCase() + line.slice(1));
      // A fresh starter and an AI ready: offer the first map now.
      let ai: string | undefined;
      try {
        ai = fromEnv().name;
      } catch {
        // no AI set up: the next steps say how
      }
      const fresh = out.next.length > 0 && readFileSync(join(dirs[0]!, '.arkiviz', 'model.yaml'), 'utf8').includes('What it is for, in one line');
      if (fresh && ai && process.stdin.isTTY && answeredYes(await p.confirm({ message: `Let ${ai} write the first map from the code now?`, initialValue: true }))) {
        await draft(dirs[0]!);
      } else {
        if (out.next.length) p.note(out.next.join('\n'), 'Next');
        p.outro(out.next.length ? 'Set up.' : 'Nothing to do.');
      }
    }
  } catch (e) {
    fail((e as Error).message);
  }
} else if (command === 'publish') {
  if (!values.site || !values.branch || (!values.remove && !dirs[0])) usage('publish');
  const entries = publish(values.site, values.branch, { built: dirs[0], defaultBranch: values.default, remove: values.remove });
  const said = `${values.remove ? 'removed' : 'published'} ${values.branch}; the site lists ${entries.map((e) => e.name).join(', ') || 'no branch'}`;
  if (human) p.log.success(said);
  else console.log(said);
} else if (command === 'query') {
  const { graph, flows } = await load(values.in, { local });
  const picks = Object.fromEntries(values.pick.map((x) => x.split('=') as [string, string]));
  const out = query(graph, flows, dirs, picks);
  if (!out.ok) fail(out.error, out.usage ? 2 : 1);
  if (values.json) console.log(JSON.stringify(out.data, null, 2));
  else if (human) {
    title('query');
    p.note(out.text, dirs.join(' '));
    p.outro(styleText('dim', '--json gives the same as data, for scripts and agents'));
  } else console.log(out.text);
} else if (command === 'dev') {
  const viewer = resolve(import.meta.dirname, '../viewer');
  const abs = { dirs: dirs.map((d) => resolve(d)), local: Object.fromEntries(Object.entries(local).map(([k, v]) => [k, resolve(v)])), compare: values.compare && resolve(values.compare) };
  title('dev');
  // From npm there is no viewer source: serve the built viewer. In the ArkiViz repo, Vite runs it from source.
  if (!existsSync(join(viewer, 'vite.config.ts'))) {
    const url = await serve({ dist: join(viewer, 'dist'), ...abs });
    if (!human) console.log(url);
    else {
      p.log.success(`The map: ${styleText(['cyan', 'underline'], url)}`);
      p.log.info(`Reloads on every save in ${dirs.join(', ')}${values.compare ? `, compared with ${values.compare}` : ''}. Ctrl+C to stop.`);
    }
    await new Promise(() => {});
  }
  process.env.ARKIVIZ_DIRS = JSON.stringify(abs.dirs);
  process.env.ARKIVIZ_LOCAL = JSON.stringify(abs.local);
  if (abs.compare) process.env.ARKIVIZ_COMPARE = abs.compare;
  const { createServer } = await import('vite');
  const server = await createServer({ root: viewer, configFile: join(viewer, 'vite.config.ts'), logLevel: human ? 'warn' : 'info' });
  await server.listen();
  if (!human) server.printUrls();
  else {
    p.log.success(`The map: ${styleText(['cyan', 'underline'], server.resolvedUrls?.local[0] ?? `http://localhost:${server.config.server.port}`)}`);
    p.log.info(`Reloads on every save in ${dirs.join(', ')}${values.compare ? `, compared with ${values.compare}` : ''}. Ctrl+C to stop.`);
  }
} else {
  title(command);
  const model = await loadModelFile(dirs, { local, branch: values.branch });
  const ok = report(model.issues, `${model.elements.length} elements, ${model.relations.length} relations`);
  if (!ok) process.exit(1);

  if (command === 'build') {
    const dist = resolve(import.meta.dirname, '../viewer/dist');
    if (existsSync(dist)) await cp(dist, values.out, { recursive: true });
    else if (human) p.log.warn('The viewer is not built (npm run build -w @arkiviz/viewer): writing model.json only');
    else console.error('⚠ viewer not built (npm run build -w @arkiviz/viewer), writing model.json only');
    await mkdir(values.out, { recursive: true });
    await writeFile(join(values.out, 'model.json'), JSON.stringify(model));
    done(human ? `Wrote ${values.out}/: a static site for any web server` : `wrote ${values.out}`);
  } else if (human) p.outro('Valid.');
}

/** `arkiviz draft`: read the code, one call, write the checked map. */
async function draft(dir: string) {
  const spin = human ? p.spinner() : undefined;
  spin?.start('Reading the code');
  try {
    if (values.show) {
      const d = await runDraft(dir, { replace: values.replace, dryRun: true });
      spin?.stop(`What would be sent: ≈${d.tokens} tokens, from ${d.files} files. No call made.`);
      console.log(d.text);
      return;
    }
    if (values['dry-run']) {
      const d = await runDraft(dir, { replace: values.replace, dryRun: true });
      spin?.stop(`Read ${d.files} files that matter for the map`);
      done(`Would send ≈${d.tokens} tokens in one call. Dry run, no call made.`);
      return;
    }
    let ai = 'the AI';
    try {
      ai = fromEnv().name;
    } catch {
      // runDraft says what to do
    }
    spin?.message(`${ai} is writing the map`);
    const d = await runDraft(dir, { replace: values.replace });
    const patch = d.proposal!.patch;
    const unmd = (s: string) => s.replace(/\*\*|`/g, '');
    if (!human) {
      console.log(patch.summary);
      for (const op of patch.ops) console.log(`- ${unmd(says(op))}`);
      return;
    }
    spin?.stop(`Read ${d.files} files, wrote ${patch.ops.length} entries`);
    p.log.message(patch.summary);
    p.note(patch.ops.map((op) => unmd(says(op))).join('\n'), 'The map');
    for (const a of d.proposal!.alerts) p.log.warn(a);
    p.note(['arkiviz dev .                              review it in the browser', 'git -C .arkiviz add -A && git -C .arkiviz commit -m "First map"', 'git -C .arkiviz push -u origin arkiviz'].join('\n'), 'Next');
    p.outro('Written to .arkiviz/model.yaml: a first draft for you to correct, not the truth.');
  } catch (e) {
    spin?.error('No map written');
    fail((e as Error).message);
  }
}

/** `arkiviz flows`: the journeys from the code's entry points, two short passes, each flow checked against the code and the map. */
async function flows(dir: string) {
  const spin = human ? p.spinner() : undefined;
  spin?.start('Reading the entry points');
  try {
    if (values.show || values['dry-run']) {
      const f = await runFlows(dir, { replace: values.replace, dryRun: true });
      spin?.stop(`The first call: ≈${f.tokens} tokens, then one per flow. No call made.`);
      if (values.show) console.log(f.text);
      else done(`Would send ≈${f.tokens} tokens to pick the journeys. Dry run, no call made.`);
      return;
    }
    spin?.message('The AI is picking the journeys and writing their flows');
    const f = await runFlows(dir, { replace: values.replace });
    if (!human) {
      for (const w of f.written) console.log(`wrote ${w}`);
      for (const d of f.dropped) console.log(`dropped ${d}`);
      for (const c of f.cut) console.log(`cut ${c}`);
      return;
    }
    spin?.stop(`Wrote ${f.written.length} flows`);
    if (f.written.length) p.note(f.written.join('\n'), 'Flows');
    for (const d of f.dropped) p.log.warn(`Dropped ${d}`);
    for (const c of f.cut) p.log.warn(`Cut ${c}`);
    p.outro(f.written.length ? 'Review them with arkiviz dev, then commit them on the arkiviz branch.' : 'No flow written.');
  } catch (e) {
    spin?.error('No flows written');
    fail((e as Error).message);
  }
}

/** A confirm answered: true for yes, false for no; Ctrl+C stops. */
function answeredYes(v: boolean | symbol): boolean {
  if (typeof v === 'symbol') {
    p.cancel('Cancelled.');
    process.exit(130);
  }
  return v;
}

/** Issues grouped by where they are; true when there is no error. */
function report(issues: Issue[], summary: string): boolean {
  const errors = issues.filter((i) => i.severity === 'error').length;
  if (!human) {
    for (const i of issues) console.error(`${i.severity === 'error' ? '✘' : '⚠'} ${i.scope}: ${i.message}`);
    console.error(errors ? `${errors} error(s)` : `✔ ${summary}`);
    return !errors;
  }
  // Grouped by where, the same message once with a count, at most SHOWN lines a place: one broken file can
  // fail dozens of flow steps, and the first lines say why. Piped output above keeps every line.
  const SHOWN = 8;
  const where = (scope: string) => (scope.startsWith('/') ? relative(process.cwd(), scope) || '.' : scope);
  for (const [scope, list] of Map.groupBy(issues, (i) => i.scope)) {
    const lines = [...Map.groupBy(list, (i) => `${i.severity}\u0000${i.message.replace(/^✖\s*/, '')}`)].map(([key, same]) => {
      const [severity, message] = key.split('\u0000') as [string, string];
      return `${severity === 'error' ? styleText('red', '✘') : styleText('yellow', '⚠')} ${message}${same.length > 1 ? styleText('dim', ` ×${same.length}`) : ''}`;
    });
    const more = lines.length > SHOWN ? `\n${styleText('dim', `… and ${lines.length - SHOWN} more (pipe the output to see them all)`)}` : '';
    const text = `${styleText('bold', where(scope))}\n${lines.slice(0, SHOWN).join('\n')}${more}`;
    if (list.some((i) => i.severity === 'error')) p.log.error(text);
    else p.log.warn(text);
  }
  if (errors) p.outro(styleText('red', `${errors} error${errors === 1 ? '' : 's'}`));
  else p.log.success(summary);
  return !errors;
}

/** A dry run for people: why it looks structural, then the price of finding out (none extra on a subscription). */
function dryRun(d: Dry, how: string) {
  p.log.message(d.reasons.map((r) => `${styleText('dim', '•')} ${r}`).join('\n'));
  let ai: string | undefined;
  try {
    ai = fromEnv().name;
  } catch {
    // no AI set up yet: show the API price
  }
  const cost = ai?.includes('Claude Code') ? 'through Claude Code, on your subscription' : `≈ $${d.dollars.toFixed(3)} ${how}`;
  p.outro(`Would send ≈${d.tokens} tokens: ${cost}. Dry run, no call made.`);
}

/** The pull request text minus what only GitHub reads (state, HTML comments, details tags). */
function readable(markdown: string): string {
  return markdown
    .replace(/<!--[\s\S]*?-->\n?/g, '')
    .replace(/<\/?(details|summary|sub)>/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
