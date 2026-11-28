/** The subset of JSON Schema the viewer draws as a field tree. */
export interface Schema {
  title?: string;
  description?: string;
  type?: string | string[];
  format?: string;
  enum?: unknown[];
  properties?: Record<string, Schema>;
  required?: string[];
  items?: Schema;
  oneOf?: Schema[];
  anyOf?: Schema[];
  allOf?: Schema[];
  nullable?: boolean;
  /** Where it came from: `contracts/pay.yaml#/components/schemas/Pay`, or absent when written inline. */
  source?: string;
  /** Set where a $ref points back into itself; the tree stops there. */
  circular?: string;
}

/** Reads a contract file (YAML or JSON) by its path, relative to the repo. */
export type LoadDoc = (file: string) => unknown;

const KEEP = ['title', 'description', 'type', 'format', 'enum', 'required', 'nullable'] as const;

/** One side of a payload: a ref into a contract file, or inline fields. */
export function resolveSide(side: string | Record<string, unknown>, load: LoadDoc): Schema {
  if (typeof side !== 'string') return inline(side);
  const [file, pointer = ''] = side.split('#');
  if (!file) throw new Error(`payload ref "${side}" needs a file: contracts/api.yaml#/components/schemas/Name`);
  return { ...deref(load, file, pointer, new Set()), source: side };
}

function deref(load: LoadDoc, file: string, pointer: string, seen: Set<string>): Schema {
  const key = `${file}#${pointer}`;
  const name = pointer.split('/').pop() || file;
  if (seen.has(key)) return { circular: name };
  const node = at(load(file), pointer, key);
  return walk(node, load, file, new Set(seen).add(key), name);
}

function walk(node: unknown, load: LoadDoc, file: string, seen: Set<string>, name?: string): Schema {
  if (!node || typeof node !== 'object') return {};
  const n = node as Record<string, unknown>;
  if (typeof n.$ref === 'string') {
    const [other, pointer = ''] = n.$ref.split('#');
    const target = other ? join(dirOf(file), other) : file;
    return deref(load, target, pointer, seen);
  }
  const out: Schema = {};
  for (const k of KEEP) if (n[k] !== undefined) (out as Record<string, unknown>)[k] = n[k];
  if (name && !out.title) out.title = name;
  if (n.properties && typeof n.properties === 'object') {
    out.properties = Object.fromEntries(Object.entries(n.properties).map(([k, v]) => [k, walk(v, load, file, seen)]));
  }
  if (n.items) out.items = walk(n.items, load, file, seen);
  for (const k of ['oneOf', 'anyOf', 'allOf'] as const) {
    if (Array.isArray(n[k])) out[k] = (n[k] as unknown[]).map((v) => walk(v, load, file, seen));
  }
  return out;
}

/** JSON Pointer (RFC 6901) into a parsed document. */
function at(doc: unknown, pointer: string, key: string): unknown {
  let cur = doc;
  for (const raw of pointer.split('/').slice(1)) {
    const part = decodeURIComponent(raw).replaceAll('~1', '/').replaceAll('~0', '~');
    if (!cur || typeof cur !== 'object' || !(part in cur)) throw new Error(`payload ref ${key} does not resolve (no "${part}")`);
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

const dirOf = (file: string) => (file.includes('/') ? file.slice(0, file.lastIndexOf('/')) : '');
function join(dir: string, rel: string): string {
  const parts = dir ? dir.split('/') : [];
  for (const p of rel.split('/')) {
    if (p === '..') parts.pop();
    else if (p !== '.') parts.push(p);
  }
  return parts.join('/');
}

/** Inline fields: `{ id: string, note?: string, status: "paid|failed", items: [{ sku: string }] }`. */
export function inline(fields: Record<string, unknown>): Schema {
  const properties: Record<string, Schema> = {};
  const required: string[] = [];
  for (const [raw, v] of Object.entries(fields)) {
    const optional = raw.endsWith('?');
    const key = optional ? raw.slice(0, -1) : raw;
    properties[key] = field(v);
    if (!optional) required.push(key);
  }
  return { type: 'object', properties, ...(required.length ? { required } : {}) };
}

function field(v: unknown): Schema {
  if (Array.isArray(v)) return { type: 'array', items: field(v[0]) };
  if (v && typeof v === 'object') return inline(v as Record<string, unknown>);
  const t = String(v);
  return t.includes('|') ? { type: 'string', enum: t.split('|') } : { type: t };
}
