import { useState } from 'react';
import { PERSONAL_BESTS, type PersonalBest } from '../server/analytics/cardio';
import type { Units } from '../server/settings';
import { formatDay, formatPace } from './units';

/** A best's value: output as History shows it, pace in the person's units. */
const shownValue = (b: PersonalBest, units: Units) => (b.measure === 'output' ? `${Math.round(b.value)} kJ` : formatPace(b.value, units));

/**
 * Personal bests: each cardio type's best workout at each standard length, as the server picked
 * them, with its value, date and name, which opens its sheet when it has one. The first
 * PERSONAL_BESTS.visibleRows, then 'Show all'.
 */
export function PersonalBestsCard({ bests, units, onOpen }: { bests: readonly PersonalBest[]; units: Units; onOpen: (id: string) => void }) {
  const [showAll, setShowAll] = useState(false);
  const rows = showAll ? bests : bests.slice(0, PERSONAL_BESTS.visibleRows);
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
      {rows.length < bests.length && (
        <button type="button" className="text-button" onClick={() => setShowAll(true)}>
          {`Show all (${bests.length})`}
        </button>
      )}
    </section>
  );
}
