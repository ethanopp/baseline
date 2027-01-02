import { useId } from 'react';
import type { ValueRange } from '../server/analytics/cardio';
import { ChartGuide, ChartTip, type TipPoint, type TipState, useChartTip } from './ChartTip';
import { niceStep, smoothPath, useChartSize } from './chart';
import { DATE_AXIS_HEIGHT, DateAxis } from './DateAxis';
import { RangeBand } from './RangeBand';
import { formatDay } from './units';

const whole = (n: number) => String(Math.round(n));

/** The closest two labelled axis ticks may be, in px, so a short chart's labels never crowd. */
const MIN_TICK_GAP = 18;

/**
 * One line of a trend chart: its readings, oldest first, each with the person's usual range that day
 * where the line has one, and its colour (a `seriesTone` class).
 */
export type ChartLine = {
  key: string;
  label: string;
  tone: string;
  points: { day: string; value: number; range?: ValueRange | null }[];
};

/** The size the chart is drawn at before it is measured (server rendering, tests). */
const FALLBACK = { width: 320, height: 160 };

/** Every day a line has a reading, oldest first. */
export const daysOf = (lines: readonly Pick<ChartLine, 'points'>[]) =>
  [...new Set(lines.flatMap((l) => l.points.map((p) => p.day)))].sort();

/**
 * A trend chart's tip points: one per day of `days` (by default, every day a shown line has a reading),
 * oldest first, at that day's highest point. Each says the day, then each line's value that day
 * (`valueText`), named by its line, with its line's colour, when there are several, and the usual range
 * under it where it has one, its low end by `format`. Each value that day is ringed. A day with no
 * reading says so, at `emptyY`.
 */
export function trendTips(
  lines: readonly ChartLine[],
  x: (day: string) => number,
  y: (value: number) => number,
  valueText: (n: number) => string,
  days: readonly string[] = daysOf(lines),
  emptyY = 0,
  format = valueText,
): TipPoint[] {
  const readings = new Map<string, (ChartLine['points'][number] & Pick<ChartLine, 'label' | 'tone'>)[]>();
  for (const l of lines)
    for (const p of l.points) {
      const on = readings.get(p.day);
      const reading = { ...p, label: l.label, tone: l.tone };
      if (on) on.push(reading);
      else readings.set(p.day, [reading]);
    }
  return days.map((day) => {
    const on = readings.get(day);
    if (!on) return { x: x(day), y: emptyY, title: formatDay(day), lines: ['No reading'], empty: true };
    const rings = on.map((p) => y(p.value));
    return {
      x: x(day),
      y: Math.min(...rings),
      rings,
      title: formatDay(day),
      lines: on.flatMap((p) => [
        lines.length > 1 ? { text: `${p.label} ${valueText(p.value)}`, tone: p.tone } : valueText(p.value),
        ...(p.range ? [`Usual ${format(p.range.low)}–${valueText(p.range.high)}`] : []),
      ]),
    };
  });
}

/**
 * One or more lines, spaced by day on one shared axis, with faint gridlines and dates under them, drawn as wide as its
 * card at `height` px, or, with 'fill', as tall as its box (`.chart-box.fill`, which takes the height
 * its card has left), so its axis text keeps its size on a phone and a computer. Each line draws in
 * its tone with a dot on its newest reading; a lone line without a band also gets a soft fill below it. `format`
 * writes the axis ticks; `minStep` is the smallest gap between them, so a series that barely moves
 * still shows its movement. Hover, a tap or focus shows a day's values, written by `valueText` (by
 * default `format`; give it the unit when the ticks have none). Points with a usual range get a band
 * behind the line, which the axis fits too.
 * `shared` lines several charts up: they are spaced over the same `days` and show the same day's values,
 * whichever of them it was chosen on. With no lines (every one hidden) it says so.
 */
export function TrendChart(props: TrendChartProps) {
  if (props.lines.length === 0) return <p className="note">Every line is hidden</p>;
  if (props.lines.every((l) => l.points.length === 0)) return <p className="note">No readings in this range</p>;
  return <TrendDrawing {...props} />;
}

type TrendChartProps = {
  lines: ChartLine[];
  label: string;
  format?: (n: number) => string;
  valueText?: (n: number) => string;
  minStep?: number;
  height?: number | 'fill';
  /** `days` is oldest first and has every day of `lines`; `tip` is the point chosen on any of the charts. */
  shared?: { days: readonly string[]; tip: TipState };
};

