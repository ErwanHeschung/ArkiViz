import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { parse } from 'yaml';
import { z } from 'zod';
import { buildGraph, Slice, toModelFile, type Graph, type Issue, type ModelFile } from '@arkiviz/core';

/** Load each dir's model.yaml and merge them. File-level problems come back as issues. */
export async function load(dirs: string[]): Promise<{ graph: Graph; issues: Issue[] }> {
  const slices: Slice[] = [];
  const issues: Issue[] = [];
  for (const dir of dirs) {
    const file = join(dir, 'model.yaml');
    try {
      const parsed = Slice.safeParse(parse(await readFile(file, 'utf8')));
      if (parsed.success) slices.push(parsed.data);
      else issues.push({ severity: 'error', scope: file, message: z.prettifyError(parsed.error) });
    } catch (e) {
      issues.push({ severity: 'error', scope: file, message: (e as Error).message });
    }
  }
  const built = buildGraph(slices);
  return { graph: built.graph, issues: [...issues, ...built.issues] };
}

/** Load and package as model.json content for the viewer. */
export async function loadModelFile(dirs: string[]): Promise<ModelFile> {
  const { graph, issues } = await load(dirs);
  return toModelFile(graph, issues, {
    builtAt: new Date().toISOString(),
    commit: commitOf(dirs[0]!),
    sources: dirs.map((d) => basename(resolve(d))),
  });
}

function commitOf(dir: string): string | undefined {
  try {
    return execFileSync('git', ['-C', dir, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return undefined; // not a git checkout
  }
}
