import { children, overlaps, resolve, type Graph, type Issue } from './graph.ts';
import type { Flow, FlowItem } from './schema.ts';

/** A step with full ids, and the relation that makes it real. */
export interface FlowStep {
  from: string;
  to: string;
  label?: string;
  note?: string;
  /** Index into graph.relations of the relation carrying this step; `back` when the step travels it in reverse (a reply, a consumed event). */
  via?: { relation: number; back: boolean };
}
export type FlowNode = FlowStep | { branch: Record<string, FlowNode[]> };

export interface FlowModel {
  id: string;
  name: string;
  desc?: string;
  actor?: string;
  items: FlowNode[];
  /** It goes on past the last step, unshown: why it stops there. */
  stops?: string;
}

/**
 * Resolve a flow's refs and check every step against the relations.
 * A step a → b is valid if some relation x → y (or y → x) exists where x overlaps a and y overlaps b,
 * so a flow can be more or less detailed than the relations, but can't describe a call that doesn't exist.
 */
export function checkFlow(g: Graph, flow: Flow, id: string, scope: string): { flow: FlowModel; issues: Issue[] } {
  const issues: Issue[] = [];
  const where = `flow ${id}`;
  const ref = (r: string) => {
    const full = resolve(r, scope);
    if (!g.elements.has(full)) issues.push({ severity: 'error', scope: where, message: `unknown element ${full}` });
    return full;
  };
  const items = (list: FlowItem[]): FlowNode[] =>
    list.map((it) => {
      if ('branch' in it) return { branch: Object.fromEntries(Object.entries(it.branch).map(([k, v]) => [k, items(v)])) };
      const from = ref(it.from);
      const to = ref(it.to);
      const via = carrier(g, from, to);
      if (!via && g.elements.has(from) && g.elements.has(to)) {
        issues.push({ severity: 'error', scope: where, message: `step ${from} -> ${to} has no relation behind it` });
      }
      return { ...it, from, to, ...(via ? { via } : {}) };
    });
  const flow2: FlowModel = { id, name: flow.name, items: items(flow.steps) };
  if (flow.desc) flow2.desc = flow.desc;
  if (flow.actor) flow2.actor = ref(flow.actor);
  if (flow.stops) flow2.stops = flow.stops;
  return { flow: flow2, issues };
}

/** The relation behind a step: forwards first, then backwards. */
function carrier(g: Graph, a: string, b: string): FlowStep['via'] {
  const fwd = g.relations.findIndex((r) => overlaps(g, r.from, a) && overlaps(g, r.to, b));
  if (fwd >= 0) return { relation: fwd, back: false };
  const back = g.relations.findIndex((r) => overlaps(g, r.from, b) && overlaps(g, r.to, a));
  return back >= 0 ? { relation: back, back: true } : undefined;
}

export interface Fork {
  /** Position in the walked steps where the alternatives start. */
  at: number;
  key: string;
  options: string[];
  chosen: string;
}

/** Walk a flow, taking `picks[key]` (or the first option) at every branch. Branches are keyed by their position: "4", "4.success.2"… */
export function walk(items: FlowNode[], picks: Record<string, string> = {}, prefix = ''): { steps: FlowStep[]; forks: Fork[] } {
  const steps: FlowStep[] = [];
  const forks: Fork[] = [];
  items.forEach((it, i) => {
    const key = prefix + i;
    if (!('branch' in it)) return void steps.push(it);
    const options = Object.keys(it.branch);
    const chosen = picks[key] && options.includes(picks[key]) ? picks[key] : options[0]!;
    forks.push({ at: steps.length, key, options, chosen });
    const inner = walk(it.branch[chosen]!, picks, `${key}.${chosen}.`);
    for (const f of inner.forks) forks.push({ ...f, at: f.at + steps.length });
    steps.push(...inner.steps);
  });
  return { steps, forks };
}

/** Flows with a step touching `id` (itself, inside it, or containing it). */
export function flowsThrough(g: Graph, flows: FlowModel[], id: string): FlowModel[] {
  const all = (items: FlowNode[]): FlowStep[] => items.flatMap((it) => ('branch' in it ? Object.values(it.branch).flatMap(all) : [it]));
  return flows.filter((f) => all(f.items).some((s) => overlaps(g, s.from, id) || overlaps(g, s.to, id)));
}

/**
 * Shortest chain of calls from a to b, as steps (so a path plays like a flow). Null when b can't be reached.
 * Events travel from a queue to whoever consumes it, against the consumer's relation.
 * Detailed relations first: a coarse one ("web calls payments") would otherwise reach every part of its target.
 */
// ponytail: publishers and consumers both point at the queue, so a consumer can "reach" its publisher;
// add `kind: consumes` to relations if real models trip on it.
export function path(g: Graph, a: string, b: string): FlowStep[] | null {
  const hops: FlowStep[] = g.relations.flatMap((r, i) => {
    const fwd = { from: r.from, to: r.to, ...(r.label ? { label: r.label } : {}), via: { relation: i, back: false } };
    const intoQueue = r.kind === 'async' && g.elements.get(r.to)?.kind === 'queue';
    return intoQueue ? [fwd, { ...fwd, from: r.to, to: r.from, via: { relation: i, back: true } }] : [fwd];
  });
  const leaf = (id: string) => children(g, id).length === 0;
  // Element to element first. A line drawn from or to a whole system (telemetry, feature flags) stands for all of
  // its parts, and would let any of them take a shortcut that no request takes; those lines are the fallback.
  return (
    search(g, hops.filter((h) => leaf(h.from) && leaf(h.to)), a, b) ??
    search(g, hops.filter((h) => leaf(h.to)), a, b) ??
    search(g, hops, a, b)
  );
}

function search(g: Graph, hops: FlowStep[], a: string, b: string): FlowStep[] | null {
  const prev = new Map<FlowStep, FlowStep>();
  let frontier = hops.filter((h) => overlaps(g, h.from, a));
  const seen = new Set(frontier);
  while (frontier.length) {
    const hit = frontier.find((h) => overlaps(g, h.to, b));
    if (hit) {
      const chain: FlowStep[] = [];
      for (let h: FlowStep | undefined = hit; h; h = prev.get(h)) chain.unshift(h);
      return chain;
    }
    const next: FlowStep[] = [];
    for (const h of frontier) {
      for (const n of hops) {
        if (!seen.has(n) && n.via!.relation !== h.via!.relation && overlaps(g, n.from, h.to)) {
          seen.add(n);
          prev.set(n, h);
          next.push(n);
        }
      }
    }
    frontier = next;
  }
  return null;
}
