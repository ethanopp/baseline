import { expect, test } from 'bun:test';
import { type DatePoint, dateTicks } from './DateAxis';

/** `days` after 2026-06-01, as a date. */
const day = (days: number) => new Date(Date.UTC(2026, 5, 1 + days)).toISOString().slice(0, 10);
/** Points at `days`, spaced by day over `width` px from x 8, as the trend chart draws them. */
const byDay = (days: number[], width: number): DatePoint[] => {
  const [first = 0, last = 0] = [days[0], days.at(-1)];
  return days.map((d) => ({ x: 8 + (last > first ? ((d - first) / (last - first)) * width : width / 2), day: day(d) }));
};
const texts = (points: DatePoint[]) => dateTicks(points).map((t) => t.text);

test('nothing to label without points; one point has one label, centred on it', () => {
  expect(dateTicks([])).toEqual([]);
  expect(dateTicks(byDay([7], 300))).toEqual([{ x: 158, day: '2026-06-08', text: 'Jun 8', anchor: 'middle' }]);
});

test('a label at the left edge starts at its point; the first and last points are always labelled when both fit', () => {
  const ticks = dateTicks(byDay([0, 30], 300));
  expect(ticks.map((t) => [t.text, t.x, t.anchor])).toEqual([
    ['Jun 1', 8, 'start'],
    ['Jul 1', 308, 'middle'],
  ]);
});

test('when the first and last would collide, the last stays', () => {
  expect(texts([{ x: 100, day: day(0) }, { x: 140, day: day(1) }])).toEqual(['Jun 2']);
});

test('labels sit on real points: an inner one is dropped where the nearest point crowds its neighbour', () => {
  // Readings only near both ends: the evenly spaced inner labels would land on points beside the ends.
  expect(texts(byDay([0, 1, 2, 88, 89, 90], 400))).toEqual(['Jun 1', 'Aug 30']);
  const points = byDay([0, 28, 61, 90], 400);
  for (const t of dateTicks(points)) expect(points.some((p) => p.x === t.x && p.day === t.day)).toBe(true);
  expect(dateTicks(points)).toHaveLength(4);
});

test('years of weeks give at most six labels that keep apart, each a month with its year', () => {
  const weeks = Array.from({ length: 261 }, (_, i) => i * 7);
  for (const width of [270, 400, 900, 1900]) {
    const ticks = dateTicks(byDay(weeks, width));
    expect(ticks.length).toBeGreaterThanOrEqual(3);
    expect(ticks.length).toBeLessThanOrEqual(6);
    ticks.slice(1).forEach((t, i) => expect(t.x - (ticks[i]?.x ?? 0)).toBeGreaterThanOrEqual(54));
    for (const t of ticks) expect(t.text).toMatch(/^[A-Z][a-z]{2} 20\d\d$/);
  }
  // A year from first to last still says the day.
  expect(texts(byDay([0, 365], 400))).toEqual(['Jun 1', 'Jun 1']);
});

test('points an even step apart, whatever their days, are labelled evenly too', () => {
  const points = [0, 1, 2, 40, 41, 300].map((d, i) => ({ x: 8 + i * 100, day: day(d) }));
  expect(dateTicks(points).map((t) => t.x)).toEqual([8, 108, 208, 308, 408, 508]);
});
