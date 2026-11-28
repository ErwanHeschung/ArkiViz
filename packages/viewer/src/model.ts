import { ancestry, children, fromModelFile, type Element, type Graph, type ModelFile } from '@arkiviz/core';

export interface Model {
  file: ModelFile;
  graph: Graph;
}

export async function fetchModel(): Promise<Model> {
  const res = await fetch('./model.json', { cache: 'no-store' });
  if (!res.ok) throw new Error(`model.json answered ${res.status}`);
  const file = (await res.json()) as ModelFile;
  file.flows ??= []; // model.json written before flows existed
  return { file, graph: fromModelFile(file) };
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
