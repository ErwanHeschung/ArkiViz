import type { Schema } from '@arkiviz/core';

/** A field's type in a few words: enums as `a | b`, arrays as `T[]`, the format after a dot. */
export function typeOf(f: Schema): string {
  if (f.circular) return `${f.circular} (repeats)`;
  if (f.enum) return f.enum.map(String).join(' | ');
  const t = Array.isArray(f.type) ? f.type.join(' | ') : (f.type ?? (f.properties ? 'object' : f.title ?? 'any'));
  const base = t === 'array' && f.items ? `${typeOf(f.items)}[]` : t;
  return [base, f.format, f.nullable ? 'or null' : ''].filter(Boolean).join(' · ');
}

export type Row = { depth: number; name: string; optional: boolean; type: string };

/**
 * A payload side as short rows for a preview: fields and the fields of nested objects (and of arrays of objects),
 * at most `maxDepth` levels and `max` rows; `more` counts the fields left out.
 */
export function rows(schema: Schema, max = 12, maxDepth = 2): { rows: Row[]; more: number } {
  const out: Row[] = [];
  let more = 0;
  const walk = (s: Schema, depth: number) => {
    const target = s.type === 'array' && s.items ? s.items : s;
    for (const [name, f] of Object.entries(target.properties ?? {})) {
      if (out.length >= max) {
        more += 1 + (f.circular ? 0 : count(f));
        continue;
      }
      out.push({ depth, name, optional: !target.required?.includes(name), type: typeOf(f) });
      if (depth + 1 < maxDepth && !f.circular) walk(f, depth + 1);
      else more += count(f);
    }
  };
  walk(schema, 0);
  return { rows: out, more };
}

/** Fields below a field, all levels. */
function count(s: Schema): number {
  const target = s.type === 'array' && s.items ? s.items : s;
  return Object.values(target.properties ?? {}).reduce((n, f) => n + 1 + (f.circular ? 0 : count(f)), 0);
}
