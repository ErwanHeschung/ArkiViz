import { MoveRight, X } from 'lucide-react';
import type { Graph, ViewEdge } from '@arkiviz/core';
import { Payload } from './Payload.tsx';
import s from './Schedule.module.css';

/** One line on the panel: each relation it merges, and what each one carries. */
export function Line({ graph, edge, onGo, onClose }: { graph: Graph; edge: ViewEdge; onGo: (id: string) => void; onClose: () => void }) {
  const name = (id: string) => graph.elements.get(id)?.name ?? id;
  return (
    <aside id="schedule" className={s.schedule} aria-label={`Line from ${name(edge.from)} to ${name(edge.to)}`}>
      <header className={s.head}>
        <div>
          <h2 className={s.title}>
            {name(edge.from)} <MoveRight size={16} strokeWidth={1.75} aria-label="to" className={s.arrow} /> {name(edge.to)}
          </h2>
          <p className={s.meta}>
            {edge.relations.length > 1 ? `${edge.relations.length} relations on this line` : '1 relation'}
            {edge.async && ' · carries events'}
          </p>
        </div>
        <button className={s.close} onClick={onClose} aria-label="Close">
          <X size={16} strokeWidth={1.75} aria-hidden />
        </button>
      </header>
      <ul className={s.list} style={{ marginTop: 18 }}>
        {edge.relations.map((i, n) => {
          const r = graph.relations[i]!;
          return (
            <li key={i} className={s.relation}>
              <p className={s.ends}>
                <button className={s.endLink} onClick={() => onGo(r.from)}>{name(r.from)}</button>
                <MoveRight size={13} strokeWidth={1.75} aria-label="to" />
                <button className={s.endLink} onClick={() => onGo(r.to)}>{name(r.to)}</button>
              </p>
              <p className={s.relLabel}>
                {r.label ?? '—'}
                {r.kind === 'async' && <span className={s.async}>async</span>}
              </p>
              {r.payload ? <Payload payload={r.payload} open={n === 0 && innerWidth >= 900} /> : <p className={s.none}>No payload described.</p>}
            </li>
          );
        })}
      </ul>
    </aside>
  );
}
