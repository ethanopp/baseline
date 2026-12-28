import { useState } from 'react';
import type { CardioRangeId, CardioSignal, CardioSignals } from '../server/analytics/cardio';
import { seriesTone } from './chart';
import { NOT_FILTERED } from './CardioStrip';
import { changeTone, formatChange } from './KpiBar';
import { TrendChart } from './TrendChart';

type Range = CardioSignals['ranges'][number];

const whole = (n: number) => String(Math.round(n));

/** Each chart's height in px: two fit one above the other in the page's quarter-width card (design.md, Layout). */
const CHART_HEIGHT = 56;
const over = (r: Range) => `over ${r.label.toLowerCase()}`;

function SignalBlock({ s, range }: { s: CardioSignal; range: Range }) {
  return (
    <section className="body-card" aria-label={s.label}>
      <div className="body-head">
        <h3 className="label">{s.label}</h3>
        {s.source && <span className="workout-source">from {s.source.label}</span>}
      </div>
      <div className="kpi">
        <p className="kpi-value">
          {Math.round(s.latest)}
          <span className="unit"> {s.unit}</span>
        </p>
        <p className={changeTone(s.change[range.id], s.tone)}>{formatChange(s.change[range.id], over(range))}</p>
      </div>
      <TrendChart
        lines={[{ key: s.id, label: s.label, tone: seriesTone(0), points: s.points.filter((p) => p.day >= range.since) }]}
        label={`${s.label} 4-week average ${over(range)}`}
        format={whole}
        valueText={(n) => `${whole(n)} ${s.unit}`}
        height={CHART_HEIGHT}
      />
    </section>
  );
}

export type CardioSignalsViewProps = {
  data: CardioSignals;
  range: CardioRangeId;
  onRange: (id: CardioRangeId) => void;
  /** A type is chosen on the page, which these body measures are not narrowed by: they say so. */
  unfiltered?: boolean;
};

/**
 * The Cardio page's body signals: resting heart rate and HRV as 4-week averages, one above the
 * other, and VO2 max only when a source has sent it. One range governs the card. Every number comes
 * from the server.
 */
export function CardioSignalsView({ data, range: rangeId, onRange, unfiltered = false }: CardioSignalsViewProps) {
  const range = data.ranges.find((r) => r.id === rangeId) ?? data.ranges[0];
  if (!range) return null;
  const vo2 = data.vo2Max;
  return (
    <section className="card body-card" aria-label="Body signals">
      <div className="body-head">
        <div>
          <h2 className="label">Body signals</h2>
          <p className="note">
            4-week average
            {unfiltered && <span className="tag">{` · ${NOT_FILTERED}`}</span>}
          </p>
        </div>
        <select aria-label="Range" value={range.id} onChange={(e) => onRange(e.target.value as CardioRangeId)}>
          {data.ranges.map((r) => (
            <option key={r.id} value={r.id}>
              {r.label}
            </option>
          ))}
        </select>
      </div>
      {vo2 && (
        <div className="kpi" aria-label="VO2 max">
          <p className="label">VO2 max</p>
          <p className="kpi-value">
            {vo2.latest.value.toFixed(1)}
            <span className="unit"> ml/kg/min</span>
          </p>
          <p className={changeTone(vo2.change[range.id])}>{formatChange(vo2.change[range.id], over(range))}</p>
        </div>
      )}
      <div className="cardio-signals">
        {data.signals.map((s) => (
          <SignalBlock key={s.id} s={s} range={range} />
        ))}
      </div>
    </section>
  );
}

/** The body signals card with its chosen range, which only changes what is shown. */
export function CardioSignalsCard({ data, unfiltered }: { data: CardioSignals; unfiltered?: boolean }) {
  const [range, setRange] = useState<CardioRangeId>('90d');
  return <CardioSignalsView data={data} range={range} onRange={setRange} unfiltered={unfiltered} />;
}
