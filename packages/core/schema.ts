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
/** How the agent treats this repo's pull requests (see `arkiviz propose`). */
export const AgentRules = z.strictObject({
  /** Globs whose changes always count as structural. */
  structural: z.array(z.string()).optional(),
  /** Globs the filter never looks at. */
  ignore: z.array(z.string()).optional(),
  /** Claude calls allowed per calendar month for this repo's pull requests. */
  monthlyCalls: z.number().int().nonnegative().optional(),
});

export const Slice = z.strictObject({
  system: Name,
  ...Meta,
  agent: AgentRules.optional(),
  containers: z.record(Name, Container).optional(),
  externals: z.record(Name, Leaf).optional(),
  relations: z.array(Relation).optional(),
});

export type Leaf = z.infer<typeof Leaf>;
export type Container = z.infer<typeof Container>;
export type Relation = z.infer<typeof Relation>;
export type Slice = z.infer<typeof Slice>;
export type Payload = z.infer<typeof Payload>;

const NoDash = (what: string) => z.string().min(1).refine((v) => !v.startsWith('-'), `${what} can't start with -`);

/**
 * Where a repo's model comes from: a local `path`, a `git` remote (its `arkiviz` branch unless `branch` says otherwise),
 * or neither, when the workspace describes it itself in `repos/<name>.yaml` (a repo we can't write to).
 */
export const Repo = z
  .strictObject({ path: z.string().optional(), git: NoDash('git').optional(), branch: NoDash('branch').optional() })
  .refine((r) => !(r.path && r.git), 'give a path or a git remote, not both')
  .refine((r) => !r.branch || r.git, 'branch only applies to a git remote');
export type Repo = z.infer<typeof Repo>;

/** The workspace: the repos, and what no single repo owns. */
export const Workspace = z.strictObject({
  name: z.string().optional(),
  desc: z.string().optional(),
  repos: z.record(Name, Repo).optional(),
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
  /** The journey goes on past the last step, but the code didn't show how: why it stops there. */
  stops: z.string().optional(),
});
export type Flow = z.infer<typeof Flow>;
