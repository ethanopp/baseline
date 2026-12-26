import type { PelotonSection } from '../server/analytics/workouts';
import type { PerformanceMetric, PerformanceSlug } from '../server/sources/peloton';
import { niceStep, smoothPath } from './chart';

const METRIC_LABEL: Record<PerformanceSlug, { label: string; unit: string }> = {
  output: { label: 'Output', unit: 'W' },
  cadence: { label: 'Cadence', unit: 'rpm' },
  resistance: { label: 'Resistance', unit: '%' },
  heart_rate: { label: 'Heart rate', unit: 'bpm' },
};

// A performance chart's drawing box; the SVG scales to the sheet's width.
const W = 320;
const H = 120;
const PAD = { left: 8, right: 8, top: 14, bottom: 18 };

/**
 * One metric over the workout: its name, average and peak above a line from 0 to a round maximum
 * (the one gridline, labelled), with the start and end time below.
 */
function PerformanceChart({ metric }: { metric: PerformanceMetric }) {
  const { label, unit } = METRIC_LABEL[metric.slug];
  const values = metric.points.map(([, v]) => v);
  const peak = Math.max(...values);
  const average = values.reduce((a, b) => a + b, 0) / values.length;
  const t0 = metric.points[0]?.[0] ?? 0;
  const t1 = metric.points.at(-1)?.[0] ?? t0;
  const step = niceStep(Math.max(1, peak) / 2);
  const yMax = Math.ceil(Math.max(1, peak) / step) * step;
  const x = (t: number) => PAD.left + ((W - PAD.left - PAD.right) * (t - t0)) / Math.max(1, t1 - t0);
  const y = (v: number) => PAD.top + (H - PAD.top - PAD.bottom) * (1 - v / yMax);
  return (
    <figure className="sheet-chart">
      <figcaption className="sheet-chart-head">
        <span className="label">{label}</span>
        <span className="note">{`avg ${Math.round(average)} · peak ${Math.round(peak)} ${unit}`}</span>
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={`${label} over the workout, ${unit}`}>
        <line className="grid" x1={PAD.left} x2={W - PAD.right} y1={y(yMax)} y2={y(yMax)} />
        <line className="grid" x1={PAD.left} x2={W - PAD.right} y1={y(0)} y2={y(0)} />
        <text className="axis" x={PAD.left} y={y(yMax) - 3}>
          {yMax}
        </text>
        <path className="line" d={smoothPath(metric.points.map(([t, v]) => [x(t), y(v)]))} />
        <text className="axis" x={PAD.left} y={H - 4}>
          0 min
        </text>
        <text className="axis" x={W - PAD.right} y={H - 4} textAnchor="end">
          {`${Math.round((t1 - t0) / 60)} min`}
        </text>
      </svg>
    </figure>
  );
}

/**
 * A Peloton recording's part of the workout sheet: one chart per performance metric Peloton
 * reported for it (output, cadence, resistance, heart rate), or "No detail available".
 */
export function PelotonPerformance({ section }: { section: PelotonSection }) {
  return (
    <section className="sheet-performance" aria-label="Peloton performance">
      <h3 className="label">Performance</h3>
      {section.metrics.length === 0 ? (
        <p className="note">No detail available</p>
      ) : (
        section.metrics.map((m) => <PerformanceChart key={m.slug} metric={m} />)
      )}
    </section>
  );
}
