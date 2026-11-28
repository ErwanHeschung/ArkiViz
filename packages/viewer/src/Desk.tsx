import { Download, Maximize2, Moon, Route, Search, Sun } from 'lucide-react';
import type { FlowModel, Issue, ModelFile } from '@arkiviz/core';
import s from './Desk.module.css';

interface Props {
  file: ModelFile;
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
                    <span>{f.name}</span>
                    {f.desc && <span className={s.flowDesc}>{f.desc}</span>}
                  </span>
                </button>
              ))}
            </div>
          </>
        )}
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
        <button className={`${s.icon} ${s.exportButton}`} popoverTarget="export" aria-label="Export this view">
          <Download size={16} strokeWidth={1.75} aria-hidden />
        </button>
        <div id="export" popover="auto" className={s.pop}>
          <p className={s.popTitle}>Export this view</p>
          <button className={s.item} onClick={() => p.onExport('svg')}>SVG, for docs</button>
          <button className={s.item} onClick={() => p.onExport('png')}>PNG, for slides</button>
        </div>
        <button className={s.icon} onClick={p.onTheme} aria-label={p.theme === 'dark' ? 'Use the day panel' : 'Use the night panel'}>
          {p.theme === 'dark' ? <Sun size={16} strokeWidth={1.75} aria-hidden /> : <Moon size={16} strokeWidth={1.75} aria-hidden />}
        </button>
      </div>
    </footer>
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
