import { isMap, isSeq, parse, type Document, type YAMLMap } from 'yaml';
import { z } from 'zod';

const Fields = z.object({
  name: z.string().optional(),
  desc: z.string().optional(),
  kind: z.string().optional(),
  tech: z.string().optional(),
  owner: z.string().optional(),
  tags: z.array(z.string()).optional(),
});

/**
 * What a route carries, per side. Each side is a ref into a contract (`../openapi.yaml#/components/schemas/Pay`,
 * paths from the model folder) or inline fields as a YAML flow map (`{ id: string, "note?": string, status: "ok|failed" }`).
 * An empty string removes that side.
 */
const PayloadSides = z.object({
  request: z.string().optional(),
  response: z.string().optional(),
  message: z.string().optional(),
});

/** One change to a repo's model.yaml. Ids are the refs relations use: `api`, `api.checkout`, `stripe`. */
export const PatchOp = z.discriminatedUnion('op', [
  z.object({ op: z.literal('add_element'), id: z.string(), external: z.boolean().optional(), fields: Fields }),
  z.object({ op: z.literal('update_element'), id: z.string(), fields: Fields }),
  z.object({ op: z.literal('remove_element'), id: z.string() }),
  z.object({
    op: z.literal('add_relation'),
    from: z.string(),
    to: z.string(),
    label: z.string(),
    kind: z.enum(['sync', 'async']).optional(),
    payload: PayloadSides.optional(),
  }),
  z.object({ op: z.literal('remove_relation'), from: z.string(), to: z.string(), label: z.string().optional() }),
  z.object({ op: z.literal('set_payload'), from: z.string(), to: z.string(), label: z.string().optional(), payload: PayloadSides }),
]);
export type PatchOp = z.infer<typeof PatchOp>;
export const Patch = z.object({ summary: z.string(), ops: z.array(PatchOp) });
export type Patch = z.infer<typeof Patch>;

/** Where an element lives in model.yaml. */
function pathOf(doc: Document, id: string, external?: boolean): string[] {
  const [c, comp, ...rest] = id.split('.');
  if (!c || rest.length) throw new Error(`bad element id ${id}`);
  if (comp) return ['containers', c, 'components', comp];
  if (external || doc.hasIn(['externals', c])) return ['externals', c];
  return ['containers', c];
}

const clean = (o: object) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

/** A side as model.yaml holds it: the ref string, or the inline fields parsed. */
function side(text: string): unknown {
  const t = text.trim();
  if (!t.startsWith('{')) return t;
  const fields = parse(t);
  if (!fields || typeof fields !== 'object' || Array.isArray(fields)) throw new Error(`payload fields must be a map: ${t}`);
  return fields;
}

function setPayload(doc: Document, rel: YAMLMap, sides: z.infer<typeof PayloadSides>) {
  for (const [name, text] of Object.entries(clean(sides)) as [string, string][]) {
    if (text.trim() === '') rel.deleteIn(['payload', name]);
    else rel.setIn(['payload', name], doc.createNode(side(text)));
  }
  const payload = rel.get('payload');
  if (isMap(payload) && payload.items.length === 0) rel.delete('payload');
}

/** Apply ops to a parsed model.yaml in place, keeping its comments and layout. Throws on an op that can't apply. */
export function applyPatch(doc: Document, ops: PatchOp[]): void {
  for (const op of ops) {
    if (op.op === 'add_relation' || op.op === 'remove_relation' || op.op === 'set_payload') {
      const rels = doc.get('relations');
      if (op.op === 'add_relation') {
        if (!isSeq(rels)) doc.set('relations', doc.createNode([]));
        const rel = doc.createNode(clean({ from: op.from, to: op.to, label: op.label, kind: op.kind })) as YAMLMap;
        if (op.payload) setPayload(doc, rel, op.payload);
        (doc.get('relations') as { add(v: unknown): void }).add(rel);
        continue;
      }
      const items = isSeq(rels) ? rels.items : [];
      const i = items.findIndex((r) => isMap(r) && r.get('from') === op.from && r.get('to') === op.to && (op.label === undefined || r.get('label') === op.label));
      if (i < 0) throw new Error(`no relation ${op.from} -> ${op.to}${op.label ? ` (${op.label})` : ''}`);
      if (op.op === 'remove_relation') items.splice(i, 1);
      else setPayload(doc, items[i] as YAMLMap, op.payload);
      continue;
    }
    const path = pathOf(doc, op.id, op.op === 'add_element' ? op.external : undefined);
    const has = doc.hasIn(path);
    if (op.op === 'add_element') {
      if (has) throw new Error(`${op.id} already exists`);
      doc.setIn(path, doc.createNode(clean(op.fields)));
    } else if (!has) {
      throw new Error(`no element ${op.id}`);
    } else if (op.op === 'remove_element') {
      doc.deleteIn(path);
    } else {
      for (const [k, v] of Object.entries(clean(op.fields))) doc.setIn([...path, k], doc.createNode(v));
    }
  }
}
