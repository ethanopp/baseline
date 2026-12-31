import type { CardioPage } from '../server/analytics/cardio';
import type { RangeId } from '../server/analytics/ranges';
import type { Units } from '../server/settings';
import { periodLabel } from './DateFilter';
import { KpiTiles } from './KpiBar';

/** The tag on what the type filter does not narrow, shown while a type is chosen. */
export const NOT_FILTERED = 'Not filtered by type';

/**
 * The Cardio page's top row: the range's workout figures, each against the period before it and
 * narrowed to the chosen type, then the body figures, which no type narrows (tagged so while one is
 * chosen). Its title says the period and the type. Every figure comes from the server.
 */
export function CardioStrip({ data, range, units }: { data: CardioPage; range: RangeId; units: Units }) {
  const { filter } = data;
  const period = data.ranges.find((r) => r.id === range);
  if (!period) return null;
  const { workouts, body } = data.figures[range];
  const chosen = filter.types.find((t) => t.key === filter.type);
  const title = periodLabel(period);
  return (
    <section className="card kpis cardio-strip" aria-label={title}>
      <h2 className="label">{chosen ? `${title} · ${chosen.label}` : title}</h2>
      <KpiTiles tiles={workouts} range={period} units={units} />
      {body.length > 0 && (
        <div className="cardio-strip-body">
          <div className="cardio-strip-head">
            <h2 className="label">Body</h2>
            {chosen && <p className="tag">{NOT_FILTERED}</p>}
          </div>
          <KpiTiles tiles={body} range={period} units={units} />
        </div>
      )}
    </section>
  );
}
