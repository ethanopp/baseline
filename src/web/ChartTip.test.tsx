import { describe, expect, test } from 'bun:test';
import { renderToString } from 'react-dom/server';
import { ChartTip, tipLabel } from './ChartTip';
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

  test('a day with a usual range says it under its value, the unit once', () => {
    const banded = { ...a, points: [{ day: '2026-06-01', value: 5, range: { low: 4, high: 6 } }, { day: '2026-06-08', value: 7, range: null }] };
    expect(trendTips([banded], x, y, (n) => `${n} bpm`, String).map((t) => t.lines)).toEqual([['5 bpm', 'Usual 4–6 bpm'], ['7 bpm']]);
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
