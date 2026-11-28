import type { ReactNode } from 'react';
import {
  AppWindow, Archive, Boxes, CircleDashed, Cog, Component, Database, Globe, Network, Rows3, Server, Smartphone, SquareFunction, User, Zap,
  type LucideIcon,
} from 'lucide-react';
import type { Element } from '@arkiviz/core';

type Shape = 'box' | 'system' | 'cylinder' | 'pipe' | 'browser' | 'phone' | 'hexagon' | 'bucket' | 'pill' | 'double' | 'cut';

/** The base set, in the order the key lists them. Colour lives in tokens.css as --kind-<id>. */
export const KIND: Record<string, { label: string; icon: LucideIcon; shape: Shape; h: number }> = {
  system: { label: 'System', icon: Boxes, shape: 'system', h: 56 },
  person: { label: 'Person', icon: User, shape: 'pill', h: 56 },
  ui: { label: 'Web app', icon: AppWindow, shape: 'browser', h: 64 },
  mobile: { label: 'Mobile app', icon: Smartphone, shape: 'phone', h: 64 },
  gateway: { label: 'Gateway', icon: Network, shape: 'hexagon', h: 56 },
  service: { label: 'Service / API', icon: Server, shape: 'box', h: 56 },
  function: { label: 'Function', icon: SquareFunction, shape: 'cut', h: 56 },
  worker: { label: 'Worker', icon: Cog, shape: 'double', h: 56 },
  component: { label: 'Component', icon: Component, shape: 'box', h: 56 },
  database: { label: 'Database', icon: Database, shape: 'cylinder', h: 68 },
  cache: { label: 'Cache', icon: Zap, shape: 'cylinder', h: 68 },
  queue: { label: 'Queue / topic', icon: Rows3, shape: 'pipe', h: 56 },
  storage: { label: 'Storage', icon: Archive, shape: 'bucket', h: 60 },
  external: { label: 'External', icon: Globe, shape: 'box', h: 56 },
  stub: { label: 'Not loaded', icon: CircleDashed, shape: 'box', h: 56 },
};

/** What an element is drawn as. Unset kinds fall back to their level. */
export function kindOf(e: Element): string {
  if (e.stub) return 'stub';
  if (e.level === 'external') return e.kind ?? 'external';
  return e.kind ?? (e.level === 'container' ? 'service' : e.level);
}

/** The outline of a kind at w×h, drawn the way architecture diagrams draw it. */
export function Outline({ kind, w, h, className, dashed }: { kind: string; w: number; h: number; className?: string; dashed?: boolean }) {
  const shape = (KIND[kind] ?? KIND.service!).shape;
  const i = 1; // keep the stroke inside the box
  const [W, H] = [w - i, h - i];
  let parts: ReactNode;
  switch (shape) {
    case 'cylinder': {
      const ry = Math.min(10, h / 6);
      parts = (
        <>
          <path data-part="body" d={`M${i},${ry + i} A${(W - i) / 2},${ry} 0 0 1 ${W},${ry + i} V${H - ry} A${(W - i) / 2},${ry} 0 0 1 ${i},${H - ry} Z`} />
          <ellipse data-part="accent" cx={w / 2} cy={ry + i} rx={(W - i) / 2} ry={ry} />
        </>
      );
      break;
    }
    case 'pipe': {
      const rx = Math.min(14, w / 8);
      const ry = (H - i) / 2;
      parts = (
        <>
          <path data-part="body" d={`M${W - rx},${i} H${rx + i} A${rx},${ry} 0 0 0 ${rx + i},${H} H${W - rx} Z`} />
          <ellipse data-part="accent" cx={W - rx} cy={h / 2} rx={rx} ry={ry} />
        </>
      );
      break;
    }
    case 'browser':
      parts = (
        <>
          <rect data-part="body" x={i} y={i} width={W - i} height={H - i} rx={8} />
          <path data-part="accent" d={`M${i},16 V9 a8,8 0 0 1 8,-8 H${W - 8} a8,8 0 0 1 8,8 V16 Z`} />
          {[10, 19, 28].map((x) => <circle key={x} data-part="dot" cx={x} cy={8.5} r={2.5} />)}
        </>
      );
      break;
    case 'phone':
      parts = (
        <>
          <rect data-part="body" x={i} y={i} width={W - i} height={H - i} rx={14} />
          <rect data-part="dot" x={w / 2 - 14} y={5} width={28} height={4} rx={2} />
        </>
      );
      break;
    case 'hexagon':
      parts = <path data-part="body" d={`M${16},${i} H${W - 15} L${W},${h / 2} L${W - 15},${H} H${16} L${i},${h / 2} Z`} />;
      break;
    case 'bucket':
      parts = (
        <>
          <path data-part="body" d={`M${i},${i + 6} L${10},${H} H${W - 9} L${W},${i + 6} Z`} />
          <ellipse data-part="accent" cx={w / 2} cy={i + 6} rx={(W - i) / 2} ry={6} />
        </>
      );
      break;
    case 'pill':
      parts = <rect data-part="body" x={i} y={i} width={W - i} height={H - i} rx={(H - i) / 2} />;
      break;
    case 'double':
      parts = (
        <>
          <rect data-part="body" x={i} y={i} width={W - i} height={H - i} rx={6} />
          <rect data-part="line" x={4} y={4} width={w - 8} height={h - 8} rx={3} />
        </>
      );
      break;
    case 'cut':
      parts = <path data-part="body" d={`M${12},${i} H${W} V${H - 11} L${W - 11},${H} H${i} V${12} Z`} />;
      break;
    case 'system':
      parts = <rect data-part="body" x={i + 0.5} y={i + 0.5} width={W - i - 1} height={H - i - 1} rx={10} data-thick />;
      break;
    default:
      parts = <rect data-part="body" x={i} y={i} width={W - i} height={H - i} rx={8} />;
  }
  return (
    <svg className={className} width={w} height={h} viewBox={`0 0 ${w} ${h}`} data-dashed={dashed || undefined} aria-hidden>
      {parts}
    </svg>
  );
}
