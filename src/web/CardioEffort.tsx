import { type KeyboardEvent, useRef, useState } from 'react';
import type { CardioEffort, EffortStatus, EffortWeek } from '../server/analytics/cardio';
import type { RangeId } from '../server/analytics/ranges';
import { ChartGuide, ChartTip, type TipPoint, tipLabel, useChartTip } from './ChartTip';
import { niceStep, smoothPath, useChartSize } from './chart';
import { DATE_AXIS_HEIGHT, DateAxis } from './DateAxis';
import { RangeBand } from './RangeBand';
import { formatDay } from './units';
import { type SheetPage, sheetPages } from './WorkoutSheet';

const STATUS_TEXT: Record<EffortStatus, string> = {
  above: 'Above your usual range',
  within: 'Within your usual range',
  below: 'Below your usual range',
};

/** A week's dates, marked while it is in progress: "Jun 14 – Jun 20 · so far". */
const weekText = (w: EffortWeek) => `${formatDay(w.start)} – ${formatDay(w.end)}${w.inProgress ? ' · so far' : ''}`;
const whole = (n: number) => String(Math.round(n));

/** A week's values, as its tip shows them and its target is labelled: dates (`weekText`), effort and usual range. */
export const weekTip = (w: EffortWeek): Pick<TipPoint, 'title' | 'lines'> => ({
  title: weekText(w),
  lines: [`Effort ${whole(w.effort)}`, ...(w.range ? [`Usual ${whole(w.range.low)}–${whole(w.range.high)}`] : [])],
});

// The chart draws at its box's size; this is the size before it is measured (server rendering, tests).
const FALLBACK = { width: 320, height: 150 };
const PAD = { left: 8, right: 36, top: 10, bottom: DATE_AXIS_HEIGHT };

/**
 * The weekly cardio effort trend over the page's range (every week with a day in it): a line over the
 * person's usual range and a selected week, the latest at first (`initialWeek`, a week's start, selects
 * another). Choosing a week by click or Enter selects it and opens the workout sheet on its cardio and
 * strength workouts (`onOpen`, with `sheetPages`); a week with none that has a sheet opens nothing, and
 * the arrow keys move the selection without opening. Every figure comes from the server as given.
 */
export function CardioEffortCard({
  data,
  range,
  initialWeek,
  onOpen,
}: {
  data: CardioEffort;
  range: RangeId;
  initialWeek?: string;
  onOpen?: (pages: SheetPage[]) => void;
}) {
  // The chosen week's start; until one is chosen, the latest is shown.
  const [picked, setPicked] = useState<string | null>(initialWeek ?? null);
  const since = data.ranges.find((r) => r.id === range)?.since ?? null;
  const weeks = since === null ? data.weeks : data.weeks.filter((w) => w.end >= since);
  // A choice outside the range falls back to the latest week.
  const at = weeks.findIndex((w) => w.start === picked);
  const selected = at === -1 ? weeks.length - 1 : at;
  const week = weeks[selected];
  const maxHrNote = data.needsMaxHeartRate && (
    <p className="note">Set your max heart rate or birthday in Settings to score workouts from heart rate.</p>
  );
  if (!week)
    return (
      <section className="card cardio" aria-label="Cardio effort">
        <h2 className="label">Cardio effort</h2>
        {maxHrNote}
      </section>
    );

  const move = (i: number) => setPicked(weeks[i]?.start ?? null);
  const choose = (i: number) => {
    move(i);
    onOpen?.(sheetPages(weeks[i]?.workouts ?? []));
  };

  return (
    <section className="card cardio" aria-label="Cardio effort">
      <h2 className="label">Cardio effort</h2>
      {maxHrNote}
      <div className="cardio-head">
        <div>
          <p className="cardio-value">{whole(week.effort)}</p>
          <p className="note">{weekText(week)}</p>
        </div>
        <div className="cardio-usual">
          <p className="note">
            {week.range ? `Usual ${whole(week.range.low)}–${whole(week.range.high)}` : 'Usual range after 12 weeks'}
          </p>
          {week.status && <p className="cardio-status">{STATUS_TEXT[week.status]}</p>}
        </div>
      </div>
      <EffortChart weeks={weeks} selected={selected} onChoose={choose} onMove={move} />
    </section>
  );
}

