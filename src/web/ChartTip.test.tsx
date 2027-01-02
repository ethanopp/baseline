import { describe, expect, test } from 'bun:test';
import { renderToString } from 'react-dom/server';
import { ChartGuide, ChartTip, type ChosenTip, tipLabel, type TipPoint, type TipState, useChartTip } from './ChartTip';
import { nearestIndex, seriesTone } from './chart';
import { type ChartLine, trendTips } from './TrendChart';

describe('nearestIndex', () => {
  test('the closest x, the first of a tie, and -1 with none', () => {
    expect(nearestIndex([10, 50, 90], 0)).toBe(0);
    expect(nearestIndex([10, 50, 90], 62)).toBe(1);
    expect(nearestIndex([10, 50, 90], 500)).toBe(2);
    expect(nearestIndex([10, 50, 90], 30)).toBe(0);
    expect(nearestIndex([10, 10], 10)).toBe(0);
    expect(nearestIndex([], 10)).toBe(-1);
  });
});

describe('trend chart tips', () => {
  const a: ChartLine = { key: 'a', label: 'Run', tone: seriesTone(0), points: [{ day: '2026-06-01', value: 5 }, { day: '2026-06-08', value: 7 }] };
  const b: ChartLine = { key: 'b', label: 'Ride', tone: seriesTone(1), points: [{ day: '2026-06-08', value: 3 }, { day: '2026-06-15', value: 4 }] };
  const x = (day: string) => Number(day.slice(-2));
  const y = (v: number) => 100 - v;

  test("one tip per day any line has, oldest first, naming each line that has a reading that day in its line's colour", () => {
    const tips = trendTips([a, b], x, y, (n) => `${n}%`);
    expect(tips.map((t) => [t.x, t.title, t.lines])).toEqual([
      [1, 'Jun 1', [{ text: 'Run 5%', tone: 'tone-1' }]],
      [8, 'Jun 8', [{ text: 'Run 7%', tone: 'tone-1' }, { text: 'Ride 3%', tone: 'tone-2' }]],
      [15, 'Jun 15', [{ text: 'Ride 4%', tone: 'tone-2' }]],
    ]);
    // Placed at the day's highest point, with a ring on each line's value.
    expect(tips[1]?.y).toBe(93);
    expect(tips[1]?.rings).toEqual([93, 97]);
  });

  test('a shared day no line has says so and is ringed nowhere', () => {
    const tips = trendTips([a, b], x, y, (n) => `${n}%`, ['2026-06-01', '2026-06-04'], 50);
    expect(tips[1]).toEqual({ x: 4, y: 50, title: 'Jun 4', lines: ['No reading'], empty: true });
  });

  test('a lone line says just its value', () => {
    expect(trendTips([a], x, y, (n) => `${n.toFixed(1)} kg`).map((t) => t.lines)).toEqual([['5.0 kg'], ['7.0 kg']]);
  });

  test('a day with a usual range says it under its value, the unit once', () => {
    const banded = { ...a, points: [{ day: '2026-06-01', value: 5, range: { low: 4, high: 6 } }, { day: '2026-06-08', value: 7, range: null }] };
    expect(trendTips([banded], x, y, (n) => `${n} bpm`, undefined, undefined, String).map((t) => t.lines)).toEqual([['5 bpm', 'Usual 4–6 bpm'], ['7 bpm']]);
  });

  test('a tip shows its title and lines, and is hidden with no point', () => {
    const html = renderToString(<ChartTip point={{ x: 40, y: 20, title: 'Jun 8', lines: ['Run 7%', 'Ride 3%'] }} width={300} />);
    expect(html).toContain('>Jun 8<');
    expect(html).toContain('>Run 7%<');
    expect(html).toContain('>Ride 3%<');
    expect(html).toContain('aria-live="polite"');
    expect(html).not.toContain('hidden');
    expect(renderToString(<ChartTip point={null} width={300} />)).toContain('hidden=""');
    expect(tipLabel({ title: 'Jun 8', lines: ['Run 7%', 'Ride 3%'] })).toBe('Jun 8: Run 7%, Ride 3%');
  });

  test("a row keyed to a line starts with a dot in its line's colour, and reads the same", () => {
    const lines = [{ text: 'Run 7%', tone: 'tone-1' }, { text: 'Ride 3%', tone: 'tone-2' }];
    const html = renderToString(<ChartTip point={{ x: 40, y: 20, title: 'Jun 8', lines }} width={300} />);
    expect(html).toContain('<span class="series-dot tone-2" aria-hidden="true"></span>Ride 3%');
    expect(tipLabel({ title: 'Jun 8', lines })).toBe('Jun 8: Run 7%, Ride 3%');
  });
});

