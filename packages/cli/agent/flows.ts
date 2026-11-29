import { execFileSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse, stringify } from 'yaml';
import { z } from 'zod';
import { Flow, type FlowItem, type Slice } from '@arkiviz/core';
import { load } from '../load.ts';
import { EMPTY_TREE, gateGit, servesRoute, skipped } from './gate.ts';
import { FORMAT, NONE, redact, sum } from './propose.ts';
import { fromEnv, type Answer, type LLM, type Prompt, type Usage } from './llm.ts';
import { repo } from './run.ts';
import { ownerOf } from './draft.ts';

const SYSTEM = `You write the flows of an architecture map: the paths a request or an event takes through the system, step by step.
The map is a YAML model (format below). Every step goes along one of its relations (in either direction): from and to are
the refs that relation uses ("api.checkout", "stripe"). Only what the code shows; a step you can't point at in the code is left out.`;

/** Pass 1: which journeys deserve a flow. */
const Candidates = z.object({
  flows: z.array(z.object({ id: z.string(), name: z.string(), desc: z.string(), entries: z.array(z.string()) })),
});
/** Pass 2: one flow, flat; a step on one outcome only names it in `branch`. Flat because a recursive schema is not every provider's. */
const Drafted = z.object({
  name: z.string(),
  desc: z.string(),
  steps: z.array(z.object({ from: z.string(), to: z.string(), label: z.string(), evidence: z.string(), branch: z.string().optional() })),
});
type Drafted = z.infer<typeof Drafted>;

const MAX_FLOWS = 8;
const CODE_BUDGET = 40_000;
const ENTRY = /^(.+?): (serves a new route|consumes|runs on schedule) (.+)$/;
const NEAR = /^(.+?): (calls|publishes|starts using) (.+)$/;

const git = (root: string, args: string[]) => {
  try {
    return execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    return ''; // no match, or no such file
  }
};
/** The first line of `file` at HEAD that holds `literal`, quoted when it can be ('/' is in every comment): where the code shows a fact. */
const lineOf = (root: string, file: string, literal: string) => {
  const first = (es: string[]) => /^HEAD:[^:]+:(\d+):/.exec(git(root, ['grep', '-n', '-F', ...es.flatMap((e) => ['-e', e]), 'HEAD', '--', file]))?.[1];
  return first(['"', "'", '`'].map((q) => `${q}${literal}${q}`)) ?? first([literal]);
};

export interface Sheet {
  id: string;
  entry: string;
  at: string;
  near: string[];
}

/**
 * One sheet per entry point (a route served, an event consumed, a job on a timer), from the free filter's facts:
 * where it is, and what the code next to it (its file, its folder) calls, publishes and uses, each at its line.
 */
export function sheets(root: string, reasons: string[], max = 120): Sheet[] {
  const facts = reasons.flatMap((r) => {
    const m = ENTRY.exec(r) ?? NEAR.exec(r);
    return m ? [{ file: m[1]!, does: m[2]!.replace('serves a new route', 'serves'), what: m[3]!, entry: ENTRY.test(r) }] : [];
  });
  const folder = (f: string) => f.slice(0, f.lastIndexOf('/') + 1);
  const at = (f: { file: string; what: string }) => `${f.file}:${lineOf(root, f.file, f.what) ?? '?'}`;
  // ponytail: one git grep per fact on the sheets kept; fine for a few hundred, a single grep per file if repos have thousands.
  return facts
    .filter((f) => f.entry)
    .slice(0, max)
    .map((f, i) => ({
      id: `e${i + 1}`,
      entry: `${f.does} ${f.what}`,
      at: at(f),
      near: facts
        .filter((o) => !o.entry && (o.file === f.file || folder(o.file) === folder(f.file)))
        .slice(0, 12)
        .map((o) => `${o.does} ${o.what} (${at(o)})`),
    }));
}

const said = (s: Sheet) => `- ${s.id}: ${s.entry} at ${s.at}${s.near.length ? `\n  near it: ${s.near.join('; ')}` : ''}`;

/** The flat answer as a flow: steps in order, a run of steps on outcomes as one branch block, the evidence in each step's note. */
export function toFlow(d: Drafted): Flow {
  const steps: FlowItem[] = [];
  let block: Record<string, FlowItem[]> | undefined;
  for (const s of d.steps) {
    const step = { from: s.from, to: s.to, label: s.label, note: s.evidence };
    const name = s.branch?.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
    if (!name) {
      block = undefined;
      steps.push(step);
      continue;
    }
    if (!block) steps.push({ branch: (block = {}) });
    (block[name] ??= []).push(step);
  }
  // One outcome is no branch: its steps stay in line.
  return { name: d.name, desc: d.desc, steps: steps.flatMap((it) => ('branch' in it && Object.keys(it.branch).length === 1 ? Object.values(it.branch)[0]! : [it])) };
}

