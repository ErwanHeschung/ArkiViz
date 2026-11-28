import type { Kind, Leaf, Slice } from './schema.ts';

export type Level = 'system' | 'container' | 'component' | 'external';

export interface Element {
  id: string; // payments | payments:api | payments:api.checkout | payments:stripe
  scope: string;
  level: Level;
  parent: string | null;
  name: string;
  desc?: string;
  tech?: string;
  owner?: string;
  kind?: Kind;
  tags: string[];
  stub?: true; // a system referenced but not loaded
}

export interface Edge {
  from: string;
  to: string;
  label?: string;
  kind?: 'sync' | 'async';
}

export interface Graph {
  elements: Map<string, Element>;
  relations: Edge[];
}

export interface Issue {
  severity: 'error' | 'warning';
  scope: string;
  message: string;
}

/** Resolve a ref written inside `scope` to a full id. */
export function resolve(ref: string, scope: string): string {
  const i = ref.indexOf(':');
  if (i < 0) return `${scope}:${ref}`;
  return i === ref.length - 1 ? ref.slice(0, -1) : ref;
}

export function scopeOf(id: string): string {
  const i = id.indexOf(':');
  return i < 0 ? id : id.slice(0, i);
}

/** Merge slices into one graph. Never throws: problems come back as issues. */
export function buildGraph(slices: Slice[]): { graph: Graph; issues: Issue[] } {
  const elements = new Map<string, Element>();
  const relations: Edge[] = [];
  const issues: Issue[] = [];
  const error = (scope: string, message: string) => issues.push({ severity: 'error', scope, message });

  const add = (scope: string, e: Omit<Element, 'scope' | 'tags' | 'name'> & { name?: string }, meta: Leaf) => {
    if (elements.has(e.id)) return error(scope, `duplicate id ${e.id}`);
    const { tags = [], ...rest } = meta;
    elements.set(e.id, { ...rest, ...e, scope, tags, name: meta.name ?? e.name ?? e.id.split(/[:.]/).pop()! });
  };

  for (const s of slices) {
    const sys = s.system;
    const { containers = {}, externals = {}, relations: _, system: __, ...meta } = s;
    add(sys, { id: sys, level: 'system', parent: null }, meta);
    for (const [c, { components = {}, ...cMeta }] of Object.entries(containers)) {
      const cid = `${sys}:${c}`;
      add(sys, { id: cid, level: 'container', parent: sys }, cMeta);
      for (const [k, kMeta] of Object.entries(components)) {
        add(sys, { id: `${cid}.${k}`, level: 'component', parent: cid }, kMeta);
      }
    }
    for (const [x, xMeta] of Object.entries(externals)) {
      add(sys, { id: `${sys}:${x}`, level: 'external', parent: null }, xMeta);
    }
  }

  const loaded = new Set(slices.map((s) => s.system));
  const endpoint = (ref: string, scope: string): string | null => {
    const id = resolve(ref, scope);
    if (elements.has(id)) return id;
    const target = scopeOf(id);
    if (loaded.has(target)) {
      error(scope, `unknown element ${id}`);
      return null;
    }
    // Another repo we don't have: point at its system, shown as a stub.
    if (!elements.has(target)) {
      elements.set(target, { id: target, scope: target, level: 'system', parent: null, name: target, tags: [], stub: true });
      issues.push({ severity: 'warning', scope, message: `${target} is not loaded, showing it as a stub` });
    }
    return target;
  };

  for (const s of slices) {
    for (const r of s.relations ?? []) {
      const from = endpoint(r.from, s.system);
      const to = endpoint(r.to, s.system);
      if (!from || !to) continue;
      if (scopeOf(from) !== s.system) error(s.system, `relation ${from} -> ${to} must start in ${s.system}`);
      else if (from === to) error(s.system, `relation ${from} points to itself`);
      else relations.push({ ...r, from, to });
    }
  }

  return { graph: { elements, relations }, issues };
}

/** model.json, the contract between `arkiviz build` and the viewer. */
export interface ModelFile {
  elements: Element[];
  relations: Edge[];
  issues: Issue[];
  meta: { builtAt: string; commit?: string; sources: string[] };
}

export function toModelFile(g: Graph, issues: Issue[], meta: ModelFile['meta']): ModelFile {
  return { elements: [...g.elements.values()], relations: g.relations, issues, meta };
}

export function fromModelFile(m: ModelFile): Graph {
  return { elements: new Map(m.elements.map((e) => [e.id, e])), relations: m.relations };
}

/** [id, parent, ..., top-level]. */
export function ancestry(g: Graph, id: string): string[] {
  const chain: string[] = [];
  for (let cur: string | null = id; cur; cur = g.elements.get(cur)?.parent ?? null) chain.push(cur);
  return chain;
}

/** True if `a` is `b` or contains it (or the reverse): the two refs overlap. */
export function overlaps(g: Graph, a: string, b: string): boolean {
  return ancestry(g, a).includes(b) || ancestry(g, b).includes(a);
}

export function children(g: Graph, parent: string | null): Element[] {
  return [...g.elements.values()].filter((e) => e.parent === parent);
}
