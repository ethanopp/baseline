import {
  type Dispatch,
  type FocusEvent,
  type KeyboardEvent,
  type PointerEvent,
  type SetStateAction,
  useId,
  useRef,
  useState,
} from 'react';
import { nearestIndex } from './chart';

/**
 * One point a chart can show the values of: where it is, in the chart's pixels (its viewBox is its
 * measured size, so these are CSS px from the chart's top left), and what it says. The tip sits at `y`.
 * `rings` is the y of each value that day, one ring each; without it the ring goes on `y`. An `empty`
 * point is a day the chart has no value for: it is ringed nowhere.
 */
export type TipPoint = { x: number; y: number; title: string; lines: TipLine[]; rings?: number[]; empty?: boolean };

/** A row of a tip: plain text, or text keyed to a chart line, `tone` being that line's `seriesTone` class. */
export type TipLine = string | { text: string; tone: string };

/** A row's text. */
export const tipText = (l: TipLine) => (typeof l === 'string' ? l : l.text);

/** The point that shows its values, and the chart it was chosen on (its `useId`). */
export type ChosenTip = { index: number; by: string } | null;
/** Where the chosen point is held: a `useState<ChosenTip>`. */
export type TipState = [ChosenTip, Dispatch<SetStateAction<ChosenTip>>];

/** A point's text on one line, as a screen reader hears it: "Jun 1: 72 kg". */
export const tipLabel = (p: Pick<TipPoint, 'title' | 'lines'>) =>
  p.lines.length > 0 ? `${p.title}: ${p.lines.map(tipText).join(', ')}` : p.title;

/**
 * Which of a chart's points shows its values: the one nearest the pointer as it moves, a tap or a
 * sideways drag on a touch screen (it stays until the next tap or focus leaves; a touch that scrolls
 * the page is no tap and leaves none), and with `keyboard` the chart takes focus, shows its newest point and moves with
 * the arrow keys, Home and End. Spread `svgProps` on the chart's svg. A chart whose points are already
 * focusable (`keyboard: false`) calls `show` and `hide` from them. Nothing here clicks: a chart's click
 * keeps doing what it did.
 *
 * Each chart holds its own chosen point, unless the page holds one for several charts and passes it as
 * `shared`: then they all show the point chosen on any of them, so their `points` must be the same days
 * in the same order. A chart clears only a point chosen on it: when a press moves the focus from one
 * chart to the next, the first one's blur comes after the press has chosen, and must not undo it.
 * `follows` says the point was chosen on another chart.
 */
export function useChartTip(
  points: readonly TipPoint[],
  { keyboard = true, shared }: { keyboard?: boolean; shared?: TipState } = {},
) {
  const by = useId();
  const own = useState<ChosenTip>(null);
  const [chosen, setChosen] = shared ?? own;
  const active = chosen === null ? null : (points[chosen.index] ?? null);
  // The same point again keeps the same value, so a pointer moving within a day draws nothing anew.
  const show = (index: number) => setChosen((c) => (c?.index === index && c.by === by ? c : { index, by }));
  const hide = () => setChosen((c) => (c?.by === by ? null : c));
  const at = (e: PointerEvent<SVGSVGElement>) => {
    const i = nearestIndex(
      points.map((p) => p.x),
      e.clientX - e.currentTarget.getBoundingClientRect().left,
    );
    if (i !== -1) show(i);
  };
  const last = points.length - 1;
  const onKeyDown = (e: KeyboardEvent<SVGSVGElement>) => {
    const to = (i: number) => ({ ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: last })[e.key];
    const next = to(chosen?.index ?? last);
    if (next === undefined || last < 0) return;
    e.preventDefault();
    show(Math.min(last, Math.max(0, next)));
  };
  const svgProps = {
    onPointerMove: at,
    onPointerDown: at,
    // The browser took the touch over to scroll the page, so it was not a tap.
    onPointerCancel: hide,
    // A finger lifting also leaves; only a mouse leaving hides the tip.
    onPointerLeave: (e: PointerEvent<SVGSVGElement>) => {
      if (e.pointerType === 'mouse') hide();
    },
    ...(keyboard && {
      tabIndex: 0,
      // A click focuses too, after the pointer has chosen its point: keep that one.
      onFocus: () => setChosen((c) => c ?? (last < 0 ? null : { index: last, by })),
      onBlur: hide,
      // A touch the browser did not take over (a tap, or a sideways drag along the chart) gives the chart
      // focus, as a tap's click would, so its tip clears when focus leaves. A drag has no click.
      onPointerUp: (e: PointerEvent<SVGSVGElement>) => {
        if (e.pointerType === 'touch') e.currentTarget.focus({ preventScroll: true, focusVisible: false });
      },
      onKeyDown,
    }),
  };
  return { active, follows: chosen !== null && chosen.by !== by, show, hide, svgProps };
}