const STOP = new Set(['with', 'from', 'into', 'list', 'data', 'item', 'items', 'request', 'response', 'service', 'returns', 'return', 'their', 'that', 'this']);
/** The words of a name or a line, camelCase and snake_case split, the short and common ones left out. */
const words = (s: string) => s.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 4 && !STOP.has(w));

/** The first file:line in what the model wrote: "a.go:38-41 (Register…)" and "x.py:311, x.py:316" both cite their first line. */
// Path characters include SvelteKit's and Next's route folders: (console), [projectId], [...slug].
export const cite = (evidence: string) => /([\w@.-][\w@.()[\]+-]*(?:\/[\w@.()[\]+-]+)*\.\w+):(\d+)/.exec(evidence)?.slice(1, 3).join(':');

/** A step's ref without its repo and part: "shop:api.checkout" → "api". */
const top = (ref: string) => ref.replace(/^[^:]*:/, '').split('.')[0]!;

/**
 * Steps whose evidence doesn't show them. Each step cites its own line (or the line of the hop it goes on from), a line of the code at HEAD that shares a word with
 * the step (label, from, to; the line and the two after it, a call written over lines). A line declaring a route shows the
 * call into the code that serves it, never what that code does next. A proxy for "this line does it", not a proof.
 * `ids`: the map's containers, to tell which one a file belongs to.
 */
