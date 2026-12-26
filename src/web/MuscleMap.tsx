import { Fragment, type KeyboardEvent, useState } from 'react';
import type { Level } from '../server/analytics/muscle-load';
import type { MuscleBasis, MuscleLoad, MuscleMap } from '../server/analytics/muscles';
import type { MuscleId } from '../server/muscles';
import { formatDay } from './units';

type View = 'front' | 'back';

/**
 * A muscle's segments on one figure: each `side` segment is drawn on the figure's left and
 * mirrored to its right, each `center` segment is drawn once. Figures are 100 × 210, centred on
 * x = 50, in a flat segmented style: every segment a flat fill, with thin card-coloured gaps
 * between them. Drawn by hand for Baseline.
 */
type Shape = { side?: string[]; center?: string[] };

const SHOULDER = 'M33,32 C26,32 21,36 20,45 L21,49 C24,45 29,41 35,39 Z';
const UPPER_ARM = 'M21,51 C23,47 28,45 32,46 L31,59 C29,65 24,67 20,64 Z';
const FOREARM = 'M19,67 C22,66 27,66 30,68 L25,93 L17,93 C16,84 17,75 19,67 Z';

/**
 * Where every muscle is drawn, by view. The type makes a muscle added to MUSCLES fail the type
 * check here until it has a shape; a muscle drawn on both figures has both. Back is one muscle
 * drawn as three segments: trapezius, lats and lower back.
 */
const SHAPES: Record<MuscleId, Partial<Record<View, Shape>>> = {
  chest: { front: { side: ['M36,33 L49,35 L49,50 C44,53 38,52 34,47 C33,42 34,37 36,33 Z'] } },
  shoulders: { front: { side: [SHOULDER] }, back: { side: [SHOULDER] } },
  biceps: { front: { side: [UPPER_ARM] } },
  triceps: { back: { side: [UPPER_ARM] } },
  forearms: { front: { side: [FOREARM] }, back: { side: [FOREARM] } },
  abs: {
    front: {
      side: ['M43,54 L49.5,54 L49.5,63 L43,63 Z', 'M43,65 L49.5,65 L49.5,74 L43,74 Z', 'M43,76 L49.5,76 L49.5,92 C46,90 44,88 43,86 Z'],
    },
  },
  obliques: { front: { side: ['M34,52 L41,55 L41,87 C39,91 37,94 35,96 C33,82 32,66 34,52 Z'] } },
  quads: {
    front: {
      side: [
        'M34,100 L41.5,102 L41.5,142 C40,146 38,146 37,142 C34,128 33,114 34,100 Z',
        'M42.5,103.5 L46.8,127 L46,142 C45,146 43.5,146 43,142 L42.5,103.5 Z',
      ],
    },
  },
  back: {
    back: {
      center: ['M44,28 L56,28 L67,36 L57,44 L50,52 L43,44 L33,36 Z', 'M43,73 L50,68 L57,73 L58,94 L42,94 Z'],
      side: ['M33,44 L43,50 L46,66 L40,78 C35,70 32,58 33,44 Z'],
    },
  },
  // Tonal has no adductors: the front inner thigh is drawn as glutes, which Tonal counts it as.
  glutes: {
    front: { side: ['M43,100 L49.5,101.5 L49.5,113 L47.6,126 Z'] },
    back: { side: ['M35,98 C40,95 46,96 49.5,98 L49.5,116 C44,120 37,119 35,113 Z'] },
  },
  hamstrings: {
    back: {
      side: [
        'M35,121 L42,121 L42,147 C40,150 38,150 37,146 C35,138 35,130 35,121 Z',
        'M43.5,121 L48,121 L47,146 C46,149 44.5,149 43.5,147 Z',
      ],
    },
  },
  calves: {
    front: { side: ['M38,158 L45,158 L44,186 L40,186 Z'] },
    back: {
      side: [
        'M37,159 C39,156 42,156 43,159 L42,181 C41,184 39,184 38,181 Z',
        'M43.5,159 C45,156 47,157 47,160 L45.5,182 C45,184 43.5,184 43.5,182 Z',
      ],
    },
  },
};

/** What is not a muscle, the same front and back: head and neck, then a side's hand, knee and foot, mirrored. */
const BODY: Shape = {
  center: [
    'M50,4 C56,4 60,9 60,15 C60,21 56,26 50,26 C44,26 40,21 40,15 C40,9 44,4 50,4 Z',
    'M45,24 L55,24 L56,31 L44,31 Z',
  ],
  side: [
    'M16,95 L25,95 L24,104 C22,108 17,108 15,104 Z',
    'M37,150 L46,150 L45.5,156 L38,156 Z',
    'M39,189 L45,189 L46,199 L36,199 Z',
  ],
};