/**
 * The tip of a chart whose points are their own focusable elements (the heatmap's days, Strength's
 * muscle bars): the element-anchored counterpart of `useChartTip`, drawn with the same `ChartTip`.
 * Put `box` on the element that holds both the points and the `ChartTip`, and spread
 * `anchorProps(content)` on each point. A pointer entering or focus shows the point's tip just above
 * its centre; only a mouse leaving hides it (a tap's stays until focus moves), as does a touch the
 * browser took over to scroll (no tap) and focus leaving. Nothing here clicks.
 */
export function useAnchoredTip() {
  const box = useRef<HTMLDivElement>(null);
  const [tip, setTip] = useState<{ point: TipPoint; width: number } | null>(null);
  const hide = () => setTip(null);
  const anchorProps = (content: Pick<TipPoint, 'title' | 'lines'>) => {
    const show = (e: PointerEvent<HTMLElement> | FocusEvent<HTMLElement>) => {
      const outer = box.current?.getBoundingClientRect();
      if (!outer) return;
      const r = e.currentTarget.getBoundingClientRect();
      setTip({ point: { x: r.left + r.width / 2 - outer.left, y: r.top - outer.top, ...content }, width: outer.width });
    };
    return {
      onPointerEnter: show,
      onFocus: show,
      onPointerLeave: (e: PointerEvent<HTMLElement>) => {
        if (e.pointerType === 'mouse') hide();
      },
      onPointerCancel: hide,
      onBlur: hide,
    };
  };
  return { box, tip, anchorProps, hide };
}

/** Half of `.chart-tip`'s max-width. */
const TIP_HALF = 110;

/**
 * The values of the chosen point, in a small box over the chart just above the point, kept inside
 * the chart's `width`. Put it in the chart's `.chart-box`. It never takes the pointer, and a screen
 * reader hears each new point, except on a chart that only `follows` the one in use.
 */
export function ChartTip({ point, width, follows = false }: { point: TipPoint | null; width: number; follows?: boolean }) {
  // Centred on the point, or held to the edge it is near (TIP_HALF is half the tip's widest, in styles.css).
  const shift = !point ? 0 : point.x < TIP_HALF ? 0 : point.x > width - TIP_HALF ? -100 : -50;
  return (
    <div
      className="chart-tip"
      aria-live={follows ? 'off' : 'polite'}
      hidden={!point}
      style={point ? { left: point.x, top: point.y, transform: `translate(${shift}%, calc(-100% - 10px))` } : undefined}
    >
      {point && (
        <>
          <span className="chart-tip-title">{point.title}</span>
          {point.lines.map((l, i) => (
            // Lines can repeat (two series at one value); their order is fixed.
            typeof l === 'string' ? (
              <span key={i}>{l}</span>
            ) : (
              <span key={i} className="chart-tip-row">
                <span className={`series-dot ${l.tone}`} aria-hidden="true" />
                {l.text}
              </span>
            )
          ))}
        </>
      )}
    </div>
  );
}

/** The chart-side mark of the chosen point: a faint line down the chart and a ring on each value (none where it has no value). */
export function ChartGuide({ point, height }: { point: TipPoint | null; height: number }) {
  if (!point) return null;
  return (
    <g className="chart-guide" aria-hidden="true">
      <line x1={point.x} x2={point.x} y1={0} y2={height} />
      {!point.empty && (point.rings ?? [point.y]).map((cy, i) => <circle key={i} cx={point.x} cy={cy} r={5} />)}
    </g>
  );
}