export function badEvidence(root: string, d: Drafted, ids: string[] = []): string[] {
  const texts = new Map<string, string[]>();
  const shown = new Map<string, number>();
  return d.steps.flatMap((s, i) => {
    const at = cite(s.evidence);
    const m = at && /^(.+):(\d+)$/.exec(at);
    const where = `step ${i + 1} (${s.from} → ${s.to})`;
    if (m && !texts.has(m[1]!)) texts.set(m[1]!, git(root, ['show', `HEAD:${m[1]}`]).split('\n'));
    const lines = m ? texts.get(m[1]!)! : [];
    const n = Number(m?.[2]);
    if (!m || n < 1 || n > lines.length || lines.length < 2)
      return [`${where}: evidence "${s.evidence}" is not a file:line of the code (path from the repo root, a line that exists)`];
    const line = lines[n - 1]!;
    const route = servesRoute(/[(,]\s*$/.test(line) ? `${line.trim()}${lines[n]?.trim() ?? ''}` : line);
    // A route line shows the call arriving where it is served, and the hop into a gateway that passes it on there
    // (its routing is config, not code): not what the code does next.
    const owner = ownerOf(m[1]!, ids);
    const next = d.steps[i + 1];
    const arrives = !!owner && (top(s.to) === owner || (next?.from === s.to && top(next.to) === owner));
    if (route && owner && !arrives)
      return [`${where}: ${at} is where ${owner} serves a route, the call into ${owner}; cite the line that makes this step`];
    // One line may show a hop and the next one through it (api → db module → postgres, or the way back); a route line,
    // only along the way into what serves it.
    const before = shown.get(at!);
    const prev = d.steps[i - 1];
    const chained = !!prev && (prev.to === s.from || (prev.from === s.to && prev.to === s.from));
    if (before !== undefined && (d.steps[before]!.from !== s.from || d.steps[before]!.to !== s.to) && (!chained || (route && !arrives)))
      return [`${where}: ${at} already shows step ${before + 1}; cite the line that makes this step`];
    const near = words(lines.slice(n - 1, n + 2).join(' ')).join(' ');
    const said = [...words(s.label), ...words(s.from.split('.').pop()!), ...words(s.to.split('.').pop()!)];
    if (!said.some((w) => near.includes(w.replace(/s$/, ''))))
      return [`${where}: ${at} doesn't show "${s.label}": cite the line that makes the call, sends the event or runs the query`];
    if (before === undefined) shown.set(at!, i); // a step that holds keeps its line
    return [];
  });
}

/**
 * One flow is one journey, and it goes past its entry: the same first call coming back (outside the outcomes) is several
 * journeys sewn together, and a flow of that call alone is a list of routes.
 */
export function oneJourney(d: Drafted): string[] {
  const [first] = d.steps;
  if (!first) return [];
  const again = d.steps.filter((s) => !s.branch && s.from === first.from && s.to === first.to).length;
  if (again > 2) return [`the flow starts over from ${first.from} → ${first.to} ${again} times: one flow is one journey; keep its first and leave the others to their own flows`];
  if (!d.steps.every((s) => s.from === first.from && s.to === first.to)) return [];
  return [
    d.steps.length === 1
      ? `one step (${first.from} → ${first.to}) is a line of the map, not a journey: start where the request comes in and follow it as far as the code shows`
      : `the flow never goes past ${first.from} → ${first.to}: follow the request into the code that serves it`,
  ];
}

/** The flow's errors once it sits next to the model: unknown elements, steps with no relation behind them. */
async function flowErrors(modelDir: string, id: string, flow: Flow): Promise<string[]> {
  const tmp = await mkdtemp(join(tmpdir(), 'arkiviz-flow-'));
  try {
    await cp(modelDir, tmp, { recursive: true, filter: (src) => !src.endsWith('/.git') });
    await mkdir(join(tmp, 'flows'), { recursive: true });
    await writeFile(join(tmp, 'flows', `${id}.yaml`), stringify(flow));
    return (await load([tmp])).issues.filter((i) => i.severity === 'error' && i.scope.includes(`flow ${id}`)).map((i) => i.message);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

/** The files a flow's entry points sit in: their own, then the files next to them that the sheets name. */
const sheetFiles = (picked: Sheet[]) =>
  picked.flatMap((s) => [s.at, ...s.near.map((n) => /\(([^()]+)\)$/.exec(n)?.[1] ?? '')].map((a) => a.replace(/:[^:]*$/, '')).filter(Boolean));

/**
 * Where the journey goes next: the containers the entry's container reaches along the map's relations (3 hops), and in
 * each the files with facts (calls, clients, events), 3 at most. So the steps past the first service have code to point at.
 */
function downstream(reasons: string[], m: Slice, from: string[]): string[] {
  const ids = Object.keys(m.containers ?? {});
  const edges = (m.relations ?? []).map((r) => [r.from.split('.')[0]!, r.to.split('.')[0]!] as const);
  const seen = new Set(from);
  let edge = [...from];
  for (let hop = 0; hop < 3 && edge.length; hop++) {
    edge = edges.filter(([a, b]) => edge.includes(a) && !seen.has(b)).map(([, b]) => b);
    for (const b of edge) seen.add(b);
  }
  const files = new Map<string, string[]>();
  for (const r of reasons) {
    const file = (ENTRY.exec(r) ?? NEAR.exec(r))?.[1];
    const owner = file && ownerOf(file, ids);
    if (!owner || from.includes(owner) || !seen.has(owner)) continue;
    const mine = files.get(owner) ?? [];
    if (mine.length < 3 && !mine.includes(file)) files.set(owner, [...mine, file]);
  }
  return [...files.values()].flat();
}

const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * What the entry points hand the work to, one level down: the classes their lines name (EventController, orderService.
 * → OrderService.java, event_controller.ex), by file name, and the functions they pass (to(create_site)), by definition.
 * Nearest to the entry file first, 4 at most: in a monolith the route says little, its handler does the work.
 */
export function handlers(root: string, picked: Sheet[], tracked: string[]): string[] {
  const byName = new Map<string, string[]>();
  for (const f of tracked) {
    if (skipped(f) || !/\.[a-z]+$/.test(f)) continue;
    const k = key(f.slice(f.lastIndexOf('/') + 1).replace(/\.[^.]+$/, ''));
    if (k.length >= 5) byName.set(k, [...(byName.get(k) ?? []), f]);
  }
  const found: { file: string; from: string }[] = [];
  const functions = new Set<string>();
  for (const s of picked) {
    const file = s.at.replace(/:[^:]*$/, '');
    const n = Number(s.at.slice(file.length + 1)) || 1;
    const lines = git(root, ['show', `HEAD:${file}`]).split('\n');
    const window = lines.slice(Math.max(0, n - 3), n + 3).join('\n');
    for (const [, name] of window.matchAll(/\b([A-Za-z][A-Za-z0-9_]{4,})\b/g)) {
      if (/[A-Z]/.test(name!)) for (const f of byName.get(key(name!)) ?? []) found.push({ file: f, from: file });
      else if (name!.includes('_')) functions.add(name!);
    }
  }
  // One grep for the functions the entries pass: where each is defined.
  const defs = [...functions].slice(0, 10);
  if (defs.length)
    for (const f of git(root, ['grep', '-l', '-E', ...defs.flatMap((d) => ['-e', `(fn|def|func|function)\\s+(\\([^)]*\\)\\s*)?${d}\\b`]), 'HEAD']).split('\n'))
      if (f) found.push({ file: f.replace(/^HEAD:/, ''), from: picked[0]!.at });
  // ponytail: nearest by shared path prefix; a common class name (Request, Config) may still bring an unrelated file.
  const shared = (a: string, b: string) => {
    let i = 0;
    while (i < a.length && a[i] === b[i]) i++;
    return i;
  };
  const own = new Set(picked.map((s) => s.at.replace(/:[^:]*$/, '')));
  return [...new Set(found.filter((x) => !own.has(x.file) && !skipped(x.file)).sort((a, b) => shared(b.file, b.from) - shared(a.file, a.from)).map((x) => x.file))].slice(0, 4);
}

/** The code to point at, with line numbers. */
function code(root: string, list: string[]): string {
  const files = [...new Set(list)];
  let text = '';
  for (const f of files) {
    const numbered = git(root, ['show', `HEAD:${f}`]).split('\n').map((l, i) => `${i + 1}: ${l}`).join('\n');
    const block = `\n--- ${f}\n${numbered}\n`;
    if (text.length + block.length > CODE_BUDGET) {
      text += `\n[left out for size: ${files.slice(files.indexOf(f)).join(', ')}]\n`;
      break;
    }
    text += block;
  }
  return text;
}

const flowId = (s: string) => s.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'flow';

export interface Flows {
  written: string[];
  /** Journeys whose flow didn't hold after its retry, and why. */
  dropped: string[];
  /** Flows kept only up to their last step that held, and why the rest didn't. */
  cut: string[];
  usage: Usage;
  /** Dry run: what pass 1 would send, and its size. */
  text?: string;
  tokens?: number;
  /** The journeys pass 1 picked: given back to runFlows, the same ones are written again (to compare runs). */
  journeys?: z.infer<typeof Candidates>;
}

/**
 * The repo's flows from its code, in two short passes: which journeys (from the entry points' sheets), then each journey
 * from its own sheets and code. Each step must point at a line of the code and follow a relation of the map; a flow that
 * doesn't after one retry is dropped. Writes flows/<id>.yaml next to model.yaml.
 */
export async function runFlows(dir: string, o: { replace?: boolean; dryRun?: boolean; llm?: LLM; journeys?: Flows['journeys'] } = {}): Promise<Flows> {
  const r = await repo(dir);
  const out = join(r.model, 'flows');
  const existing = (await readdir(out).catch(() => [] as string[])).filter((f) => /\.ya?ml$/.test(f));
  if (existing.length && !o.replace) throw new Error(`${out} already has flows: arkiviz flows --replace writes new ones over them`);
  const yaml = await readFile(join(r.model, 'model.yaml'), 'utf8');
  const g = gateGit(r.root, EMPTY_TREE, 'HEAD', { ...r.rules, referenced: [] });
  const all = sheets(r.root, g.reasons);
  if (!all.length) throw new Error('no entry points in the committed code: no routes served, events consumed or jobs on a timer');

  const ask = (tail: string): Prompt => ({ system: [SYSTEM, FORMAT], cached: `The model now:\n\n${yaml}`, tail: redact(tail) });
  const first = ask(`Below are the entry points of this repo's code (routes it serves, events it consumes, jobs on a timer), each with what the code near it does.
Pick the business journeys worth a flow (placing an order, a refund, a signup), at most ${MAX_FLOWS}; not technical ones (health checks, metrics, admin pages).
For each: an id (lowercase, dashes), a name, a one-line desc, and the ids of the entry points it starts from. None worth a flow: an empty list.

${all.map(said).join('\n')}`);
  if (o.dryRun) {
    const text = [...first.system, first.cached, first.tail].join('\n\n');
    return { written: [], dropped: [], cut: [], usage: NONE, text, tokens: Math.ceil(text.length / 4) };
  }

  const llm = o.llm ?? fromEnv();
  let usage = NONE;
  const call = async (p: Prompt, schema: z.ZodType, retry?: { answer: Answer; errors: string }) => {
    const a = await llm.ask(p, retry, schema);
    usage = sum(usage, a.usage);
    if (a.stop !== 'done') throw new Error(a.stop === 'refused' ? 'the model declined' : 'the answer was cut off (output limit)');
    return a;
  };
  const picked = Candidates.safeParse(o.journeys ?? (await call(first, Candidates)).value);
  if (!picked.success) throw new Error('the list of journeys was not in the requested shape');

  const slice = parse(yaml) as Slice;
  const rels = slice.relations ?? [];
  const queues = new Set(Object.entries(slice.containers ?? {}).filter(([, c]) => c.kind === 'queue').map(([id]) => id));
  const ids = Object.keys(slice.containers ?? {});
  const tracked = git(r.root, ['ls-files']).split('\n');
  const written: string[] = [];
  const dropped: string[] = [];
  const cut: string[] = [];
  const flows: [string, Flow][] = [];
  for (const c of picked.data.flows.slice(0, MAX_FLOWS)) {
    const id = flowId(c.id || c.name);
    const mine = all.filter((s) => c.entries.includes(s.id));
    if (!mine.length) {
      dropped.push(`${id}: no entry point of the list`);
      continue;
    }
    const p = ask(`Write the flow "${c.name}" (${c.desc}).
Steps in order. Each step's from → to is a relation of the map; label says what travels ("POST /refund", "order placed");
evidence is the file:line of the code below that shows the step (the path as given, from the repo root). Follow the journey
past the first service, through the code of the next ones, as far as the code shows it. Only when the code shows two or more
outcomes (paid / declined, ok / failed), the steps of each name it in branch; the others have none.

Entry points:
${mine.map(said).join('\n')}

The code:
${code(r.root, [...sheetFiles(mine), ...handlers(r.root, mine, tracked), ...downstream(g.reasons, slice, [...new Set(mine.flatMap((s) => ownerOf(s.at, ids) ?? []))])])}`);
    // The flow's problems, or none: its shape, then each step's evidence, then the map (elements, relations).
    const check = async (d: Drafted) => {
      const flow = toFlow(d);
      const shape = Flow.safeParse(flow);
      if (!shape.success) return { flow, errors: [`not a flow: ${shape.error.issues.map((i) => i.message).join('; ')}`] };
      return { flow, errors: [...oneJourney(d), ...badEvidence(r.root, d, ids), ...(await flowErrors(r.model, id, flow))] };
    };
    let answer = await call(p, Drafted);
    for (let attempt = 1; ; attempt++) {
      const parsed = Drafted.safeParse(answer.value);
      const d = parsed.success ? { ...parsed.data, steps: parsed.data.steps.map((s) => ({ ...s, evidence: cite(s.evidence) ?? s.evidence })) } : undefined;
      const { flow, errors } = d ? await check(d) : { flow: undefined, errors: ['the answer was not a flow in the requested shape'] };
      if (!errors.length && flow) {
        flows.push([id, flow]);
        break;
      }
      if (attempt === 2) {
        // Keep the journey as far as it holds: its first steps are often right when a later one isn't.
        let kept: Flow | undefined;
        let k = d ? d.steps.length - 1 : 0;
        for (; k >= 2; k--) {
          const c = await check({ ...d!, steps: d!.steps.slice(0, k) });
          if (!c.errors.length) {
            kept = c.flow;
            break;
          }
        }
        if (kept) {
          const next = d!.steps[k]!;
          flows.push([id, { ...kept, stops: `Next would be ${next.from} → ${next.to} (${next.label}), but no line of the code was found to show it.` }]);
          cut.push(`${id}: kept the first ${k} of ${d!.steps.length} steps; ${errors.slice(0, 2).join('; ')}`);
        } else dropped.push(`${id}: ${errors.slice(0, 3).join('; ')}`);
        break;
      }
      answer = await call(p, Drafted, { answer, errors: `That flow doesn't hold:\n${errors.map((e) => `- ${e}`).join('\n')}` });
    }
  }

  // A step into a queue nothing in this repo reads from: the edge to link at the workspace level.
  const outside = (item: FlowItem): FlowItem =>
    'branch' in item
      ? { branch: Object.fromEntries(Object.entries(item.branch).map(([k, v]) => [k, v.map(outside)])) }
      : queues.has(item.to) && !rels.some((x) => x.from === item.to)
        ? { ...item, note: `async edge, consumer outside this repo — ${item.note}` }
        : item;
  if (o.replace) for (const f of existing) await rm(join(out, f));
  if (flows.length) await mkdir(out, { recursive: true });
  for (const [id, flow] of flows) {
    await writeFile(join(out, `${id}.yaml`), stringify({ ...flow, steps: flow.steps.map(outside) }));
    written.push(join(out, `${id}.yaml`));
  }
  return { written, dropped, cut, usage, journeys: picked.data };
}
