import { Download, GitBranch, GitCompare, Maximize2, Moon, Route, Search, Sun } from 'lucide-react';
import { tally, type BranchEntry, type Diff, type FlowModel, type Graph, type Issue, type ModelFile } from '@arkiviz/core';
import s from './Desk.module.css';

interface Props {
  file: ModelFile;
  branches: BranchEntry[];
  /** The default branch, when this one is compared with it. */
  base?: string;
  diff: Diff | null;
  graph: Graph;
  showChanges: boolean;
  onShowChanges: (on: boolean) => void;
  onReveal: (id: string) => void;
  impactOf: string | null;
  playing: string | null;
  notice: string | null;
  flows: FlowModel[];
  onPlay: (flow: string) => void;
  onStop: () => void;
  tags: string[];
  owners: string[];
  repos: string[];
  filter: { tags: Set<string>; owners: Set<string>; repos: Set<string> };
  theme: 'light' | 'dark';
  onExitImpact: () => void;
  onFind: () => void;
  onFilter: (kind: 'tags' | 'owners' | 'repos', value: string) => void;
  onClearFilters: () => void;
  onExport: (as: 'svg' | 'png') => void;
  onSnip: () => void;
  /** An export is being drawn: it can take a few seconds on a big view. */
  exporting: boolean;
  onTheme: () => void;
}

export function Desk(p: Props) {
  const filtered = p.filter.tags.size + p.filter.owners.size + p.filter.repos.size;
  const warnings = p.file.issues.filter((i) => i.severity === 'warning');
  return (
    <footer className={s.desk}>
      <div className={s.group}>
        <button className={s.button} onClick={p.onFind}>
          <Search size={15} strokeWidth={1.75} aria-hidden />
          <span className={s.wide}>Find</span>
          <kbd className={s.kbd}>{/Mac|iPhone|iPad/.test(navigator.userAgent) ? '⌘K' : 'Ctrl K'}</kbd>
        </button>
        {p.flows.length > 0 && (
          <>
            <button className={s.button} popoverTarget="flows" data-on={p.playing ? true : undefined}>
              <Route size={15} strokeWidth={1.75} aria-hidden />
              <span className={s.wide}>Flows</span>
            </button>
            <div id="flows" popover="auto" className={s.pop}>
              <p className={s.popTitle}>Step through a flow</p>
              {p.flows.map((f) => (
                <button
                  key={f.id}
                  className={s.item}
                  onClick={(e) => {
                    (e.currentTarget.closest('[popover]') as HTMLElement).hidePopover();
                    p.onPlay(f.id);
                  }}
                >
                  <span className={s.flowItem}>
                    <span>
                      {f.name}
                      {f.stops && <span className={s.partial}> · partial</span>}
                    </span>
                    {f.desc && <span className={s.flowDesc}>{f.desc}</span>}
                  </span>
                </button>
              ))}
            </div>
          </>
        )}
        <Branches branches={p.branches} current={p.file.meta.branch ?? p.branches.find((b) => b.dir === '')?.name} />
        {p.base && <Changes {...p} base={p.base} />}
        <span className={s.filters}>
          <FilterSwitch name="Tags" values={p.tags} on={p.filter.tags} onToggle={(v) => p.onFilter('tags', v)} />
          <FilterSwitch name="Owners" values={p.owners} on={p.filter.owners} onToggle={(v) => p.onFilter('owners', v)} />
          {p.repos.length > 1 && <FilterSwitch name="Repos" values={p.repos} on={p.filter.repos} onToggle={(v) => p.onFilter('repos', v)} />}
        </span>
        {filtered > 0 && (
          <button className={s.link} onClick={p.onClearFilters}>
            Clear {filtered} filter{filtered > 1 ? 's' : ''}
          </button>
        )}
      </div>

      <p className={s.hint} aria-live="polite">
        {p.notice ? (
          <>
            <span className={s.noticeLamp} aria-hidden />
            {p.notice}
          </>
        ) : p.playing ? (
          <>
            <span className={s.playLamp} aria-hidden />
            Playing <strong>{p.playing}</strong> · ← → to step · Esc to stop
            <button className={s.link} onClick={p.onStop}>
              Stop
            </button>
          </>
        ) : p.impactOf ? (
          <>
            <span className={s.impactLamp} aria-hidden />
            Showing what depends on <strong>{p.impactOf}</strong>
            <button className={s.link} onClick={p.onExitImpact}>
              Done
            </button>
          </>
        ) : (
          <>
            Click to inspect · <Maximize2 size={12} strokeWidth={2.25} aria-label="Open" /> to go inside · Esc to go up
          </>
        )}
      </p>

      <div className={s.group}>
        <Status file={p.file} warnings={warnings} />
        <button
          className={`${s.icon} ${s.exportButton}`}
          popoverTarget="export"
          aria-label={p.exporting ? 'Exporting…' : 'Export this view'}
          aria-busy={p.exporting}
          disabled={p.exporting}
        >
          <Download size={16} strokeWidth={1.75} aria-hidden />
        </button>
        <div id="export" popover="auto" className={s.pop}>
          <p className={s.popTitle}>Export this view</p>
          <button className={s.item} popoverTarget="export" popoverTargetAction="hide" onClick={() => p.onExport('svg')}>
            SVG, for docs
          </button>
          <button className={s.item} popoverTarget="export" popoverTargetAction="hide" onClick={() => p.onExport('png')}>
            PNG, for slides
          </button>
          <button className={s.item} popoverTarget="export" popoverTargetAction="hide" onClick={p.onSnip}>
            Select an area…
          </button>
        </div>
        <button className={s.icon} onClick={p.onTheme} aria-label={p.theme === 'dark' ? 'Use the day panel' : 'Use the night panel'}>
          {p.theme === 'dark' ? <Sun size={16} strokeWidth={1.75} aria-hidden /> : <Moon size={16} strokeWidth={1.75} aria-hidden />}
        </button>
      </div>
    </footer>
  );
}

