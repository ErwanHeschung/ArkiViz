import type { Schema } from '@arkiviz/core';
import s from './Payload.module.css';

type Sides = { request?: Schema; response?: Schema; message?: Schema };
const SIDES = [['request', 'Request'], ['response', 'Response'], ['message', 'Message']] as const;

/** What travels on a relation, as a field tree. Each side folds; the first one starts open. */
export function Payload({ payload, open = true, lead }: { payload: Sides; open?: boolean; lead?: keyof Sides }) {
  // The side the step is about goes first: a reply leads with the response.
  const sides = SIDES.filter(([k]) => payload[k]).sort(([a], [b]) => Number(b === lead) - Number(a === lead));
  if (!sides.length) return null;
  return (
    <div className={s.payload}>
      {sides.map(([k, label], i) => {
        const schema = payload[k]!;
        return (
          <details key={k} className={s.side} open={open && i === 0}>
            <summary className={s.summary}>
              {label}
              {schema.title && <code className={s.title}>{schema.title}</code>}
            </summary>
            {schema.description && <p className={s.note}>{schema.description}</p>}
            <Fields schema={schema} />
            {schema.source && <p className={s.source}>from <code>{schema.source}</code></p>}
          </details>
        );
      })}
    </div>
  );
}

function Fields({ schema }: { schema: Schema }) {
  const target = schema.type === 'array' && schema.items ? schema.items : schema;
  const props = Object.entries(target.properties ?? {});
  const alts = target.oneOf ?? target.anyOf;
  if (!props.length && !alts) return null;
  return (
    <ul className={s.fields}>
      {props.map(([name, f]) => (
        <li key={name} className={s.field}>
          <span className={s.line}>
            <code className={s.name}>{name}</code>
            <span className={s.type}>{typeOf(f)}</span>
            {!target.required?.includes(name) && <span className={s.optional}>optional</span>}
          </span>
          {f.description && <span className={s.note}>{f.description}</span>}
          <Fields schema={f} />
        </li>
      ))}
      {alts?.map((a, i) => (
        <li key={i} className={s.field}>
          <span className={s.line}>
            <span className={s.optional}>{target.oneOf ? 'one of' : 'any of'}</span>
            <span className={s.type}>{typeOf(a)}</span>
          </span>
          <Fields schema={a} />
        </li>
      ))}
    </ul>
  );
}

function typeOf(f: Schema): string {
  if (f.circular) return `${f.circular} (repeats)`;
  if (f.enum) return f.enum.map(String).join(' | ');
  const t = Array.isArray(f.type) ? f.type.join(' | ') : (f.type ?? (f.properties ? 'object' : f.title ?? 'any'));
  const base = t === 'array' && f.items ? `${typeOf(f.items)}[]` : t;
  return [base, f.format, f.nullable ? 'or null' : ''].filter(Boolean).join(' · ');
}
