import { type CardRange, RANGES, type RangeId } from '../server/analytics/ranges';

/**
 * The page's one date filter, on the tab row: every dated chart of the page shows this range, and
 * Workout History lists only its workouts (`Screen` in App.tsx holds the choice). Figures for today,
 * the last 30 days and the year heatmap do not follow it.
 */
export function DateFilter({ range, onRange }: { range: RangeId; onRange: (id: RangeId) => void }) {
  return (
    <div className="segmented date-filter" role="group" aria-label="Date range">
      {RANGES.map((r) => (
        <button key={r.id} type="button" aria-pressed={r.id === range} onClick={() => onRange(r.id)}>
          {r.label}
        </button>
      ))}
    </div>
  );
}

/** What a change is measured over, for the chosen range: "over 90 days", or "since first reading" for all time. */
export const changeSuffix = (r: CardRange) => (r.since === null ? 'since first reading' : `over ${r.label.toLowerCase()}`);
