import { z } from 'zod';

// A local name is one word. Refs join names with dots (api.checkout) and may start
// with another scope: payments:api.checkout, or payments: for the system itself.
const Name = z.string().regex(/^[a-z0-9][a-z0-9_-]*$/, 'use lowercase letters, digits, - or _');

/** The base set of things an architecture is made of. Each one has its own shape and colour in the viewer. */
export const KINDS = ['person', 'ui', 'mobile', 'gateway', 'service', 'function', 'worker', 'database', 'cache', 'queue', 'storage'] as const;
export type Kind = (typeof KINDS)[number];

const Meta = {
  name: z.string().optional(),
  desc: z.string().optional(),
  tech: z.string().optional(),
  owner: z.string().optional(),
  tags: z.array(z.string()).optional(),
  kind: z.enum(KINDS, { error: `kind must be one of: ${KINDS.join(', ')}` }).optional(),
};

export const Leaf = z.strictObject(Meta);

export const Container = z.strictObject({
  ...Meta,
  components: z.record(Name, Leaf).optional(),
});

/**
 * What travels on a relation. Each side is either a ref into a contract file
 * (`contracts/api.yaml#/components/schemas/Pay`, OpenAPI / AsyncAPI / JSON Schema)
 * or inline fields: `{ id: string, amount: integer, note?: string, items: [{ sku: string }] }`.
 */
export const PayloadSide = z.union([z.string(), z.record(z.string(), z.unknown())]);
export const Payload = z.strictObject({
  request: PayloadSide.optional(),
  response: PayloadSide.optional(),
  message: PayloadSide.optional(),
});

export const Relation = z.strictObject({
  from: z.string(),
  to: z.string(),
  label: z.string().optional(),
  kind: z.enum(['sync', 'async']).optional(),
  payload: Payload.optional(),
});

/** What one repo says about itself. */
export const Slice = z.strictObject({
  system: Name,
  ...Meta,
  containers: z.record(Name, Container).optional(),
  externals: z.record(Name, Leaf).optional(),
  relations: z.array(Relation).optional(),
});

export type Leaf = z.infer<typeof Leaf>;
export type Container = z.infer<typeof Container>;
export type Relation = z.infer<typeof Relation>;
export type Slice = z.infer<typeof Slice>;
export type Payload = z.infer<typeof Payload>;

/** The workspace: what no single repo owns. Repos by path for now (git remotes come with M3). */
export const Workspace = z.strictObject({
  name: z.string().optional(),
  desc: z.string().optional(),
  repos: z.record(Name, z.strictObject({ path: z.string() })).optional(),
  actors: z.record(Name, Leaf).optional(),
  externals: z.record(Name, Leaf).optional(),
  relations: z.array(Relation).optional(),
});
export type Workspace = z.infer<typeof Workspace>;

/** A path through the system, step by step. `branch` holds alternatives (success / declined / timeout). */
export const Step = z.strictObject({
  from: z.string(),
  to: z.string(),
  label: z.string().optional(),
  note: z.string().optional(),
});
export type Step = z.infer<typeof Step>;
export type FlowItem = Step | { branch: Record<string, FlowItem[]> };
export const FlowItem: z.ZodType<FlowItem> = z.lazy(() => z.union([Step, z.strictObject({ branch: z.record(Name, z.array(FlowItem)) })]));

export const Flow = z.strictObject({
  name: z.string(),
  desc: z.string().optional(),
  actor: z.string().optional(),
  steps: z.array(FlowItem).min(1),
});
export type Flow = z.infer<typeof Flow>;
