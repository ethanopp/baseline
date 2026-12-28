import { describe, expect, test } from 'bun:test';
import { renderToString } from 'react-dom/server';
import type { ActivityDay } from '../server/analytics/activity';
import { dayPages, Heatmap, monthLabels } from './Heatmap';

/** 52 weeks of empty days from `start` (a Sunday, YYYY-MM-DD), as the server sends them. */
function days(start: string): ActivityDay[] {
  const [y = 0, m = 1, d = 1] = start.split('-').map(Number);
  return Array.from({ length: 52 * 7 }, (_, i) => {
    const at = new Date(y, m - 1, d + i);
    const day = `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`;
    return { day, minutes: 0, level: 0, workouts: [] };
  });
}
const weeks = (start: string) => {
  const all = days(start);
  return Array.from({ length: 52 }, (_, i) => all.slice(i * 7, i * 7 + 7));
};
/** Each labelled column's index and label. */
const labelled = (labels: string[]) => labels.flatMap((l, i) => (l ? [[i, l] as const] : []));

test('a range starting on the first Sunday of January labels January on its first column, then each month at its first Sunday', () => {
  const labels = monthLabels(weeks('2026-01-04'));
  expect(labels).toHaveLength(52);
  // Sundays: Feb 1, Mar 1, Apr 5, May 3, Jun 7, Jul 5, Aug 2, Sep 6, Oct 4, Nov 1, Dec 6.
  expect(labelled(labels)).toEqual([
    [0, 'Jan'],
    [4, 'Feb'],
    [8, 'Mar'],
    [13, 'Apr'],
    [17, 'May'],
    [22, 'Jun'],
    [26, 'Jul'],
    [30, 'Aug'],
    [35, 'Sept'],
    [39, 'Oct'],
    [43, 'Nov'],
    [48, 'Dec'],
  ]);
});

test("a month with one week at the start is left blank, so its name never runs into the next month's", () => {
  const labels = monthLabels(weeks('2025-12-28'));
  expect(labels[0]).toBe('');
  expect(labels[1]).toBe('Jan');
});

test('a month with two weeks at the start is labelled', () => {
  const labels = monthLabels(weeks('2025-12-21'));
  expect(labels.slice(0, 3)).toEqual(['Dec', '', 'Jan']);
});

test('the grid shows January above its first week', () => {
  const html = renderToString(<Heatmap activity={{ days: days('2026-01-04') }} />);
  const months = [...html.matchAll(/<span class="heatmap-month"[^>]*>([^<]*)</g)].map((m) => m[1]);
  // The weekday column's label cell comes first, then one per week.
  expect(months[0]).toBe('');
  expect(months[1]).toBe('Jan');
});

test("a day's button says its day, minutes and workouts, and the tip waits hidden", () => {
  const html = renderToString(<Heatmap activity={{ days: days('2026-01-04') }} />);
  expect(html).toContain('aria-label="Sun 4 Jan: 0 min, 0 workouts"');
  // The tip is in place, hidden until a day is hovered, tapped or focused.
  expect(html).toMatch(/<div class="chart-tip" aria-live="polite" hidden="">/);
});

describe("a day's pages in the workout sheet", () => {
  const entry = (id: string, label: string, opens = true) => ({ id, label, startedAt: `2026-01-04T${id}:00:00Z`, opens });
  const day = (workouts: ActivityDay['workouts']): ActivityDay => ({ day: '2026-01-04', minutes: 0, level: 0, workouts });

  test('none: no day, a day without workouts, or one whose workouts have no sheet', () => {
    expect(dayPages(undefined)).toEqual([]);
    expect(dayPages(day([]))).toEqual([]);
    expect(dayPages(day([entry('08', 'Walk', false)]))).toEqual([]);
  });

  test('one workout is one page', () => {
    expect(dayPages(day([entry('08', 'Morning Ride')]))).toEqual([{ id: '08', name: 'Morning Ride' }]);
  });

  test("several keep the server's earliest-first order and skip those without a sheet", () => {
    const pages = dayPages(day([entry('07', 'Morning Ride'), entry('09', 'Walk', false), entry('12', 'Full Body'), entry('18', 'Tempo Run')]));
    expect(pages.map((p) => p.name)).toEqual(['Morning Ride', 'Full Body', 'Tempo Run']);
  });

  test('choosing a day lists nothing under the grid: its workouts open in the sheet', () => {
    const all = days('2026-01-04');
    all[0] = day([entry('08', 'Morning Ride'), entry('12', 'Full Body')]);
    const html = renderToString(<Heatmap activity={{ days: all }} onOpenDay={() => {}} />);
    expect(html).not.toContain('aria-pressed');
    expect(html).not.toContain('heatmap-chosen');
    expect(html).not.toContain('Morning Ride');
  });
});
