import { execFileSync } from 'node:child_process';
import { matchesGlob } from 'node:path';

/**
 * The free filter in front of the agent: does this diff change what the architecture map says?
 * Most pull requests don't, and never reach Claude. Heuristics, tuned to miss little rather than to be exact;
 * a repo adds or silences paths with `agent.structural` / `agent.ignore` in its model.yaml.
 */
export interface GateRules {
  structural?: string[];
  ignore?: string[];
  /** Contract files the model's payload refs point at (paths from the repo root): they stay current on their own. */
  referenced?: string[];
}
export interface GateResult {
  structural: boolean;
  reasons: string[];
  /** Files that made it structural: what Claude reads, and what a stored patch depends on. */
  files: string[];
  /** Those files' hunks, capped. */
  diff: string;
}

const SKIP = [
  '.arkiviz/**', '**/*.md', '**/docs/**', '**/test/**', '**/tests/**', '**/__tests__/**', '**/*.test.*', '**/*_test.*', '**/*.spec.*',
  '**/package-lock.json', '**/yarn.lock', '**/pnpm-lock.yaml', '**/go.sum', '**/Cargo.lock', '**/poetry.lock', '**/Gemfile.lock', '**/composer.lock',
];
const INFRA = [
  '**/Dockerfile*', '**/docker-compose*.y*ml', '**/compose*.y*ml', '**/*.tf', '**/k8s/**', '**/kubernetes/**', '**/helm/**', '**/charts/**',
  '**/kustomization.y*ml', '**/serverless.y*ml', '**/Procfile', '**/fly.toml', '**/app.yaml', '**/render.yaml', '**/vercel.json', '**/netlify.toml',
];
/** API contracts: what routes and events carry. */
const CONTRACTS = [
  '**/openapi*.{yaml,yml,json}', '**/swagger*.{yaml,yml,json}', '**/asyncapi*.{yaml,yml,json}', '**/*.proto', '**/*.avsc',
  '**/*.graphql', '**/*.gql', '**/schemas/**/*.json', '**/*.schema.json',
];
const MANIFESTS = [
  '**/package.json', '**/go.mod', '**/requirements*.txt', '**/pyproject.toml', '**/Pipfile', '**/Cargo.toml', '**/pom.xml',
  '**/build.gradle*', '**/Gemfile', '**/composer.json', '**/*.csproj',
];
/** Libraries that talk to another process: HTTP, RPC, queues, databases, caches, storage, well-known APIs. */
const CLIENTS = [
  'axios', 'got', 'node-fetch', 'undici', 'ky', 'requests', 'httpx', 'aiohttp', 'urllib3', 'net/http', 'resty', 'okhttp', 'retrofit', 'feign',
  'grpc', '@grpc/[\\w-]+', 'kafkajs', 'kafka', 'sarama', 'confluent[\\w-]*', 'amqplib', 'amqp', 'rabbitmq', 'pika', 'nats', 'bullmq', 'bull', 'celery',
  'sqs', 'sns', 'pubsub', 'eventbridge', 'kinesis', 'ioredis', 'redis', 'memcached?', 'pg', 'postgres', 'psycopg2?', 'asyncpg', 'mysql2?',
  'mongodb', 'mongoose', 'prisma', '@prisma/client', 'sequelize', 'typeorm', 'drizzle-orm', 'knex', 'sqlalchemy', 'gorm', 'database/sql', 'sqlx',
  'jdbc', 'elasticsearch', '@elastic/[\\w-]+', 'opensearch', 'typesense', '@aws-sdk/client-[\\w-]+', 'aws-sdk', 'boto3', '@google-cloud/[\\w-]+',
  'stripe', 'twilio', '@sendgrid/[\\w-]+', 'openai', '@anthropic-ai/sdk', 'anthropic',
].join('|');
const WHOLE = new RegExp(`^(?:${CLIENTS})$`, 'i');
const PART = new RegExp(`^(?:${CLIENTS})(?:[-.]?(?:go|js|py|client|node))?$`, 'i');
/** The client libraries an import line brings in: its quoted module, or the words after the keyword. */
function clientsIn(line: string): string[] {
  const quoted = [...line.matchAll(/['"`]([^'"`\s]+)['"`]/g)].map((m) => m[1]!);
  const modules = quoted.length ? quoted : line.replace(/^\s*(from|import|use|using|require|#include)\s+/, '').split(/[\s,;{}()]+/).slice(0, 1);
  return modules.filter((m) => WHOLE.test(m) || m.split(/[/.]/).some((part) => PART.test(part)));
}
const IMPORT = /^\s*(import\b|from\s+\S+\s+import\b|export\s.*\bfrom\b|(const|let|var)\s.*\brequire\(|require\s|use\s|using\s|#include\b|"[\w./-]+"$)/;
/** A setting naming where another service lives. */
const ENDPOINT = /\b[A-Z][A-Z0-9_]*_(URL|URI|HOST|ENDPOINT|DSN|BROKERS?|ADDR|ADDRESS|QUEUE|TOPIC|BUCKET)\b/g;
/** A route this code serves: Express/Fastify/Gin/Echo/chi/Flask/FastAPI, Spring, Nest, Rails, net/http. Captures the path. */
const ROUTE = [
  /\b(?:app|router|server|api|r|e|g|mux|bp|blueprint|routes?)\.(?:get|post|put|patch|delete|all|route|api_route|Handle|HandleFunc|GET|POST|PUT|PATCH|DELETE)\(\s*['"`]([^'"`]+)['"`]/,
  /@(?:Get|Post|Put|Patch|Delete|Request)Mapping\(\s*(?:(?:value|path)\s*=\s*)?\{?\s*"([^"]+)"/,
  /@(?:Get|Post|Put|Patch|Delete|All)\(\s*['"`]([^'"`]+)['"`]/,
  /^\s*(?:get|post|put|patch|delete|resources?|namespace)\s+['":]([^'",\s]+)/,
  /\bHandleFunc\(\s*"([^"]+)"/,
];
/** A call this code makes to a path: fetch, axios, got, ky, requests, httpx, Go's http, Angular's http. Captures the URL. */
const CALL = [
  /\b(?:fetch|axios(?:\.\w+)?|got(?:\.\w+)?|ky(?:\.\w+)?|requests\.\w+|httpx\.\w+|http\.(?:Get|Post|Head)|(?:this\.)?http\.(?:get|post|put|patch|delete))\(\s*f?['"`]([^'"`]*\/[^'"`]*)['"`]/,
  /\bhttp\.NewRequest(?:WithContext)?\([^,]*,\s*(?:"[A-Z]+"|http\.Method\w+),\s*"([^"]*\/[^"]*)"/,
];
/** The package a manifest line declares, when the line declares one. */
const DEP = [
  /^\s*"(@?[\w./-]+)"\s*:\s*"(?:[\^~<>=*]|\d|v\d|workspace:|npm:|git|file:|link:|latest)/, // package.json, composer.json
  /^\s*(?:require\s+)?([\w.-]+\.[\w.-]+\/[\w./-]+)\s+v\d/, // go.mod
  /^\s*([A-Za-z][\w.-]*)\s*(?:\[[\w,]+\])?\s*(?:==|>=|<=|~=|!=|>|<|=\s*["{])/, // requirements, pyproject, Cargo, Pipfile
  /<artifactId>([^<]+)<\/artifactId>/, // pom.xml
  /['"]([\w.-]+:[\w.-]+)(?::[^'"]*)?['"]/, // gradle
  /^\s*gem\s+['"]([\w.-]+)['"]/, // Gemfile
  /<PackageReference\s+Include="([^"]+)"/, // csproj
];

interface FileDiff {
  path: string;
  text: string;
  added: string[];
  removed: string[];
}

export function parseDiff(diff: string): FileDiff[] {
  return diff
    .split(/^(?=diff --git )/m)
    .filter((t) => t.startsWith('diff --git '))
    .map((text) => {
      const [, a, b] = /^diff --git a\/(.*?) b\/(.*)$/m.exec(text) ?? [];
      const lines = text.split('\n');
      const body = lines.slice(lines.findIndex((l) => l.startsWith('@@')));
      return {
        path: b === '/dev/null' || /^deleted file/m.test(text) ? a! : b!,
        text,
        added: body.filter((l) => l.startsWith('+') && !l.startsWith('+++')).map((l) => l.slice(1)),
        removed: body.filter((l) => l.startsWith('-') && !l.startsWith('---')).map((l) => l.slice(1)),
      };
    });
}

/** Items on one side only: a line moved or a version bumped is not a change of shape. */
function oneSided(added: string[], removed: string[]): { added: string[]; removed: string[] } {
  const a = new Set(added);
  const r = new Set(removed);
  return { added: [...a].filter((x) => !r.has(x)), removed: [...r].filter((x) => !a.has(x)) };
}

const any = (path: string, globs: string[]) => globs.some((g) => matchesGlob(path, g));
const keys = (lines: string[], re: RegExp | RegExp[]) =>
  lines.flatMap((l) => (Array.isArray(re) ? re : [re]).map((r) => r.exec(l)?.[1]).filter((k): k is string => !!k).slice(0, 1));

export function gate(diff: string, dirs: { before: string[]; after: string[] }, rules: GateRules = {}, maxChars = 120_000): GateResult {
  const reasons: string[] = [];
  const hit = new Set<string>();
  const why = (file: string, reason: string) => {
    reasons.push(`${file}: ${reason}`);
    hit.add(file);
  };
  const files = parseDiff(diff);
  for (const f of files) {
    if (any(f.path, rules.ignore ?? [])) continue;
    const ruled = (rules.structural ?? []).find((g) => matchesGlob(f.path, g));
    if (ruled) {
      why(f.path, `matches ${ruled}`);
      continue;
    }
    if (any(f.path, SKIP)) continue;
    if (any(f.path, CONTRACTS)) {
      if (!(rules.referenced ?? []).includes(f.path)) why(f.path, 'API contract changed');
      continue;
    }
    if (any(f.path, INFRA)) {
      why(f.path, 'deployment file changed');
      continue;
    }
    if (any(f.path, MANIFESTS)) {
      const deps = oneSided(keys(f.added, DEP), keys(f.removed, DEP));
      for (const d of deps.added) why(f.path, `adds dependency ${d}`);
      for (const d of deps.removed) why(f.path, `removes dependency ${d}`);
      continue;
    }
    const code = oneSided(f.added.map((l) => l.trim()), f.removed.map((l) => l.trim()));
    const used = (lines: string[]) => lines.filter((l) => IMPORT.test(l)).flatMap(clientsIn);
    const clients = oneSided(used(code.added), used(code.removed));
    for (const c of clients.added) why(f.path, `starts using ${c}`);
    for (const c of clients.removed) why(f.path, `stops using ${c}`);
    const settings = oneSided(code.added.flatMap((l) => l.match(ENDPOINT) ?? []), code.removed.flatMap((l) => l.match(ENDPOINT) ?? []));
    for (const s of settings.added) why(f.path, `new setting ${s}`);
    for (const s of settings.removed) why(f.path, `drops setting ${s}`);
    const routes = oneSided(keys(code.added, ROUTE), keys(code.removed, ROUTE));
    for (const r of routes.added) why(f.path, `serves a new route ${r}`);
    for (const r of routes.removed) why(f.path, `stops serving ${r}`);
    const calls = oneSided(keys(code.added, CALL), keys(code.removed, CALL));
    for (const c of calls.added) why(f.path, `calls ${c}`);
    for (const c of calls.removed) why(f.path, `stops calling ${c}`);
  }
  const before = new Set(dirs.before);
  const after = new Set(dirs.after);
  for (const d of after) if (!before.has(d) && !any(d, rules.ignore ?? [])) reasons.push(`new top-level folder ${d}/`);
  for (const d of before) if (!after.has(d) && !any(d, rules.ignore ?? [])) reasons.push(`top-level folder ${d}/ removed`);

  let text = '';
  for (const f of files) {
    if (!hit.has(f.path)) continue;
    if (text.length + f.text.length > maxChars) {
      text += `\n[diff cut here: ${maxChars} characters is the budget for one call]\n`;
      break;
    }
    text += f.text;
  }
  // A new or removed folder carries no hunk of its own: show what it holds.
  const folders = reasons.filter((r) => r.includes('top-level folder'));
  if (folders.length && !text) text = files.slice(0, 40).map((f) => f.text.split('\n').slice(0, 30).join('\n')).join('\n').slice(0, maxChars);
  return { structural: reasons.length > 0, reasons, files: [...hit], diff: text };
}

const git = (dir: string, args: string[]) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', maxBuffer: 256 << 20 });
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

/** Gate what `head` changes since it left `base` (like a pull request does). */
export function gateGit(repo: string, base: string, head = 'HEAD', rules: GateRules = {}): GateResult & { from: string } {
  const from = base === EMPTY_TREE ? base : git(repo, ['merge-base', base, head]).trim();
  const dirs = (rev: string) => (rev === EMPTY_TREE ? [] : git(repo, ['ls-tree', '-d', '--name-only', rev]).split('\n').filter((d) => d && d !== '.arkiviz'));
  const diff = git(repo, ['diff', '--no-color', '--no-ext-diff', '-U3', from, head]);
  return { ...gate(diff, { before: dirs(from), after: dirs(head) }, rules), from };
}

export { EMPTY_TREE };
