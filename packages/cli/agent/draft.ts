import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { join, matchesGlob } from 'node:path';
import { parse, parseDocument } from 'yaml';
import type { Slice } from '@arkiviz/core';
import { deploymentShape, EMPTY_TREE, gateGit, skipped } from './gate.ts';
import { estimate, prompt, propose, type Proposal } from './propose.ts';
import { fromEnv, type LLM } from './llm.ts';
import { repo } from './run.ts';

/** What `arkiviz init` writes: a placeholder to be replaced, not a map someone wrote. */
const STARTER = 'What it is for, in one line';

const TASK = `This repo has no map yet. Below is what its committed code says about its architecture: per file, the services
and clients it uses, the routes it serves and calls, its dependencies and settings, then its deployment files and API contracts.
Return the ops that build its first map:
- one container per part that runs on its own (a service, a worker, a web or mobile app, a function), named after its folder;
  a single app is one container; a browser front end whose code calls the backend's API (fetch, axios) is its own ui container,
  even when the backend serves its files;
- the databases, caches, queues and storage they use, as containers of those kinds;
- the outside systems they call (a payment provider, an email API, a cloud service), as externals;
- the relations between them, labelled with what travels (one per route or event, "POST /refund", "order placed"),
  with payloads where a contract or the code shows the fields. When one part calls more than a few routes of another,
  one relation that says what they cover ("users, items"), not some routes picked out next to it;
- events through a queue or bus: one relation from each publisher to the queue and from the queue to each consumer, kind async;
- components inside a container only where the code shows its main modules, and then all of them, not a few;
  a single app's components are its modules, the folders that serve its routes (listed below when there is one app).
A library or framework that other code imports, with nothing that runs on its own outside examples and tests, has no map:
return no ops, and say so in the summary ("Express is a web framework library: nothing in it runs on its own").
Only what the code shows. The summary becomes the map's description: one sentence on what this repo does, about the repo itself
("Saleor is a headless commerce engine…"), never about this task.`;

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * Clues from the code that the drafted map has no line for: a part that names another service's address,
 * a part that consumes or publishes events with no line to a queue. Sent back once with the draft.
 * Parts are matched to containers by folder name, services by host name; what can't be matched is left alone.
 */
export function missingLines(reasons: string[], yaml: string): string[] {
  const m = parse(yaml) as Slice;
  const containers = Object.entries(m.containers ?? {});
  const ids = [...containers.map(([id]) => id), ...Object.keys(m.externals ?? {})];
  const rels = (m.relations ?? []).map((r) => ({ from: r.from.split('.')[0]!, to: r.to.split('.')[0]!, async: r.kind === 'async' }));
  const stores = new Set(containers.filter(([, c]) => c.kind === 'queue' || c.kind === 'cache').map(([id]) => id));
  const owner = (file: string) => {
    const segments = file.split('/').map(norm);
    return containers
      .map(([id]) => id)
      .filter((id) => norm(id).length >= 3 && segments.some((s) => s === norm(id) || (s.includes(norm(id)) && norm(id).length >= 5)))
      .sort((a, b) => b.length - a.length)[0];
  };
  const target = (host: string) => {
    const h = norm(host);
    return ids.filter((id) => norm(id) === h || (norm(id).length >= 4 && h.includes(norm(id)))).sort((a, b) => b.length - a.length)[0];
  };
  const linked = (a: string, b: string) => rels.some((r) => (r.from === a && r.to === b) || (r.from === b && r.to === a));
  const out = new Map<string, string>();
  for (const r of reasons) {
    const [, file, does, what] = /^(.+?): (calls|consumes|publishes) (\S+)$/.exec(r) ?? [];
    if (!file || !what) continue;
    const from = owner(file);
    if (!from) continue;
    if (does === 'calls') {
      const to = !what.includes('/') && target(what);
      if (to && to !== from && !linked(from, to)) out.set(`${from}>${to}`, `${from} → ${to}: ${file} calls ${what}`);
    } else if (does === 'publishes' && !rels.some((x) => x.from === from && (stores.has(x.to) || x.async))) {
      out.set(`${from} publishes`, `${from} → the queue: ${file} publishes ${what}`);
    } else if (does === 'consumes' && !rels.some((x) => (x.to === from && (stores.has(x.from) || x.async)) || (x.from === from && stores.has(x.to)))) {
      out.set(`${from} consumes`, `the queue → ${from}: ${file} consumes ${what}`);
    }
  }
  return [...out.values()].slice(0, 20);
}

