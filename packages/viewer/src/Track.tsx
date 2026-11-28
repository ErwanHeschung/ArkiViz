import { memo } from 'react';
import { EdgeLabelRenderer, type Edge, type EdgeProps } from '@xyflow/react';
import type { Lamp } from './Plate.tsx';
import s from './Track.module.css';

type Point = { x: number; y: number };

export type TrackData = {
  points: Point[];
  label?: { x: number; y: number };
  text: string;
  async: boolean;
  lamp: Exclude<Lamp, 'selected'>;
  distance: number;
  dim: boolean;
};

export type TrackEdge = Edge<TrackData, 'track'>;

const RADIUS = 14;

/** Orthogonal route with rounded bends. */
export function trackPath(pts: Point[]): string {
  if (pts.length < 2) return '';
  let d = `M${pts[0]!.x},${pts[0]!.y}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const [a, b, c] = [pts[i - 1]!, pts[i]!, pts[i + 1]!];
    const r = Math.min(RADIUS, dist(a, b) / 2, dist(b, c) / 2);
    d += ` L${toward(b, a, r)} Q${b.x},${b.y} ${toward(b, c, r)}`;
  }
  const last = pts[pts.length - 1]!;
  return `${d} L${last.x},${last.y}`;
}

const dist = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y);
function toward(from: Point, to: Point, by: number): string {
  const len = dist(from, to) || 1;
  return `${from.x + ((to.x - from.x) * by) / len},${from.y + ((to.y - from.y) * by) / len}`;
}

/** Small arrowhead at the end, pointing along the last segment. */
function head(pts: Point[]): string {
  const b = pts[pts.length - 1]!;
  const a = pts[pts.length - 2]!;
  const len = dist(a, b) || 1;
  const [ux, uy] = [(b.x - a.x) / len, (b.y - a.y) / len];
  const tip = { x: b.x - ux * 1.5, y: b.y - uy * 1.5 };
  const base = { x: tip.x - ux * 7, y: tip.y - uy * 7 };
  return `M${tip.x},${tip.y} L${base.x - uy * 4},${base.y + ux * 4} L${base.x + uy * 4},${base.y - ux * 4} Z`;
}

export const Track = memo(function Track({ id, data }: EdgeProps<TrackEdge>) {
  if (!data || data.points.length < 2) return null;
  const d = trackPath(data.points);
  const delay = { transitionDelay: `calc(var(--step) * ${data.distance})` };
  return (
    <g className={s.track} data-lamp={data.lamp === 'off' ? undefined : data.lamp} data-dim={data.dim || undefined} data-async={data.async || undefined} style={delay}>
      {/* pathLength=1 lets solid lines draw themselves in; dashed async lines fade in instead. */}
      <path id={id} d={d} className={s.rail} pathLength={data.async ? undefined : 1} />
      <path d={d} className={s.flow} />
      <path d={head(data.points)} className={s.head} />
      {data.text && data.label && (
        <EdgeLabelRenderer>
          <div
            className={s.label}
            data-lamp={data.lamp}
            data-dim={data.dim || undefined}
            style={{ transform: `translate(-50%, -50%) translate(${data.label.x}px, ${data.label.y}px)` }}
          >
            {data.text}
          </div>
        </EdgeLabelRenderer>
      )}
    </g>
  );
});
