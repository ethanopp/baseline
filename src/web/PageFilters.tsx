import { useQuery } from '@tanstack/react-query';
import type { CardioPage } from '../server/analytics/cardio';
import type { RangeId } from '../server/analytics/ranges';
import { BODY_REGIONS, type Region } from '../server/muscles';
import type { CardioFamily } from '../server/workout-types';
import { queries } from './api';
import { DateFilter } from './DateFilter';
import { useShown } from './Loaded';
import type { View } from './pages';

/** A page's segmented filter: All (null), then each option; the pressed one is `value`. */
function FilterButtons<K extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly { key: K; label: string }[];
  value: K | null;
  onChange: (key: K | null) => void;
}) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {[{ key: null, label: 'All' }, ...options].map((o) => (
        <button key={o.key ?? 'all'} type="button" aria-pressed={o.key === value} onClick={() => onChange(o.key)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/**
 * The Cardio page's type filter: All, then each family with data (Run, Walk, Ride), in the server's
 * order. The pressed one is the type the server applied. Absent with fewer than two types, as there
 * is nothing to choose.
 */
export function CardioTypeFilter({ filter, onType }: { filter: CardioPage['filter']; onType: (type: CardioFamily | null) => void }) {
  if (filter.types.length < 2) return null;
  return <FilterButtons label="Workout type" options={filter.types} value={filter.type} onChange={onType} />;
}

type CardioTypeProps = { type: CardioFamily | null; onType: (type: CardioFamily | null) => void };

/** The type filter from the page's own read: a type that could not be read leaves it in place, as the cards. */
function CardioTypes({ type, onType }: CardioTypeProps) {
  const shown = useShown([useQuery(queries.cardio(type))]);
  return shown ? <CardioTypeFilter filter={shown[0].filter} onType={onType} /> : null;
}

type StrengthRegionProps = { region: Region | null; onRegion: (region: Region | null) => void };

/** The Strength page's body region filter: All, Upper, Lower, Core; always there, as the regions are fixed. */
export function StrengthRegionFilter({ region, onRegion }: StrengthRegionProps) {
  const options = BODY_REGIONS.map((r) => ({ key: r.id, label: r.label }));
  return <FilterButtons label="Body region" options={options} value={region} onChange={onRegion} />;
}

/**
 * What narrows the page, at the end of the tab row: on Cardio the workout type, on Strength the body
 * region, then the date filter.
 */
export function PageFilters({
  view,
  range,
  onRange,
  type,
  onType,
  region,
  onRegion,
}: CardioTypeProps & StrengthRegionProps & { view: View; range: RangeId; onRange: (id: RangeId) => void }) {
  return (
    <div className="page-filters">
      {view === 'cardio' && <CardioTypes type={type} onType={onType} />}
      {view === 'strength' && <StrengthRegionFilter region={region} onRegion={onRegion} />}
      <DateFilter range={range} onRange={onRange} />
    </div>
  );
}
