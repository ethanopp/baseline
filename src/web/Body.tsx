import { useState } from 'react';
import type { BodyMeasure, BodyPage } from '../server/analytics/body';
import type { RangeId } from '../server/analytics/ranges';
import type { Units } from '../server/settings';
import { seriesTone } from './chart';
import { changeTone, formatChange } from './KpiBar';
import { TrendChart } from './TrendChart';
import { toUnits } from './units';

type Range = BodyPage['ranges'][number];

/** One decimal, without a trailing ".0" on the axis. */
const tick = (n: number) => String(Number(n.toFixed(1)));

/** What a change is measured over, for the chosen range. */
const changeSuffix = (r: Range) => (r.since === null ? 'since first reading' : `over ${r.label.toLowerCase()}`);

/** A measure's value in the unit it is shown in: kg follows the units setting, percent stays. */
const shownValue = (m: BodyMeasure, v: number, units: Units) => (m.unit === 'kg' ? toUnits(v, units) : v);
const shownUnit = (m: BodyMeasure, units: Units) => (m.unit === 'kg' ? units : '%');

function summary(m: BodyMeasure, points: { value: number }[], range: Range, unit: string): string {
  if (points.length === 0) return '';
  const values = points.map((p) => p.value);
  const count = `${points.length} ${points.length === 1 ? 'reading' : 'readings'}`;
  const span = `${Math.min(...values).toFixed(1)}–${Math.max(...values).toFixed(1)} ${unit}`;
  return `${count} · ${span} · ${formatChange(m.change[range.id], changeSuffix(range), m.changeUnit)}`;
}

function MeasureCard({ m, units, range }: { m: BodyMeasure; units: Units; range: Range }) {
  const unit = shownUnit(m, units);
  const all = m.points.map((p) => ({ day: p.day, value: shownValue(m, p.value, units) }));
  const shown = range.since === null ? all : all.filter((p) => p.day >= (range.since ?? ''));
  const latest = all.at(-1);
  return (
    <section className="card body-card" aria-label={m.label}>
      <div className="body-head">
        <h2 className="label">{m.label}</h2>
        {m.source && <span className="workout-source">from {m.source.label}</span>}
      </div>
      <div className="kpi">
        <p className="kpi-value">
          {latest ? latest.value.toFixed(1) : '—'}
          <span className="unit"> {unit}</span>
        </p>
        <p className={changeTone(m.change[range.id], m.tone)}>
          {formatChange(m.change[range.id], changeSuffix(range), m.changeUnit)}
        </p>
      </div>
      <TrendChart
        lines={[{ key: m.id, label: m.label, tone: seriesTone(0), points: shown }]}
        label={`${m.label} over ${range.label.toLowerCase()}`}
        format={tick}
        valueText={(n) => `${n.toFixed(1)} ${unit}`}
        minStep={0.1}
        height="fill"
      />
      <p className="note">{summary(m, shown, range, unit)}</p>
    </section>
  );
}

export type BodyViewProps = { data: BodyPage; units: Units; range: RangeId; onRange: (id: RangeId) => void };

/**
 * The Body page: one trend card per body measure the scale reports, weight first, two to a row
 * (one on a phone), the rows sharing the window's height, mass in the person's units. One range governs every card. Every number comes
 * from the server.
 */
export function BodyView({ data, units, range: rangeId, onRange }: BodyViewProps) {
  const range = data.ranges.find((r) => r.id === rangeId) ?? data.ranges[0];
  if (!range) return null;
  return (
    <>
      <section className="card body-card" aria-label="Body composition">
        <div className="body-head">
          <h2 className="label">Body composition</h2>
          {data.measures.length > 0 && (
            <select aria-label="Range" value={range.id} onChange={(e) => onRange(e.target.value as RangeId)}>
              {data.ranges.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.label}
                </option>
              ))}
            </select>
          )}
        </div>
        {data.measures.every((m) => m.id === 'weight') && (
          <p className="note">Body fat, muscle mass and bone mass appear here once your scale reports them.</p>
        )}
      </section>
      {data.measures.length > 0 && (
        <div className="body-grid fill-height">
          {data.measures.map((m) => (
            <MeasureCard key={m.id} m={m} units={units} range={range} />
          ))}
        </div>
      )}
    </>
  );
}

/** The Body page with its chosen range, which only changes what is shown. */
export function Body({ data, units }: { data: BodyPage; units: Units }) {
  const [range, setRange] = useState<RangeId>('90d');
  return <BodyView data={data} units={units} range={range} onRange={setRange} />;
}