const MANIFEST = /(^|\/)(package\.json|go\.mod|pom\.xml|build\.gradle(\.kts)?|pyproject\.toml|Cargo\.toml|[^/]*\.csproj|Gemfile|Dockerfile)$/;
const gitText = (root: string, args: string[]) => {
  try {
    return execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    return ''; // git grep exits 1 when nothing matches
  }
};
/** Settings files that name the services an app reaches (Spring, .NET, Rails, dotenv examples). */
const CONFIG = ['**/application*.{yml,yaml,properties}', '**/bootstrap*.{yml,yaml}', '**/appsettings*.json', '**/.env.example', '**/.env.sample', '**/env.example', '**/config/*.{yml,yaml}'];
const NOT_A_PART = /(^|\/)(tests?|e2e|fixtures|examples?|docs?|scripts|tools)(\/|$)/;
const escape = (v: string) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * How the repo's own parts use each other, which no dependency or route shows. A part is a folder with a manifest
 * (not inside another part, not tests or docs); it uses another when it imports that part's package
 * (an import, a require, a package.json dependency) or names a relative path into its folder ("../viewer").
 */
export function parts(root: string): string[] {
  const all = [...new Set(gitText(root, ['ls-files']).split('\n').filter((f) => MANIFEST.test(f)).map((f) => f.slice(0, f.lastIndexOf('/'))))];
  const dirs = all.filter((d) => d && !NOT_A_PART.test(d) && !all.some((o) => o && o !== d && d.startsWith(`${o}/`)));
  if (dirs.length < 2) return [];
  const owner = (file: string) => dirs.find((d) => file.startsWith(`${d}/`));
  const lines: string[] = [];
  // ponytail: one git grep per part; fine up to a few hundred parts.
  for (const to of dirs) {
    const base = escape(to.slice(to.lastIndexOf('/') + 1));
    let pkg: string | undefined;
    try {
      pkg = JSON.parse(gitText(root, ['show', `HEAD:${to}/package.json`])).name;
    } catch {}
    const q = `['"\`]`;
    const names = [`\\.\\./([^'"\`]*/)?${base}(${q}|/)`];
    if (pkg) names.push(`(from|import|require\\()\\s*${q}${escape(pkg)}(/[^'"\`]*)?${q}`, `"${escape(pkg)}"\\s*:`);
    const hits = gitText(root, ['grep', '-l', '-E', ...names.flatMap((n) => ['-e', n]), 'HEAD', '--', ...dirs.filter((d) => d !== to), ':!*.md', ':!*lock*', ':!*.test.*', ':!**/test/**', ':!**/tests/**'])
      .split('\n')
      .filter(Boolean)
      .map((l) => l.replace(/^HEAD:/, ''));
    const by = new Map<string, string[]>();
    for (const file of hits) {
      const from = owner(file);
      if (from && from !== to) by.set(from, [...(by.get(from) ?? []), file.slice(from.length + 1)]);
    }
    for (const [from, files] of by) lines.push(`- ${from} uses ${to}${pkg ? ` (${pkg})` : ''}: ${files.slice(0, 3).join(', ')}${files.length > 3 ? ` and ${files.length - 3} more` : ''}`);
  }
  return lines;
}

/** One app: the folders that serve its routes, its likely components. Nothing when no folder serves two routes. */
function modules(reasons: string[]): string {
  const by = new Map<string, { routes: number; files: Set<string> }>();
  for (const r of reasons) {
    const [, file] = /^(.+?): serves /.exec(r) ?? [];
    if (!file || !file.includes('/')) continue;
    const dir = file.slice(0, file.lastIndexOf('/'));
    if (/(^|\/)(config|routes|tasks|initializers|models|migrations)(\/|$)/.test(dir)) continue; // Rails-style central route files say nothing of modules
    const m = by.get(dir) ?? { routes: 0, files: new Set() };
    m.routes++;
    m.files.add(file.slice(dir.length + 1));
    by.set(dir, m);
  }
  const rows = [...by].filter(([, m]) => m.routes >= 2).sort((a, b) => b[1].routes - a[1].routes).slice(0, 25);
  if (!rows.length) return '';
  return `Modules of this app, the folders that serve its routes:\n${rows.map(([d, m]) => `- ${d}: ${m.routes} routes in ${[...m.files].slice(0, 4).join(', ')}${m.files.size > 4 ? ` and ${m.files.size - 4} more` : ''}`).join('\n')}\n\n`;
}

