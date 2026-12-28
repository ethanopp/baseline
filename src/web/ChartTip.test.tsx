import { describe, expect, test } from 'bun:test';
import { renderToString } from 'react-dom/server';
import type { CardioEffort } from '../server/analytics/cardio';
import type { MovementProgress } from '../server/analytics/movements';
import { CardioEffortCard } from './CardioEffort';
import { ChartTip, tipLabel } from './ChartTip';
import { nearestIndex, seriesTone } from './chart';
import { MovementsPage } from './Movements';
import { PelotonPerformance } from './PelotonPerformance';
import { type ChartLine, TrendChart, trendTips } from './TrendChart';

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

  test('one tip per day any line has, oldest first, naming each line that has a reading that day', () => {
    const tips = trendTips([a, b], x, y, (n) => `${n}%`);
    expect(tips.map((t) => [t.x, t.title, t.lines])).toEqual([
      [1, 'Jun 1', ['Run 5%']],
      [8, 'Jun 8', ['Run 7%', 'Ride 3%']],
      [15, 'Jun 15', ['Ride 4%']],
    ]);
    // Placed at the day's highest point.
    expect(tips[1]?.y).toBe(93);
  });

  test('a lone line says just its value', () => {
    expect(trendTips([a], x, y, (n) => `${n.toFixed(1)} kg`).map((t) => t.lines)).toEqual([['5.0 kg'], ['7.0 kg']]);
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
});

/** Each chart's opening svg tag, which sits in a `.chart-box`. */
const charts = (html: string) => html.match(/<div class="chart-box[^"]*"><svg[^>]*>/g) ?? [];

describe('every chart draws at its measured size', () => {
  // Before it is measured (here, with no browser) a chart is 320 px wide; once measured the viewBox follows its box.
  test('trend chart', () => {
    const html = renderToString(<TrendChart lines={[{ key: 'a', label: 'A', tone: seriesTone(0), points: [{ day: '2026-06-01', value: 1 }, { day: '2026-06-08', value: 2 }] }]} label="A" />);
    expect(charts(html)).toEqual([expect.stringContaining('viewBox="0 0 320 160"')]);
    // Focusable, so the keyboard reaches its values.
    expect(charts(html)[0]).toContain('tabindex="0"');
  });

  test('cardio effort', () => {
    const data: CardioEffort = {
      weeks: [0, 1, 2, 3].map((i) => ({ start: `2026-06-0${i + 1}`, end: `2026-06-0${i + 1}`, effort: 100, range: null, status: null, workouts: [] })),
      needsMaxHeartRate: false,
    };
    expect(charts(renderToString(<CardioEffortCard data={data} />))).toEqual([expect.stringContaining('viewBox="0 0 320 150"')]);
  });

  test('movement progression', () => {
    const progress: MovementProgress = {
      id: 'bench',
      name: 'Bench Press',
      basis: 'tonal-1rm',
      range: '1y',
      points: [
        { day: '2026-04-16', startedAt: '2026-04-16T12:00:00.000Z', valueKg: 55 },
        { day: '2026-06-05', startedAt: '2026-06-05T12:00:00.000Z', valueKg: 60 },
      ],
      sessions: 2,
      lowKg: 55,
      highKg: 60,
      changeKg: 5,
    };
    const row = { id: 'bench', name: 'Bench Press', muscleGroups: [], equipment: null, basis: 'tonal-1rm' as const, bestKg: 60, bestDay: '2026-06-05', lastDay: '2026-06-05' };
    const html = renderToString(
      <MovementsPage movements={[row]} progress={progress} effort={null} selected="bench" range="1y" onSelect={() => {}} onRange={() => {}} units="kg" />,
    );
    expect(charts(html)).toEqual([expect.stringContaining('viewBox="0 0 320 150"')]);
  });

  test('Peloton performance', () => {
    const html = renderToString(<PelotonPerformance section={{ kind: 'peloton', metrics: [{ slug: 'output', points: [[0, 100], [60, 150]] }] }} />);
    expect(charts(html)).toEqual([expect.stringContaining('viewBox="0 0 320 120"')]);
  });
});
