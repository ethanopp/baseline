import { type ComponentProps, useState } from 'react';
import type { BodyMeasure, BodyPage } from '../server/analytics/body';
import type { CardRange, RangeId } from '../server/analytics/ranges';
import type { Units } from '../server/settings';
import type { ChosenTip } from './ChartTip';
import { seriesTone } from './chart';
import { changeSuffix } from './DateFilter';
import { changeTone, formatChange } from './KpiBar';
import { daysOf, TrendChart } from './TrendChart';
import { toUnits } from './units';

/** One decimal, without a trailing ".0" on the axis. */
const tick = (n: number) => String(Number(n.toFixed(1)));

/** A measure's value in the unit it is shown in: kg follows the units setting, percent stays. */
const shownValue = (m: BodyMeasure, v: number, units: Units) => (m.unit === 'kg' ? toUnits(v, units) : v);
const shownUnit = (m: BodyMeasure, units: Units) => (m.unit === 'kg' ? units : '%');

/** A measure's change over the range, worded. */
function changeLine(m: BodyMeasure, range: CardRange): string {
  const { change, against } = m.change[range.id];
  return formatChange(change, changeSuffix(range, against), m.changeUnit);
}

function summary(m: BodyMeasure, points: { value: number }[], range: CardRange, unit: string): string {
  if (points.length === 0) return '';
  const values = points.map((p) => p.value);
  const count = `${points.length} ${points.length === 1 ? 'reading' : 'readings'}`;
  const span = `${Math.min(...values).toFixed(1)}–${Math.max(...values).toFixed(1)} ${unit}`;
  return `${count} · ${span} · ${changeLine(m, range)}`;
}

type Points = { day: string; value: number }[];

/** One measure's card. `points` are all its readings, in the person's units; `shown` those in the range. */
function MeasureCard({
  m,
  units,
  range,
  points,
  shown,
  shared,
}: {
  m: BodyMeasure;
  units: Units;
  range: CardRange;
  points: Points;
  shown: Points;
  shared: ComponentProps<typeof TrendChart>['shared'];
}) {
  const unit = shownUnit(m, units);
  const latest = points.at(-1);
  return (
    <section className="card body-card" aria-label={m.label}>
      <div className="body-figures">
        <div className="card-head">
          <h2 className="label">{m.label}</h2>
          {m.source && <span className="workout-source">from {m.source.label}</span>}
        </div>
        <div className="kpi">
          <p className="kpi-value">
            {latest ? latest.value.toFixed(1) : '—'}
            <span className="unit"> {unit}</span>
          </p>
          <p className={changeTone(m.change[range.id].change, m.tone)}>{changeLine(m, range)}</p>
        </div>
        <p className="note">{summary(m, shown, range, unit)}</p>
      </div>
      <TrendChart
        lines={[{ key: m.id, label: m.label, tone: seriesTone(0), points: shown }]}
        label={`${m.label} over ${range.label.toLowerCase()}`}
        format={tick}
        valueText={(n) => `${n.toFixed(1)} ${unit}`}
        minStep={0.1}
        height="fill"
        shared={shared}
      />
    </section>
  );
}

/**
 * The Body page: one full-width trend card per body measure the scale reports, weight first, the
 * cards sharing the window's height, mass in the person's units, each over the page's range. The
 * charts are spaced over the same days, every day any of them has a reading, and show the same day's
 * values, whichever one it was chosen on. While there is no measure but weight, a card above them says
 * so. Every number comes from the server.
 */
export function Body({ data, units, range: rangeId }: { data: BodyPage; units: Units; range: RangeId }) {
  const tip = useState<ChosenTip>(null);
  const range = data.ranges.find((r) => r.id === rangeId);
  if (!range) return null;
  const cards = data.measures.map((m) => {
    const points = m.points.map((p) => ({ day: p.day, value: shownValue(m, p.value, units) }));
    return { m, points, shown: points.filter((p) => range.since === null || p.day >= range.since) };
  });
  const shared = { days: daysOf(cards.map((c) => ({ points: c.shown }))), tip };
  return (
    <>
      {data.measures.every((m) => m.id === 'weight') && (
        <section className="card body-card" aria-label="Body composition">
          <h2 className="label">Body composition</h2>
          <p className="note">Body fat, muscle mass and bone mass appear here once your scale reports them.</p>
        </section>
      )}
      {cards.length > 0 && (
        <div className="body-grid fill-height">
          {cards.map((c) => (
            <MeasureCard key={c.m.id} {...c} units={units} range={range} shared={shared} />
          ))}
        </div>
      )}
    </>
  );
}
