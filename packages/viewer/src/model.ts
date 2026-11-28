import { ancestry, children, fromModelFile, type BranchEntry, type Element, type Graph, type ModelFile } from '@arkiviz/core';

export interface Model {
  file: ModelFile;
  graph: Graph;
  /** The site's branches, when it has several (branches.json next to this branch's folder). */
  branches: BranchEntry[];
  /** The default branch's model, to show what this branch changes. Absent on the default branch itself. */
  base?: { name: string; graph: Graph };
}

export async function fetchModel(): Promise<Model> {
  const file = await json<ModelFile>('./model.json');
  if (!file) throw new Error('model.json could not be read');
  file.flows ??= []; // model.json written before flows existed
  const branches = (await json<BranchEntry[]>('../branches.json').catch(() => null)) ?? [];
  const main = branches.find((b) => b.default);
  let base: Model['base'];
  if (main && main.name !== file.meta.branch) {
    // ponytail: a failed base fetch just means no diff; say so in the desk if people miss it
    const other = await json<ModelFile>(`../${main.dir}/model.json`).catch(() => null);
    if (other) base = { name: main.name, graph: fromModelFile(other) };
  }
  return { file, graph: fromModelFile(file), branches, ...(base ? { base } : {}) };
}

async function json<T>(url: string): Promise<T | null> {
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok || !res.headers.get('content-type')?.includes('json')) return null;
  return (await res.json()) as T;
}

/** Owner and tags are inherited down the tree. */
export function ownerOf(g: Graph, id: string): string | undefined {
  for (const a of ancestry(g, id)) {
    const owner = g.elements.get(a)?.owner;
    if (owner) return owner;
  }
}

export function tagsOf(g: Graph, id: string): string[] {
  return [...new Set(ancestry(g, id).flatMap((a) => g.elements.get(a)?.tags ?? []))];
}

export function childCount(g: Graph, id: string): number {
  return children(g, id).length;
}

/** What the plate's second line says: kind, then tech. */
export function subline(e: Element): string {
  if (e.stub) return 'not loaded';
  const kind = e.kind ?? (e.level === 'container' ? 'service' : e.level);
  return [kind, e.tech].filter(Boolean).join(' · ');
}

export function title(e: Element): string {
  return e.name;
}
