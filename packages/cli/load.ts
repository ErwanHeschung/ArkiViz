import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse } from 'yaml';
import { z } from 'zod';
import { buildGraph, Slice, type Graph, type Issue } from '@arkiviz/core';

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
