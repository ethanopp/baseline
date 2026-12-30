import { expect, test } from 'bun:test';
import { renderToString } from 'react-dom/server';
import { seriesTone } from './chart';
import { type ChartLine, TrendChart } from './TrendChart';

const line = (key: string, i: number, values: number[]): ChartLine => ({
  key,
  label: key,
  tone: seriesTone(i),
  points: values.map((value, d) => ({ day: `2026-06-${String(d + 10).padStart(2, '0')}`, value })),
});

const draw = (lines: ChartLine[]) => renderToString(<TrendChart lines={lines} label="Scores" />);
const ticks = (html: string) => [...html.matchAll(/class="axis"[^>]*>([^<]+)</g)].map(([, t]) => Number(t));

test('a line per series, each in its own colour, on one axis that spans them all', () => {
  const html = draw([line('high', 0, [480, 500]), line('low', 1, [300, 320])]);
  expect([...html.matchAll(/<g class="(tone-\d)"><path class="line"/g)].map(([, tone]) => tone)).toEqual(['tone-1', 'tone-2']);
  expect(Math.min(...ticks(html))).toBeLessThanOrEqual(300);
  expect(Math.max(...ticks(html))).toBeGreaterThanOrEqual(500);
});

test('the days of every line are dated along the bottom', () => {
  const html = draw([line('a', 0, [1, 2]), line('b', 1, [1, 2, 3])]);
  expect([...html.matchAll(/class="axis axis-date"[^>]*>([^<]+)</g)].map((m) => m[1])).toEqual(['Jun 10', 'Jun 11', 'Jun 12']);
});

test('only a lone line gets the soft fill', () => {
  expect(draw([line('a', 0, [1, 2])])).toContain('class="area"');
  expect(draw([line('a', 0, [1, 2]), line('b', 1, [2, 3])])).not.toContain('class="area"');
});

test('no lines says every one is hidden; lines with no readings say so', () => {
  expect(draw([])).toContain('Every line is hidden');
  expect(draw([])).not.toContain('<svg');
  expect(draw([line('a', 0, []), line('b', 1, [])])).toContain('No readings in this range');
});

test('series colours cycle through the palette', () => {
  expect([0, 1, 5, 6].map(seriesTone)).toEqual(['tone-1', 'tone-2', 'tone-6', 'tone-1']);
});

test('a usual range is a band the axis fits, broken where a point has none, in place of the soft fill', () => {
  const plain = line('a', 0, [50, 51, 52, 53, 54]);
  const range = { low: 30, high: 70 };
  const banded = { ...plain, points: plain.points.map((p, i) => ({ ...p, range: i === 2 ? null : range })) };
  const html = draw([banded]);
  const bands = [...html.matchAll(/<polygon class="band" points="([^"]+)"/g)].map(([, points]) => points?.split(' ').length);
  // Two points each side of the gap, each with a high and a low edge.
  expect(bands).toEqual([4, 4]);
  expect(Math.min(...ticks(html))).toBeLessThanOrEqual(30);
  expect(Math.max(...ticks(html))).toBeGreaterThanOrEqual(70);
  expect(html).not.toContain('class="area"');
  expect(draw([plain])).not.toContain('class="band"');
});

test('a short chart labels only every other tick, so its axis text never crowds; a tall one labels each', () => {
  const lines = [{ key: 'hrv', label: 'HRV', tone: 'tone-0', points: [{ day: '2026-06-01', value: 45 }, { day: '2026-06-10', value: 49 }] }];
  const at = (height: number) => ticks(renderToString(<TrendChart lines={lines} label="HRV" height={height} />));
  expect(at(160)).toEqual([44, 46, 48, 50]);
  expect(at(68)).toEqual([44, 48]);
});

test('the chart takes keyboard focus, so its values can be reached without a pointer', () => {
  expect(draw([line('a', 0, [1, 2])])).toMatch(/<svg class="trend-chart"[^>]*tabindex="0"/);
});

test("height 'fill' draws in the box that takes its card's height left; a number keeps its own height", () => {
  const lines = [line('a', 0, [1, 2])];
  const fill = renderToString(<TrendChart lines={lines} label="Scores" height="fill" />);
  expect(fill).toContain('<div class="chart-box fill">');
  // Before it is measured it draws at a real height, never zero.
  expect(fill).toContain('viewBox="0 0 320 160"');
  expect(renderToString(<TrendChart lines={lines} label="Scores" height={56} />)).toContain('<div class="chart-box"><svg class="trend-chart" viewBox="0 0 320 56"');
});

test('shared days space the chart and its dates; the chosen day it has no reading on says so', () => {
  const lines = [line('a', 0, [1, 2])];
  const days = ['2026-06-08', '2026-06-09', '2026-06-10', '2026-06-11', '2026-06-12'];
  const at = (index: number) =>
    renderToString(<TrendChart lines={lines} label="Scores" shared={{ days, tip: [{ index, by: 'another chart' }, () => {}] }} />);
  const html = at(0);
  expect([...html.matchAll(/class="axis axis-date"[^>]*>([^<]+)</g)].map((m) => m[1])).toEqual(['Jun 8', 'Jun 11', 'Jun 12']);
  // 276 px of plot from x 8: June 10 and 11 are half and three quarters along it.
  expect(html).toContain('<path class="line" d="M146,');
  expect(html).toContain('<circle class="dot" cx="215"');
  expect(html).toContain('<span class="chart-tip-title">Jun 8</span><span>No reading</span>');
  expect(at(3)).toContain('<span class="chart-tip-title">Jun 11</span><span>2</span>');
});
