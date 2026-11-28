import { ancestry, children, overlaps, type Graph } from './graph.ts';

export interface ViewNode {
  id: string;
  role: 'child' | 'context' | 'focus'; // focus = the frame we zoomed into, when an edge touches it directly
}

export interface ViewEdge {
  from: string;
  to: string;
  labels: string[];
  count: number;
  async: boolean;
  /** Indices into graph.relations of the relations this line merges. */
  relations: number[];
}

export interface View {
  focus: string | null;
  breadcrumb: string[]; // top-level first, focus last
  nodes: ViewNode[];
  edges: ViewEdge[];
}

/**
 * Where `id` shows up in the view focused on `focus` (null = landscape):
 * inside the focus -> its ancestor that is a direct child of the focus;
 * outside -> its ancestor that is a child of the lowest common ancestor (a context node).
 */
export function project(g: Graph, focus: string | null, id: string): string {
  const chain = ancestry(g, id); // id ... top
  if (focus === null) return chain[chain.length - 1]!;
  const at = chain.indexOf(focus);
  if (at === 0) return focus;
  if (at > 0) return chain[at - 1]!;
  const focusChain = new Set(ancestry(g, focus));
  const lca = chain.findIndex((x) => focusChain.has(x));
  if (lca === 0) return focus; // id contains the focus: a coarse ref, shown on the frame
  return lca < 0 ? chain[chain.length - 1]! : chain[lca - 1]!;
}

export function view(g: Graph, focus: string | null): View {
  const nodes = new Map<string, ViewNode>(children(g, focus).map((e) => [e.id, { id: e.id, role: 'child' }]));
  const edges = new Map<string, ViewEdge>();

  const touches = (id: string) => focus === null || overlaps(g, id, focus);
  for (const [i, r] of g.relations.entries()) {
    if (!touches(r.from) && !touches(r.to)) continue; // two outsiders talking: not this view's business
    const from = project(g, focus, r.from);
    const to = project(g, focus, r.to);
    if (from === to) continue; // internal to one visible node
    for (const id of [from, to]) {
      if (!nodes.has(id)) nodes.set(id, { id, role: id === focus ? 'focus' : 'context' });
    }
    const key = `${from}\n${to}`;
    const e = edges.get(key) ?? { from, to, labels: [], count: 0, async: false, relations: [] };
    e.count++;
    e.relations.push(i);
    if (r.label && !e.labels.includes(r.label)) e.labels.push(r.label);
    if (r.kind === 'async') e.async = true;
    edges.set(key, e);
  }

  return {
    focus,
    breadcrumb: focus ? ancestry(g, focus).reverse() : [],
    nodes: [...nodes.values()],
    edges: [...edges.values()],
  };
}
