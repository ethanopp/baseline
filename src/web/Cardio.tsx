import { useState } from 'react';
import { type CardioRangeId, FITNESS_METRICS, type FitnessMetricId, type FitnessTrend } from '../server/analytics/cardio';
import { seriesTone } from './chart';
import { SeriesPills, toggleShown } from './SeriesPills';
import { TrendChart } from './TrendChart';

/** What a metric's line needs, for the note shown when no type has enough workouts. */
const NEEDS: Record<FitnessMetricId, string> = {
  perBeat: 'with output and heart rate',
  output: 'with output',
  pace: 'with distance',
};

const percent = (n: number) => `${n > 0 ? '+' : ''}${Math.round(n)}%`;

/** The chart's height in px: what lets the page's middle row fit one screen (design.md, Layout). */
const CHART_HEIGHT = 150;

export type CardioViewProps = {
  data: FitnessTrend;
  range: CardioRangeId;
  metric: FitnessMetricId;
  /** The keys of the types the person has hidden. */
  hidden: readonly string[];
  onRange: (id: CardioRangeId) => void;
  onMetric: (id: FitnessMetricId) => void;
  onToggle: (key: string) => void;
};

/**
 * The fitness trend: a line per cardio workout type, as percent change from the range's first
 * point, with a pill to show or hide each, a range choice and a metric switch. Every number comes
 * from the server.
 */
export function CardioView({ data, range: rangeId, metric, hidden, onRange, onMetric, onToggle }: CardioViewProps) {
  const range = data.ranges.find((r) => r.id === rangeId) ?? data.ranges[0];
  if (!range) return null;
  const metricLabel = FITNESS_METRICS.find((m) => m.id === metric)?.label ?? metric;
  // The one list that gives each type its line and colour; the pills and the chart both read it.
  const lines = data.lines[range.id][metric].map((l) => {
    const i = data.types.findIndex((t) => t.key === l.key);
    return { key: l.key, label: data.types[i]?.label ?? l.key, tone: seriesTone(i), points: l.points };
  });
  const visible = lines.filter((l) => !hidden.includes(l.key));
  return (
    <section className="card cardio" aria-label="Fitness trend">
      <div className="strength-head">
        <h2 className="label">Fitness trend</h2>
        <div className="segmented" role="group" aria-label="Metric">
          {FITNESS_METRICS.map((m) => (
            <button key={m.id} type="button" aria-pressed={m.id === metric} onClick={() => onMetric(m.id)}>
              {m.label}
            </button>
          ))}
        </div>
        <select aria-label="Range" value={range.id} onChange={(e) => onRange(e.target.value as CardioRangeId)}>
          {data.ranges.map((r) => (
            <option key={r.id} value={r.id}>
              {r.label}
            </option>
          ))}
        </select>
      </div>
      {lines.length === 0 ? (
        <p className="note">{`Not enough cardio workouts ${NEEDS[metric]} in this range`}</p>
      ) : (
        <>
          {metric === 'pace' && <p className="note">Pace: lower is faster, so a falling line is an improvement</p>}
          <SeriesPills label="Workout types" lines={lines} shown={visible.map((l) => l.key)} onToggle={onToggle} />
          <TrendChart
            lines={visible}
            height={CHART_HEIGHT}
            format={percent}
            label={`${metricLabel}, percent change over ${range.label.toLowerCase()}${metric === 'pace' ? ', lower is faster' : ''}: ${visible.map((l) => l.label).join(', ')}`}
          />
        </>
      )}
    </section>
  );
}

/** The fitness trend with its chosen range, metric and hidden types, which only change what is shown. */
export function Cardio({ data }: { data: FitnessTrend }) {
  const [range, setRange] = useState<CardioRangeId>('90d');
  const [metric, setMetric] = useState<FitnessMetricId>('perBeat');
  // Hidden rather than shown, so a type that appears on switching range is shown.
  const [hidden, setHidden] = useState<readonly string[]>([]);
  return (
    <CardioView
      data={data}
      range={range}
      metric={metric}
      hidden={hidden}
      onRange={setRange}
      onMetric={setMetric}
      onToggle={(key) => setHidden((h) => toggleShown(h, key))}
    />
  );
}
