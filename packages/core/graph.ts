import type { Kind, Leaf, Slice, Workspace } from './schema.ts';
import type { Schema } from './payload.ts';
import type { FlowModel } from './flow.ts';

/** The scope of everything the workspace declares (actors, shared externals, cross-repo flows). */
export const WORKSPACE = 'workspace';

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
  payload?: { request?: Schema; response?: Schema; message?: Schema };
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
export function buildGraph(slices: Slice[], workspace?: Workspace): { graph: Graph; issues: Issue[] } {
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

  // The workspace adds top-level actors and externals; it is not a system itself.
  if (workspace) {
    for (const [x, xMeta] of Object.entries(workspace.actors ?? {})) {
      add(WORKSPACE, { id: `${WORKSPACE}:${x}`, level: 'external', parent: null }, { kind: 'person', ...xMeta });
    }
    for (const [x, xMeta] of Object.entries(workspace.externals ?? {})) {
      add(WORKSPACE, { id: `${WORKSPACE}:${x}`, level: 'external', parent: null }, xMeta);
    }
  }

  const loaded = new Set([...slices.map((s) => s.system), ...(workspace ? [WORKSPACE] : [])]);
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

  const sources = [...slices.map((s) => ({ scope: s.system, relations: s.relations })), { scope: WORKSPACE, relations: workspace?.relations }];
  for (const { scope, relations: rs } of sources) {
    for (const r of rs ?? []) {
      const from = endpoint(r.from, scope);
      const to = endpoint(r.to, scope);
      if (!from || !to) continue;
      if (scopeOf(from) !== scope) error(scope, `relation ${from} -> ${to} must start in ${scope}`);
      else if (from === to) error(scope, `relation ${from} points to itself`);
      // Payload sides arrive already resolved to schemas (the CLI reads contract files).
      else relations.push({ ...r, from, to } as Edge);
    }
  }

  return { graph: { elements, relations }, issues };
}

/** One entry of a site's branches.json (written by `arkiviz publish`): which folder holds which branch. */
export interface BranchEntry {
  name: string;
  dir: string;
  default?: true;
  builtAt?: string;
  commit?: string;
}

/** model.json, the contract between `arkiviz build` and the viewer. */
export interface ModelFile {
  elements: Element[];
  relations: Edge[];
  flows: FlowModel[];
  issues: Issue[];
  meta: {
    builtAt: string;
    commit?: string;
    sources: string[];
    /** The branch this site shows. */
    branch?: string;
    /** Where each fetched repo's model came from on this build. */
    repos?: Record<string, { ref: string; commit?: string }>;
  };
}

export function toModelFile(g: Graph, flows: FlowModel[], issues: Issue[], meta: ModelFile['meta']): ModelFile {
  return { elements: [...g.elements.values()], relations: g.relations, flows, issues, meta };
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
