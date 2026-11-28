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
  /** This repo's own package names (set by gateGit): depending on one of them is internal, not a new dependency. */
  own?: Set<string>;
}
export interface GateResult {
  structural: boolean;
  reasons: string[];
  /** Files that made it structural: what Claude reads, and what a stored patch depends on. */
  files: string[];
  /** Those files' hunks, capped. */
  diff: string;
}

/** Never architecture: tests, docs, lock files, generated and vendored code, translations, assets. Git doesn't even output them. */
const SKIP = [
  '.arkiviz/**', '.github/**', '**/*.md', '**/*.mdx', '**/docs/**', '**/test/**', '**/tests/**', '**/__tests__/**', '**/*.test.*', '**/*_test.*', '**/*.spec.*',
  '**/spec/**', '**/specs/**', '**/e2e/**', '**/__mocks__/**', '**/fixtures/**', '**/testdata/**', '**/.devcontainer/**', '**/*Tests/**', '**/*.stories.*', '**/*.snap',
  '**/package-lock.json', '**/yarn.lock', '**/pnpm-lock.yaml', '**/go.sum', '**/Cargo.lock', '**/poetry.lock', '**/uv.lock', '**/Gemfile.lock',
  '**/composer.lock', '**/mix.lock', '**/.yarn/**', '**/vendor/**', '**/node_modules/**', '**/dist/**', '**/*.min.*', '**/*.po', '**/locales/**',
  '**/*.{png,jpg,jpeg,gif,webp,ico,svg,glb,gltf,woff,woff2,ttf,otf,eot,mp3,mp4,wav,webm,pdf,zip}',
];
const INFRA = [
  '**/Dockerfile*', '**/docker-compose*.y*ml', '**/compose*.y*ml', '**/*.tf', '**/k8s/**', '**/kubernetes/**', '**/helm/**', '**/charts/**',
  '**/kustomization.y*ml', '**/serverless.y*ml', '**/Procfile', '**/fly.toml', '**/app.yaml', '**/render.yaml',
  '**/kubernetes-manifests/**', '**/helm-chart*/**', '**/manifests/**/*.y*ml', '**/deploy/**/*.y*ml',
  '**/*AppHost/**/*.cs', // .NET Aspire: the code that says what runs and what uses what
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
  /\b(?:app|router|server|api|r|e|g|mux|bp|blueprint|routes?)\.(?:get|post|put|patch|delete|all|route|api_route|Handle|HandleFunc|GET|POST|PUT|PATCH|DELETE)\(\s*['"`]((?:\/|\*)[^'"`]*)['"`]/, // a path: app.get('trust proxy') reads a setting
  /@(?:Get|Post|Put|Patch|Delete|Request)Mapping\(\s*(?:(?:value|path)\s*=\s*)?\{?\s*"([^"]+)"/,
  /@(?:Get|Post|Put|Patch|Delete|All)\(\s*['"`]([^'"`]+)['"`]/,
  /^\s*(?:get|post|put|patch|delete|resources?|namespace)\s+['":]([^'",\s]+)/,
  /\bHandleFunc\(\s*"([^"]+)"/,
  /\.Map(?:Get|Post|Put|Patch|Delete|Methods|Group)\(\s*"([^"]+)"/, // ASP.NET minimal APIs
  /\[(?:Http(?:Get|Post|Put|Patch|Delete)|Route)\(\s*"([^"]+)"/, // ASP.NET controllers
  /\bRoute::(?:get|post|put|patch|delete|any|match|resource|apiResource|prefix)\(\s*['"]([^'"]+)['"]/, // Laravel
  /\b(?:re_)?path\(\s*r?['"]([^'"]*)['"]\s*,/, // Django
];
/** A call this code makes to a path: fetch, axios, got, ky, requests, httpx, Go's http, Angular's http. Captures the URL. */
const CALL = [
  /\b(?:fetch|axios(?:\.\w+)?|got(?:\.\w+)?|ky(?:\.\w+)?|requests\.\w+|httpx\.\w+|http\.(?:Get|Post|Head)|(?:this\.)?http\.(?:get|post|put|patch|delete))\(\s*f?['"`]([^'"`]*\/[^'"`]*)['"`]/,
  /\bhttp\.NewRequest(?:WithContext)?\([^,]*,\s*(?:"[A-Z]+"|http\.Method\w+),\s*"([^"]*\/[^"]*)"/,
];
/** A literal address of another service: a one-word host ("http://catalog-api") or an API's ("https://api.stripe.com"). */
const ADDRESS = /['"`]?(?:https?|grpc|wss?|lb)(?:\+https?)?:\/\/([a-z][a-z0-9-]*(?:\.[a-z0-9-]+)*)/i;
const SERVICE_HOST = /^[a-z][a-z0-9-]*$|^(?:[a-z0-9-]+-)?api[-.]/i;
const NOT_A_HOST = /^(localhost|changeme|foo|bar|baz|test|host|server|domain|uri|remote|www|endpoint|other|your-.*)$|example|\.test$|\.local$/i;
const COMMENT = /^\s*(\/\/|#|\*|\/\*|<!--|--)/;
/** Events and queues this code consumes or publishes: .NET event buses, MassTransit, Spring and Nest listeners, pub/sub clients. Captures the name. */
const CONSUME = [
  /\bAddSubscription<\s*(\w{2,})/,
  /\bIConsumer<\s*(\w{2,})>/,
  /@(?:KafkaListener|RabbitListener|SqsListener|JmsListener)\(\s*(?:\w+\s*=\s*)?\{?\s*"([^"]+)"/,
  /@(?:EventPattern|MessagePattern)\(\s*['"`]([^'"`]+)/,
  /\.(?:subscribe|consume)\(\s*['"`]([^'"`$#{]+)/,
];
const PUBLISH = [
  /\.(?:publish|sendToQueue)\(\s*['"`]([^'"`$#{]+)/, /\bconvertAndSend\(\s*"([^"]+)"/, /\bkafkaTemplate\.send\(\s*"([^"]+)"/,
  /\.Publish(?:Async)?\s*<\s*(\w+)\s*>/, /\.Publish(?:Async)?\(\s*new\s+(\w+)\s*\(/, // MassTransit, event buses
  /\bnew\s+(\w+IntegrationEvent)\s*\(/, // .NET's event-bus convention: created here, published through an outbox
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
/** A dependency on test or build tooling only. */
const DEV_LINE = /^\s*(?:test\w*|androidTest\w*|kapt\w*|annotationProcessor|developmentOnly)\s*[( ]|<scope>(?:test|provided)<\/scope>/;

/**
 * The runtime dependencies a whole manifest declares: dependency sections only (not dev, test or build ones, not
 * tool settings), and not the repo's own packages (workspace or path dependencies).
 */
const TOOLING = /^(@types\/|types-|eslint|@eslint\/|@typescript-eslint\/|prettier|stylelint|ruff$|black$|mypy$|flake8|pylint|rubocop|typescript$|opentelemetry-instrumentation|@opentelemetry\/instrumentation)/i;

export function dependencies(path: string, text: string): Set<string> {
  const found = manifest(path, text);
  // Tooling by name too: Spring Boot's *-test starters, *-testing helpers, type packages, linters, tracing instrumentation.
  for (const d of found) if (/[-_.](test|tests|testing)$/i.test(d) || TOOLING.test(d)) found.delete(d);
  return found;
}

function manifest(path: string, text: string): Set<string> {
  const out = new Set<string>();
  if (path.endsWith('package.json') || path.endsWith('composer.json')) {
    try {
      const j = JSON.parse(text) as Record<string, Record<string, string> | undefined>;
      for (const k of ['dependencies', 'peerDependencies', 'optionalDependencies', 'require'])
        for (const [name, v] of Object.entries(j[k] ?? {})) if (typeof v === 'string' && !/^(workspace|file|link):/.test(v) && name !== 'php') out.add(name);
    } catch {}
    return out;
  }
  if (path.endsWith('.toml')) {
    // TOML: sections decide. Cargo [dependencies] / [target.*.dependencies] / [workspace.dependencies];
    // pyproject's dependencies = [...] under [project], and [tool.poetry.dependencies].
    let section = '';
    let inList = false;
    for (const raw of text.split('\n')) {
      const line = raw.replace(/#.*$/, '');
      const head = /^\s*\[+\s*([^\]]+?)\s*\]+\s*$/.exec(line);
      if (head) {
        section = head[1]!;
        inList = false;
        continue;
      }
      const deps = /(^|\.)dependencies$/.test(section) && !/(dev|build|test)-?dependencies$|\.group\./.test(section);
      if (section === 'project' && /^\s*dependencies\s*=\s*\[/.test(line)) inList = true;
      if (inList) {
        for (const m of line.matchAll(/["']([A-Za-z][\w.-]*)/g)) out.add(m[1]!.toLowerCase());
        if (line.replace(/"[^"]*"|'[^']*'/g, '').includes(']')) inList = false; // not the ] of "fastapi[standard]"
        continue;
      }
      if (!deps) continue;
      const m = /^\s*["']?([A-Za-z][\w.-]*)["']?\s*=/.exec(line);
      if (m && !/\bpath\s*=/.test(line) && m[1] !== 'python') out.add(m[1]!.toLowerCase());
    }
    return out;
  }
  if (path.endsWith('pom.xml')) {
    // Maven: per <dependency> block, since its <scope> sits on another line.
    for (const [block] of text.matchAll(/<dependency>[\s\S]*?<\/dependency>/g)) {
      const id = /<artifactId>([^<]+)<\/artifactId>/.exec(block)?.[1];
      if (id && !/<scope>\s*(test|provided)\s*<\/scope>/.test(block)) out.add(id);
    }
    return out;
  }
  for (const line of text.split('\n')) {
    if (DEV_LINE.test(line)) continue;
    for (const re of DEP) {
      const k = re.exec(line)?.[1];
      if (k) {
        out.add(k);
        break;
      }
    }
  }
  return out;
}

/** In a Dockerfile, the lines that say what the container is; build steps (RUN, COPY, ARG…) are not architecture. */
const DOCKER_SHAPE = /^\s*(FROM|EXPOSE|ENTRYPOINT|CMD)\b/i;

/** The lines of a deployment file that say what runs and what it reaches; build steps, probes and resource limits go. */
const YAML_SHAPE = /^\s*(?:-\s+)?(?:kind|name|image|command|args|ports?|containerPort|targetPort|value|depends_on|links|environment|env|services|host|hosts|path|backend|serviceName|url|uri|[A-Z][A-Z0-9_]*)\s*:/;
export function deploymentShape(path: string, text: string): string {
  const lines = text.split('\n');
  if (/(^|\/)Dockerfile[^/]*$/.test(path)) return lines.filter((l) => DOCKER_SHAPE.test(l)).join('\n');
  if (!/\.ya?ml$/.test(path)) return text;
  const keep = (l: string) =>
    YAML_SHAPE.test(l) || /^(\S|  [\w.-]+:\s*$)/.test(l) || /^\s*-\s+([\w.:/-]+|[A-Z][A-Z0-9_]*=.*)\s*$/.test(l);
  return lines.filter((l) => l.trim() && !/^\s*(#|\{\{)/.test(l) && keep(l)).join('\n');
}
/** An env var in a deployment file that names no address (JAVA_OPTS, LOG_LEVEL): tuning, not a new line on the map. */
const settingOnly = (l: string) =>
  /^\s*((-\s*)?((name:\s*)?["']?[A-Z][A-Z0-9_]*["']?\s*([:=]|$)|value:)|(environment|env):\s*$)/.test(l) && !/\b[A-Z][A-Z0-9_]*_(URL|URI|HOST|ADDR|ADDRESS|ENDPOINT|DSN|BROKERS?|QUEUE|TOPIC|BUCKET)\b|:\/\/|\b[a-z][\w.-]*:\d{2,5}\b/.test(l);

/** Paths the filter never reads: tests, docs, lock files, assets, vendored code. */
export const skipped = (path: string) => any(path, SKIP);

/** A deployment file line without its versions, tags and digests: a bumped image or provider is not a change of shape. */
const unversioned = (l: string) => l.trim().replace(/@sha256:[0-9a-f]{12,}/g, '').replace(/\bv?\d+(?:[.\-_]\d+)*(?:[-.][a-z][\w.-]*)?\b/gi, '#');

interface FileDiff {
  path: string;
  text: string;
  added: string[];
  removed: string[];
}

export function parseDiff(diff: string): FileDiff[] {
  return diff
    .split(/^(?=diff --git )/m)
    .filter((t) => t.startsWith('diff --git ') && /^diff --git "?a\//.test(t))
    .map((text) => {
      // Paths with unusual characters come quoted ("a/caf\303\251.txt") unless core.quotePath is off.
      const [, a, b] = /^diff --git "?a\/(.*?)"? "?b\/(.*?)"?$/m.exec(text) ?? [];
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

// matchesGlob's ** skips dot folders (.github, .yarn): match the path with their dots dropped too.
const undot = (path: string) => path.replace(/(^|\/)\.(?=[^/.])/g, '$1');
const any = (path: string, globs: string[]) => globs.some((g) => matchesGlob(path, g) || matchesGlob(undot(path), g));
const keys = (lines: string[], re: RegExp | RegExp[]) =>
  lines.flatMap((l) => (Array.isArray(re) ? re : [re]).map((r) => r.exec(l)?.[1]).filter((k): k is string => !!k).slice(0, 1));

/** A file's whole text before or after the change, when the caller can read it: manifests are compared whole. */
export type ReadFile = (path: string, side: 'before' | 'after') => string | undefined;

/** Whether the part a file belongs to (its nearest folder with a manifest) imports a library on that side, in any file. */
export type UsedInPart = (lib: string, path: string, side: 'before' | 'after') => boolean;

export function gate(
  diff: string,
  dirs: { before: string[]; after: string[] },
  rules: GateRules = {},
  maxChars = 120_000,
  read?: ReadFile,
  usedInPart?: UsedInPart,
): GateResult {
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
      const docker = /(^|\/)Dockerfile[^/]*$/.test(f.path);
      const shape = (ls: string[]) => ls.filter((l) => !/^\s*(#|\/\/)/.test(l) && (docker ? DOCKER_SHAPE.test(l) : !settingOnly(l))).map(unversioned).filter(Boolean);
      const lines = oneSided(shape(f.added), shape(f.removed));
      if (lines.added.length || lines.removed.length) why(f.path, 'deployment file changed');
      continue;
    }
    if (any(f.path, MANIFESTS)) {
      const whole = read && { before: read(f.path, 'before'), after: read(f.path, 'after') };
      const deps =
        whole && (whole.before !== undefined || whole.after !== undefined)
          ? (() => {
              const [b, a] = [dependencies(f.path, whole.before ?? ''), dependencies(f.path, whole.after ?? '')];
              const theirs = (d: string) => !rules.own?.has(d.toLowerCase());
              return { added: [...a].filter((d) => !b.has(d) && theirs(d)), removed: [...b].filter((d) => !a.has(d) && theirs(d)) };
            })()
          : oneSided(keys(f.added, DEP), keys(f.removed, DEP));
      for (const d of deps.added) why(f.path, `adds dependency ${d}`);
      for (const d of deps.removed) why(f.path, `removes dependency ${d}`);
      continue;
    }
    const code = oneSided(f.added.map((l) => l.trim()), f.removed.map((l) => l.trim()));
    const used = (lines: string[]) => lines.filter((l) => IMPORT.test(l)).flatMap(clientsIn);
    const clients = oneSided(used(code.added), used(code.removed));
    // One more file importing what its part already uses (or one fewer, while others still do) changes no line on the map.
    for (const c of clients.added) if (!usedInPart?.(c, f.path, 'before')) why(f.path, `starts using ${c}`);
    for (const c of clients.removed) if (!usedInPart?.(c, f.path, 'after')) why(f.path, `stops using ${c}`);
    const settings = oneSided(code.added.flatMap((l) => l.match(ENDPOINT) ?? []), code.removed.flatMap((l) => l.match(ENDPOINT) ?? []));
    for (const s of settings.added) why(f.path, `new setting ${s}`);
    for (const s of settings.removed) why(f.path, `drops setting ${s}`);
    const routes = oneSided(keys(code.added, ROUTE), keys(code.removed, ROUTE));
    for (const r of routes.added) why(f.path, `serves a new route ${r}`);
    for (const r of routes.removed) why(f.path, `stops serving ${r}`);
    const calls = oneSided(keys(code.added, CALL), keys(code.removed, CALL));
    for (const c of calls.added) why(f.path, `calls ${c}`);
    for (const c of calls.removed) why(f.path, `stops calling ${c}`);
    const hosts = (lines: string[]) => keys(lines.filter((l) => !COMMENT.test(l)), ADDRESS).filter((h) => SERVICE_HOST.test(h) && !NOT_A_HOST.test(h));
    const addresses = oneSided(hosts(code.added), hosts(code.removed));
    for (const h of addresses.added) why(f.path, `calls ${h}`);
    for (const h of addresses.removed) why(f.path, `stops calling ${h}`);
    for (const [re, does, stops] of [[CONSUME, 'consumes', 'stops consuming'], [PUBLISH, 'publishes', 'stops publishing']] as const) {
      const events = oneSided(keys(code.added, [...re]), keys(code.removed, [...re]));
      for (const e of events.added) why(f.path, `${does} ${e}`);
      for (const e of events.removed) why(f.path, `${stops} ${e}`);
    }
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

const git = (dir: string, args: string[]) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', maxBuffer: 512 << 20, stdio: ['ignore', 'pipe', 'pipe'] });
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

/** Gate what `head` changes since it left `base` (like a pull request does). */
export function gateGit(repo: string, base: string, head = 'HEAD', rules: GateRules = {}): GateResult & { from: string } {
  const from = base === EMPTY_TREE ? base : git(repo, ['merge-base', base, head]).trim();
  const dirs = (rev: string) => (rev === EMPTY_TREE ? [] : git(repo, ['ls-tree', '-d', '--name-only', rev]).split('\n').filter((d) => d && d !== '.arkiviz'));
  // Git leaves out what the filter skips anyway (a repo's own `structural` globs may point inside it: then git sends all).
  const skip = rules.structural?.length ? [] : ['--', '.', ...SKIP.map((g) => `:(glob,exclude)${g}`)];
  const diff = git(repo, ['-c', 'core.quotePath=false', 'diff', '--no-color', '--no-ext-diff', '-U3', from, head, ...skip]);
  const read: ReadFile = (path, side) => {
    const rev = side === 'before' ? from : head;
    if (rev === EMPTY_TREE) return undefined;
    try {
      return git(repo, ['show', `${rev}:${path}`]);
    } catch {
      return undefined; // added or deleted on that side
    }
  };
  const manifests = new Map<string, string[]>();
  const partOf = (path: string, rev: string) => {
    if (!manifests.has(rev)) manifests.set(rev, git(repo, ['ls-tree', '-r', '--name-only', rev]).split('\n').filter((f) => any(f, MANIFESTS)).map((f) => f.slice(0, f.lastIndexOf('/') + 1)));
    return manifests.get(rev)!.filter((d) => path.startsWith(d)).sort((a, b) => b.length - a.length)[0] ?? '';
  };
  const seen = new Map<string, boolean>();
  const usedInPart: UsedInPart = (lib, path, side) => {
    const rev = side === 'before' ? from : head;
    if (rev === EMPTY_TREE) return false;
    const part = partOf(path, rev);
    const key = `${rev} ${part} ${lib}`;
    if (!seen.has(key)) {
      let lines = '';
      try {
        lines = git(repo, ['grep', '-h', '-F', '-e', lib, rev, '--', part || '.', ...SKIP.map((g) => `:(glob,exclude)${g}`)]);
      } catch {} // no match
      seen.set(key, lines.split('\n').some((l) => IMPORT.test(l.trim()) && clientsIn(l.trim()).includes(lib)));
    }
    return seen.get(key)!;
  };
  return { ...gate(diff, { before: dirs(from), after: dirs(head) }, { ...rules, own: ownPackages(repo, head, diff) }, undefined, read, usedInPart), from };
}

/** The package names this repo defines (package.json, Cargo, pyproject, Maven), read only when a manifest changed. */
function ownPackages(repo: string, rev: string, diff: string): Set<string> | undefined {
  if (!/^diff --git .*(package\.json|Cargo\.toml|pyproject\.toml|pom\.xml)"?$/m.test(diff)) return undefined;
  const grep = (pattern: string, paths: string[]) => {
    try {
      return git(repo, ['grep', '-h', '-E', pattern, rev, '--', ...paths]);
    } catch {
      return ''; // no match
    }
  };
  const names = new Set<string>();
  // Top-level keys only: package.json's "name" at the first indent, Cargo / pyproject `name =`, Maven's own <artifactId>.
  for (const m of grep('^(  |\\t)"name"[[:space:]]*:', ['*package.json']).matchAll(/"name"\s*:\s*"([^"]+)"/g)) names.add(m[1]!.toLowerCase());
  for (const m of grep('^name[[:space:]]*=', ['*Cargo.toml', '*pyproject.toml']).matchAll(/name\s*=\s*["']([^"']+)["']/g)) names.add(m[1]!.toLowerCase());
  for (const m of grep('^(    |\\t)<artifactId>', ['*pom.xml']).matchAll(/<artifactId>([^<]+)</g)) names.add(m[1]!.toLowerCase());
  return names;
}

export { EMPTY_TREE };