const MIRROR = 'matrix(-1 0 0 1 100 0)';

function Paths({ shape, className }: { shape: Shape; className?: string }) {
  return (
    <>
      {shape.center?.map((d) => (
        <path key={d} className={className} d={d} />
      ))}
      {shape.side?.map((d) => (
        <Fragment key={d}>
          <path className={className} d={d} />
          <path className={className} d={d} transform={MIRROR} />
        </Fragment>
      ))}
    </>
  );
}

/** The levels, in the order their tag groups are shown. */
const LEVEL_TEXT: Record<Level, string> = { fresh: 'Fresh', recovering: 'Recovering', fatigued: 'Fatigued' };

const BASIS_TEXT: Record<MuscleBasis, string> = {
  recorded: 'recorded sets',
  effort: 'from effort',
  heartRate: 'from heart rate',
  duration: 'from duration',
};

const setsText = (sets: number) => `${sets} ${sets === 1 ? 'set' : 'sets'}`;
/** The browser-local day a workout started, as "Jun 8". */
const workoutDay = (iso: string) => {
  const d = new Date(iso);
  return formatDay(`${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`);
};

/** The muscle shown first: the most loaded one. */
const mostLoaded = (data: MuscleMap): MuscleId =>
  data.muscles.reduce<MuscleLoad | undefined>((best, m) => (!best || m.sets > best.sets ? m : best), undefined)?.id ??
  'chest';

/**
 * The muscle load map: a front and a back figure with each muscle shaded by the level the server
 * gives it, the muscles listed as tags under Fresh, Recovering and Fatigued, a muscle chosen by
 * click or keyboard on either, and the workouts that loaded it. Every figure comes from the server
 * as given.
 */
export function MuscleMapCard({ data }: { data: MuscleMap }) {
  const [picked, setPicked] = useState<MuscleId>(() => mostLoaded(data));
  const chosen = data.muscles.find((m) => m.id === picked);
  const onKey = (id: MuscleId) => (e: KeyboardEvent<SVGGElement>) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      setPicked(id);
    }
  };

  const figure = (view: View) => (
    <svg className="muscle-figure" viewBox="0 0 100 210" width="100%" role="group" aria-label={`${view === 'front' ? 'Front' : 'Back'} of the body`}>
      <Paths shape={BODY} className="body" />
      {data.muscles.map((m) => {
        const shape = SHAPES[m.id][view];
        if (!shape) return null;
        return (
          <g
            key={m.id}
            className={`muscle ${m.level}`}
            tabIndex={0}
            role="button"
            aria-pressed={m.id === picked}
            aria-label={`${m.label}: ${setsText(m.sets)}, ${m.level}`}
            onClick={() => setPicked(m.id)}
            onKeyDown={onKey(m.id)}
          >
            <Paths shape={shape} />
          </g>
        );
      })}
    </svg>
  );

  return (
    <section className="card muscles" aria-label="Muscle load">
      <h2 className="label">Muscle load</h2>
      <p className="note">An estimate from the last four days of workouts.</p>
      <div className="muscle-figures">
        {figure('front')}
        {figure('back')}
      </div>
      <div className="muscle-levels">
        {(Object.keys(LEVEL_TEXT) as Level[]).map((level) => {
          const muscles = data.muscles.filter((m) => m.level === level);
          return (
            <div key={level} className="muscle-level" role="group" aria-label={LEVEL_TEXT[level]}>
              <h3 className="label">{LEVEL_TEXT[level]}</h3>
              {muscles.length === 0 ? (
                <p className="note">None</p>
              ) : (
                <div className="muscle-tags">
                  {muscles.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      className={`muscle-tag ${level}`}
                      aria-pressed={m.id === picked}
                      onClick={() => setPicked(m.id)}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
      {chosen && (
        <div className="muscle-detail">
          <p className="muscle-head">
            <span>{chosen.label}</span>
            <span className="note">{setsText(chosen.sets)}</span>
          </p>
          {chosen.workouts.length === 0 ? (
            <p className="note">No workouts in the last four days</p>
          ) : (
            <ul className="muscle-workouts">
              {chosen.workouts.map((w) => (
                <li key={w.id}>
                  <div className="cardio-workout-name">
                    <span>{w.name}</span>
                    <span className="note">{`${workoutDay(w.startedAt)} · ${w.sourceLabel} · ${BASIS_TEXT[w.basis]}`}</span>
                  </div>
                  <span className="chip">{w.sets}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
