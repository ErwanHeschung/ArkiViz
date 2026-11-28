import { memo, type CSSProperties } from 'react';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import { Maximize2 } from 'lucide-react';
import type { Change } from '@arkiviz/core';
import { KIND, Outline } from './kinds.tsx';
import { Steps, type StepMark } from './Track.tsx';
import type { Dir } from './layout.ts';
import s from './Plate.module.css';

export type Lamp = 'off' | 'selected' | 'route' | 'occupied' | 'trail';

export type PlateData = {
  name: string;
  sub: string;
  desc: string;
  kind: string;
  look: 'plate' | 'fringe' | 'stub' | 'frame';
  dir: Dir;
  fringe?: 'to' | 'from' | 'both';
  inside: number;
  lamp: Lamp;
  distance?: number;
  /** Part of the step being played. */
  step?: boolean;
  /** Numbers of the flow steps that happen inside this plate on this level. */
  steps?: StepMark[];
  /** Against the default branch: this plate's own change, and how many changes sit inside it. */
  change?: Change;
  changedInside?: number;
  /** Showing changes and nothing changed here: step back. */
  quiet?: boolean;
  dim: boolean;
  order: number;
  w: number;
  h: number;
  open: () => void;
};

export type PlateNode = Node<PlateData, 'plate'>;

const FRINGE = { to: 'To', from: 'From', both: 'To / from' };
const WORD: Record<Change, string> = { added: 'Added', removed: 'Removed', changed: 'Changed' };

export const Plate = memo(function Plate({ data }: NodeProps<PlateNode>) {
  const { look, lamp, kind } = data;
  const Icon = (KIND[kind] ?? KIND.service!).icon;
  const shape = (KIND[kind] ?? KIND.service!).shape;
  return (
    <div
      className={s.plate}
      data-look={look}
      data-kind={kind}
      data-shape={shape}
      data-dir={data.dir}
      data-lamp={lamp}
      data-dim={data.dim || undefined}
      data-step={data.step || undefined}
      data-change={data.change}
      data-quiet={data.quiet || undefined}
      style={{ width: data.w, height: data.h, '--i': data.order, transitionDelay: `calc(var(--step) * ${data.distance ?? 0})` } as CSSProperties}
    >
      <Handle type="target" position={data.dir === 'RIGHT' ? Position.Left : Position.Top} className={s.handle} isConnectable={false} />
      <Outline kind={kind} w={data.w} h={data.h} className={s.shape} dashed={look !== 'plate'} />
      <span className={s.chip} aria-hidden>
        <Icon size={16} strokeWidth={2} />
      </span>
      <span className={s.text}>
        <span className={s.name}>
          {look === 'frame' ? 'Boundary of ' : data.fringe ? `${FRINGE[data.fringe]} ` : ''}
          {data.name}
        </span>
        {data.desc && (
          <span className={s.desc} title={data.desc}>
            {data.desc}
          </span>
        )}
        <span className={s.sub}>{data.sub}</span>
      </span>
      {(data.change || data.changedInside) && (
        <span className={s.changeBadge} data-change={data.change ?? 'inside'}>
          {data.change && WORD[data.change]}
          {data.change && data.changedInside ? ' · ' : ''}
          {data.changedInside ? `${data.changedInside} inside` : ''}
        </span>
      )}
      {lamp === 'occupied' && data.distance !== undefined && (
        <span className={s.distance} title={`${data.distance} hop${data.distance > 1 ? 's' : ''} from the selection on this level`}>
          D{data.distance}
        </span>
      )}
      {data.steps && (
        <span className={s.inside} title="Steps that happen inside">
          <Steps marks={data.steps} />
        </span>
      )}
      <span className={s.lamp} aria-hidden />
      {data.inside > 0 && (
        <button
          className={`${s.open} nodrag`}
          onClick={(e) => {
            e.stopPropagation();
            data.open();
          }}
          aria-label={`Open ${data.name}, ${data.inside} inside`}
          title="Open"
        >
          <Maximize2 size={12} strokeWidth={2.25} aria-hidden />
          {data.inside}
        </button>
      )}
      <Handle type="source" position={data.dir === 'RIGHT' ? Position.Right : Position.Bottom} className={s.handle} isConnectable={false} />
    </div>
  );
});
