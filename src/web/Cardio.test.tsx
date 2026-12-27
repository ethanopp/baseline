import { afterEach, describe, expect, test } from 'bun:test';
import type { Database } from 'bun:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { type CardioRangeId, type CardioRow, cardioFigures, cardioPage } from '../server/analytics/cardio';
import { addDays, openDb, upsertWorkoutSummary } from '../server/db';
import { SOURCES, type SourceId } from '../server/sources';
import { CardioView } from './Cardio';

const dirs: string[] = [];
function tempDb(): Database {
  const dir = mkdtempSync(join(tmpdir(), 'baseline-cardio-view-'));
  dirs.push(dir);
  return openDb(dir);
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A Sunday, server-local noon. */
const NOW = new Date(2026, 5, 14, 12);
const TODAY = '2026-06-14';
const noonOf = (day: string) => new Date(`${day}T12:00:00`).toISOString();

let seq = 0;
const row = (source: SourceId, daysAgo: number, extra: Partial<CardioRow> = {}): CardioRow => ({
  id: `${source}:v${++seq}`,
  source,
  startedAt: noonOf(addDays(TODAY, -daysAgo)),
  name: null,
  kind: 'cycling',
  durationS: 1800,
  distanceM: null,
  avgHr: null,
  output: null,
  effort: null,
  effortSource: null,
  hrSeries: null,
  ...extra,
});

/** Oura and Peloton: a ride today with output, a run 8 days ago, a walk 40 days ago, a walk 200 days ago. */
const ROWS: CardioRow[] = [
  row('peloton', 0, { name: 'Power Zone Ride', durationS: 2700, output: 412, avgHr: 141.4, distanceM: 21_300 }),
  row('oura', 8, { kind: 'running', durationS: 1500 }),
  row('oura', 40, { kind: 'walking', durationS: 3600 }),
  row('oura', 200, { kind: 'walking', durationS: 7200 }),
];
const LABELS = new Map([
  ['cycling', 'Cycling'],
  ['running', 'Running'],
  ['walking', 'Walking'],
]);

const render = (rows: CardioRow[], range: CardioRangeId = '90d') =>
  renderToString(<CardioView data={cardioFigures(rows, LABELS, TODAY)} range={range} onRange={() => {}} />);

const text = (html: string) =>
  html
    .replace(/<!-- -->/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, ' ');

/** One section's markup, by its aria-label. */
const section = (html: string, label: string) => {
  const start = html.indexOf(`aria-label="${label}"`);
  if (start < 0) throw new Error(`no section ${label}`);
  return html.slice(start, html.indexOf('</section>', start));
};

/** The figures drawn above the bars of a chart, oldest week first. */
const barValues = (html: string) => [...html.matchAll(/<text class="value"[^>]*>(\d+)<\/text>/g)].map((m) => Number(m[1]));

describe('Cardio', () => {
  test('(a) workouts per week: twelve bars, one figure per week, this week last', () => {
    const chart = section(render(ROWS), 'Workouts per week');
    expect(barValues(chart)).toEqual([0, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 1]);
    expect(chart.match(/<rect class="bar( current)?"/g)).toHaveLength(12);
    expect(chart).toContain('<rect class="bar current"');
    expect(text(chart)).toContain('This wk');
  });

  test('(b) output per week only for weeks that report it', () => {
    const chart = section(render(ROWS), 'Output per week');
    expect(text(chart)).toContain('Output per week (kJ)');
    expect(barValues(chart)).toEqual([412]);
  });

  test('(b) no source reports output: no output card, and no zero output anywhere', () => {
    const html = render(ROWS.map((r) => ({ ...r, output: null })));
    expect(html).not.toContain('Output per week');
    expect(text(html)).not.toContain('kJ');
  });

  test('(c) the range changes time by discipline between 30, 90 and 365 days', () => {
    const rows = (range: CardioRangeId) =>
      text(section(render(ROWS, range), 'Time by discipline')).replace(/.*1 year /, '').trim();
    expect(rows('30d')).toBe('Cycling 45 min 1 workout Running 25 min 1 workout');
    expect(rows('90d')).toBe('Walking 1 h 0 min 1 workout Cycling 45 min 1 workout Running 25 min 1 workout');
    expect(rows('1y')).toBe('Walking 3 h 0 min 2 workouts Cycling 45 min 1 workout Running 25 min 1 workout');
    const select = section(render(ROWS), 'Time by discipline');
    expect([...select.matchAll(/<option value="(\w+)"/g)].map((m) => m[1])).toEqual(['30d', '90d', '1y']);
  });

  test('(c) choosing a range in the selector asks for it', () => {
    type Select = ReactElement<{ 'aria-label'?: string; onChange: (e: { target: { value: string } }) => void }>;
    /** The range select in a rendered tree, found without a DOM. */
    const find = (node: ReactNode): Select[] => {
      if (Array.isArray(node)) return node.flatMap(find);
      if (!isValidElement<{ children?: ReactNode }>(node)) return [];
      const own = node.type === 'select' ? [node as Select] : [];
      return [...own, ...find(node.props.children)];
    };
    const asked: CardioRangeId[] = [];
    const tree = CardioView({ data: cardioFigures(ROWS, LABELS, TODAY), range: '90d', onRange: (id) => asked.push(id) });
    const [select] = find(tree);
    expect(select?.props['aria-label']).toBe('Range');
    select?.props.onChange({ target: { value: '30d' } });
    select?.props.onChange({ target: { value: '1y' } });
    expect(asked).toEqual(['30d', '1y']);
  });

  test('(c) an empty range says so', () => {
    expect(text(render([row('oura', 200, { kind: 'walking' })], '30d'))).toContain('No cardio workouts in this range');
  });

  test('(d) recent workouts: name, discipline, date, duration, distance, heart rate, output and source', () => {
    const list = text(section(render(ROWS), 'Recent cardio workouts'));
    expect(list).toContain('Power Zone Ride Cycling 45 min 21.3 km 141 bpm 412 kJ Jun 14 Peloton');
    expect(list).toContain('Running Running 25 min Jun 6 Oura');
    expect(list.indexOf('Power Zone Ride')).toBeLessThan(list.indexOf('Running Running'));
  });

  test('at 390 px wide: nothing sets a width wider than the card, the charts scale by viewBox', async () => {
    const css = await Bun.file(join(import.meta.dir, 'styles.css')).text();
    const cardioRules = [...css.matchAll(/\.cardio[\w-]*[^{]*\{([^}]*)\}/g)].map((m) => m[1] ?? '');
    expect(cardioRules.length).toBeGreaterThan(5);
    for (const body of cardioRules) {
      for (const [, px] of body.matchAll(/(?:^|\s)(?:min-)?width:\s*(\d+)px/g)) expect(Number(px)).toBeLessThanOrEqual(358);
    }
    const html = render(ROWS);
    expect(html).not.toContain('style=');
    for (const svg of html.match(/<svg class="cardio-chart"[^>]*>/g) ?? []) {
      expect(svg).toContain('viewBox=');
      expect(svg).toContain('width="100%"');
    }
  });
});

/** Every combination of the sources that exist, including none. */
const IDS: SourceId[] = SOURCES.map((s) => s.id);
const COMBOS: SourceId[][] = IDS.reduce<SourceId[][]>((acc, id) => [...acc, ...acc.map((c) => [...c, id])], [[]]);

describe.each(COMBOS.map((c) => [c.join('+') || 'none', c] as const))('connected: %s', (_, connected) => {
  test('renders, and lists only connected sources', () => {
    const db = tempDb();
    for (const [i, source] of IDS.entries()) {
      // An hour apart, so no two are one session.
      const start = Date.parse(noonOf(TODAY)) - (i + 1) * 3_600_000;
      upsertWorkoutSummary(db, {
        source,
        vendorId: source,
        startedAt: new Date(start).toISOString(),
        endedAt: new Date(start + 600_000).toISOString(),
        kind: 'cycling',
        workoutType: 'cardio',
        name: `${source} ride`,
        durationS: 600,
        calories: null,
        distanceM: null,
        avgHr: null,
        maxHr: null,
        output: null,
        effort: null,
        custom: null,
        program: null,
        exerciseCount: null,
        volumeKg: null,
        hrSeries: null,
        intensity: null,
      });
    }
    const html = text(renderToString(<CardioView data={cardioPage(db, connected, NOW)} range="30d" onRange={() => {}} />));
    for (const id of IDS) expect(html.includes(`${id} ride`)).toBe(connected.includes(id));
  });
});
