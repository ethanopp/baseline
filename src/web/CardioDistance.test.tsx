import { expect, test } from 'bun:test';
import { renderToString } from 'react-dom/server';
import type { DistanceYear } from '../server/analytics/cardio';
import type { Units } from '../server/settings';
import { DistanceCard } from './CardioDistance';

const year = (y: number, metres: number[]): DistanceYear => ({
  year: y,
  points: metres.map((value, i) => ({ day: `2026-01-0${i + 1}`, value })),
});
const render = (years: DistanceYear[], units: Units = 'kg') => renderToString(<DistanceCard years={years} units={units} />);
const ticks = (html: string) => [...html.matchAll(/class="axis"[^>]*>([^<]+)</g)].map(([, t]) => Number(t));
const lines = (html: string) => html.match(/class="line"/g)?.length ?? 0;

test("a line per year, each named with its total, in the person's unit on the axis too", () => {
  const years = [year(2026, [0, 160_934.4]), year(2025, [0, 80_467.2])];
  const km = render(years);
  expect(km).toMatch(/2026<\/span><span>160\.93 km<.*2025<\/span><span>80\.47 km</);
  expect(lines(km)).toBe(2);
  // As tall as its card has room for, not a height of its own.
  expect(km).toContain('<div class="chart-box fill">');
  expect(Math.max(...ticks(km))).toBeGreaterThanOrEqual(160);
  const mi = render(years, 'lb');
  expect(mi).toMatch(/2026<\/span><span>100\.00 mi<.*2025<\/span><span>50\.00 mi</);
  expect(Math.max(...ticks(mi))).toBe(100);
});

test('with nothing by this day last year, one line and a note; with neither, only a note', () => {
  const one = render([year(2026, [0, 5000])]);
  expect(lines(one)).toBe(1);
  expect(one).toContain('No distance by this day last year');
  const none = render([]);
  expect(none).toContain('No workouts with distance this year, or by this day last year');
  expect(none).not.toContain('<svg');
});

test('on January 1 each year is a dot', () => {
  expect(render([year(2026, [3000]), year(2025, [2000])]).match(/class="dot"/g)).toHaveLength(2);
});
