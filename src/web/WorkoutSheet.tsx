import { useEffect, useRef } from 'react';
import type { WorkoutDetail } from '../server/analytics/workouts';
import type { Units } from '../server/settings';
import type { WorkoutType } from '../server/workout-types';
import { formatDay, formatDistance, formatMinutes } from './units';

const TYPE_LABEL: Record<WorkoutType, string> = { strength: 'Strength', cardio: 'Cardio', other: 'Other' };

const MEASURE_LABEL: Record<WorkoutDetail['used'][number]['measure'], string> = {
  heartRate: 'Heart rate',
  calories: 'Calories',
  duration: 'Duration',
  distance: 'Distance',
  output: 'Output',
  effort: 'Effort',
};

type Measure = WorkoutDetail['used'][number]['measure'];

/** One figure in the person's units. */
function formatFigure(measure: Measure, value: number, units: Units): string {
  switch (measure) {
    case 'heartRate':
      return `${Math.round(value)} bpm`;
    case 'calories':
      return `${Math.round(value)} kcal`;
    case 'duration':
      return formatMinutes(value);
    case 'distance':
      return formatDistance(value, units);
    case 'output':
      return `${Math.round(value)} kJ`;
    case 'effort':
      return String(Math.round(value));
  }
}

/** "Peloton and Oura", "Peloton, Oura and Tonal". */
const andList = (names: string[]) =>
  names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;

/**
 * A workout's sheet (design.md: a modal sheet, full screen on a phone): which sources recorded it,
 * each measure's value with a grey "from X" tag and the other sources' own figures beside it, and
 * the person's split and merge as plain text buttons. Only the server's answer is shown; the
 * buttons wait while a request is under way.
 */
export function WorkoutSheet({
  detail,
  units,
  busy,
  error,
  onSplit,
  onMerge,
  onClose,
}: {
  detail: WorkoutDetail;
  units: Units;
  busy: boolean;
  /** Why the last split or merge was not saved; null when none failed. */
  error: string | null;
  onSplit: () => void;
  onMerge: (withId: string) => void;
  onClose: () => void;
}) {
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => close.current?.focus(), []);
  const rows = detail.used.filter((u) => u.value !== null);
  return (
    <div className="sheet-backdrop">
      <section
        className="card sheet"
        role="dialog"
        aria-modal="true"
        aria-label={detail.name}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onClose();
        }}
      >
        <h2 className="sheet-title">{detail.name}</h2>
        <p className="sheet-facts">
          <span>{formatDay(detail.day)}</span>
          <span className="chip">{TYPE_LABEL[detail.workoutType]}</span>
        </p>
        <p className="note">{`Recorded by ${andList(detail.sources.map((s) => s.label))}`}</p>
        <ul className="sheet-figures">
          {rows.map((u) => {
            const others = detail.members.filter((m) => m.source !== u.source && m.figures[u.column] !== null);
            return (
              <li key={u.measure} className="sheet-figure">
                <span className="label">{MEASURE_LABEL[u.measure]}</span>
                <span className="sheet-used">
                  <span className="reading">{formatFigure(u.measure, u.value as number, units)}</span>
                  {u.sourceLabel && <span className="sheet-from">{`from ${u.sourceLabel}`}</span>}
                </span>
                {others.length > 0 && (
                  <span className="sheet-others">
                    {others.map((m) => (
                      <span key={m.source}>
                        {`${m.sourceLabel}${m.imported ? ' (imported)' : ''}: ${formatFigure(u.measure, m.figures[u.column] as number, units)}`}
                      </span>
                    ))}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
        {detail.members.some((m) => m.imported) && (
          <p className="note">
            {`${andList(detail.members.filter((m) => m.imported).map((m) => m.sourceLabel))}: an imported copy, used only where no other source has a figure.`}
          </p>
        )}
        {detail.canSplit && (
          <button type="button" className="text-button" disabled={busy} onClick={onSplit}>
            Split into separate workouts
          </button>
        )}
        {detail.candidates.length > 0 && (
          <details className="sheet-merge">
            <summary className="text-button">Merge with…</summary>
            <ul className="sheet-candidates">
              {detail.candidates.map((c) => (
                <li key={c.id}>
                  <button type="button" className="text-button" disabled={busy} onClick={() => onMerge(c.id)}>
                    {`${c.name} · ${formatDay(c.day)} · ${andList(c.sources.map((s) => s.label))}`}
                  </button>
                </li>
              ))}
            </ul>
          </details>
        )}
        {error && (
          <p className="note failed" role="alert">
            {error}
          </p>
        )}
        <button type="button" ref={close} className="sheet-close" onClick={onClose}>
          Close
        </button>
      </section>
    </div>
  );
}
