import { useState } from 'react';
import type { Level } from '../server/analytics/muscle-load';
import type { MuscleBasis, MuscleLoad, MuscleMap } from '../server/analytics/muscles';
import type { MuscleId } from '../server/muscles';
import { BodyFigure } from './BodyFigure';
import { ShowAllButton, useShortList } from './ShortList';
import { formatDay } from './units';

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
  const workouts = useShortList(chosen?.workouts ?? [], picked);
  const entries = data.muscles.map((m) => ({
    id: m.id,
    className: m.level,
    label: `${m.label}: ${setsText(m.sets)}, ${m.level}`,
  }));

  return (
    <section className="card muscles" aria-label="Muscle load">
      <h2 className="label">Muscle load</h2>
      <p className="note">An estimate from the last four days of workouts.</p>
      <div className="muscle-figures">
        <BodyFigure view="front" muscles={entries} picked={picked} onPick={setPicked} />
        <BodyFigure view="back" muscles={entries} picked={picked} onPick={setPicked} />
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
              {workouts.rows.map((w) => (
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
          <ShowAllButton hidden={workouts.hidden} count={chosen.workouts.length} onClick={workouts.showAll} />
        </div>
      )}
    </section>
  );
}
