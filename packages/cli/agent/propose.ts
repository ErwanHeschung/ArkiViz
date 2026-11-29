import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseDocument } from 'yaml';
import { applyPatch, type Patch, type PatchOp } from '@arkiviz/core';
import { load } from '../load.ts';
import type { GateResult } from './gate.ts';
import type { Answer, LLM, Prompt, Usage } from './llm.ts';

const SYSTEM = `You keep an architecture map current. The map is a YAML model of one code repository (format below).
You get the model as it stands and the parts of a code change that look structural.
Return the patch that makes the model true after the change, as JSON: {"summary": string, "ops": [...]}.
- add_element / update_element / remove_element: id is the ref relations use: a container ("api"), a component ("api.checkout"), or an external ("stripe", with external: true when adding). fields: name, desc, kind, tech, owner, tags.
- add_relation / remove_relation: from and to are refs in this repo, or "repo:ref" for another repo's element. label says what travels, in a few words ("charge card", "payment.settled"). kind: async for events and queues.
To change a relation, remove it and add the new one.
- payload (on add_relation, or set_payload for an existing relation): what a route or event carries, per side: request, response (calls), message (events).
  Each side is a ref into a contract file, "path#/json/pointer" with paths from the model folder ("../" reaches the code: "../openapi.yaml#/components/schemas/Refund"),
  or inline fields as a YAML flow map: { id: string, amount: integer, "note?": string, status: "ok|failed", items: [ { sku: string } ] }. An empty string removes a side.
  Prefer a ref when the diff shows a contract file (OpenAPI, AsyncAPI, JSON Schema); write fields inline only from what the diff shows.
  One relation per route: label it with the method and path ("POST /refund") or the event name.

Rules:
- Only what the diff shows. No guesses about code you can't see, no renames for style, no edits to descriptions that are still true.
- Only what the model doesn't already say. An empty ops list is a good answer when nothing on the map changes.
- Keep the model's level of detail: a new library call inside an existing service is a relation, not a new component, unless the model already lists components at that depth.
- New elements get a desc of one short line in plain words (what it does, for someone new to the team), and kind and tech when the diff shows them.
- summary: one or two sentences for the pull request, what changes on the map and why. Plain words, no jargon the diff doesn't use.`;

export const FORMAT = `Model format (model.yaml):
system: <name>            # this repo's system
name, desc, owner, tags   # optional on the system and on every element
containers:
  <id>:
    kind: person | ui | mobile | gateway | service | function | worker | database | cache | queue | storage
    tech: <language, framework or product>
    desc: <one line>
    components:            # optional, inside a container
      <id>: { desc: <one line> }
externals:                 # systems outside the company
  <id>: { desc: <one line> }
relations:
  - { from: <ref>, to: <ref>, label: <what travels>, kind: async }   # kind is optional, async for events
Refs: "api" (container), "api.checkout" (component), "stripe" (external), "web:frontend.cart" (another repo).`;

export interface Proposal {
  patch: Patch;
  /** The model.yaml text with the patch applied. */
  yaml: string;
  /** Flow steps the patch leaves without a relation: kept, and shown to people instead of blocking. */
  alerts: string[];
  calls: number;
  usage: Usage;
}

