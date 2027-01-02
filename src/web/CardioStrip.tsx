import type { CardioPage } from '../server/analytics/cardio';
import type { RangeId } from '../server/analytics/ranges';
import type { Units } from '../server/settings';
import { periodLabel } from './DateFilter';
import { KpiTiles } from './KpiBar';

/**
 * The Cardio page's top row: the range's workout figures, each against the period before it and
 * narrowed to the chosen type. Its title says the period and the type. Every figure comes from the
 * server.
 */
export function CardioStrip({ data, range, units }: { data: CardioPage; range: RangeId; units: Units }) {
  const { filter } = data;
  const period = data.ranges.find((r) => r.id === range);
  if (!period) return null;
  const chosen = filter.types.find((t) => t.key === filter.type);
  const title = periodLabel(period);
  return (
    <section className="card kpis cardio-strip" aria-label={title}>
      <h2 className="label">{chosen ? `${title} · ${chosen.label}` : title}</h2>
      <KpiTiles tiles={data.figures[range].workouts} range={period} units={units} />
    </section>
  );
}
