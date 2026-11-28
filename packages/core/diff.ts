import { scopeOf, WORKSPACE, type Edge, type Graph } from './graph.ts';

export type Change = 'added' | 'removed' | 'changed';
export interface FieldChange {
  field: string;
  before?: string;
  after?: string;
}
export interface Diff {
  /** By element id. Elements that did not change are absent. */
  elements: Map<string, { change: Change; fields: FieldChange[] }>;
  /** By index into the compared graph's relations. */
  relations: Map<number, { change: Change; fields: FieldChange[] }>;
}

const ELEMENT_FIELDS = ['name', 'desc', 'kind', 'tech', 'owner', 'tags', 'parent'] as const;
const show = (v: unknown): string | undefined => (v === undefined || v === null ? undefined : Array.isArray(v) ? v.join(', ') : typeof v === 'object' ? JSON.stringify(v) : String(v));

/** A relation is the same relation across branches if it joins the same two elements with the same label. */
export const relationKey = (r: Edge) => `${r.from}\n${r.to}\n${r.label ?? ''}`;

/**
 * Compare `head` with `base`. Returns a graph holding both (head, plus what base had and head dropped)
 * so removed elements and relations can still be drawn, and what changed in it.
 */
export function compare(base: Graph, head: Graph): { graph: Graph; diff: Diff } {
  const diff: Diff = { elements: new Map(), relations: new Map() };
  const elements = new Map(head.elements);

  for (const [id, e] of head.elements) {
    const was = base.elements.get(id);
    if (!was || was.stub) {
      if (!e.stub && !unloaded(base, id)) diff.elements.set(id, { change: 'added', fields: [] });
      continue;
    }
    if (e.stub) continue; // not loaded on this side: we can't tell
    const fields = changed(was, e, ELEMENT_FIELDS);
    if (fields.length) diff.elements.set(id, { change: 'changed', fields });
  }
  // Removed: parents first, so a removed subtree hangs together.
  for (const [id, e] of base.elements) {
    if (elements.has(id) || e.stub || unloaded(head, id)) continue;
    elements.set(id, e);
    diff.elements.set(id, { change: 'removed', fields: [] });
  }

  const relations = [...head.relations];
  const before = new Map(base.relations.map((r) => [relationKey(r), r]));
  const now = new Set(head.relations.map(relationKey));
  head.relations.forEach((r, i) => {
    const was = before.get(relationKey(r));
    if (!was) return void (stubbed(base, r) || diff.relations.set(i, { change: 'added', fields: [] }));
    const fields = changed(was, r, ['kind', 'payload']);
    if (fields.length) diff.relations.set(i, { change: 'changed', fields });
  });
  for (const r of base.relations) {
    if (now.has(relationKey(r)) || stubbed(head, r)) continue;
    diff.relations.set(relations.length, { change: 'removed', fields: [] });
    relations.push(r);
  }
  return { graph: { elements, relations }, diff };
}

/** One side only saw this relation through a stub (its repo wasn't loaded there): not a real change. */
function stubbed(g: Graph, r: Edge): boolean {
  return [r.from, r.to].some((id) => unloaded(g, id));
}

/** The repo holding `id` is not loaded in `g` (absent or a stub). */
function unloaded(g: Graph, id: string): boolean {
  const sys = scopeOf(id);
  return sys !== WORKSPACE && (!g.elements.has(sys) || !!g.elements.get(sys)!.stub);
}

function changed<T extends object>(a: T, b: T, keys: readonly string[]): FieldChange[] {
  return keys.flatMap((field) => {
    const [before, after] = [show((a as Record<string, unknown>)[field]), show((b as Record<string, unknown>)[field])];
    return before === after ? [] : [{ field, ...(before !== undefined ? { before } : {}), ...(after !== undefined ? { after } : {}) }];
  });
}

/** Counts for a summary line: +added −removed ~changed, elements and relations together. */
export function tally(d: Diff): Record<Change, number> {
  const t = { added: 0, removed: 0, changed: 0 };
  for (const x of [...d.elements.values(), ...d.relations.values()]) t[x.change]++;
  return t;
}
