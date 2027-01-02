import type { ScoreChange } from '../server/analytics/overview';
import { type CardRange, RANGES, type RangeId } from '../server/analytics/ranges';

/**
 * The page's one date filter, on the tab row: every dated chart and headline figure of the page
 * covers this range, and Workout History lists only its workouts (`Screen` in App.tsx holds the
 * choice). The year heatmap, the muscle map and the distance this year keep a period of their own.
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

/** The period a figure covers: "Last 90 days", or "All time". */
export const periodLabel = (r: CardRange) => (r.since === null ? r.label : `Last ${r.label.toLowerCase()}`);

/**
 * What a score's change is measured over: "over 90 days" from a reading before the chosen range, or
 * "since first reading" when there is none, as for all time (`changeOver` says which).
 */
export const changeSuffix = (r: Pick<CardRange, 'label'>, against: ScoreChange['against']) =>
  against === 'first' ? 'since first reading' : `over ${r.label.toLowerCase()}`;

/** What a total is compared with, for the chosen range: "vs prior 90d"; null for all time, which has no period before it. */
export const previousSuffix = (r: CardRange) => (r.since === null ? null : `vs prior ${r.id}`);
