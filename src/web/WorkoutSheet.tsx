import { useEffect, useRef } from 'react';
import type { WorkoutDetail } from '../server/analytics/workouts';
import type { Units } from '../server/settings';
import type { PerformanceMetric, PerformanceSlug } from '../server/sources/peloton';
import type { WorkoutType } from '../server/workout-types';
import { niceStep, smoothPath } from './chart';
import { formatDay, formatDistance, formatMinutes } from './units';

const TYPE_LABEL: Record<WorkoutType, string> = { strength: 'Strength', cardio: 'Cardio', other: 'Other' };

const MEASURE_LABEL: Record<WorkoutDetail['used'][number]['measure'], string> = {
  heartRate: 'Heart rate',
  calories: 'Calories',
  duration: 'Duration',
  distance: 'Distance',
  output: 'Output',
  effort: 'Effort',
};

type Measure = WorkoutDetail['used'][number]['measure'];

/** One figure in the person's units. */
function formatFigure(measure: Measure, value: number, units: Units): string {
  switch (measure) {
    case 'heartRate':
      return `${Math.round(value)} bpm`;
    case 'calories':
      return `${Math.round(value)} kcal`;
    case 'duration':
      return formatMinutes(value);
    case 'distance':
      return formatDistance(value, units);
    case 'output':
      return `${Math.round(value)} kJ`;
    case 'effort':
      return String(Math.round(value));
  }
}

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

/** "Peloton and Oura", "Peloton, Oura and Tonal". */
const andList = (names: string[]) =>
  names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;

/**
 * A workout's sheet (design.md: a modal sheet, full screen on a phone): which sources recorded it,
 * each measure's value with a grey "from X" tag and the other sources' own figures beside it, a
 * Peloton recording's performance charts, and the person's split and merge as plain text buttons. Only the server's answer is shown; the
 * buttons wait while a request is under way.
 */
export function WorkoutSheet({
  detail,
  units,
  busy,
  error,
  onSplit,
  onMerge,
  onClose,
}: {
  detail: WorkoutDetail;
  units: Units;
  busy: boolean;
  /** Why the last split or merge was not saved; null when none failed. */
  error: string | null;
  onSplit: () => void;
  onMerge: (withId: string) => void;
  onClose: () => void;
}) {
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => close.current?.focus(), []);
  const rows = detail.used.filter((u) => u.value !== null);
  return (
    <div className="sheet-backdrop">
      <section
        className="card sheet"
        role="dialog"
        aria-modal="true"
        aria-label={detail.name}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onClose();
        }}
      >
        <h2 className="sheet-title">{detail.name}</h2>
        <p className="sheet-facts">
          <span>{formatDay(detail.day)}</span>
          <span className="chip">{TYPE_LABEL[detail.workoutType]}</span>
        </p>
        <p className="note">{`Recorded by ${andList(detail.sources.map((s) => s.label))}`}</p>
        <ul className="sheet-figures">
          {rows.map((u) => {
            const others = detail.members.filter((m) => m.source !== u.source && m.figures[u.column] !== null);
            return (
              <li key={u.measure} className="sheet-figure">
                <span className="label">{MEASURE_LABEL[u.measure]}</span>
                <span className="sheet-used">
                  <span className="reading">{formatFigure(u.measure, u.value as number, units)}</span>
                  {u.sourceLabel && <span className="sheet-from">{`from ${u.sourceLabel}`}</span>}
                </span>
                {others.length > 0 && (
                  <span className="sheet-others">
                    {others.map((m) => (
                      <span key={m.source}>
                        {`${m.sourceLabel}${m.imported ? ' (imported)' : ''}: ${formatFigure(u.measure, m.figures[u.column] as number, units)}`}
                      </span>
                    ))}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
        {detail.members.some((m) => m.imported) && (
          <p className="note">
            {`${andList(detail.members.filter((m) => m.imported).map((m) => m.sourceLabel))}: an imported copy, used only where no other source has a figure.`}
          </p>
        )}
        {detail.performance !== null && (
          <section className="sheet-performance" aria-label="Peloton performance">
            <h3 className="label">Performance</h3>
            {detail.performance.length === 0 ? (
              <p className="note">No detail available</p>
            ) : (
              detail.performance.map((m) => <PerformanceChart key={m.slug} metric={m} />)
            )}
          </section>
        )}
        {detail.canSplit && (
          <button type="button" className="text-button" disabled={busy} onClick={onSplit}>
            Split into separate workouts
          </button>
        )}
        {detail.candidates.length > 0 && (
          <details className="sheet-merge">
            <summary className="text-button">Merge with…</summary>
            <ul className="sheet-candidates">
              {detail.candidates.map((c) => (
                <li key={c.id}>
                  <button type="button" className="text-button" disabled={busy} onClick={() => onMerge(c.id)}>
                    {`${c.name} · ${formatDay(c.day)} · ${andList(c.sources.map((s) => s.label))}`}
                  </button>
                </li>
              ))}
            </ul>
          </details>
        )}
        {error && (
          <p className="note failed" role="alert">
            {error}
          </p>
        )}
        <button type="button" ref={close} className="sheet-close" onClick={onClose}>
          Close
        </button>
      </section>
    </div>
  );
}
