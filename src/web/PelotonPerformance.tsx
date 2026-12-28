import type { PelotonSection } from '../server/analytics/workouts';
import type { PerformanceMetric, PerformanceSlug } from '../server/sources/peloton';
import { ChartGuide, ChartTip, useChartTip } from './ChartTip';
import { niceStep, smoothPath, useChartSize } from './chart';

const METRIC_LABEL: Record<PerformanceSlug, { label: string; unit: string }> = {
  output: { label: 'Output', unit: 'W' },
  cadence: { label: 'Cadence', unit: 'rpm' },
  resistance: { label: 'Resistance', unit: '%' },
  heart_rate: { label: 'Heart rate', unit: 'bpm' },
};

// A performance chart draws at the sheet's width and this height; 320 is its width before it is measured.
const FALLBACK = { width: 320, height: 0 };
const H = 120;
const PAD = { left: 8, right: 8, top: 14, bottom: 18 };

/** Seconds into the workout as m:ss. */
const elapsed = (seconds: number) => {
  const s = Math.round(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/**
 * One metric over the workout: its name, average and peak above a line from 0 to a round maximum
 * (the one gridline, labelled), with the start and end time below.
 */
function PerformanceChart({ metric }: { metric: PerformanceMetric }) {
  const [{ width: W }, ref] = useChartSize<HTMLDivElement>(FALLBACK);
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
  const { active, svgProps } = useChartTip(
    metric.points.map(([t, v]) => ({ x: x(t), y: y(v), title: elapsed(t - t0), lines: [`${Math.round(v)} ${unit}`] })),
  );
  return (
    <figure className="sheet-chart">
      <figcaption className="sheet-chart-head">
        <span className="label">{label}</span>
        <span className="note">{`avg ${Math.round(average)} · peak ${Math.round(peak)} ${unit}`}</span>
      </figcaption>
      <div ref={ref} className="chart-box">
        <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={`${label} over the workout, ${unit}`} {...svgProps}>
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
          <ChartGuide point={active} height={H} />
        </svg>
        <ChartTip point={active} width={W} />
      </div>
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
