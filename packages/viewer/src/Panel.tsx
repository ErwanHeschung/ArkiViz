import { useEffect, useMemo, useRef, useState } from 'react';
import { Minus, Plus, Scan } from 'lucide-react';
import { Background, BackgroundVariant, ReactFlow, type FitViewOptions, type ReactFlowInstance } from '@xyflow/react';
import '@xyflow/react/dist/base.css';
import { dependents, project, type Graph, type View } from '@arkiviz/core';
import { childCount, subline } from './model.ts';
import { edgeKey, labelOf, layout, PLATE_H, plateWidth, TILE, type Placed } from './layout.ts';
import { Plate, type Lamp, type PlateNode } from './Plate.tsx';
import { Track, type TrackEdge } from './Track.tsx';
import { KIND, kindOf } from './kinds.tsx';
import { Legend, type LineKind } from './Legend.tsx';
import s from './Panel.module.css';

export type Mode = 'explore' | 'impact';

const nodeTypes = { plate: Plate };
const edgeTypes = { track: Track };

interface Props {
  graph: Graph;
  view: View;
  selected: string | null;
  mode: Mode;
  matches: (id: string) => boolean;
  onSelect: (id: string | null) => void;
  onDescend: (id: string) => void;
}

const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

export function Panel({ graph, view, selected, mode, matches, onSelect, onDescend }: Props) {
  const [placed, setPlaced] = useState<{ key: string; at: Placed } | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [ready, setReady] = useState(0); // bumps once the camera has settled on a level
  const rf = useRef<ReactFlowInstance<PlateNode, TrackEdge> | null>(null);
  const viewKey = view.focus ?? '';

  const plates = useMemo(() => {
    const inbound = new Set(view.edges.map((e) => e.to));
    const outbound = new Set(view.edges.map((e) => e.from));
    return new Map(
      view.nodes.map((n) => {
        const e = graph.elements.get(n.id)!;
        const look = n.role === 'focus' ? 'frame' : e.stub ? 'stub' : n.role === 'context' || e.level === 'external' ? 'fringe' : 'plate';
        const fringe = n.role === 'context' ? (inbound.has(n.id) && outbound.has(n.id) ? 'both' : inbound.has(n.id) ? 'to' : 'from') : undefined;
        const sub = subline(e);
        const name = e.name;
        const kind = kindOf(e);
        const inside = look === 'frame' ? 0 : childCount(graph, n.id);
        const desc = look === 'frame' ? '' : (e.desc ?? '');
        const w = Math.min(plateWidth((fringe ? 'to / from ' : look === 'frame' ? 'boundary of ' : '') + name, sub, desc), innerWidth < 760 ? innerWidth - 32 : Infinity);
        const lines = desc ? Math.min(2, Math.ceil((desc.length * 6.9) / (w - 132))) : 0;
        return [n.id, { name, sub, desc, kind, look, fringe, inside, w, h: (KIND[kind]?.h ?? PLATE_H) + lines * 17 } as const];
      }),
    );
  }, [graph, view]);

  useEffect(() => {
    let live = true;
    // The screen the panel will have: minus the desk, minus the schedule on wide screens.
    const screen = { w: innerWidth - (selected && innerWidth >= 900 ? 384 : 0), h: innerHeight - 56 };
    layout(view, (id) => plates.get(id)!, screen).then((at) => live && setPlaced({ key: viewKey, at }));
    return () => {
      live = false;
    };
    // Laid out once per level, not on every selection.
  }, [view, plates, viewKey]);

  // Which lamps are lit: focus lights the selection's routes, impact lights everything that depends on it.
  const lit = useMemo(() => {
    const nodes = new Map<string, { lamp: Lamp; distance: number }>();
    const edges = new Map<string, { lamp: 'route' | 'occupied'; distance: number }>();
    const here = selected && view.nodes.some((n) => n.id === selected) ? selected : null;
    if (here) nodes.set(here, { lamp: 'selected', distance: 0 });
    // Hover previews a plate's routes; otherwise the selection's routes stay lit.
    const anchor = mode === 'impact' && here ? null : (hover ?? here);
    if (anchor) {
      for (const e of view.edges) {
        if (e.from !== anchor && e.to !== anchor) continue;
        edges.set(edgeKey(e.from, e.to), { lamp: 'route', distance: 1 });
        const other = e.from === anchor ? e.to : e.from;
        if (!nodes.has(other)) nodes.set(other, { lamp: 'route', distance: 1 });
      }
      if (!nodes.has(anchor)) nodes.set(anchor, { lamp: 'route', distance: 0 });
      return { nodes, edges, active: true };
    }
    if (here) {
      // Which plates hold a dependent, then how many hops away they are on this panel.
      const hit = new Set([...dependents(graph, here).keys()].map((id) => project(graph, view.focus, id)).filter((at) => at !== here));
      let ring = [here];
      for (let d = 1; ring.length; d++) {
        const next: string[] = [];
        for (const e of view.edges) {
          if (ring.includes(e.to) && hit.has(e.from) && !nodes.has(e.from)) {
            nodes.set(e.from, { lamp: 'occupied', distance: d });
            next.push(e.from);
          }
        }
        ring = next;
      }
      for (const e of view.edges) {
        const from = nodes.get(e.from);
        if (from && from.lamp === 'occupied' && nodes.has(e.to)) edges.set(edgeKey(e.from, e.to), { lamp: 'occupied', distance: from.distance });
      }
    }
    return { nodes, edges, active: !!here };
  }, [graph, view, selected, mode, hover]);

  // Keep what the selection touches in sight: pan (never zoom) so it clears the schedule.
  useEffect(() => {
    const r = rf.current;
    if (!r || !selected || !placed || placed.key !== viewKey) return;
    const frame = requestAnimationFrame(() => {
      const ids = [selected, ...[...lit.nodes.keys()].filter((id) => id !== selected)];
      const boxes = ids.map((id) => placed.at.nodes.get(id)).filter((b) => !!b);
      if (!boxes.length) return;
      const pane = document.querySelector('.react-flow')!.getBoundingClientRect();
      const sheet = document.getElementById('schedule')?.getBoundingClientRect();
      const visible = { w: pane.width, h: sheet && innerWidth < 900 ? sheet.top - pane.top - 8 : pane.height };
      const now = r.getViewport();
      const { x, y } = now;
      let zoom = now.zoom;
      const pad = 48;
      const span = (bs: typeof boxes) => {
        const [x0, y0] = [Math.min(...bs.map((b) => b.x)), Math.min(...bs.map((b) => b.y))];
        const [x1, y1] = [Math.max(...bs.map((b) => b.x + b.w)), Math.max(...bs.map((b) => b.y + b.h))];
        return { x0, y0, x1, y1, z: Math.min((visible.w - 2 * pad) / (x1 - x0), (visible.h - 2 * pad) / (y1 - y0)) };
      };
      // Show the selection with everything it touches; step back a little (not below 0.7) if that's what it takes.
      const b = span(boxes);
      if (b.z < zoom) zoom = Math.max(b.z, 0.7);
      const inView = b.x0 * zoom + x >= pad && b.x1 * zoom + x <= visible.w - pad && b.y0 * zoom + y >= pad && b.y1 * zoom + y <= visible.h - pad;
      if (inView && zoom === now.zoom) return;
      // Centre the group, then nudge so the selection itself is never cut.
      const sel = boxes[0]!;
      let nx = visible.w / 2 - ((b.x0 + b.x1) / 2) * zoom;
      let ny = visible.h / 2 - ((b.y0 + b.y1) / 2) * zoom;
      nx = Math.min(Math.max(nx, pad - sel.x * zoom), visible.w - pad - (sel.x + sel.w) * zoom);
      ny = Math.min(Math.max(ny, pad - sel.y * zoom), visible.h - pad - (sel.y + sel.h) * zoom);
      r.setViewport({ zoom, x: nx, y: ny }, { duration: still() ? 0 : 320 });
    });
    return () => cancelAnimationFrame(frame);
    // Frame on selection and mode changes only; hover must not move the camera.
  }, [selected, mode, placed, viewKey, ready]);

  if (!placed || placed.key !== viewKey) return <div className={s.panel} aria-busy="true" />;
  const phone = innerWidth < 760;
  // Phones open on one plate at reading size, the selection or where the line starts, and pan from there.
  const ranked = [...placed.at.nodes].sort(([, a], [, b]) => (placed.at.dir === 'RIGHT' ? a.x - b.x || a.y - b.y : a.y - b.y || a.x - b.x));
  const start = selected && placed.at.nodes.has(selected) ? selected : ranked.find(([id]) => view.nodes.some((n) => n.id === id && n.role === 'child'))?.[0];
  const fit: FitViewOptions = {
    padding: { top: '84px', left: '48px', right: '48px', bottom: '48px' },
    // Readable first: never fit below reading size.
    minZoom: 0.85,
    maxZoom: 1.25,
    nodes: phone && start ? [{ id: start }] : undefined,
  };

  /** Fly the camera into a plate, then swap to what is inside it. */
  const open = (id: string) => {
    if (!childCount(graph, id)) return;
    const r = rf.current;
    if (!r || still()) return onDescend(id);
    r.fitView({ nodes: [{ id }], duration: 300, minZoom: 1, maxZoom: 3, padding: 0.3 }).then(() => onDescend(id));
  };

  /** Arrive on a level: grow out of the plate we came from, or settle back when going up. */
  const arrive = (r: ReactFlowInstance<PlateNode, TrackEdge>) => {
    rf.current = r;
    const nav = document.documentElement.dataset.nav;
    const first = phone && start ? placed.at.nodes.get(start) : undefined;
    if (first) {
      // Phones open on one plate at full size, under the breadcrumb, and pan from there.
      r.setViewport({ zoom: 1, x: (innerWidth - first.w) / 2 - first.x, y: 72 - first.y }).then(() => setReady((n) => n + 1));
      return;
    }
    const settle = () => setReady((n) => n + 1);
    r.fitView(fit).then(() => {
      if (still() || !nav) return settle();
      const v = r.getViewport();
      const box = document.querySelector('.react-flow')!.getBoundingClientRect();
      const k = nav === 'in' ? 0.6 : 1.6;
      r.setViewport({ zoom: v.zoom * k, x: box.width / 2 - (box.width / 2 - v.x) * k, y: box.height / 2 - (box.height / 2 - v.y) * k });
      r.fitView({ ...fit, duration: 420 }).then(settle);
    });
  };

  const nodes: PlateNode[] = ranked.map(([id], order) => {
    const p = plates.get(id)!;
    const at = placed.at.nodes.get(id)!;
    const l = lit.nodes.get(id);
    return {
      id,
      type: 'plate',
      position: { x: at.x, y: at.y },
      width: p.w,
      height: p.h,
      draggable: false,
      ariaLabel: `${p.name}, ${p.sub}${p.inside ? `, ${p.inside} inside, press Enter to open` : ''}`,
      data: { ...p, dir: placed.at.dir, order, open: () => open(id), lamp: l?.lamp ?? 'off', distance: l?.distance, dim: (lit.active && !l) || !matches(id) },
    };
  });

  const edges: TrackEdge[] = view.edges.flatMap((e) => {
    const key = edgeKey(e.from, e.to);
    const route = placed.at.edges.get(key);
    if (!route) return [];
    const l = lit.edges.get(key);
    return [
      {
        id: key,
        type: 'track',
        source: e.from,
        target: e.to,
        selectable: false,
        focusable: false,
        data: {
          points: route.points,
          label: route.label,
          text: labelOf(e.labels, e.count),
          async: e.async,
          lamp: l?.lamp ?? 'off',
          distance: l?.distance ?? 0,
          dim: (lit.active && !l) || !matches(e.from) || !matches(e.to),
        },
      },
    ];
  });

  return (
    <div className={s.panel} data-schedule={selected ? '' : undefined}>
      <ReactFlow
        key={viewKey}
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        nodesDraggable={false}
        nodesConnectable={false}
        onInit={arrive}
        minZoom={0.25}
        maxZoom={3}
        proOptions={{ hideAttribution: true }}
        onNodeClick={(_, n) => onSelect(n.id)}
        onNodeDoubleClick={(_, n) => open(n.id)}
        onNodeMouseEnter={(_, n) => setHover(n.id)}
        onNodeMouseLeave={() => setHover(null)}
        onPaneClick={() => onSelect(null)}
      >
        <Background variant={BackgroundVariant.Lines} gap={TILE} color="var(--seam)" />
      </ReactFlow>
      {!phone && (
        <Legend
          kinds={new Set([...plates.values()].map((p) => p.kind))}
          lines={
            new Set<LineKind>([
              ...(view.edges.some((e) => !e.async) ? ['call' as const] : []),
              ...(view.edges.some((e) => e.async) ? ['async' as const] : []),
              ...[...lit.edges.values()].map((l) => (l.lamp === 'occupied' ? ('impact' as const) : ('route' as const))),
            ])
          }
        />
      )}
      <div className={s.zoom}>
        <button onClick={() => rf.current?.zoomIn({ duration: still() ? 0 : 200 })} aria-label="Zoom in"><Plus size={16} aria-hidden /></button>
        <button onClick={() => rf.current?.zoomOut({ duration: still() ? 0 : 200 })} aria-label="Zoom out"><Minus size={16} aria-hidden /></button>
        <button onClick={() => rf.current?.fitView({ ...fit, minZoom: 0.25, nodes: undefined, duration: still() ? 0 : 300 })} aria-label="Show the whole level"><Scan size={15} aria-hidden /></button>
      </div>
    </div>
  );
}