/** The chart itself, once there is a reading to draw. */
function TrendDrawing({
  lines,
  label,
  format = whole,
  valueText = format,
  minStep = 1,
  height = 160,
  shared,
}: TrendChartProps) {
  // React's ids carry characters a url(#…) reference may not survive.
  const fillId = `trend-fill-${useId().replace(/[^\w-]/g, '')}`;
  const [{ width: W, height: boxHeight }, ref] = useChartSize<HTMLDivElement>(FALLBACK);
  const fill = height === 'fill';
  const H = fill ? boxHeight : height;
  const PAD = { left: 8, right: 36, top: 10, bottom: DATE_AXIS_HEIGHT };
  const all = lines.flatMap((l) => l.points);
  const values = all.flatMap((p) => (p.range ? [p.value, p.range.low, p.range.high] : [p.value]));
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const step = niceStep(Math.max(minStep, (hi - lo) / 3));
  const yMin = Math.floor(lo / step) * step - (hi === lo ? step : 0);
  const yMax = Math.ceil(hi / step) * step + (hi === lo ? step : 0);
  const count = Math.round((yMax - yMin) / step) + 1;
  // On a short chart only every `every`th tick is drawn, so the labels keep MIN_TICK_GAP apart.
  const every = Math.max(1, Math.ceil(MIN_TICK_GAP / ((H - PAD.top - PAD.bottom) / Math.max(1, count - 1))));
  const ticks = Array.from({ length: count }, (_, i) => yMin + i * step).filter((_, i) => i % every === 0);
  const days = shared?.days ?? daysOf(lines);
  const t0 = Date.parse(days[0] ?? '');
  const span = Date.parse(days.at(-1) ?? '') - t0;
  const x = (day: string) =>
    PAD.left + (span > 0 ? ((Date.parse(day) - t0) / span) * (W - PAD.left - PAD.right) : (W - PAD.left - PAD.right) / 2);
  const y = (v: number) => PAD.top + (H - PAD.top - PAD.bottom) * (1 - (v - yMin) / (yMax - yMin));
  const bottom = H - PAD.bottom;
  // Not under a line with a band: the fill would hide where the band ends.
  const filled = lines.length === 1 && !all.some((p) => p.range);
  const { active, follows, svgProps } = useChartTip(trendTips(lines, x, y, valueText, days, (PAD.top + bottom) / 2, format), {
    shared: shared?.tip,
  });
  return (
    <div ref={ref} className={fill ? 'chart-box fill' : 'chart-box'}>
      <svg className="trend-chart" viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={label} {...svgProps}>
        {ticks.map((t) => (
          <g key={t}>
            <line className="grid" x1={PAD.left} x2={W - PAD.right} y1={y(t)} y2={y(t)} />
            <text className="axis" x={W - PAD.right + 6} y={y(t)} dominantBaseline="middle">
              {format(t)}
            </text>
          </g>
        ))}
        {lines.map((l) => (
          <RangeBand key={l.key} points={l.points.map((p) => ({ x: x(p.day), range: p.range }))} y={y} />
        ))}
        {lines.map((l) => {
          const pts = l.points.map((p): [number, number] => [x(p.day), y(p.value)]);
          const path = smoothPath(pts);
          const [first, last] = [pts[0], pts.at(-1)];
          if (!first || !last) return null;
          return (
            // The gradient sits inside the line's group so its stops take the line's colour.
            <g key={l.key} className={l.tone}>
              {filled && path && (
                <>
                  <defs>
                    <linearGradient id={fillId} x1="0" x2="0" y1="0" y2="1">
                      <stop offset="0" stopOpacity="0.35" />
                      <stop offset="1" stopOpacity="0" />
                    </linearGradient>
                  </defs>
                  <path className="area" fill={`url(#${fillId})`} d={`${path} L${last[0]},${bottom} L${first[0]},${bottom} Z`} />
                </>
              )}
              {path && <path className="line" d={path} />}
              <circle className="dot" cx={last[0]} cy={last[1]} r={3.5} />
            </g>
          );
        })}
        <DateAxis points={days.map((day) => ({ x: x(day), day }))} height={H} />
        <ChartGuide point={active} height={bottom} />
      </svg>
      <ChartTip point={active} width={W} follows={follows} />
    </div>
  );
}
