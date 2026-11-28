import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { parse } from 'yaml';
import { z } from 'zod';
import {
  buildGraph, checkFlow, Flow, resolveSide, Slice, toModelFile, Workspace, WORKSPACE,
  type FlowModel, type Graph, type Issue, type ModelFile, type Relation,
} from '@arkiviz/core';

/** A dir is a repo (model.yaml) or a workspace (arkiviz.yaml, whose repos are loaded too). */
export async function load(dirs: string[]): Promise<{ graph: Graph; flows: FlowModel[]; issues: Issue[]; dirs: string[] }> {
  const slices: Slice[] = [];
  const issues: Issue[] = [];
  const flowFiles: { file: string; scope: string }[] = [];
  let workspace: Workspace | undefined;
  const pending: { relations: Relation[] | undefined; dir: string; file: string }[] = [];
  const dirOf = new Map<string, string>(); // scope -> dir, for cross-repo contract refs
  const queue = dirs.map((d) => resolve(d));
  const seen = new Set<string>();

  for (let dir; (dir = queue.shift()); ) {
    if (seen.has(dir)) continue;
    seen.add(dir);
    const isWorkspace = existsSync(join(dir, 'arkiviz.yaml'));
    const file = join(dir, isWorkspace ? 'arkiviz.yaml' : 'model.yaml');
    const doc = await read<Slice | Workspace>(file, (isWorkspace ? Workspace : Slice) as z.ZodType<Slice | Workspace>, issues);
    if (!doc) continue;
    const scope = isWorkspace ? WORKSPACE : (doc as Slice).system;
    dirOf.set(scope, dir);
    pending.push({ relations: doc.relations, dir, file });
    if (isWorkspace) {
      workspace = doc as Workspace;
      for (const r of Object.values(workspace.repos ?? {})) queue.push(resolve(dir, r.path));
    } else slices.push(doc as Slice);
    for (const f of await yamlFiles(join(dir, 'flows'))) flowFiles.push({ file: f, scope });
  }

  for (const p of pending) resolvePayloads(p.relations, p.dir, p.file, dirOf, issues);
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
  return { graph: built.graph, flows, issues, dirs: [...seen] };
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
function resolvePayloads(relations: Relation[] | undefined, dir: string, file: string, dirOf: Map<string, string>, issues: Issue[]) {
  const cache = new Map<string, unknown>();
  const loadDoc = (rel: string) => {
    const m = /^([a-z0-9][a-z0-9_-]*):(.+)$/.exec(rel);
    const base = m ? dirOf.get(m[1]!) : dir;
    if (!base) throw new Error(`${m![1]} is not loaded, so ${rel} can't be read`);
    const path = join(base, m ? m[2]! : rel);
    if (!cache.has(path)) cache.set(path, parse(readFileSync(path, 'utf8')));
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
export async function loadModelFile(dirs: string[]): Promise<ModelFile> {
  const { graph, flows, issues, dirs: all } = await load(dirs);
  return toModelFile(graph, flows, issues, {
    builtAt: new Date().toISOString(),
    commit: commitOf(dirs[0]!),
    sources: all.map((d) => basename(d)),
  });
}

function commitOf(dir: string): string | undefined {
  try {
    return execFileSync('git', ['-C', dir, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return undefined; // not a git checkout
  }
}
