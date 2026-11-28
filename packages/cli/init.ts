import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

/** Who the new model is about; `ask` may change the guesses (the terminal asks, scripts don't). */
export interface About {
  name: string;
  owner: string;
}

/**
 * Set a code repo up for ArkiViz: its model lives on the orphan `arkiviz` branch, checked out as a worktree
 * at .arkiviz/ (ignored by the code branches), so it never shows up in main's diffs.
 * Returns what it did, and what to do next.
 */
export async function init(dir: string, ask?: (guess: About) => Promise<About>): Promise<{ done: string[]; next: string[] }> {
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const ok = (...args: string[]) => {
    try {
      git(...args);
      return true;
    } catch {
      return false;
    }
  };
  let root: string;
  try {
    root = git('rev-parse', '--show-toplevel');
  } catch {
    throw new Error(`${resolve(dir)} is not inside a git repo; run git init first`);
  }
  const wt = join(root, '.arkiviz');
  // An unreachable origin (offline, no access) counts as one without the branch: start a new model.
  const onRemote = () => {
    try {
      return ok('remote', 'get-url', 'origin') && git('ls-remote', '--heads', 'origin', 'refs/heads/arkiviz') !== '';
    } catch {
      return false;
    }
  };
  const say: string[] = [];
  if (existsSync(join(wt, '.git'))) return { done: [`already set up: the model is in ${wt}`], next: [] };
  // A .arkiviz/ folder deleted by hand stays registered as a worktree, and blocks checking the branch out again.
  ok('worktree', 'prune');

  if (ok('show-ref', '--verify', '--quiet', 'refs/heads/arkiviz')) {
    git('worktree', 'add', '--quiet', wt, 'arkiviz');
    say.push('checked out the existing arkiviz branch in .arkiviz/');
  } else if (onRemote()) {
    git('fetch', '--quiet', 'origin', 'arkiviz:arkiviz');
    git('worktree', 'add', '--quiet', wt, 'arkiviz');
    git('-C', wt, 'branch', '--quiet', '--set-upstream-to', 'origin/arkiviz');
    say.push("checked out origin's arkiviz branch in .arkiviz/");
  } else {
    // The owner guess: the remote's organisation (github.com/acme/payments → acme).
    const remote = ok('remote', 'get-url', 'origin') ? git('remote', 'get-url', 'origin') : '';
    const guess = { name: basename(root), owner: /[:/]([^/:]+)\/[^/]+?(?:\.git)?$/.exec(remote)?.[1] ?? 'your-team' };
    const { name, owner } = ask ? await ask(guess) : guess;
    git('worktree', 'add', '--quiet', '--orphan', '-b', 'arkiviz', wt);
    const system = name.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'system';
    writeFileSync(join(wt, 'model.yaml'), starter(system, name, owner));
    git('-C', wt, 'add', 'model.yaml');
    if (ok('-C', wt, 'commit', '--quiet', '-m', 'arkiviz: start the model')) say.push('created the orphan arkiviz branch with a starter model.yaml, in .arkiviz/');
    else say.push('created the orphan arkiviz branch in .arkiviz/ with a starter model.yaml (not committed: set git user.name and user.email, then commit it there)');
  }

  if (!ok('check-ignore', '--quiet', '.arkiviz')) {
    const gi = join(root, '.gitignore');
    const text = existsSync(gi) ? readFileSync(gi, 'utf8') : '';
    appendFileSync(gi, `${text && !text.endsWith('\n') ? '\n' : ''}.arkiviz/\n`);
    say.push('added .arkiviz/ to .gitignore (commit that on your code branch)');
  }
  return {
    done: say,
    next: [
      'arkiviz draft                              the AI writes the first map from the code',
      'arkiviz dev .                              see it, reloading on save',
      'git -C .arkiviz push -u origin arkiviz     share it',
      "A feature branch's model: git -C .arkiviz switch -c arkiviz-on/<branch>",
    ],
  };
}

const starter = (system: string, name: string, owner: string) => `# The architecture of ${name}. It lives on the orphan arkiviz branch, never in your code's diffs.
# Check it: arkiviz check .   See it: arkiviz dev .
system: ${system}
name: ${name}
desc: What ${name} does, in one line
owner: ${owner}
containers:
  api:
    kind: service    # person ui mobile gateway service function worker database cache queue storage
    tech: Go
    desc: What it is for, in one line
#   db: { kind: database, tech: Postgres, desc: What it keeps }
# relations:
#   - { from: api, to: db, label: SQL }
`;