/** Every branch the site has; each is its own folder next to this one. */
function Branches({ branches, current }: { branches: BranchEntry[]; current?: string }) {
  // Dev's --compare poses as a branch (dir __compare) but has no page of its own.
  const real = branches.filter((b) => !b.dir.startsWith('__'));
  if (real.length < 2 && !branches.some((b) => b.dir.startsWith('__'))) return null;
  return (
    <>
      <button className={s.button} popoverTarget="branches" aria-label={`Branch ${current ?? ''}, switch branch`}>
        <GitBranch size={15} strokeWidth={1.75} aria-hidden />
        <span className={s.branchName}>{current ?? 'branch'}</span>
      </button>
      <div id="branches" popover="auto" className={s.pop}>
        <p className={s.popTitle}>Switch branch</p>
        {real.map((b) => (
          <a
            key={b.name}
            className={s.item}
            href={b.name === current ? undefined : new URL(`../${b.dir}/${location.search}`, location.href).href}
            aria-current={b.name === current ? 'page' : undefined}
          >
            <span className={s.flowItem}>
              <span>
                {b.name}
                {b.default && <span className={s.flowDesc}> · default</span>}
              </span>
              {b.builtAt && <span className={s.flowDesc}>built {relative(b.builtAt)}{b.commit ? ` · ${b.commit}` : ''}</span>}
            </span>
          </a>
        ))}
      </div>
    </>
  );
}

/** What this branch changes against the default one: counts, a switch, and the list to jump to. */
function Changes(p: Props & { base: string }) {
  const t = p.diff ? tally(p.diff) : null;
  const name = (id: string) => p.graph.elements.get(id)?.name ?? id;
  const word = { added: 'Added', removed: 'Removed', changed: 'Changed' } as const;
  return (
    <>
      <button className={s.button} popoverTarget="changes" data-on={p.showChanges || undefined} aria-label={`Changes against ${p.base}`}>
        <GitCompare size={15} strokeWidth={1.75} aria-hidden />
        <span className={s.wide}>Changes</span>
        {t && (
          <span className={s.tally}>
            <span data-change="added">+{t.added}</span>
            <span data-change="removed">−{t.removed}</span>
            <span data-change="changed">~{t.changed}</span>
          </span>
        )}
      </button>
      <div id="changes" popover="auto" className={s.pop}>
        <p className={s.popTitle}>Compared with {p.base}</p>
        <label className={s.item}>
          <input type="checkbox" checked={p.showChanges} onChange={(e) => p.onShowChanges(e.target.checked)} />
          Show changes on the panel
        </label>
        {p.diff && p.diff.elements.size + p.diff.relations.size === 0 && <p className={s.popLine}>Same model as {p.base}.</p>}
        {p.diff &&
          [...p.diff.elements].map(([id, c]) => (
            <button
              key={id}
              className={s.item}
              onClick={(e) => {
                (e.currentTarget.closest('[popover]') as HTMLElement).hidePopover();
                p.onReveal(id);
              }}
            >
              <span className={s.changeWord} data-change={c.change}>{word[c.change]}</span>
              {name(id)}
              {c.fields.length > 0 && <span className={s.flowDesc}>{c.fields.map((f) => f.field).join(', ')}</span>}
            </button>
          ))}
        {p.diff &&
          [...p.diff.relations].map(([i, c]) => {
            const r = p.graph.relations[i]!;
            return (
              <button
                key={`r${i}`}
                className={s.item}
                onClick={(e) => {
                  (e.currentTarget.closest('[popover]') as HTMLElement).hidePopover();
                  p.onReveal(r.from);
                }}
              >
                <span className={s.changeWord} data-change={c.change}>{word[c.change]}</span>
                {name(r.from)} → {name(r.to)}
                {r.label && <span className={s.flowDesc}>{r.label}</span>}
              </button>
            );
          })}
      </div>
    </>
  );
}

