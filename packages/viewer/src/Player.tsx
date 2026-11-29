import { ArrowLeft, ArrowRight, CornerRightDown, MoveRight, X } from 'lucide-react';
import type { Graph } from '@arkiviz/core';
import type { Play } from './play.ts';
import { Payload } from './Payload.tsx';
import sh from './Schedule.module.css';
import s from './Player.module.css';

interface Props {
  graph: Graph;
  play: Play;
  at: number;
  /** How the current step shows on this level: a line, inside one plate (named), or not at all. */
  here: { drawn: true; inside?: { id: string; name: string } } | { drawn: false };
  onStep: (at: number) => void;
  onPick: (key: string, option: string) => void;
  onShowStep: () => void;
  onOpen: (id: string) => void;
  onGo: (id: string) => void;
  onClose: () => void;
}

/** The flow player: the current step with what it carries, then every step, with the forks to choose from. */
export function Player({ graph, play, at, here, onStep, onPick, onShowStep, onOpen, onGo, onClose }: Props) {
  const step = play.steps[at]!;
  const last = play.steps.length - 1;
  const name = (id: string) => graph.elements.get(id)?.name ?? id;
  const payload = step.via ? graph.relations[step.via.relation]?.payload : undefined;

  return (
    <aside id="schedule" className={`${sh.schedule} ${s.player}`} aria-label={`${play.kind === 'flow' ? 'Flow' : 'Path'}: ${play.name}`}>
      <header className={sh.head}>
        <div>
          <h2 className={sh.title}>{play.name}</h2>
          <p className={s.meta}>
            {play.kind === 'flow' ? 'Flow' : 'Path'} · {play.steps.length} steps{play.forks.length > 0 && ` · ${play.forks.length} fork${play.forks.length > 1 ? 's' : ''}`}
            {play.stops && ' · partial'}
          </p>
        </div>
        <button className={sh.close} onClick={onClose} aria-label="Stop playing">
          <X size={16} strokeWidth={1.75} aria-hidden />
        </button>
      </header>
      {play.desc && <p className={sh.desc}>{play.desc}</p>}

      <section className={s.current} aria-live="polite">
        <div className={s.controls}>
          <button className={s.stepButton} onClick={() => onStep(at - 1)} disabled={at === 0} aria-label="Previous step" title="Previous step (←)">
            <ArrowLeft size={16} strokeWidth={1.75} aria-hidden />
          </button>
          <span className={s.count}>
            Step <strong>{at + 1}</strong> of {play.steps.length}
          </span>
          <button className={s.stepButton} onClick={() => onStep(at + 1)} disabled={at === last} aria-label="Next step" title="Next step (→)">
            <ArrowRight size={16} strokeWidth={1.75} aria-hidden />
          </button>
        </div>
        <p className={s.move}>
          <button className={s.end} onClick={() => onGo(step.from)}>{name(step.from)}</button>
          <MoveRight size={16} strokeWidth={1.75} aria-label="to" className={s.arrow} />
          <button className={s.end} onClick={() => onGo(step.to)}>{name(step.to)}</button>
        </p>
        {step.label && <p className={s.label}>{step.label}</p>}
        {step.note && <p className={s.note}>{step.note}</p>}
        {step.via?.back && <p className={s.note}>Travels back along {name(step.to)} → {name(step.from)}.</p>}
        {!here.drawn && (
          <button className={sh.action} onClick={onShowStep}>
            <MoveRight size={15} strokeWidth={1.75} aria-hidden />
            Not drawn on this level, show where it happens
          </button>
        )}
        {here.drawn && here.inside && (
          <button className={sh.action} onClick={() => onOpen(here.inside!.id)}>
            <CornerRightDown size={15} strokeWidth={1.75} aria-hidden />
            Happens inside {here.inside.name}, open it
          </button>
        )}
        {payload && <Payload payload={payload} open={innerWidth >= 900} lead={step.via?.back ? 'response' : undefined} />}
        {at === last &&
          (play.stops ? (
            <p className={s.stops}>
              <strong>The journey goes on, unshown.</strong> {play.stops}
            </p>
          ) : (
            <p className={s.note}>End of the {play.kind}.</p>
          ))}
      </section>

      <section className={sh.section}>
        <h3 className={sh.sectionTitle}>Steps</h3>
        <ol className={s.steps}>
          {play.steps.map((st, i) => (
            <li key={i}>
              {play.forks
                .filter((f) => f.at === i)
                .map((f) => (
                  <div key={f.key} className={s.fork} role="group" aria-label="Choose a branch">
                    <span className={s.forkWord}>Then</span>
                    {f.options.map((o) => (
                      <button key={o} className={s.option} aria-pressed={o === f.chosen} onClick={() => onPick(f.key, o)}>
                        {o}
                      </button>
                    ))}
                  </div>
                ))}
              <button className={s.step} data-state={i < at ? 'done' : i === at ? 'now' : undefined} aria-current={i === at ? 'step' : undefined} onClick={() => onStep(i)}>
                <span className={s.n}>{i + 1}</span>
                <span className={s.stepText}>
                  <span className={s.stepEnds}>
                    {name(st.from)} → {name(st.to)}
                  </span>
                  {st.label && <span className={s.stepLabel}>{st.label}</span>}
                </span>
              </button>
            </li>
          ))}
          {play.stops && (
            <li className={s.unshown} aria-label="The journey goes on, unshown">
              <span className={s.n}>…</span>
              <span className={s.stepText}>Goes on, not shown in the code</span>
            </li>
          )}
        </ol>
      </section>
    </aside>
  );
}
