import type { Schema } from '@arkiviz/core';
import { rows, typeOf } from './shape.ts';
import s from './Preview.module.css';

type Sides = { request?: Schema; response?: Schema; message?: Schema };
export type Carried = { label?: string; payload: Sides };

const SIDES = [['request', 'Request'], ['response', 'Response'], ['message', 'Message']] as const;
/** Relations shown in one preview; the line sheet has them all. */
const MAX = 3;

/** What a line carries, at a glance: shown on hover or focus of its label, the full tree is one click away. */
export function Preview({ id, items, text }: { id: string; items: Carried[]; text: string }) {
  const shown = items.slice(0, MAX);
  return (
    <span id={id} role="tooltip" className={s.preview}>
      {shown.map((it, i) => (
        <span key={i} className={s.relation}>
          {/* Named when the line says more than this one relation. */}
          {it.label && (items.length > 1 || it.label !== text) && <span className={s.label}>{it.label}</span>}
          {SIDES.filter(([k]) => it.payload[k]).map(([k, name]) => (
            <Side key={k} name={name} schema={it.payload[k]!} />
          ))}
        </span>
      ))}
      <span className={s.foot}>{items.length > MAX ? `${items.length - MAX} more on this line · ` : ''}Click for details</span>
    </span>
  );
}

function Side({ name, schema }: { name: string; schema: Schema }) {
  const { rows: list, more } = rows(schema);
  return (
    <span className={s.side}>
      <span className={s.head}>
        <span className={s.name}>{name}</span>
        {schema.title && <code className={s.title}>{schema.title}</code>}
      </span>
      {list.length ? (
        <span className={s.rows}>
          {list.map((r, i) => (
            <span key={i} className={s.row} style={{ paddingLeft: r.depth * 14 }}>
              <code className={s.field}>
                {r.name}
                {r.optional && <span className={s.opt}>?</span>}
              </code>
              <span className={s.type}>{r.type}</span>
            </span>
          ))}
          {more > 0 && <span className={s.more}>+{more} more field{more > 1 ? 's' : ''}</span>}
        </span>
      ) : (
        <span className={s.rows}>
          <span className={s.type}>{typeOf(schema)}</span>
        </span>
      )}
    </span>
  );
}
