import { ancestry, path, walk, type FlowModel, type FlowStep, type Fork, type Graph } from '@arkiviz/core';

/** What the player steps through: a charted flow, or a path found between two elements. */
export interface Play {
  kind: 'flow' | 'path';
  name: string;
  desc?: string;
  /** A flow that goes on unshown past its last step: why. */
  stops?: string;
  steps: FlowStep[];
  forks: Fork[];
}

export function playFlow(f: FlowModel, picks: Record<string, string>): Play {
  const { steps, forks } = walk(f.items, picks);
  return { kind: 'flow', name: f.name, desc: f.desc, stops: f.stops, steps, forks };
}

export function playPath(g: Graph, a: string, b: string): Play | null {
  const steps = path(g, a, b);
  const name = (id: string) => g.elements.get(id)?.name ?? id;
  return steps && { kind: 'path', name: `${name(a)} to ${name(b)}`, desc: 'The shortest chain of calls between the two.', steps, forks: [] };
}

/** The level where a step shows as a line between two plates: their lowest common ancestor. */
export function levelFor(g: Graph, a: string, b: string): string | null {
  const up = ancestry(g, b);
  const common = ancestry(g, a).find((x) => up.includes(x)) ?? null;
  // One contains the other (a coarse step): look from one level higher.
  return common === a || common === b ? (g.elements.get(common)?.parent ?? null) : common;
}
