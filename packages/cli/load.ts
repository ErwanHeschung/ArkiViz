import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { basename, dirname, join, posix, relative, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { parse } from 'yaml';
import { z } from 'zod';
import {
  buildGraph, checkFlow, Flow, resolveSide, Slice, toModelFile, Workspace, WORKSPACE,
  type FlowModel, type Graph, type Issue, type ModelFile, type Relation, type Repo,
} from '@arkiviz/core';

export interface LoadOptions {
  /** Use a local checkout for these repos instead of what the workspace says: `{ payments: '../payments' }`. */
  local?: Record<string, string>;
  /** Build the site for this branch: git repos use `arkiviz-on/<branch>` when it exists, `arkiviz` otherwise. */
  branch?: string;
}

/** Where a branch's model lives in a code repo. (`arkiviz/<branch>` can't exist next to `arkiviz`: git refs are paths.) */
export const branchRef = (branch: string) => `arkiviz-on/${branch}`;

/** A code repo keeps its model in the .arkiviz/ worktree (see `arkiviz init`); find it from the repo root too. */
export function modelDir(dir: string): string {
  if (existsSync(join(dir, 'model.yaml')) || existsSync(join(dir, 'arkiviz.yaml'))) return dir;
  return existsSync(join(dir, '.arkiviz', 'model.yaml')) ? join(dir, '.arkiviz') : dir;
}

/**
 * A dir is a repo (model.yaml) or a workspace (arkiviz.yaml). A workspace brings its repos:
 * local paths, git remotes (fetched into .arkiviz/repos/), or slices it describes in repos/<name>.yaml.
 */
export async function load(
  dirs: string[],
  opts: LoadOptions = {},
): Promise<{ graph: Graph; flows: FlowModel[]; issues: Issue[]; dirs: string[]; repos: Record<string, { ref: string; commit?: string }> }> {
  const repos: Record<string, { ref: string; commit?: string }> = {};
  const slices: Slice[] = [];
  const issues: Issue[] = [];
  const flowFiles: { file: string; scope: string }[] = [];
  const pending: { relations: Relation[] | undefined; dir: string; file: string }[] = [];
  const dirOf = new Map<string, string>(); // scope -> dir, for cross-repo contract refs
  let workspace: Workspace | undefined;
  // Fetched repos hold only their model; refs into their code ("../openapi.yaml") are read from the code branch.
  const codeOf = new Map<string, Code>();
  // Each source: a model file, the dir its refs resolve against, and the repo name the workspace expects there.
  const queue: { file: string; dir: string; expect?: string }[] = dirs.map((d) => {
    const dir = modelDir(resolve(d));
    return { dir, file: join(dir, existsSync(join(dir, 'arkiviz.yaml')) ? 'arkiviz.yaml' : 'model.yaml') };
  });
  const seen = new Set<string>();

  for (let src; (src = queue.shift()); ) {
    if (seen.has(src.file)) continue;
    seen.add(src.file);
    const isWorkspace = basename(src.file) === 'arkiviz.yaml';
    const doc = await read<Slice | Workspace>(src.file, (isWorkspace ? Workspace : Slice) as z.ZodType<Slice | Workspace>, issues);
    if (!doc) continue;
    const scope = isWorkspace ? WORKSPACE : (doc as Slice).system;
    if (src.expect && scope !== src.expect) {
      issues.push({ severity: 'warning', scope: src.file, message: `the workspace calls this repo ${src.expect}, but its model says system: ${scope}` });
    }
    dirOf.set(scope, src.dir);
    pending.push({ relations: doc.relations, dir: src.dir, file: src.file });
    if (isWorkspace) {
      workspace = doc as Workspace;
      for (const [name, repo] of Object.entries(workspace.repos ?? {})) {
        const at = where(src.dir, name, repo, opts.local?.[name], opts.branch, issues, repos, codeOf);
        if (at) queue.push({ ...at, expect: name });
      }
    } else slices.push(doc as Slice);
    // A repo the workspace describes (repos/<name>.yaml) has no flows/ of its own.
    const described = !isWorkspace && basename(src.file) !== 'model.yaml';
    if (!described) for (const f of await yamlFiles(join(src.dir, 'flows'))) flowFiles.push({ file: f, scope });
  }
  for (const name of Object.keys(opts.local ?? {})) {
    if (!workspace?.repos?.[name]) issues.push({ severity: 'warning', scope: 'local', message: `--local ${name}: the workspace has no repo called ${name}` });
  }

  for (const p of pending) resolvePayloads(p.relations, p.dir, p.file, dirOf, issues, codeOf);
  const built = buildGraph(slices, workspace);
  issues.push(...built.issues);
  const flows: FlowModel[] = [];
  for (const { file, scope } of flowFiles) {
    const flow = await read(file, Flow, issues);
    if (!flow) continue;
    const checked = checkFlow(built.graph, flow, basename(file).replace(/\.ya?ml$/, ''), scope);
    flows.push(checked.flow);
    issues.push(...checked.issues);
  }
  return { graph: built.graph, flows, issues, dirs: [...seen].map((f) => dirname(f)), repos };
}

/** Where a workspace repo's model lives. Null (with an issue) when it can't be had; its refs then show as stubs. */
function where(
  wsDir: string,
  name: string,
  repo: Repo,
  local: string | undefined,
  branch: string | undefined,
  issues: Issue[],
  repos: Record<string, { ref: string; commit?: string }>,
  codeOf: Map<string, Code>,
): { file: string; dir: string } | null {
  const scope = join(wsDir, 'arkiviz.yaml');
  const atDir = (d: string) => {
    const dir = modelDir(d);
    return { dir, file: join(dir, 'model.yaml') };
  };
  if (local) return atDir(resolve(local));
  if (repo.path) return atDir(resolve(wsDir, repo.path));
  if (repo.git) {
    // The branch's own model if it has one, else the main one. A model kept in code branches (branch: set) follows the branch itself.
    const main = repo.branch ?? 'arkiviz';
    const wanted = branch ? (repo.branch ? branch : branchRef(branch)) : undefined;
    try {
      const ref = wanted && wanted !== main && hasBranch(repo.git, wanted) ? wanted : main;
      const dir = fetchRepo(wsDir, name, repo.git, ref);
      repos[name] = { ref, commit: headOf(dir) };
      // The model sits at .arkiviz/ of the code repo; with branch: set, it lives in the code itself and needs no fetch.
      if (!repo.branch) codeOf.set(dir, { name, url: repo.git, branch });
      return atDir(dir);
    } catch (e) {
      const branch = main;
      const why = gitError(e);
      const hint = /not found in upstream|Remote branch .* not found/i.test(why)
        ? `it has no ${branch} branch; run arkiviz init there, or set branch: to where its model.yaml lives`
        : why;
      issues.push({ severity: 'warning', scope, message: `${name}: could not fetch ${repo.git}: ${hint}` });
      return null;
    }
  }
  const described = join(wsDir, 'repos', `${name}.yaml`);
  if (existsSync(described)) return { dir: wsDir, file: described };
  issues.push({ severity: 'error', scope, message: `${name}: give a path, a git remote, or describe it in repos/${name}.yaml` });
  return null;
}

function hasBranch(url: string, branch: string): boolean {
  return execFileSync('git', ['ls-remote', '--heads', '--', url, `refs/heads/${branch}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() !== '';
}

function headOf(dir: string): string | undefined {
  try {
    return execFileSync('git', ['-C', dir, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return undefined;
  }
}

// ponytail: fetched once per process; `arkiviz dev` sees new commits on its next start.
const fetched = new Map<string, string>();

/** Shallow-fetch one branch of a remote into the workspace's .arkiviz/repos/<name>. Reuses the copy if the remote is unreachable. */
function fetchRepo(wsDir: string, name: string, url: string, branch: string): string {
  const dir = join(wsDir, '.arkiviz', 'repos', name);
  const key = `${dir}\n${url}\n${branch}`;
  if (fetched.has(key)) return fetched.get(key)!;
  const git = (...args: string[]) => execFileSync('git', args, { stdio: ['ignore', 'ignore', 'pipe'], encoding: 'utf8' });
  if (!existsSync(join(dir, '.git'))) {
    mkdirSync(dirname(dir), { recursive: true });
    git('clone', '--quiet', '--depth', '1', '--single-branch', '--branch', branch, '--', url, dir);
  } else {
    try {
      git('-C', dir, 'remote', 'set-url', 'origin', url);
      git('-C', dir, 'fetch', '--quiet', '--depth', '1', 'origin', branch);
      git('-C', dir, 'reset', '--quiet', '--hard', 'FETCH_HEAD');
    } catch (e) {
      console.error(`⚠ ${name}: fetch failed, using the copy from the last fetch (${gitError(e)})`);
    }
  }
  fetched.set(key, dir);
  return dir;
}

/** Git's own words (its stderr), not Node's "Command failed: git …". */
function gitError(e: unknown): string {
  const err = e as Error & { stderr?: string };
  return (err.stderr?.trim() || err.message).split('\n').filter(Boolean).pop()!.replace(/^fatal: /, '');
}

async function read<T>(file: string, schema: z.ZodType<T>, issues: Issue[]): Promise<T | undefined> {
  try {
    const parsed = schema.safeParse(parse(await readFile(file, 'utf8')));
    if (parsed.success) return parsed.data;
    issues.push({ severity: 'error', scope: file, message: z.prettifyError(parsed.error) });
  } catch (e) {
    issues.push({ severity: 'error', scope: file, message: (e as Error).message });
  }
}

async function yamlFiles(dir: string): Promise<string[]> {
  if (!existsSync(dir)) return [];
  return (await readdir(dir)).filter((f) => /\.ya?ml$/.test(f)).sort().map((f) => join(dir, f));
}

/**
 * Replace each payload side with its schema. Refs are contract files relative to the repo,
 * or to another loaded repo with its prefix: `payments:contracts/api.yaml#/components/schemas/Pay`.
 */
interface Code {
  name: string;
  url: string;
  /** The branch being built, read from the code when it has it; else the remote's default branch. */
  branch?: string;
}

// ponytail: one shallow, blob-less clone per repo per process; blobs come on demand, only the contracts read.
const codeClones = new Map<string, string>();

/** A file of a fetched repo's code, from its code branch. `path` is from the code repo's root. */
function codeFile(code: Code, path: string): string {
  const key = `${code.url}\n${code.branch ?? ''}`;
  let dir = codeClones.get(key);
  if (!dir) {
    dir = mkdtempSync(join(tmpdir(), `arkiviz-code-${code.name}-`));
    const branch = code.branch && hasBranch(code.url, code.branch) ? ['--branch', code.branch] : [];
    try {
      execFileSync('git', ['clone', '--quiet', '--depth', '1', '--filter=blob:none', '--no-checkout', '--single-branch', ...branch, '--', code.url, dir], { stdio: ['ignore', 'ignore', 'pipe'] });
    } catch (e) {
      throw new Error(`can't fetch ${code.name}'s code to read ${path}: ${gitError(e)}`);
    }
    codeClones.set(key, dir);
  }
  try {
    return execFileSync('git', ['-C', dir, 'show', `HEAD:${path}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 << 20 });
  } catch {
    throw new Error(`${path} is not in ${code.name}'s code`);
  }
}

function resolvePayloads(relations: Relation[] | undefined, dir: string, file: string, dirOf: Map<string, string>, issues: Issue[], codeOf: Map<string, Code>) {
  const cache = new Map<string, unknown>();
  const loadDoc = (rel: string) => {
    const m = /^([a-z0-9][a-z0-9_-]*):(.+)$/.exec(rel);
    const base = m ? dirOf.get(m[1]!) : dir;
    if (!base) throw new Error(`${m![1]} is not loaded, so ${rel} can't be read`);
    const path = join(base, m ? m[2]! : rel);
    if (!cache.has(path)) {
      const code = codeOf.get(base);
      const inside = path.startsWith(base + sep);
      if (code && !inside) {
        const fromRoot = posix.normalize(posix.join('.arkiviz', relative(base, path).split(sep).join('/')));
        if (fromRoot.startsWith('../')) throw new Error(`${rel} points outside the ${code.name} repo`);
        cache.set(path, parse(codeFile(code, fromRoot)));
      } else cache.set(path, parse(readFileSync(path, 'utf8')));
    }
    return cache.get(path);
  };
  for (const r of relations ?? []) {
    for (const side of ['request', 'response', 'message'] as const) {
      const raw = r.payload?.[side];
      if (raw === undefined) continue;
      try {
        r.payload![side] = resolveSide(raw, loadDoc) as Record<string, unknown>;
      } catch (e) {
        issues.push({ severity: 'error', scope: file, message: `${r.from} -> ${r.to} ${side}: ${(e as Error).message}` });
        delete r.payload![side];
      }
    }
  }
}

/** Load and package as model.json content for the viewer. */
export async function loadModelFile(dirs: string[], opts: LoadOptions = {}): Promise<ModelFile> {
  const { graph, flows, issues, dirs: all, repos } = await load(dirs, opts);
  const first = modelDir(resolve(dirs[0]!));
  const branch = opts.branch ?? currentBranch(first);
  return toModelFile(graph, flows, issues, {
    builtAt: new Date().toISOString(),
    commit: headOf(first),
    sources: [...new Set(all.map((d) => basename(d)))],
    ...(branch ? { branch } : {}),
    ...(Object.keys(repos).length ? { repos } : {}),
  });
}

function currentBranch(dir: string): string | undefined {
  try {
    const b = execFileSync('git', ['-C', dir, 'rev-parse', '--abbrev-ref', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return b === 'HEAD' ? undefined : b; // detached
  } catch {
    return undefined; // not a git checkout
  }
}
