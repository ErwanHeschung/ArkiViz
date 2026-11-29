import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { join, posix, relative, resolve } from 'node:path';
import { parse } from 'yaml';
import { Patch, type Slice } from '@arkiviz/core';
import { load, modelDir } from '../load.ts';
import { deployedAt, EMPTY_TREE, gateGit, type GateRules } from './gate.ts';
import { missingLines } from './draft.ts';
import { callsThisMonth, findComment, readState, render, upsertComment, type State } from './comment.ts';
import { check, estimate, propose, proposeLater, type Proposal } from './propose.ts';
import { fromEnv, type LLM } from './llm.ts';

const git = (dir: string, args: string[]) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

interface Repo {
  root: string;
  model: string;
  rules: GateRules & { monthlyCalls?: number };
}

export async function repo(dir: string): Promise<Repo> {
  const root = git(resolve(dir), ['rev-parse', '--show-toplevel']);
  const model = modelDir(root);
  const text = await readFile(join(model, 'model.yaml'), 'utf8').catch(() => {
    throw new Error(`no model.yaml in ${root} or its .arkiviz/ (run arkiviz init)`);
  });
  const slice = parse(text) as Slice;
  // Contract files the payload refs read (from the repo root): they keep the map current without a call.
  const from = relative(root, model).split('\\').join('/');
  const referenced = (slice.relations ?? [])
    .flatMap((rel) => Object.values(rel.payload ?? {}))
    .filter((v): v is string => typeof v === 'string' && !/^[a-z0-9][a-z0-9_-]*:/.test(v))
    .map((ref) => posix.normalize(posix.join(from, ref.split('#')[0]!)));
  return { root, model, rules: { ...slice.agent, referenced: [...new Set(referenced)] } };
}

/** Payload refs that no longer resolve (a contract moved or a schema was renamed): shown on the pull request, no call needed. */
const REF = 'payload of ';
async function brokenRefs(model: string): Promise<string[]> {
  const { issues } = await load([model]);
  return issues.filter((i) => i.severity === 'error' && /^\S+ -> \S+ (request|response|message): /.test(i.message)).map((i) => REF + i.message);
}

function blobs(root: string, rev: string, files: string[]): Record<string, string> {
  return Object.fromEntries(
    files.sort().map((f) => {
      try {
        return [f, git(root, ['rev-parse', `${rev}:${f}`])];
      } catch {
        return [f, '-'];
      }
    }),
  );
}
const same = (a: Record<string, string>, b: Record<string, string>) => JSON.stringify(a) === JSON.stringify(b);

export interface ProposeOptions {
  base: string;
  head?: string;
  pr?: number;
  repo?: string;
  preview?: string;
  dryRun?: boolean;
  llm?: LLM;
}

/** What a pull request changes on the map: free filter first, then at most one call (and one retry). */
/** A dry run's findings: why the change looks structural, and what the call would cost. */
export interface Dry {
  reasons: string[];
  tokens: number;
  dollars: number;
}

export async function runPropose(dir: string, o: ProposeOptions): Promise<{ state?: State; text: string; proposal?: Proposal; dry?: Dry }> {
  const r = await repo(dir);
  const head = o.head ?? 'HEAD';
  const sha = git(r.root, ['rev-parse', head]);
  const g = gateGit(r.root, o.base, head, r.rules);
  const gh = o.pr && o.repo ? { repo: o.repo, pr: o.pr } : undefined;
  const existing = gh && findComment(gh.repo, gh.pr);
  const prev = existing ? readState(existing.body) : undefined;
  const publish = (s: State, extra: Parameters<typeof render>[1] = {}) => {
    const body = render(s, { preview: o.preview, reasons: g.reasons, ...extra });
    if (gh && (s.patch.ops.length || s.alerts.length || existing)) upsertComment(gh.repo, gh.pr, body, existing);
    return body;
  };
  const broken = await brokenRefs(r.model);
  const flowAlerts = (prev?.alerts ?? []).filter((a) => !a.startsWith(REF));

  if (!g.structural) {
    const state: State = { sha, files: {}, patch: { summary: '', ops: [] }, alerts: broken, calls: prev?.calls ?? 0 };
    if (broken.length || prev?.patch.ops.length || prev?.alerts.length) publish(state);
    return { state, text: `No structural change: nothing for the map, no call made.${broken.length ? `\n${broken.join('\n')}` : ''}` };
  }
  const files = blobs(r.root, head, g.files);
  if (prev && same(prev.files, files)) {
    const state = { ...prev, sha, alerts: [...flowAlerts, ...broken] };
    publish(state);
    return { state, text: `The files the map depends on haven't changed since ${prev.sha.slice(0, 7)}: same patch, no call made.` };
  }
  if (o.dryRun) {
    const e = estimate(await readFile(join(r.model, 'model.yaml'), 'utf8'), g);
    return {
      text: `Structural:\n${g.reasons.map((x) => `  ${x}`).join('\n')}\nWould send ≈${e.tokens} tokens (≈ $${e.dollars.toFixed(3)} uncached with Claude Opus 5.5). Dry run: no call made.`,
      dry: { reasons: g.reasons, ...e },
    };
  }
  if (gh && r.rules.monthlyCalls !== undefined) {
    const used = callsThisMonth(gh.repo);
    if (used >= r.rules.monthlyCalls) return { text: `Monthly cap reached (${used}/${r.rules.monthlyCalls} calls, agent.monthlyCalls): no call made.` };
  }
  // Clues are this change's own (its reasons, the deployment files it touches): gaps a map already had are left alone.
  const deploy = deployedAt(r.root, head, g.files);
  const p = await propose(o.llm ?? fromEnv(), r.model, g, { review: (y) => missingLines(g.reasons, y, deploy) });
  const state: State = { sha, files, patch: p.patch, alerts: [...p.alerts, ...broken], calls: (prev?.calls ?? 0) + p.calls };
  const body = publish(state, { dollars: p.usage.dollars });
  return { state, proposal: p, text: body };
}