/** A setting or variable whose value is a secret, by the words of its name: API_KEY, secretKeyBase, db.password; not inputTokens. */
const SECRET_WORD = new Set(['password', 'passwd', 'passphrase', 'pass', 'pwd', 'secret', 'token', 'apikey', 'credential', 'credentials', 'salt']);
/** Words that make a name about a secret, not the secret: TOKEN_EXPIRES_IN, tokenCount, passwordMinLength. */
const ABOUT_A_SECRET = new Set(['count', 'lifetime', 'expires', 'expiry', 'ttl', 'length', 'min', 'max', 'limit', 'size', 'minutes', 'seconds', 'hours', 'days', 'type', 'field', 'policy', 'reset', 'header']);
const KEY_OF = new Set(['api', 'private', 'access', 'signing', 'secret', 'encryption', 'master', 'client']);
const secretName = (name: string) => {
  const words = name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase().split(/[^a-z0-9]+/);
  if (words.some((w) => ABOUT_A_SECRET.has(w))) return false;
  return words.some((w, i) => SECRET_WORD.has(w) || (w === 'key' && KEY_OF.has(words[i - 1] ?? '')));
};
/** A value that only points at a secret elsewhere: `${DB_PASSWORD}`, `{{ .Values.x }}`, a secretKeyRef. */
const REFERENCE = /^["']?(\$|\{\{|%\{|<%|secretKeyRef|valueFrom|env\(|os\.environ|process\.env|ENV\[|System\.getenv|null|~|""|''|$)/;

/**
 * What leaves the machine has its secrets replaced by ***: the values of settings named like secrets
 * (`DB_PASSWORD: x`, `- name: API_TOKEN` then `value: x`, `SECRET_KEY=x`), passwords in URLs, private keys,
 * and tokens with a known shape (AWS, OpenAI, GitHub, Slack, Google).
 */
export function redact(text: string): string {
  let named = false; // the line before was `name: SOME_SECRET`: its `value:` comes next
  return text
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g, '-----PRIVATE KEY (hidden)-----')
    .replace(/\b([a-z][a-z0-9+.-]*:\/\/)[^\s:@/'"]+:[^\s@/'"]+@/gi, '$1***@')
    .replace(/\b(AKIA[0-9A-Z]{16}|sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{30,}|xox[abpr]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{35})\b/g, '***')
    .split('\n')
    .map((line) => {
      const m = /^([+\- ]?\s*(?:-\s+)?["']?([A-Za-z_][\w.-]*)["']?\s*(?::|=|=>)\s*)(\S.*)$/.exec(line);
      const wasNamed = named;
      named = !!m && m[2] === 'name' && secretName(m[3]!.replace(/["']/g, ''));
      if (!m || REFERENCE.test(m[3]!) || /^["']?\d+["']?[,;]?$/.test(m[3]!)) return line;
      return (secretName(m[2]!) || (wasNamed && m[2] === 'value')) ? `${m[1]}***` : line;
    })
    .join('\n');
}

/** `tail` replaces the change part of the prompt: the first map (draft) describes the code as it is, not a diff. */
export function prompt(modelYaml: string, gate: Pick<GateResult, 'reasons' | 'diff'>, tail?: string): Prompt {
  return {
    system: [SYSTEM, FORMAT],
    cached: `The model now:\n\n${modelYaml}`,
    tail: redact(tail ?? `Why this change looks structural:\n${gate.reasons.map((r) => `- ${r}`).join('\n')}\n\nThe diff:\n\n${gate.diff}`),
  };
}

/** Rough size of a call before making it: ~4 characters a token. Dollars at Claude Opus 5.5's list price. */
export function estimate(modelYaml: string, gate: Pick<GateResult, 'reasons' | 'diff'>): { tokens: number; dollars: number } {
  const p = prompt(modelYaml, gate);
  const tokens = Math.ceil((p.system.join('').length + p.cached.length + p.tail.length) / 4);
  return { tokens, dollars: (tokens * 4 + 1500 * 20) / 1e6 };
}

export const sum = (a: Usage, b: Usage): Usage => ({
  input: a.input + b.input,
  output: a.output + b.output,
  cacheWrite: a.cacheWrite + b.cacheWrite,
  cacheRead: a.cacheRead + b.cacheRead,
  dollars: a.dollars === undefined || b.dollars === undefined ? undefined : a.dollars + b.dollars,
});
export const NONE: Usage = { input: 0, output: 0, cacheWrite: 0, cacheRead: 0, dollars: 0 };

function usable(a: Answer): Patch {
  if (a.stop === 'refused') throw new Error('the model declined this diff');
  if (a.stop === 'cut') throw new Error('the patch was cut off (output limit)');
  return a.patch!;
}

/**
 * One call; the result is applied and checked like `arkiviz check` would.
 * A patch that doesn't apply or adds errors gets one retry with the errors; flow breaks are kept as alerts.
 */
export async function propose(
  llm: LLM,
  modelDir: string,
  gate: Pick<GateResult, 'reasons' | 'diff'>,
  /** `review`: what the checked map still misses (clues from the code with no line); it gets the one retry too. */
  o: { yaml?: string; tail?: string; review?: (yaml: string) => string[] } = {},
): Promise<Proposal> {
  const modelYaml = o.yaml ?? (await readFile(join(modelDir, 'model.yaml'), 'utf8'));
  const p = prompt(modelYaml, gate, o.tail);
  let usage = NONE;
  let retry: { answer: Answer; errors: string } | undefined;
  let first: Proposal | undefined; // a map that fits but misses clues: kept if the retry's answer doesn't fit
  for (let calls = 1; ; calls++) {
    const answer = await llm.ask(p, retry);
    usage = sum(usage, answer.usage);
    const patch = answer.stop === 'done' ? answer.patch : usable(answer);
    const result = patch ? await check(modelDir, modelYaml, patch.ops) : { errors: ['the answer was not a patch in the requested JSON shape'] };
    const missing = 'yaml' in result && calls === 1 ? (o.review?.(result.yaml) ?? []) : [];
    if ('yaml' in result && !missing.length) return { patch: patch!, yaml: result.yaml, alerts: result.alerts, calls, usage };
    if ('yaml' in result) first = { patch: patch!, yaml: result.yaml, alerts: result.alerts, calls, usage };
    if ('errors' in result && first) return { ...first, calls, usage };
    if ('errors' in result && calls === 2) throw new Error(`the proposed patch doesn't fit the model:\n${result.errors.join('\n')}`);
    retry = {
      answer,
      errors:
        'errors' in result
          ? `That patch doesn't fit the model:\n${result.errors.map((e) => `- ${e}`).join('\n')}`
          : `These clues from the code have no line on the map. Add each line, or leave a clue out only if the code shows it is wrong:\n${missing.map((e) => `- ${e}`).join('\n')}`,
    };
  }
}

/** The nightly sweep's call: the provider's slower, cheaper path when it has one (Claude's Batch API), else a normal call. No retry. */
export async function proposeLater(llm: LLM, modelDir: string, gate: Pick<GateResult, 'reasons' | 'diff'>, opts: { waitMs?: number; pollMs?: number } = {}): Promise<Proposal> {
  if (!llm.askLater) return propose(llm, modelDir, gate);
  const modelYaml = await readFile(join(modelDir, 'model.yaml'), 'utf8');
  const answer = await llm.askLater(prompt(modelYaml, gate), opts);
  const patch = usable(answer);
  if (!patch) throw new Error('the answer was not a patch');
  const result = await check(modelDir, modelYaml, patch.ops);
  if ('errors' in result) throw new Error(`the proposed patch doesn't fit the model:\n${result.errors.join('\n')}`);
  return { patch, yaml: result.yaml, alerts: result.alerts, calls: 1, usage: answer.usage };
}

/** Apply the ops to a copy of the model dir and load it: errors the patch adds, and flow steps it breaks. */
export async function check(modelDir: string, modelYaml: string, ops: PatchOp[]): Promise<{ yaml: string; alerts: string[] } | { errors: string[] }> {
  const doc = parseDocument(modelYaml);
  try {
    applyPatch(doc, ops);
  } catch (e) {
    return { errors: [(e as Error).message] };
  }
  const yaml = doc.toString();
  const tmp = await mkdtemp(join(tmpdir(), 'arkiviz-check-'));
  try {
    await cp(modelDir, tmp, { recursive: true, filter: (src) => !src.endsWith('/.git') });
    await writeFile(join(tmp, 'model.yaml'), yaml);
    const said = (i: { scope: string; message: string }) => `${i.scope.replace(tmp, '.')}: ${i.message}`;
    const before = new Set((await load([modelDir])).issues.map((i) => said({ ...i, scope: i.scope.replace(modelDir, tmp) })));
    const added = (await load([tmp])).issues.filter((i) => i.severity === 'error' && !before.has(said(i)));
    const isFlow = (i: { scope: string }) => i.scope.startsWith('flow ');
    const errors = added.filter((i) => !isFlow(i)).map(said);
    return errors.length ? { errors } : { yaml, alerts: added.filter(isFlow).map(said) };
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}
