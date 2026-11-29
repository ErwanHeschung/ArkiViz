import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { join, matchesGlob, posix } from 'node:path';
import { parse, parseDocument } from 'yaml';
import type { Slice } from '@arkiviz/core';
import { deployedAt, deploymentShape, EMPTY_TREE, gateGit, serviceFamilies, skipped } from './gate.ts';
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
- components only where a container has clear parts that receive or send across its edge (route handlers, a consumer,
  a database or ledger module, a client of an outside system, a publisher): 3 to 6, at most 8, each on at least one relation;
  none for a small service, never utils, logger or config. A single app's components are its modules (listed below when there is one app).
A library or framework that other code imports, with nothing that runs on its own outside examples and tests, has no map:
return no ops, and say so in the summary ("Express is a web framework library: nothing in it runs on its own").
Only what the code shows. The summary becomes the map's description: one sentence on what this repo does, about the repo itself
("Saleor is a headless commerce engine…"), never about this task.`;

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** The container a file belongs to, by its folders: src/Ordering.API/x.cs is ordering-api's. */
export function ownerOf(file: string, ids: string[]): string | undefined {
  const segments = file.split('/').map(norm);
  return ids
    .filter((id) => norm(id).length >= 3 && segments.some((s) => s === norm(id) || (s.includes(norm(id)) && norm(id).length >= 5)))
    .sort((a, b) => b.length - a.length)[0];
}

/**
 * Libraries that reach some service of their kind, not one you could name on the map (an HTTP client, an ORM, a job runner),
 * or where traces and errors go: every service of the OpenTelemetry demo depends on an OTLP exporter, and a map may leave it out.
 */
const GENERIC = new Set(['axios', 'undici', 'requests', 'httpx', 'aiohttp', 'reqwest', 'okhttp', 'retrofit', 'feign', 'openfeign', 'restclient', 'webclient',
  'resttemplate', 'grpc', 'jdbc', 'jpa', 'prisma', 'typeorm', 'sequelize', 'knex', 'drizzle', 'sqlalchemy', 'gorm', 'sqlx', 'diesel', 'ecto', 'dapper',
  'entityframeworkcore', 'celery', 'bull', 'bullmq', 'sidekiq', 'resque', 'rq', 'kombu', 'hangfire', 'masstransit', 'nservicebus', 'smtp',
  'otlp', 'zipkin', 'jaeger', 'sentry', 'datadog', 'newrelic', 'instana', 'honeycomb']);
/** Services in a deployment file that watch or run the others (traces, metrics, admin UIs): a map may leave them out. */
const TOOLING_SERVICE = /grafana|prometheus|jaeger|otel|collector|zipkin|kibana|loki|tempo|adminer|pgadmin|mailhog|mailpit|portainer|alertmanager|opensearch-dashboards/;

/**
 * Clues from the code that the drafted map has no line for: a part that names another service's address, that consumes
 * or publishes events with no line to a queue, that depends on a client of a named product (stripe, postgres) with no line
 * to it; and from the deployment files (`deploy`, deploymentFacts' lines): an address in a service's env with no line,
 * a service that runs with no element. Sent back once with the draft.
 * Parts are matched to containers by folder name (a single app owns every file), services by host name; what can't be matched is left alone.
 */
export function missingLines(reasons: string[], yaml: string, deploy: Iterable<string> = []): string[] {
  const m = parse(yaml) as Slice;
  const containers = Object.entries(m.containers ?? {});
  const elements = [...containers, ...Object.entries(m.externals ?? {})];
  const ids = elements.map(([id]) => id);
  const rels = (m.relations ?? []).map((r) => ({ from: r.from.split('.')[0]!, to: r.to.split('.')[0]!, async: r.kind === 'async' }));
  const stores = new Set(containers.filter(([, c]) => c.kind === 'queue' || c.kind === 'cache').map(([id]) => id));
  const apps = containers.filter(([, c]) => !['database', 'cache', 'queue', 'storage', 'person'].includes(c.kind ?? ''));
  const owner = (file: string) => ownerOf(file, containers.map(([id]) => id)) ?? (apps.length === 1 ? apps[0]![0] : undefined);
  const target = (host: string) => {
    const h = norm(host);
    return ids.filter((id) => norm(id) === h || (norm(id).length >= 4 && h.includes(norm(id)))).sort((a, b) => b.length - a.length)[0];
  };
  // An element a product names: by its id, name or tech ("db" with tech PostgreSQL is postgres).
  const product = (family: string) => elements.find(([id, e]) => [id, e.name, e.tech].some((v) => v && norm(v).includes(family)))?.[0];
  const linked = (a: string, b: string) => rels.some((r) => (r.from === a && r.to === b) || (r.from === b && r.to === a));
  const out = new Map<string, string>();
  for (const r of reasons) {
    const dep = /^(.+?): adds dependency (\S+)$/.exec(r);
    if (dep) {
      const from = owner(dep[1]!);
      for (const family of from ? serviceFamilies(dep[2]!).filter((f) => !GENERIC.has(f)) : []) {
        const to = product(family);
        if (to === from || (to && linked(from!, to))) continue;
        out.set(`${from}>${to ?? family}`, `${from} → ${to ?? family}: ${dep[1]} depends on ${dep[2]}`);
      }
      continue;
    }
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
  // Deployment files: `service cart`, `cart image rs-cart`, `cart env REDIS_URL=redis://cache:#`, `Deployment/cart …`.
  const facts = [...deploy];
  const running = (name: string) => name.replace(/^(Deployment|StatefulSet|DaemonSet|CronJob|Job)\//, '');
  for (const f of facts) {
    const env = /^(\S+) env ([A-Z][A-Z0-9_]*)=(?:[a-z][a-z0-9+.-]*:\/\/)?(?:[^@/\s]*@)?([a-z][\w-]*)/i.exec(f);
    if (env) {
      const [from, to] = [target(running(env[1]!)), target(env[3]!)];
      if (from && to && from !== to && !linked(from, to)) out.set(`${from}>${to}`, `${from} → ${to}: its deployment sets ${env[2]} to ${env[3]}`);
      continue;
    }
    const svc = /^(?:service (\S+)|(?:Deployment|StatefulSet|DaemonSet|CronJob)\/(\S+))$/.exec(f);
    const name = svc && (svc[1] ?? svc[2])!;
    if (!name || TOOLING_SERVICE.test(name) || target(name)) continue;
    const image = facts.map((x) => /^(\S+) image (\S+)$/.exec(x)).find((x) => x && running(x[1]!) === name)?.[2];
    if (image && (TOOLING_SERVICE.test(image) || serviceFamilies(image).some((fam) => product(fam)) || target(image))) continue;
    out.set(`runs ${name}`, `${name}: runs in the deployment files${image ? ` (image ${image})` : ''}, no element on the map`);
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
const NOT_A_PART = /(^|\/)(\.[^/]+|([\w-]*[-_])?(tests?|e2e)|cypress|playwright|fixtures|examples?|docs?|scripts|tools)(\/|$)/;

/**
 * How the repo's own parts use each other, which no dependency or route shows. A part is a folder with a manifest
 * (not inside another part, not tests, docs or a tool's dot folder); it uses another when it names that part's package
 * (an import, a require, a manifest key: npm name, Cargo crate, Go module) or a path into its folder ("../viewer").
 * Two git greps for the whole repo, the matching in here: fast on a monorepo of hundreds of parts.
 */
export function parts(root: string): string[] {
  const all = [...new Set(gitText(root, ['ls-files']).split('\n').filter((f) => MANIFEST.test(f)).map((f) => (f.includes('/') ? f.slice(0, f.lastIndexOf('/')) : '')))];
  const dirs = all.filter((d) => d && !NOT_A_PART.test(d) && !all.some((o) => o && o !== d && d.startsWith(`${o}/`)));
  if (dirs.length < 2) return [];
  const owner = (file: string) => dirs.find((d) => file.startsWith(`${d}/`));
  // Each part's own names: npm package, Cargo crate (as code writes it, with _), Go module.
  const named = new Map<string, string>();
  const shown = new Map<string, string>();
  for (const to of dirs) {
    const read = (f: string) => gitText(root, ['show', `HEAD:${to}/${f}`]);
    const names = [
      (() => {
        try {
          return JSON.parse(read('package.json')).name as string | undefined;
        } catch {
          return undefined;
        }
      })(),
      /^\s*name\s*=\s*"([^"]+)"/m.exec(read('Cargo.toml'))?.[1],
      /^module\s+(\S+)/m.exec(read('go.mod'))?.[1],
    ].filter((n): n is string => !!n);
    for (const n of names) named.set(n, to), named.set(n.replace(/-/g, '_'), to);
    if (names[0]) shown.set(to, names[0]);
  }
  const skip = [':!*.md', ':!*lock*', ':!*.test.*', ':!*.spec.*', ':!**/test/**', ':!**/tests/**', ':!**/__tests__/**', ':!**/node_modules/**'];
  const lines = [
    ...gitText(root, ['grep', '-I', '-E', '-e', '\\.\\./|^\\s*(import|export|from|use|using)\\b|\\bfrom\\s+[\'"`]|require\\(|^\\s*(\\w+\\s+)?"[^"\\s]+"\\s*$', 'HEAD', '--', ...dirs, ':!*.json', ...skip]).split('\n'),
    ...gitText(root, ['grep', '-I', '-E', '-e', '^\\s*"[@a-z0-9][^"]*"\\s*:', '-e', '^\\s*[a-z0-9_-]+(\\.workspace)?\\s*=', 'HEAD', '--', ...dirs.flatMap((d) => [`${d}/package.json`, `${d}/Cargo.toml`])]).split('\n'),
  ];
  const by = new Map<string, Set<string>>();
  const use = (file: string, from: string, to: string | undefined) => {
    if (!to || to === from) return;
    const key = `${from}\u0000${to}`;
    by.set(key, (by.get(key) ?? new Set()).add(file.slice(from.length + 1)));
  };
  const partAt = (path: string) => dirs.find((d) => path === d || path.startsWith(`${d}/`));
  for (const line of lines) {
    const m = /^HEAD:([^:]+):(.*)$/.exec(line);
    const from = m && owner(m[1]!);
    if (!m || !from) continue;
    const [file, text] = [m[1]!, m[2]!];
    for (const [, ref] of text.matchAll(/['"`]([^'"`\s]+)['"`]/g)) {
      const pkg = ref!.startsWith('@') ? ref!.split('/').slice(0, 2).join('/') : ref!.split('/')[0]!;
      use(file, from, named.get(ref!) ?? named.get(pkg) ?? [...named].find(([n]) => n.includes('/') && ref!.startsWith(`${n}/`))?.[1]);
      if (ref!.startsWith('.')) use(file, from, partAt(posix.normalize(posix.join(posix.dirname(file), ref!))));
    }
    // Rust: `use lemmy_db_schema::…`, `lemmy_db_schema = { workspace = true }`
    for (const [, word] of text.matchAll(/\b([a-z][a-z0-9_]*)(?:::|(?:\.workspace)?\s*=)/g)) use(file, from, named.get(word!));
  }
  // One line per part that uses others; the files that show it only while there are few (a crate graph of 40 is long).
  const out = new Map<string, string[]>();
  for (const [key, set] of by) {
    const [from, to] = key.split('\u0000') as [string, string];
    const files = [...set];
    out.set(from, [...(out.get(from) ?? []), `${to}${shown.has(to) ? ` (${shown.get(to)})` : ''}: ${files.slice(0, 3).join(', ')}${files.length > 3 ? ` and ${files.length - 3} more` : ''}`]);
  }
  return [...out].map(([from, tos]) => (tos.length <= 3 ? tos.map((t) => `- ${from} uses ${t}`).join('\n') : `- ${from} uses ${tos.map((t) => t.slice(0, t.indexOf(': '))).join(', ')}`));
}

/**
 * One app: its likely components, the folders that receive or send across its edge (routes served, calls, clients, events),
 * at most 8. Nothing when no folder holds two of those.
 */
export function modules(reasons: string[]): string {
  const KINDS: [RegExp, string][] = [[/^serves /, 'routes'], [/^calls /, 'calls'], [/^starts using /, 'clients'], [/^(publishes|consumes) /, 'events'], [/^runs on schedule /, 'jobs']];
  const by = new Map<string, { counts: Map<string, number>; files: Set<string> }>();
  for (const r of reasons) {
    const at = r.indexOf(': ');
    const [file, fact] = [r.slice(0, at), r.slice(at + 2)];
    const kind = KINDS.find(([re]) => re.test(fact))?.[1];
    if (at < 0 || !kind || !file.includes('/')) continue;
    const dir = file.slice(0, file.lastIndexOf('/'));
    if (/(^|\/)(config|routes|tasks|initializers|models|migrations)(\/|$)/.test(dir)) continue; // Rails-style central route files say nothing of modules
    const m = by.get(dir) ?? { counts: new Map(), files: new Set() };
    m.counts.set(kind, (m.counts.get(kind) ?? 0) + 1);
    m.files.add(file.slice(dir.length + 1));
    by.set(dir, m);
  }
  const total = (m: { counts: Map<string, number> }) => [...m.counts.values()].reduce((a, b) => a + b, 0);
  const rows = [...by].filter(([, m]) => total(m) >= 2).sort((a, b) => total(b[1]) - total(a[1])).slice(0, 8);
  if (!rows.length) return '';
  const said = (m: { counts: Map<string, number> }) => [...m.counts].map(([k, n]) => `${n} ${k}`).join(', ');
  return `Modules of this app, the folders that receive or send across its edge:\n${rows.map(([d, m]) => `- ${d}: ${said(m)} in ${[...m.files].slice(0, 4).join(', ')}${m.files.size > 4 ? ` and ${m.files.size - 4} more` : ''}`).join('\n')}\n\n`;
}

/** Components the draft should not keep: more than 8 in a container, or one on no relation (a utils, a logger). */
export function componentClues(yaml: string): string[] {
  const m = parse(yaml) as Slice;
  const refs = (m.relations ?? []).flatMap((r) => [r.from, r.to]);
  const out: string[] = [];
  for (const [id, c] of Object.entries(m.containers ?? {})) {
    const names = Object.keys(c.components ?? {});
    if (names.length > 8) out.push(`${id} has ${names.length} components: keep the 3 to 8 that receive or send across its edge`);
    for (const k of names) if (!refs.some((r) => r === `${id}.${k}` || r.startsWith(`${id}.${k}.`))) out.push(`${id}.${k} is on no line: draw what it receives or sends, or leave it out`);
  }
  return out.slice(0, 20);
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
  // A big monorepo's part graph is long: kept to a share of the budget, so the files' own facts still fit.
  const all = parts(root);
  const uses: string[] = [];
  for (const line of all) {
    if (uses.join('\n').length + line.length > budget / 8) {
      uses.push(`- … ${all.length - uses.length} more parts that use others`);
      break;
    }
    uses.push(line);
  }
  // Modules are one app's: a repo of several parts (a folder with a manifest each) gets its parts as containers instead.
  const manifests = gitText(root, ['ls-files']).split('\n').filter((f) => MANIFEST.test(f) && !NOT_A_PART.test(f));
  const oneApp = new Set(manifests.map((f) => f.slice(0, f.lastIndexOf('/') + 1))).size <= 1;
  let text = `Top-level folders: ${folders.join(' ') || '(none)'}\n\n${uses.length ? `How this repo's own parts use each other (draw these as relations):\n${uses.join('\n')}\n\n` : oneApp ? modules(reasons) : ''}Per file:\n`;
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

  const deploy = deployedAt(r.root, 'HEAD', g.files);
  const proposal = await propose(o.llm ?? fromEnv(), r.model, g, { yaml: blank, tail, review: (y) => [...missingLines(g.reasons, y, deploy), ...componentClues(y)] });
  // A library: nothing runs, so nothing to map. The starter stays, and the AI's reason is the error.
  if (!proposal.patch.ops.length) throw new Error(`no map written: ${proposal.patch.summary || 'the AI found nothing that runs on its own'}`);
  const out = parseDocument(proposal.yaml);
  if (!out.get('desc') && proposal.patch.summary) out.set('desc', proposal.patch.summary);
  await writeFile(file, out.toString());
  return { proposal, files: g.files.length };
}
