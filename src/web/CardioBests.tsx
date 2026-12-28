import type { PersonalBest } from '../server/analytics/cardio';
import type { Units } from '../server/settings';
import { ShowAllButton, useShortList } from './ShortList';
import { formatDay, formatPace } from './units';

/** A best's value: output as History shows it, pace in the person's units. */
const shownValue = (b: PersonalBest, units: Units) => (b.measure === 'output' ? `${Math.round(b.value)} kJ` : formatPace(b.value, units));

/**
 * Personal bests: each cardio type's best workout at each standard length, as the server picked
 * them, with its value, date and name, which opens its sheet when it has one; a long list is cut
 * (`useShortList`).
 */
export function PersonalBestsCard({ bests, units, onOpen }: { bests: readonly PersonalBest[]; units: Units; onOpen: (id: string) => void }) {
  const { rows, hidden, showAll } = useShortList(bests, 'bests');
  return (
    <section className="card cardio" aria-label="Personal bests">
      <h2 className="label">Personal bests</h2>
      <ul className="cardio-bests">
        {rows.map((b) => (
          <li key={`${b.key} ${b.length.label}`}>
            <span className="cardio-best-what">{`${b.label} · ${b.length.label}`}</span>
            <span className="cardio-best-value">{shownValue(b, units)}</span>
            <span className="cardio-best-when">
              {b.opens ? (
                <button type="button" className="text-button" onClick={() => onOpen(b.id)}>
                  {b.name}
                </button>
              ) : (
                <span>{b.name}</span>
              )}
              <span className="note">{formatDay(b.day)}</span>
            </span>
          </li>
        ))}
      </ul>
      <ShowAllButton hidden={hidden} count={bests.length} onClick={showAll} />
    </section>
  );
}
