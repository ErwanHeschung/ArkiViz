import { overlaps, type Graph } from './graph.ts';

/**
 * Impact view: everything that depends on `id`, directly or not, with its distance.
 * A relation counts when its target overlaps a dependency (same, inside, or containing it).
 */
// ponytail: "containing it" over-approximates (a call to the whole system counts as a call to every part);
// switch to exact matches if impact views look too noisy on real models.
export function dependents(g: Graph, id: string): Map<string, number> {
  const found = new Map<string, number>();
  let frontier = [id];
  for (let depth = 1; frontier.length; depth++) {
    const next: string[] = [];
    for (const r of g.relations) {
      if (found.has(r.from) || overlaps(g, r.from, id)) continue;
      if (frontier.some((t) => overlaps(g, r.to, t))) {
        found.set(r.from, depth);
        next.push(r.from);
      }
    }
    frontier = next;
  }
  return found;
}
