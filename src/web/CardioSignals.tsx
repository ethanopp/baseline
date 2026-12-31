import type { CardioSignal, CardioSignals } from '../server/analytics/cardio';
import { type CardRange, inRange, type RangeId } from '../server/analytics/ranges';
import { seriesTone } from './chart';
import { NOT_FILTERED } from './CardioStrip';
import { changeSuffix } from './DateFilter';
import { changeTone, formatChange } from './KpiBar';
import { TrendChart } from './TrendChart';

const whole = (n: number) => String(Math.round(n));

/** Each chart's height in px: two fit one above the other in the page's quarter-width card (design.md, Layout). */
const CHART_HEIGHT = 68;

function SignalBlock({ s, range }: { s: CardioSignal; range: CardRange }) {
  const points = inRange(s.points, range.since);
  const latest = points.at(-1);
  return (
    <section className="body-card" aria-label={s.label}>
      <div className="card-head">
        <h3 className="label">{s.label}</h3>
        {s.source && <span className="workout-source">from {s.source.label}</span>}
      </div>
      <div className="kpi">
        <p className="kpi-value">
          {latest ? whole(latest.value) : '—'}
          {latest && <span className="unit"> {s.unit}</span>}
        </p>
        <p className={changeTone(s.change[range.id], s.tone)}>{formatChange(s.change[range.id], changeSuffix(range))}</p>
      </div>
      <TrendChart
        lines={[{ key: s.id, label: s.label, tone: seriesTone(0), points }]}
        label={`${s.label} 4-week average over ${range.label.toLowerCase()}`}
        format={whole}
        valueText={(n) => `${whole(n)} ${s.unit}`}
        height={CHART_HEIGHT}
      />
    </section>
  );
}

/**
 * The Cardio page's body signals: resting heart rate and HRV as 4-week averages over a band for the
 * person's usual range (from the first day that has one), one above the other, and VO2 max only when a source has sent it, over the page's range. Every number comes from
 * the server. `unfiltered`: a type is chosen on the page, which these body measures are not narrowed
 * by, so they say so.
 */
export function CardioSignalsCard({ data, range: rangeId, unfiltered = false }: { data: CardioSignals; range: RangeId; unfiltered?: boolean }) {
  const range = data.ranges.find((r) => r.id === rangeId);
  if (!range) return null;
  const vo2 = data.vo2Max;
  const vo2Latest = vo2 && inRange([vo2.latest], range.since).at(-1);
  const banded = data.signals.some((s) => inRange(s.points, range.since).some((p) => p.range));
  return (
    <section className="card body-card" aria-label="Body signals">
      <div>
        <h2 className="label">Body signals</h2>
        <p className="note">
          {banded ? '4-week average · band: your usual range' : '4-week average'}
          {unfiltered && <span className="tag">{` · ${NOT_FILTERED}`}</span>}
        </p>
      </div>
      {vo2 && (
        <div className="kpi" aria-label="VO2 max">
          <p className="label">VO2 max</p>
          <p className="kpi-value">
            {vo2Latest ? vo2Latest.value.toFixed(1) : '—'}
            {vo2Latest && <span className="unit"> ml/kg/min</span>}
          </p>
          <p className={changeTone(vo2.change[range.id])}>{formatChange(vo2.change[range.id], changeSuffix(range))}</p>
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