/** The repo as the free filter reads it, from an empty tree: facts per file, then deployment files and contracts in full. */
function context(root: string, reasons: string[], files: string[], budget = 120_000): string {
  const byFile = new Map<string, string[]>();
  for (const r of reasons) {
    const at = r.indexOf(': ');
    if (at < 0) continue;
    const fact = r
      .slice(at + 2)
      .replace(/^serves a new route /, 'serves ')
      .replace(/^adds dependency /, 'depends on ')
      .replace(/^starts using /, 'uses ')
      .replace(/^new setting /, 'setting ')
      .replace(/ changed$/, '');
    byFile.set(r.slice(0, at), [...(byFile.get(r.slice(0, at)) ?? []), fact]);
  }
  const folders = reasons.filter((r) => r.startsWith('new top-level folder')).map((r) => r.replace('new top-level folder ', ''));
  const uses = parts(root);
  let text = `Top-level folders: ${folders.join(' ') || '(none)'}\n\n${uses.length ? `How this repo's own parts use each other (draw these as relations):\n${uses.join('\n')}\n\n` : modules(reasons)}Per file:\n`;
  for (const [file, facts] of byFile) {
    const line = `- ${file}: ${facts.join('; ')}\n`;
    if (text.length + line.length > budget / 2) {
      text += `- … ${byFile.size} files in all; the rest left out\n`;
      break;
    }
    text += line;
  }
  // Deployment files, contracts and service settings say what runs, what it reaches and what travels: the model reads them,
  // deployment files cut to the lines that say so, each text once (a proto copied into four services is one).
  const configs = gitText(root, ['ls-files']).split('\n').filter((f) => f && !skipped(f) && CONFIG.some((g) => matchesGlob(f, g)));
  const whole = [...files.filter((f) => (byFile.get(f) ?? []).some((x) => x === 'deployment file' || x === 'API contract')), ...configs];
  const sent: { file: string; lines: Set<string> }[] = [];
  for (const f of [...new Set(whole)]) {
    const body = deploymentShape(f, gitText(root, ['show', `HEAD:${f}`])).slice(0, configs.includes(f) ? 3000 : 6000).trim();
    if (!body) continue;
    // A copy (a proto in four services, a Helm chart of the same manifests): its lines without templating, mostly seen in one file already.
    const lines = new Set(body.split('\n').map((l) => l.replace(/\{\{.*?\}\}|["'\s]/g, '')).filter(Boolean));
    const same = sent.find((s) => [...lines].filter((l) => s.lines.has(l)).length >= 0.7 * lines.size)?.file;
    const block = same ? `\n--- ${f}: mostly the same as ${same}\n` : `\n--- ${f}\n${body}\n`;
    if (text.length + block.length > budget) {
      text += `\n[left out for size: ${whole.slice(whole.indexOf(f)).join(', ')}]\n`;
      break;
    }
    if (!same) sent.push({ file: f, lines });
    text += block;
  }
  return text;
}

export interface Draft {
  proposal?: Proposal;
  /** Dry run: what would be sent, and its size. */
  tokens?: number;
  text?: string;
  files: number;
}

/**
 * The first map of a repo, from its committed code: the free filter reads it all, one call writes the map,
 * checked like any proposal. Replaces init's starter; a map someone already wrote needs `replace`.
 */
export async function runDraft(dir: string, o: { replace?: boolean; dryRun?: boolean; llm?: LLM } = {}): Promise<Draft> {
  const r = await repo(dir);
  const file = join(r.model, 'model.yaml');
  const text = await readFile(file, 'utf8');
  if (!text.includes(STARTER) && !o.replace) throw new Error(`${file} already has a map: arkiviz draft --replace writes a new one over it`);
  const g = gateGit(r.root, EMPTY_TREE, 'HEAD', { ...r.rules, referenced: [] });
  if (!g.reasons.length) throw new Error('nothing to map in the committed code: no dependencies, routes, services or deployment files found');

  // A blank map of this system: what init asked (system, name, owner) stays, the placeholders go.
  const doc = parseDocument(text);
  for (const k of ['containers', 'externals', 'relations']) doc.delete(k);
  if (String(doc.get('desc') ?? '').startsWith('What ')) doc.delete('desc');
  doc.comment = null; // the starter's commented-out example
  const blank = doc.toString();
  const tail = `${TASK}\n\n${context(r.root, g.reasons, g.files)}`;
  if (o.dryRun) {
    const p = prompt(blank, g, tail);
    return { tokens: estimate(blank, { reasons: [], diff: tail }).tokens, text: [...p.system, p.cached, p.tail].join('\n\n'), files: g.files.length };
  }

  const proposal = await propose(o.llm ?? fromEnv(), r.model, g, { yaml: blank, tail, review: (y) => missingLines(g.reasons, y) });
  // A library: nothing runs, so nothing to map. The starter stays, and the AI's reason is the error.
  if (!proposal.patch.ops.length) throw new Error(`no map written: ${proposal.patch.summary || 'the AI found nothing that runs on its own'}`);
  const out = parseDocument(proposal.yaml);
  if (!out.get('desc') && proposal.patch.summary) out.set('desc', proposal.patch.summary);
  await writeFile(file, out.toString());
  return { proposal, files: g.files.length };
}