/**
 * After the merge: put the pull request's patch into the model (the .arkiviz/ checkout); the caller commits it.
 * The stored patch is reused when the files it came from are unchanged at HEAD and it still fits; else it's made again.
 */
export async function runApply(dir: string, o: { pr?: number; repo?: string; patchFile?: string; base?: string; llm?: LLM }): Promise<{ summary: string; changed: boolean }> {
  const r = await repo(dir);
  const file = join(r.model, 'model.yaml');
  const yaml = await readFile(file, 'utf8');
  const write = async (patch: Patch, why: string) => {
    if (!patch.ops.length) return { summary: 'nothing changes on the map', changed: false };
    const result = await check(r.model, yaml, patch.ops);
    if ('errors' in result) throw new Error(`the patch doesn't fit the model:\n${result.errors.join('\n')}`);
    await writeFile(file, result.yaml);
    return { summary: `${patch.summary} (${why})`, changed: true };
  };
  if (o.patchFile) return write(Patch.parse(JSON.parse(await readFile(o.patchFile, 'utf8'))), o.patchFile);

  const prev = o.pr && o.repo ? readState(findComment(o.repo, o.pr)?.body ?? '') : undefined;
  if (prev && same(prev.files, blobs(r.root, 'HEAD', Object.keys(prev.files)))) {
    if (!prev.patch.ops.length) return { summary: 'nothing changes on the map', changed: false };
    const fits = await check(r.model, yaml, prev.patch.ops);
    if ('yaml' in fits) return write(prev.patch, `#${o.pr}, as proposed`);
  }
  // Files moved on since the proposal (or there was none): look at what the merge brought, from scratch.
  const g = gateGit(r.root, o.base ?? 'HEAD^1', 'HEAD', r.rules);
  if (!g.structural) return { summary: 'no structural change', changed: false };
  const deploy = deployedAt(r.root, 'HEAD', g.files);
  const p = await propose(o.llm ?? fromEnv(), r.model, g, { review: (y) => missingLines(g.reasons, y, deploy) });
  return write(p.patch, o.pr ? `#${o.pr}, made again at merge` : 'made at merge');
}

/** Nightly: what the default branch changed since `since` that the map doesn't say yet. Writes the model; the caller opens the pull request. */
export async function runSweep(
  dir: string,
  o: { since?: string; dryRun?: boolean; llm?: LLM; waitMs?: number; pollMs?: number },
): Promise<{ changed: boolean; text: string; body?: string; dry?: Dry }> {
  const r = await repo(dir);
  // ponytail: a time window, not a stored last-swept commit; a skipped night stays unswept. Store the sha if runs get missed.
  const commits = git(r.root, ['log', `--since=${o.since ?? '25 hours ago'}`, '--format=%H', 'HEAD']).split('\n').filter(Boolean);
  if (!commits.length) return { changed: false, text: 'No commits since the last sweep: no call made.' };
  const oldest = commits[commits.length - 1]!;
  let base = EMPTY_TREE;
  try {
    base = git(r.root, ['rev-parse', `${oldest}^`]);
  } catch {}
  const g = gateGit(r.root, base, 'HEAD', r.rules);
  if (!g.structural) return { changed: false, text: `${commits.length} commit(s), none structural: no call made.` };
  const file = join(r.model, 'model.yaml');
  if (o.dryRun) {
    const e = estimate(await readFile(file, 'utf8'), g);
    return {
      changed: false,
      text: `Structural:\n${g.reasons.map((x) => `  ${x}`).join('\n')}\nWould send ≈${e.tokens} tokens (≈ $${(e.dollars / 2).toFixed(3)} through Claude's Batch API). Dry run: no call made.`,
      dry: { reasons: g.reasons, tokens: e.tokens, dollars: e.dollars / 2 },
    };
  }
  const p = await proposeLater(o.llm ?? fromEnv(), r.model, g, o);
  if (!p.patch.ops.length) return { changed: false, text: 'The map already says all of it.' };
  await writeFile(file, p.yaml);
  const state: State = { sha: git(r.root, ['rev-parse', 'HEAD']), files: {}, patch: p.patch, alerts: p.alerts, calls: 1 };
  const body = render(state, {
    reasons: g.reasons,
    dollars: p.usage.dollars,
    note: `The nightly sweep found changes since ${base === EMPTY_TREE ? 'the first commit' : base.slice(0, 7)} that the map didn't show. Merge to update it, or close if it's wrong.`,
  });
  return { changed: true, text: p.patch.summary, body };
}