function FilterSwitch({ name, values, on, onToggle }: { name: string; values: string[]; on: Set<string>; onToggle: (v: string) => void }) {
  const id = `filter-${name.toLowerCase()}`;
  return (
    <>
      <button className={s.button} popoverTarget={id} disabled={values.length === 0} data-on={on.size > 0 || undefined}>
        {name}
        {on.size > 0 && <span className={s.count}>{on.size}</span>}
      </button>
      <div id={id} popover="auto" className={s.pop}>
        <p className={s.popTitle}>Show only plates with these {name.toLowerCase()}</p>
        {values.map((v) => (
          <label key={v} className={s.item}>
            <input type="checkbox" checked={on.has(v)} onChange={() => onToggle(v)} />
            {v}
          </label>
        ))}
      </div>
    </>
  );
}

function Status({ file, warnings }: { file: ModelFile; warnings: Issue[] }) {
  const age = relative(file.meta.builtAt);
  const own = file.elements.filter((e) => !e.stub);
  const described = own.filter((e) => e.desc).length;
  const gaps = own.length - described;
  const word = warnings.length
    ? `${warnings.length} warning${warnings.length > 1 ? 's' : ''}`
    : gaps
      ? `${gaps} without a role`
      : 'Panel complete';
  return (
    <>
      <button
        className={s.status}
        popoverTarget="status"
        data-warn={warnings.length > 0 || gaps > 0 || undefined}
        aria-label={`${word}, ${described} of ${own.length} described, build details`}
      >
        <span className={s.statusLamp} aria-hidden />
        <span className={s.wide}>{word}</span>
        <span className={s.meta}>
          {described}/{own.length} described · {file.meta.commit ? <code>{file.meta.commit}</code> : 'local'} · {age}
        </span>
      </button>
      <div id="status" popover="auto" className={s.pop}>
        <p className={s.popTitle}>
          Built {age} from {file.meta.sources.join(', ')}
          {file.meta.commit && <> at <code>{file.meta.commit}</code></>}
        </p>
        <p className={s.popLine}>
          {file.elements.filter((e) => !e.stub).length} elements, {file.relations.length} relations
        </p>
        <Described file={file} />
        {file.meta.repos &&
          Object.entries(file.meta.repos).map(([name, r]) => (
            <p key={name} className={s.popLine}>
              {name} from <code>{r.ref}</code>
              {r.commit && <> at <code>{r.commit}</code></>}
            </p>
          ))}
        {warnings.length === 0 && <p className={s.popLine}>Every referenced repo is loaded.</p>}
        {warnings.map((w, i) => (
          <p key={i} className={s.popLine} data-warn>
            {w.message}
          </p>
        ))}
      </div>
    </>
  );
}

/** Onboarding coverage: how many elements say what role they play. */
function Described({ file }: { file: ModelFile }) {
  const own = file.elements.filter((e) => !e.stub);
  const missing = own.filter((e) => !e.desc);
  return (
    <p className={s.popLine} data-warn={missing.length > 0 || undefined}>
      {own.length - missing.length} of {own.length} describe their role
      {missing.length > 0 && missing.length <= 5 && <>: add a desc to {missing.map((e) => e.name).join(', ')}</>}
    </p>
  );
}

function relative(iso: string): string {
  const mins = Math.round((Date.parse(iso) - Date.now()) / 60000);
  const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
  if (Math.abs(mins) < 60) return rtf.format(mins, 'minute');
  if (Math.abs(mins) < 1440) return rtf.format(Math.round(mins / 60), 'hour');
  return rtf.format(Math.round(mins / 1440), 'day');
}
