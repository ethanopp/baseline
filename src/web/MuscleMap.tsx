import type { Level } from '../server/analytics/muscle-load';
import type { MuscleLoad, MuscleMap, ReadingSummary } from '../server/analytics/muscles';
import type { MuscleId } from '../server/muscles';
import { BodyFigure } from './BodyFigure';
import { formatDay } from './units';
import { type SheetPage, sheetPages } from './WorkoutSheet';

/** The levels, in the order their tag groups are shown. */
const LEVEL_TEXT: Record<Level, string> = { fresh: 'Fresh', recovering: 'Recovering', fatigued: 'Fatigued' };

const setsText = (sets: number) => `${sets} ${sets === 1 ? 'set' : 'sets'}`;
/** The browser-local day of a time, as "Jun 8". */
const dayOf = (iso: string) => {
  const d = new Date(iso);
  return formatDay(`${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`);
};

/** A browser-local time as "Jun 8, 09:30". */
const readTime = (iso: string) =>
  `${dayOf(iso)}, ${new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;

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
 * muscle by click or keyboard on either opens the workout sheet on the workouts that count toward its
 * load (`onOpen`, with `sheetPages`); one with none that has a sheet opens nothing. Every figure comes
 * from the server as given, levels and where they came from too: with the readiness source connected,
 * a muscle shows its score, or says it is an estimate.
 */
export function MuscleMapCard({ data, onOpen }: { data: MuscleMap; onOpen?: (pages: SheetPage[]) => void }) {
  const pick = (id: MuscleId) => onOpen?.(sheetPages(data.muscles.find((m) => m.id === id)?.workouts ?? []));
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
                      // Marked only in a mixed map: otherwise the note already says where every level came from.
                      const marked = reading?.levels === 'mixed' && m.levelFrom === 'estimate';
                      return (
                        <button
                          key={m.id}
                          type="button"
                          className={`muscle-tag ${level}`}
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
    </section>
  );
}
