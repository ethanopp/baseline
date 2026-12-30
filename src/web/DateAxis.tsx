import { nearestIndex } from './chart';
import { formatDay, formatMonth } from './units';

/** The height under a line chart's plot that its date labels take, in px: the chart's bottom padding. */
export const DATE_AXIS_HEIGHT = 22;

/** About one label per this many px, and never more than MAX_LABELS. */
const LABEL_EVERY = 80;
const MAX_LABELS = 6;
/** The widest label ("Jun 2024" at the axis text's size), and the least room between two, in px. */
const LABEL_WIDTH = 46;
const LABEL_GAP = 8;
/** Past this many days from first to last, a day alone no longer says which year: labels are months with their year. */
const DAYS_IN_YEAR = 366;

/** A charted day and where it is drawn, in px from the chart's left. */
export type DatePoint = { x: number; day: string };
export type DateTick = { x: number; day: string; text: string; anchor: 'start' | 'middle' };

/** A label is centred on its point, or starts at it when centring would cross the chart's left edge. */
const anchorOf = (x: number) => (x < LABEL_WIDTH / 2 ? 'start' : 'middle');
const leftOf = (x: number) => (anchorOf(x) === 'start' ? x : x - LABEL_WIDTH / 2);
const fits = (a: number, b: number) => leftOf(a) + LABEL_WIDTH + LABEL_GAP <= leftOf(b);

/**
 * Which of a chart's points get a date under them, from the points left to right: the first, the
 * last and evenly spaced ones between, each on a real point, so it is right for a chart spaced by
 * day and for one with an even step per point. A label that would crowd its neighbours is left out;
 * when even the first and last would, only the last stays.
 */
export function dateTicks(points: readonly DatePoint[]): DateTick[] {
  const first = points[0];
  const last = points.at(-1);
  if (!first || !last) return [];
  const span = last.x - first.x;
  const steps = Math.min(MAX_LABELS - 1, Math.max(1, Math.floor(span / LABEL_EVERY)));
  const xs = points.map((p) => p.x);
  const kept: DatePoint[] = fits(first.x, last.x) ? [first] : [];
  for (let i = 1; i < steps; i++) {
    const p = points[nearestIndex(xs, first.x + (span * i) / steps)];
    const before = kept.at(-1);
    if (p && before && fits(before.x, p.x) && fits(p.x, last.x)) kept.push(p);
  }
  const years = Date.parse(last.day) - Date.parse(first.day) > DAYS_IN_YEAR * 86_400_000;
  return [...kept, last].map(({ x, day }) => ({ x, day, text: years ? formatMonth(day) : formatDay(day), anchor: anchorOf(x) }));
}

/** The dates along the bottom of a line chart `height` px tall, whose bottom padding is DATE_AXIS_HEIGHT. */
export function DateAxis({ points, height }: { points: readonly DatePoint[]; height: number }) {
  return (
    <>
      {dateTicks(points).map((t) => (
        <text key={t.x} className="axis axis-date" x={t.x} y={height - 4} textAnchor={t.anchor}>
          {t.text}
        </text>
      ))}
    </>
  );
}
