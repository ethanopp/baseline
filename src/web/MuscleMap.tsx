import { useState } from 'react';
import type { Level } from '../server/analytics/muscle-load';
import type { MuscleBasis, MuscleLoad, MuscleMap, ReadingSummary } from '../server/analytics/muscles';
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

/** A browser-local time as "Jun 8, 09:30". */
const readTime = (iso: string) =>
  `${workoutDay(iso)}, ${new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;

const ESTIMATE = 'an estimate from the last four days of workouts';

/** The card's one-line note: where its levels come from, as the server says. */
function readingNote(reading: ReadingSummary | null): string {
  if (!reading) return 'An estimate from the last four days of workouts.';
  const s = reading.sourceLabel;
  const read = reading.readAt ? `read ${readTime(reading.readAt)}` : '';
  if (reading.levels === 'reading') return `From ${s}, ${read}.`;
  if (reading.levels === 'mixed') return `From ${s}, ${read}. Muscles marked estimate have no ${s} reading and are ${ESTIMATE}.`;
  if (reading.state === 'none') return `${s} gave no muscle readiness reading, so this is ${ESTIMATE}.`;
  if (reading.state === 'stale') return `${s}'s reading, ${read}, is too old to use, so this is ${ESTIMATE}.`;
  return `${s}'s reading, ${read}, has none of these muscles, so this is ${ESTIMATE}.`;
}

/**
 * The muscle load map: a front and a back figure with each muscle shaded by the level the server
 * gives it, beside the muscles listed as tags under Fresh, Recovering and Fatigued. Choosing a
 * muscle by click or keyboard on either opens the workouts that loaded it; choosing it again closes
 * them. None is chosen at first (`initialMuscle` opens one). Every figure comes from the server as given,
 * levels and where they came from too: with the readiness source connected, a muscle shows its score,
 * or says it is an estimate.
 */
export function MuscleMapCard({ data, initialMuscle }: { data: MuscleMap; initialMuscle?: MuscleId }) {
  const [picked, setPicked] = useState<MuscleId | null>(initialMuscle ?? null);
  const pick = (id: MuscleId) => setPicked((p) => (p === id ? null : id));
  const chosen = data.muscles.find((m) => m.id === picked);
  const workouts = useShortList(chosen?.workouts ?? [], picked ?? '');
  const { reading } = data;
  /** The muscle's figure beside its level: the reading's score, or its sets (marked an estimate while a reading is expected). */
  const figure = (m: MuscleLoad) =>
    m.levelFrom === 'reading' ? `${reading?.sourceLabel} readiness ${m.score}` : setsText(m.sets);
  const estimated = (m: MuscleLoad) => reading !== null && m.levelFrom === 'estimate';
  const entries = data.muscles.map((m) => ({
    id: m.id,
    className: m.level,
    label: `${m.label}: ${figure(m)}, ${m.level}${estimated(m) ? ', estimate' : ''}`,
  }));

  return (
    <section className="card muscles" aria-label="Muscle load">
      <h2 className="label">Muscle load</h2>
      <p className="note">{readingNote(reading)}</p>
      <div className="muscle-body">
        <div className="muscle-figures">
          <BodyFigure view="front" muscles={entries} picked={picked} onPick={pick} />
          <BodyFigure view="back" muscles={entries} picked={picked} onPick={pick} />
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
                    {muscles.map((m) => {
                      // Marked only in a mixed map: otherwise the note already says where every level came from.
                      const marked = reading?.levels === 'mixed' && m.levelFrom === 'estimate';
                      return (
                        <button
                          key={m.id}
                          type="button"
                          className={`muscle-tag ${level}`}
                          aria-pressed={m.id === picked}
                          title={marked ? `No ${reading.sourceLabel} reading: ${ESTIMATE}` : undefined}
                          onClick={() => pick(m.id)}
                        >
                          {marked ? `${m.label} · estimate` : m.label}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
      {chosen && (
        <div className="muscle-detail">
          <p className="muscle-head">
            <span>{chosen.label}</span>
            <span className="note">
              {chosen.levelFrom === 'reading'
                ? `${figure(chosen)} · ${setsText(chosen.sets)}`
                : `${setsText(chosen.sets)}${estimated(chosen) ? ' · estimate' : ''}`}
            </span>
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
