import { type KeyboardEvent, type PointerEvent, useState } from 'react';
import { nearestIndex } from './chart';

/**
 * One point a chart can show the values of: where it is, in the chart's pixels (its viewBox is its
 * measured size, so these are CSS px from the chart's top left), and what it says.
 */
export type TipPoint = { x: number; y: number; title: string; lines: string[] };

/** A point's text on one line, as a screen reader hears it: "Jun 1: 72 kg". */
export const tipLabel = (p: Pick<TipPoint, 'title' | 'lines'>) =>
  p.lines.length > 0 ? `${p.title}: ${p.lines.join(', ')}` : p.title;

/**
 * Which of a chart's points shows its values: the one nearest the pointer as it moves, a tap on a
 * touch screen (it stays until the next tap or focus leaves), and with `keyboard` the chart takes
 * focus, shows its newest point and moves with the arrow keys, Home and End. Spread `svgProps` on the
 * chart's svg. A chart whose points are already focusable (`keyboard: false`) calls `show` and `hide`
 * from them. Nothing here clicks: a chart's click keeps doing what it did.
 */
export function useChartTip(points: readonly TipPoint[], { keyboard = true }: { keyboard?: boolean } = {}) {
  const [index, setIndex] = useState<number | null>(null);
  const active = index === null ? null : (points[index] ?? null);
  const show = (i: number) => setIndex(i);
  const hide = () => setIndex(null);
  const at = (e: PointerEvent<SVGSVGElement>) => {
    const i = nearestIndex(
      points.map((p) => p.x),
      e.clientX - e.currentTarget.getBoundingClientRect().left,
    );
    if (i !== -1) setIndex(i);
  };
  const last = points.length - 1;
  const onKeyDown = (e: KeyboardEvent<SVGSVGElement>) => {
    const to = (i: number) => ({ ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: last })[e.key];
    const next = to(index ?? last);
    if (next === undefined || last < 0) return;
    e.preventDefault();
    setIndex(Math.min(last, Math.max(0, next)));
  };
  const svgProps = {
    onPointerMove: at,
    onPointerDown: at,
    // A finger lifting also leaves; only a mouse leaving hides the tip.
    onPointerLeave: (e: PointerEvent<SVGSVGElement>) => {
      if (e.pointerType === 'mouse') hide();
    },
    ...(keyboard && {
      tabIndex: 0,
      // A click focuses too, after the pointer has chosen its point: keep that one.
      onFocus: () => setIndex((i) => i ?? (last < 0 ? null : last)),
      onBlur: hide,
      onKeyDown,
    }),
  };
  return { active, show, hide, svgProps };
}

/** Half of `.chart-tip`'s max-width. */
const TIP_HALF = 110;

/**
 * The values of the chosen point, in a small box over the chart just above the point, kept inside
 * the chart's `width`. Put it in the chart's `.chart-box`. It never takes the pointer, and a screen
 * reader hears each new point.
 */
export function ChartTip({ point, width }: { point: TipPoint | null; width: number }) {
  // Centred on the point, or held to the edge it is near (TIP_HALF is half the tip's widest, in styles.css).
  const shift = !point ? 0 : point.x < TIP_HALF ? 0 : point.x > width - TIP_HALF ? -100 : -50;
  return (
    <div
      className="chart-tip"
      aria-live="polite"
      hidden={!point}
      style={point ? { left: point.x, top: point.y, transform: `translate(${shift}%, calc(-100% - 10px))` } : undefined}
    >
      {point && (
        <>
          <span className="chart-tip-title">{point.title}</span>
          {point.lines.map((l, i) => (
            // Lines can repeat (two series at one value); their order is fixed.
            <span key={i}>{l}</span>
          ))}
        </>
      )}
    </div>
  );
}

/** The chart-side mark of the chosen point: a faint line down the chart and a ring on the point. */
export function ChartGuide({ point, height }: { point: TipPoint | null; height: number }) {
  if (!point) return null;
  return (
    <g className="chart-guide" aria-hidden="true">
      <line x1={point.x} x2={point.x} y1={0} y2={height} />
      <circle cx={point.x} cy={point.y} r={5} />
    </g>
  );
}
