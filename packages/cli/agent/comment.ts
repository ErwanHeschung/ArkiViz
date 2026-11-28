import { execFileSync } from 'node:child_process';
import type { Patch, PatchOp } from '@arkiviz/core';

export const MARKER = '<!-- arkiviz -->';

/** What a comment remembers between pushes, and for the merge: the patch, and the commit and files it was made from. */
export interface State {
  sha: string;
  /** Blob of each file the patch was made from, at `sha` ('-' when deleted). Same blobs later: same patch, no call. */
  files: Record<string, string>;
  patch: Patch;
  alerts: string[];
  /** Claude calls made for this pull request so far. */
  calls: number;
}

const STATE = /<!-- arkiviz-state ([A-Za-z0-9+/=]+) -->/;

export function readState(body: string): State | undefined {
  const m = STATE.exec(body);
  return m ? (JSON.parse(Buffer.from(m[1]!, 'base64').toString('utf8')) as State) : undefined;
}

export function says(op: PatchOp): string {
  const f = 'fields' in op ? [op.fields.kind, op.fields.tech].filter(Boolean).join(' · ') : '';
  switch (op.op) {
    case 'add_element':
      return `**Adds** \`${op.id}\`${f ? ` (${f})` : ''}${op.fields.desc ? `: ${op.fields.desc}` : ''}`;
    case 'update_element':
      return `**Changes** \`${op.id}\`: ${Object.entries(op.fields).map(([k, v]) => `${k} → ${Array.isArray(v) ? v.join(', ') : v}`).join('; ')}`;
    case 'remove_element':
      return `**Removes** \`${op.id}\``;
    case 'add_relation':
      return `**New line** \`${op.from}\` → \`${op.to}\`: ${op.label}${op.kind === 'async' ? ' (event)' : ''}${op.payload ? ` ${carries(op.payload)}` : ''}`;
    case 'remove_relation':
      return `**Line gone** \`${op.from}\` → \`${op.to}\`${op.label ? `: ${op.label}` : ''}`;
    case 'set_payload':
      return `**Payload** \`${op.from}\` → \`${op.to}\`${op.label ? ` (${op.label})` : ''}: ${carries(op.payload)}`;
  }
}

/** "request `Refund`, response inline, message removed" */
function carries(p: Record<string, string | undefined>): string {
  return Object.entries(p)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `${k} ${v!.trim() === '' ? 'removed' : v!.trim().startsWith('{') ? `\`${v!.trim()}\`` : `from \`${v!.split('#').pop()!.split('/').pop()}\``}`)
    .join(', ');
}

export function render(s: State, opts: { preview?: string; reasons?: string[]; dollars?: number; note?: string } = {}): string {
  const lines = [MARKER, '### Architecture map'];
  if (!s.patch.ops.length) {
    lines.push('', 'Nothing on the map changes with this pull request.');
  } else {
    lines.push('', s.patch.summary, '', ...s.patch.ops.map((o) => `- ${says(o)}`));
  }
  if (s.alerts.length) lines.push('', '> [!WARNING]', '> Check these before merging:', ...s.alerts.map((a) => `> - ${a}`));
  if (s.patch.ops.length) {
    lines.push('', opts.note ?? `After the merge these changes go to the \`arkiviz\` branch. Wrong? Say so in a review, or fix the map there afterwards.`);
  }
  if (opts.preview) lines.push('', `[See the map for this branch](${opts.preview})`);
  if (opts.reasons?.length) {
    lines.push('', '<details><summary>Why this was looked at</summary>', '', ...opts.reasons.slice(0, 30).map((r) => `- ${r}`), '', '</details>');
  }
  const cost = opts.dollars !== undefined ? ` · this push ≈ $${opts.dollars.toFixed(3)}` : '';
  lines.push('', `<sub>ArkiViz · commit ${s.sha.slice(0, 7)} · ${s.calls} call${s.calls === 1 ? '' : 's'} so far${cost}</sub>`);
  lines.push(`<!-- arkiviz-state ${Buffer.from(JSON.stringify(s)).toString('base64')} -->`);
  return lines.join('\n');
}

/** GitHub through the `gh` CLI (present on Actions runners; GH_TOKEN in the env). */
const gh = (args: string[], input?: string) => execFileSync('gh', ['api', ...args], { encoding: 'utf8', input, maxBuffer: 64 << 20 });

export function findComment(repo: string, pr: number): { id: number; body: string } | undefined {
  const out = gh([`repos/${repo}/issues/${pr}/comments`, '--paginate', '--jq', '.[] | {id, body} | @json']);
  return out
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as { id: number; body: string })
    .find((c) => c.body.startsWith(MARKER));
}

export function upsertComment(repo: string, pr: number, body: string, existing = findComment(repo, pr)): void {
  const payload = JSON.stringify({ body });
  if (existing) gh(['-X', 'PATCH', `repos/${repo}/issues/comments/${existing.id}`, '--input', '-'], payload);
  else gh(['-X', 'POST', `repos/${repo}/issues/${pr}/comments`, '--input', '-'], payload);
}

/** Calls this month across the repo's pull requests, from their comments. */
// ponytail: a comment touched this month counts all its calls, even last month's; a ledger if caps get tight.
export function callsThisMonth(repo: string, now = new Date()): number {
  const since = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
  const out = gh([`repos/${repo}/issues/comments?since=${since}&per_page=100`, '--paginate', '--jq', '.[] | .body | @json']);
  return out
    .split('\n')
    .filter(Boolean)
    .map((l) => readState(JSON.parse(l) as string)?.calls ?? 0)
    .reduce((a, b) => a + b, 0);
}