describe('a chosen point shared by two charts', () => {
  const points = [0, 100, 200].map((x) => ({ x, y: 10, title: `day ${x}`, lines: ['1'] }));

  /** Two charts, A and B, on one page-held point. `draw` renders both; the handlers act on the point as the page would. */
  function page() {
    let chosen: ChosenTip = null;
    type Tip = ReturnType<typeof useChartTip>;
    let a!: Tip;
    let b!: Tip;
    const draw = () => {
      const shared: TipState = [chosen, (next) => (chosen = typeof next === 'function' ? next(chosen) : next)];
      const A = () => ((a = useChartTip(points, { shared })), null);
      const B = () => ((b = useChartTip(points, { shared })), null);
      renderToString(
        <>
          <A />
          <B />
        </>,
      );
      return { a, b, shown: [a.active?.title, b.active?.title] };
    };
    return draw;
  }
  const pointer = (x: number, pointerType = 'mouse') =>
    ({ clientX: x, pointerType, currentTarget: { getBoundingClientRect: () => ({ left: 0 }) } }) as never;

  test('both show it, and only the chart it was chosen on is the one in use', () => {
    const draw = page();
    draw().a.svgProps.onPointerMove(pointer(90));
    const now = draw();
    expect(now.shown).toEqual(['day 100', 'day 100']);
    expect([now.a.follows, now.b.follows]).toEqual([false, true]);
    now.a.svgProps.onPointerLeave(pointer(90));
    expect(draw().shown).toEqual([undefined, undefined]);
  });

  test("pressing B while A has the focus keeps B's point: A's blur does not clear it, B's focus does not jump to the newest", () => {
    const draw = page();
    draw().a.svgProps.onFocus?.();
    const { a, b, shown } = draw();
    expect(shown).toEqual(['day 200', 'day 200']);
    // The browser's order, all before the page draws again.
    b.svgProps.onPointerDown(pointer(10));
    a.svgProps.onBlur?.();
    b.svgProps.onFocus?.();
    const now = draw();
    expect(now.shown).toEqual(['day 0', 'day 0']);
    expect([now.a.follows, now.b.follows]).toEqual([true, false]);
    // A finger lifting leaves it; the mouse leaving clears it.
    now.b.svgProps.onPointerLeave(pointer(10, 'touch'));
    expect(draw().shown).toEqual(['day 0', 'day 0']);
    now.b.svgProps.onPointerLeave(pointer(10));
    expect(draw().shown).toEqual([undefined, undefined]);
  });

  test('a touch the browser takes over to scroll the page leaves no point on either', () => {
    const draw = page();
    draw().a.svgProps.onPointerDown(pointer(90, 'touch'));
    const now = draw();
    expect(now.shown).toEqual(['day 100', 'day 100']);
    now.a.svgProps.onPointerCancel();
    expect(draw().shown).toEqual([undefined, undefined]);
  });

  test("a finger lifting without a scroll gives the chart focus, as a tap's click would, so a dragged point clears when focus leaves", () => {
    const draw = page();
    const lift = (pointerType: string) => {
      const focused: unknown[] = [];
      draw().a.svgProps.onPointerUp?.({ pointerType, currentTarget: { focus: (o: unknown) => focused.push(o) } } as never);
      return focused;
    };
    expect(lift('touch')).toEqual([{ preventScroll: true, focusVisible: false }]);
    expect(lift('mouse')).toEqual([]);
  });

  test('a chart that follows is not announced', () => {
    expect(renderToString(<ChartTip point={points[0] ?? null} width={300} />)).toContain('aria-live="polite"');
    expect(renderToString(<ChartTip point={points[0] ?? null} width={300} follows />)).toContain('aria-live="off"');
  });

  test('a day with no value has the line and no ring', () => {
    const guide = (empty: boolean) => renderToString(<svg><ChartGuide point={{ x: 5, y: 5, title: 'Jun 8', lines: [], empty }} height={90} /></svg>);
    expect(guide(false)).toContain('<circle');
    expect(guide(true)).toContain('<line');
    expect(guide(true)).not.toContain('<circle');
  });

  test('a ring on each value the point has, none on an empty day', () => {
    const circles = (point: TipPoint) => renderToString(<svg><ChartGuide point={point} height={100} /></svg>).match(/<circle/g)?.length ?? 0;
    const point = { x: 5, y: 20, title: 'Jun 8', lines: [], rings: [20, 40, 60] };
    expect(circles(point)).toBe(3);
    expect(circles({ ...point, empty: true })).toBe(0);
    expect(circles({ ...point, rings: undefined })).toBe(1);
  });
});
