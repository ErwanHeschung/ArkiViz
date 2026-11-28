import elkApi, { type ElkNode } from 'elkjs/lib/elk-api.js';
import workerUrl from 'elkjs/lib/elk-worker.min.js?url';
import type { View } from '@arkiviz/core';

// elk-api is CommonJS; its constructor also hangs off .default, which works under both Node types and Vite.
const elk = new elkApi.default({ workerFactory: () => new Worker(workerUrl) });

/** One panel tile: the unit for spacing. */
export const TILE = 48;
export const PLATE_H = 56;

export type Dir = 'RIGHT' | 'DOWN';
type Point = { x: number; y: number };

/** The line runs through its label, as the tracks draw it (elk reads this per label, not per graph). */
const INLINE = { 'elk.edgeLabels.inline': 'true' };

/** A label's box: its words, plus the pill's padding and room for the payload and step chips. */
const labelBox = (text: string) => ({ width: text.length * 7 + 44, height: 22 });

export interface Placed {
  dir: Dir;
  width: number;
  height: number;
  nodes: Map<string, { x: number; y: number; w: number; h: number }>;
  edges: Map<string, { points: Point[]; label: Point }>;
}

export const edgeKey = (from: string, to: string) => `${from}->${to}`;
/** A line's label: up to two of its relations' labels; past that the first and how many more (the line's sheet lists them all). */
export const labelOf = (labels: string[], count: number) =>
  labels.length > 2 ? `${labels[0]}  +${count - 1}` : [labels.join(' · '), count > Math.max(labels.length, 1) ? `×${count}` : ''].filter(Boolean).join('  ');

/** Plate widths come in whole tiles. */
export function plateWidth(name: string, sub: string, desc = ''): number {
  // A role line counts up to ~44 characters; longer ones wrap onto a second line.
  const ink = Math.max(name.length * 9.6, sub.length * 7.4, Math.min(desc.length, 44) * 6.9);
  return Math.max(4 * TILE, Math.ceil((ink + 132) / TILE) * TILE); // chip, lamp and open button around the words
}


async function run(v: View, size: (id: string) => { w: number; h: number }, dir: Dir): Promise<Placed> {
  const inbound = new Set(v.edges.map((e) => e.to));
  const outbound = new Set(v.edges.map((e) => e.from));
  const graph: ElkNode = {
    id: 'root',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': dir,
      'elk.edgeRouting': 'ORTHOGONAL',
      'elk.spacing.nodeNode': String(TILE),
      // Room for a track-circuit label riding the rail between layers.
      'elk.layered.spacing.nodeNodeBetweenLayers': String((dir === 'RIGHT' ? 4 : 2) * TILE),
      // Half a tile between parallel tracks: room for a label on each.
      'elk.spacing.edgeNode': String(TILE / 2),
      'elk.spacing.edgeEdge': String(TILE / 2),
      'elk.layered.spacing.edgeEdgeBetweenLayers': String(TILE / 2),
      'elk.layered.spacing.edgeNodeBetweenLayers': String(TILE / 2),
      'elk.layered.nodePlacement.strategy': 'BRANDES_KOEPF',
      // Labels take part in the layout: the gap between two layers grows to fit the longest one.
      'elk.edgeLabels.placement': 'CENTER',
      'elk.spacing.edgeLabel': '4',
      'elk.padding': `[top=${TILE},left=${TILE},bottom=${TILE},right=${TILE}]`,
    },
    children: v.nodes.map((n) => {
      const { w, h } = size(n.id);
      // Fringe: outside callers enter on the first edge of the panel, outside callees leave on the last.
      const fringe = n.role === 'child' ? undefined : !inbound.has(n.id) ? 'FIRST' : !outbound.has(n.id) ? 'LAST' : undefined;
      return { id: n.id, width: w, height: h, layoutOptions: fringe ? { 'elk.layered.layering.layerConstraint': fringe } : undefined };
    }),
    edges: v.edges.map((e) => {
      const text = labelOf(e.labels, e.count);
      return { id: edgeKey(e.from, e.to), sources: [e.from], targets: [e.to], labels: text ? [{ text, ...labelBox(text), layoutOptions: INLINE }] : [] };
    }),
  };

  const out = await elk.layout(graph);
  const nodes: Placed['nodes'] = new Map();
  for (const c of out.children ?? []) nodes.set(c.id, { x: c.x ?? 0, y: c.y ?? 0, w: c.width ?? 0, h: c.height ?? 0 });

  const edges: Placed['edges'] = new Map();
  for (const e of out.edges ?? []) {
    const s = e.sections?.[0];
    if (!s) continue;
    // elk keeps parallel tracks apart; snapping them to a grid would stack them.
    const pts = [s.startPoint, ...(s.bendPoints ?? []), s.endPoint].map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) }));
    const clean = straighten(pts);
    const ve = v.edges.find((x) => edgeKey(x.from, x.to) === e.id)!;
    const l = e.labels?.[0];
    const label = l?.x !== undefined && l.y !== undefined ? { x: l.x + (l.width ?? 0) / 2, y: l.y + (l.height ?? 0) / 2 } : undefined;
    edges.set(e.id, { points: clean, label: label ?? labelPoint(clean, labelOf(ve.labels, ve.count), [...nodes.values()]) });
  }
  return { dir, width: out.width ?? 0, height: out.height ?? 0, nodes, edges };
}

/** Drop repeated and collinear points left behind by snapping. */
function straighten(pts: Point[]): Point[] {
  const out: Point[] = [];
  for (const p of pts) {
    const [a, b] = [out[out.length - 2], out[out.length - 1]];
    if (b && b.x === p.x && b.y === p.y) continue;
    if (a && b && ((a.x === b.x && b.x === p.x) || (a.y === b.y && b.y === p.y))) out.pop();
    out.push(p);
  }
  return out;
}

type Box = { x: number; y: number; w: number; h: number };

/** Labels ride the longest straight run, slid along it until they clear every plate. */
function labelPoint(pts: Point[], text: string, plates: Box[]): Point {
  const { width: lw, height: lh } = labelBox(text);
  const clear = (p: Point) =>
    plates.every((n) => p.x + lw / 2 + 6 < n.x || p.x - lw / 2 - 6 > n.x + n.w || p.y + lh / 2 + 6 < n.y || p.y - lh / 2 - 6 > n.y + n.h);
  const runs = pts.slice(1).map((b, i) => [pts[i]!, b] as const).sort(([a1, b1], [a2, b2]) => Math.abs(b2.x - a2.x) + Math.abs(b2.y - a2.y) - Math.abs(b1.x - a1.x) - Math.abs(b1.y - a1.y));
  for (const [a, b] of runs) {
    for (const t of [0.5, 0.35, 0.65, 0.2, 0.8]) {
      const p = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
      if (clear(p)) return p;
    }
  }
  const [a, b] = runs[0]!;
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

// ponytail: two layouts per view in the browser; precompute at build time if big models feel slow.
/** Lay out both ways and keep the one that fills this screen best. */
export async function layout(v: View, size: (id: string) => { w: number; h: number }, screen: { w: number; h: number }): Promise<Placed> {
  const both = await Promise.all([run(v, size, 'RIGHT'), run(v, size, 'DOWN')]);
  const fit = (p: Placed) => Math.min(screen.w / p.width, screen.h / p.height);
  return fit(both[0]) >= fit(both[1]) ? both[0] : both[1];
}
