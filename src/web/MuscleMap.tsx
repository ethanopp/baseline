import { type KeyboardEvent, useState } from 'react';
import type { MuscleBasis, MuscleLoad, MuscleMap } from '../server/analytics/muscles';
import type { MuscleId } from '../server/muscles';
import { formatDay } from './units';

type View = 'front' | 'back';

/**
 * A muscle's shape on one figure: `side` is drawn on the figure's left and mirrored to its right,
 * `center` is drawn once. Figures are 100 × 210, centred on x = 50. Drawn by hand for Baseline.
 */
type Shape = { side?: string; center?: string };

const SHOULDER = 'M30,35 C25,36 21,40 21,47 C25,46 29,44 32,41 Z';
const FOREARM = 'M18,79 L24,79 L20,102 L14,102 Z';

/**
 * Where every muscle is drawn, by view. The type makes a muscle added to MUSCLES fail the type
 * check here until it has a shape; a muscle drawn on both figures has both.
 */
const SHAPES: Record<MuscleId, Partial<Record<View, Shape>>> = {
  chest: { front: { side: 'M33,40 C38,37 46,37 49,39 L49,52 C44,55 37,55 32,51 Z' } },
  shoulders: { front: { side: SHOULDER }, back: { side: SHOULDER } },
  biceps: { front: { side: 'M22,49 C25,48 28,48 29,51 L26,66 C24,68 20,67 20,64 Z' } },
  triceps: { back: { side: 'M21,49 C25,48 28,49 29,52 L26,67 C24,69 20,68 20,64 Z' } },
  forearms: { front: { side: FOREARM }, back: { side: FOREARM } },
  abs: { front: { center: 'M44,56 L56,56 L55,90 C52,93 48,93 45,90 Z' } },
  obliques: { front: { side: 'M33,56 L42,57 L43,88 L35,86 C33,76 32,66 33,56 Z' } },
  quads: { front: { side: 'M35,114 L46,117 L45,150 C43,154 39,154 38,150 C35,138 34,126 35,114 Z' } },
  adductors: { front: { side: 'M47,117 L49.5,117 L49,140 L46,134 Z' } },
  traps: { back: { center: 'M43,28 L57,28 L66,36 L56,46 L50,52 L44,46 L34,36 Z' } },
  lats: { back: { side: 'M33,44 L45,51 L46,74 L38,82 C34,72 32,58 33,44 Z' } },
  lowerBack: { back: { center: 'M44,78 L56,78 L58,96 L42,96 Z' } },
  glutes: { back: { side: 'M34,99 L49,99 L49,118 C43,122 36,120 34,114 Z' } },
  hamstrings: { back: { side: 'M35,123 L47,123 L46,152 C44,156 39,156 38,152 C36,142 35,132 35,123 Z' } },
  calves: {
    front: { side: 'M39,166 L45,166 L44,192 L41,192 Z' },
    back: { side: 'M38,162 C41,158 45,158 46,162 L45,184 C43,188 40,188 39,184 Z' },
  },
};

/** The body outline, the same front and back: head, neck and torso, then a side's arm and leg, mirrored. */
const BODY = {
  center: [
    'M50,4 C56,4 60,9 60,15 C60,21 56,26 50,26 C44,26 40,21 40,15 C40,9 44,4 50,4 Z',
    'M45,24 L55,24 L56,33 L44,33 Z',
    'M30,33 C40,29 60,29 70,33 L72,66 C71,84 69,100 67,114 L33,114 C31,100 29,84 28,66 Z',
  ],
  side: [
    'M30,34 C23,35 18,41 18,50 L16,78 C16,81 24,81 25,78 L29,56 Z',
    'M16,78 L25,78 L21,104 L13,104 Z',
    'M17,103 C20,103 21,106 20,111 C19,115 13,115 13,111 C12,106 14,103 17,103 Z',
    'M33,110 L50,112 L49,160 L47,200 C47,205 39,205 39,200 L36,160 C33,140 32,124 33,110 Z',
  ],
};

const MIRROR = 'matrix(-1 0 0 1 100 0)';

function Paths({ shape, className }: { shape: Shape; className?: string }) {
  return (
    <>
      {shape.center && <path className={className} d={shape.center} />}
      {shape.side && <path className={className} d={shape.side} />}
      {shape.side && <path className={className} d={shape.side} transform={MIRROR} />}
    </>
  );
}

const BASIS_TEXT: Record<MuscleBasis, string> = {
  recorded: 'recorded sets',
  effort: 'from effort',
  heartRate: 'from heart rate',
  default: 'estimated',
};
const TINT_TEXT = { none: 'fresh', light: 'light', strong: 'strong' } as const;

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
 * The muscle load map: a front and a back figure with each muscle tinted as the server says, a
 * muscle chosen by click or keyboard, and the workouts that loaded it. Every figure comes from the
 * server as given.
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
      {BODY.center.map((d) => (
        <path key={d} className="body" d={d} />
      ))}
      {BODY.side.map((d) => (
        <Paths key={d} shape={{ side: d }} className="body" />
      ))}
      {data.muscles.map((m) => {
        const shape = SHAPES[m.id][view];
        if (!shape) return null;
        return (
          <g
            key={m.id}
            className={`muscle ${m.tint}`}
            tabIndex={0}
            role="button"
            aria-pressed={m.id === picked}
            aria-label={`${m.label}: ${setsText(m.sets)}, ${TINT_TEXT[m.tint]}`}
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
