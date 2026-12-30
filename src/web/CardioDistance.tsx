import type { DistanceYear } from '../server/analytics/cardio';
import type { Units } from '../server/settings';
import { seriesTone } from './chart';
import { TrendChart } from './TrendChart';
import { distanceParts, formatDistance, toDistance } from './units';

/** The chart's height in px: what lets the page's bottom row fit one screen (design.md, Layout). */
const CHART_HEIGHT = 160;

/**
 * The distance covered since January 1, a line for this year and one for last year by the same day,
 * each named with its total so far. Every total comes from the server; only the unit is chosen here.
 */
export function DistanceCard({ years, units }: { years: readonly DistanceYear[]; units: Units }) {
  const lines = years.map(({ year, points }, i) => ({
    key: String(year),
    label: String(year),
    tone: seriesTone(i),
    // Converted before drawing, so the axis ticks are round in the person's unit.
    points: points.map((p) => ({ day: p.day, value: toDistance(p.value, units) })),
    total: formatDistance(points.at(-1)?.value ?? 0, units),
  }));
  const valueText = (n: number) => {
    const { value, unit } = distanceParts(n, units);
    return `${value} ${unit}`;
  };
  return (
    <section className="card cardio" aria-label="Distance this year">
      <div>
        <h2 className="label">Distance this year</h2>
        <p className="note">January 1 to today, against the same days of last year</p>
      </div>
      {lines.length === 0 ? (
        <p className="note">No workouts with distance this year, or by this day last year</p>
      ) : (
        <>
          <ul className="distance-years">
            {lines.map((l) => (
              <li key={l.key}>
                <span className={`series-dot ${l.tone}`} aria-hidden="true" />
                <span className="note">{l.label}</span>
                <span>{l.total}</span>
              </li>
            ))}
            {lines.length === 1 && <li className="note">No distance by this day last year</li>}
          </ul>
          <TrendChart
            lines={lines}
            height={CHART_HEIGHT}
            valueText={valueText}
            label={`Distance since January 1 in ${units === 'lb' ? 'miles' : 'km'}: ${lines.map((l) => l.label).join(' and ')}`}
          />
        </>
      )}
    </section>
  );
}
