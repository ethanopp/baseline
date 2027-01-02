import type { Level } from '../server/analytics/muscle-load';
import type { MuscleMap } from '../server/analytics/muscles';
import type { MuscleId } from '../server/muscles';
import { BodyFigure } from './BodyFigure';
import { type SheetPage, sheetPages } from './WorkoutSheet';

/** The levels, in the order their tag groups are shown. */
const LEVEL_TEXT: Record<Level, string> = { fresh: 'Fresh', recovering: 'Recovering', fatigued: 'Fatigued' };

/**
 * The muscle load map: a front and a back figure with each muscle shaded by the level the server
 * gives it, beside the muscles listed as tags under Fresh, Recovering and Fatigued. Choosing a
 * muscle by click or keyboard on either opens the workout sheet on the workouts that count toward its
 * load (`onOpen`, with `sheetPages`); one with none that has a sheet opens nothing. Levels, and where
 * they came from, are the server's as given. The card shows no figures: a muscle's label is its name and
 * level, with no score or set count and nothing on hover; only in a mixed map are the estimated muscles'
 * tags marked.
 */
export function MuscleMapCard({ data, onOpen }: { data: MuscleMap; onOpen?: (pages: SheetPage[]) => void }) {
  const pick = (id: MuscleId) => onOpen?.(sheetPages(data.muscles.find((m) => m.id === id)?.workouts ?? []));
  const { reading } = data;
  const entries = data.muscles.map((m) => ({ id: m.id, className: m.level, label: `${m.label}: ${m.level}` }));

  return (
    <section className="card muscles" aria-label="Muscle load">
      <h2 className="label">Muscle load</h2>
      <div className="muscle-body">
        <div className="muscle-figures">
          <BodyFigure view="front" muscles={entries} onPick={pick} />
          <BodyFigure view="back" muscles={entries} onPick={pick} />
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
                      // Marked only in a mixed map, where some muscles are read and some estimated.
                      const marked = reading?.levels === 'mixed' && m.levelFrom === 'estimate';
                      return (
                        <button
                          key={m.id}
                          type="button"
                          className={`muscle-tag ${level}`}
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
    </section>
  );
}
