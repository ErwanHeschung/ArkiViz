import { z } from 'zod';

// A local name is one word. Refs join names with dots (api.checkout) and may start
// with another scope: payments:api.checkout, or payments: for the system itself.
const Name = z.string().regex(/^[a-z0-9][a-z0-9_-]*$/, 'use lowercase letters, digits, - or _');

const Meta = {
  name: z.string().optional(),
  desc: z.string().optional(),
  tech: z.string().optional(),
  owner: z.string().optional(),
  tags: z.array(z.string()).optional(),
  kind: z.string().optional(), // service | database | queue | ui | job | ...
};

export const Leaf = z.strictObject(Meta);

export const Container = z.strictObject({
  ...Meta,
  components: z.record(Name, Leaf).optional(),
});

export const Relation = z.strictObject({
  from: z.string(),
  to: z.string(),
  label: z.string().optional(),
  kind: z.enum(['sync', 'async']).optional(),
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
