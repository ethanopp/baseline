import { useQuery } from '@tanstack/react-query';
import type { CardioPage } from '../server/analytics/cardio';
import type { RangeId } from '../server/analytics/ranges';
import type { CardioFamily } from '../server/workout-types';
import { queries } from './api';
import { DateFilter } from './DateFilter';
import { useShown } from './Loaded';
import type { View } from './pages';

/**
 * The Cardio page's type filter: All, then each family with data (Run, Walk, Ride), in the server's
 * order. The pressed one is the type the server applied. Absent with fewer than two types, as there
 * is nothing to choose.
 */
export function CardioTypeFilter({ filter, onType }: { filter: CardioPage['filter']; onType: (type: CardioFamily | null) => void }) {
  if (filter.types.length < 2) return null;
  return (
    <div className="segmented cardio-filter" role="group" aria-label="Workout type">
      {[{ key: null, label: 'All' }, ...filter.types].map((t) => (
        <button key={t.key ?? 'all'} type="button" aria-pressed={t.key === filter.type} onClick={() => onType(t.key)}>
          {t.label}
        </button>
      ))}
    </div>
  );
}

type CardioTypeProps = { type: CardioFamily | null; onType: (type: CardioFamily | null) => void };

/** The type filter from the page's own read: a type that could not be read leaves it in place, as the cards. */
function CardioTypes({ type, onType }: CardioTypeProps) {
  const shown = useShown([useQuery(queries.cardio(type))]);
  return shown ? <CardioTypeFilter filter={shown[0].filter} onType={onType} /> : null;
}

/** What narrows the page, at the end of the tab row: on Cardio the workout type, then the date filter. */
export function PageFilters({ view, range, onRange, type, onType }: CardioTypeProps & { view: View; range: RangeId; onRange: (id: RangeId) => void }) {
  return (
    <div className="page-filters">
      {view === 'cardio' && <CardioTypes type={type} onType={onType} />}
      <DateFilter range={range} onRange={onRange} />
    </div>
  );
}