/**
 * The weekly effort line over the usual range, drawn at its box's size, with the selected week
 * marked and each date the first day of its week. Each week is a target: a click or Enter chooses it
 * (`onChoose`), the arrow keys move to the next (`onMove`; only the selected week is a Tab stop, so years of
 * weeks are one stop), and hovering, tapping or focusing one shows its values.
 */
function EffortChart({
  weeks,
  selected,
  onChoose,
  onMove,
}: {
  weeks: EffortWeek[];
  selected: number;
  onChoose: (i: number) => void;
  onMove: (i: number) => void;
}) {
  const [{ width: W, height: H }, ref] = useChartSize<HTMLDivElement>(FALLBACK);
  const targets = useRef<(SVGRectElement | null)[]>([]);
  const count = weeks.length;
  const top = Math.max(1, ...weeks.flatMap((w) => [w.effort, w.range?.high ?? 0]));
  const step = niceStep(top / 3);
  const yMax = Math.ceil(top / step) * step;
  const ticks = Array.from({ length: Math.round(yMax / step) + 1 }, (_, i) => i * step);
  const plotW = W - PAD.left - PAD.right;
  const slot = plotW / count;
  const x = (i: number) => PAD.left + slot * (i + 0.5);
  const y = (v: number) => PAD.top + (H - PAD.top - PAD.bottom) * (1 - v / yMax);
  const tips = useChartTip(
    weeks.map((w, i) => ({ x: x(i), y: y(w.effort), ...weekTip(w) })),
    { keyboard: false },
  );

  const onKey = (i: number) => (e: KeyboardEvent<SVGRectElement>) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onChoose(i);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      const next = Math.min(count - 1, Math.max(0, i + (e.key === 'ArrowLeft' ? -1 : 1)));
      onMove(next);
      targets.current[next]?.focus();
    }
  };
  const week = weeks[selected];

  return (
    <div ref={ref} className="chart-box fill">
      <svg
        className="cardio-chart"
        viewBox={`0 0 ${W} ${H}`}
        width="100%"
        height="100%"
        role="group"
        aria-label={`Weekly cardio effort over the last ${count} weeks`}
        {...tips.svgProps}
      >
        {ticks.map((t) => (
          <g key={t}>
            <line className="grid" x1={PAD.left} x2={W - PAD.right} y1={y(t)} y2={y(t)} />
            <text className="axis" x={W - PAD.right + 6} y={y(t)} dominantBaseline="middle">
              {whole(t)}
            </text>
          </g>
        ))}
        <RangeBand points={weeks.map((w, i) => ({ x: x(i), range: w.range }))} y={y} />
        <path className="line" d={smoothPath(weeks.map((w, i) => [x(i), y(w.effort)]))} />
        <line className="marker" x1={x(selected)} x2={x(selected)} y1={PAD.top} y2={H - PAD.bottom} />
        {week && <circle className="dot" cx={x(selected)} cy={y(week.effort)} r={4} />}
        <DateAxis points={weeks.map((w, i) => ({ x: x(i), day: w.start }))} height={H} />
        <ChartGuide point={tips.active} height={H - PAD.bottom} />
        {weeks.map((w, i) => (
          <rect
            key={w.start}
            ref={(el) => {
              targets.current[i] = el;
            }}
            className="week-target"
            x={x(i) - slot / 2}
            y={0}
            width={slot}
            height={H}
            tabIndex={i === selected ? 0 : -1}
            role="button"
            aria-pressed={i === selected}
            aria-label={tipLabel(weekTip(w))}
            onClick={() => onChoose(i)}
            onKeyDown={onKey(i)}
            onFocus={() => tips.show(i)}
            onBlur={tips.hide}
          />
        ))}
      </svg>
      <ChartTip point={tips.active} width={W} />
    </div>
  );
}
