import type { CardioPage } from '../server/analytics/cardio';
import type { Units } from '../server/settings';
import type { CardioFamily } from '../server/workout-types';
import { KpiTiles } from './KpiBar';

/** The tag on what the type filter does not narrow, shown while a type is chosen. */
export const NOT_FILTERED = 'Not filtered by type';

/**
 * The Cardio page's type filter: All, then each family with data (Run, Walk, Bike), in the server's order. The pressed
 * one is the type the server applied. Absent with fewer than two types, as there is nothing to choose.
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

/**
 * The Cardio page's top row: the type filter, then the last 30 days' workout figures, each against
 * the 30 days before and narrowed to the chosen type, then the body figures, which no type narrows
 * (tagged so while one is chosen). Every figure comes from the server.
 */
export function CardioStrip({ data, units, onType }: { data: CardioPage; units: Units; onType: (type: CardioFamily | null) => void }) {
  const { last30, filter } = data;
  const chosen = filter.types.find((t) => t.key === filter.type);
  return (
    <section className="card kpis cardio-strip" aria-label="Last 30 days">
      <CardioTypeFilter filter={filter} onType={onType} />
      <div className="kpi-section">
        <h2 className="label">{chosen ? `Last 30 days · ${chosen.label}` : 'Last 30 days'}</h2>
        <KpiTiles tiles={last30.workouts} units={units} />
      </div>
      {last30.body.length > 0 && (
        <div className="kpi-section">
          <div className="cardio-strip-head">
            <h2 className="label">Body</h2>
            {chosen && <p className="tag">{NOT_FILTERED}</p>}
          </div>
          <KpiTiles tiles={last30.body} units={units} />
        </div>
      )}
    </section>
  );
}
