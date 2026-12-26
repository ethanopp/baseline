import { afterEach, describe, expect, test } from 'bun:test';
import type { Database } from 'bun:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { renderToString } from 'react-dom/server';
import { weekly } from '../server/analytics/weekly';
import { BUSY_WEEK, EMPTY_WEEK, NOW, seedAllSources, workout } from '../server/analytics/weekly.fixture';
import { openDb } from '../server/db';
import { nameKey } from '../server/muscles';
import { type Units, writeSettings } from '../server/settings';
import { SOURCES, type SourceId } from '../server/sources';
import { formatDay } from './units';
import { WeeklyCard } from './Weekly';

const dirs: string[] = [];
function tempDb(): Database {
  const dir = mkdtempSync(join(tmpdir(), 'baseline-weekly-view-'));
  dirs.push(dir);
  return openDb(dir);
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const render = (db: Database, connected: SourceId[], units: Units = 'kg') =>
  renderToString(<WeeklyCard weekly={weekly(db, connected, NOW)} units={units} />);

/** Each row's cells as text, keyed by its week label. */
function rows(html: string): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const [, tr] of html.matchAll(/<tr>(.*?)<\/tr>/g)) {
    const cells = [...(tr ?? '').matchAll(/<t[hd][^>]*>(.*?)<\/t[hd]>/g)].map((m) => (m[1] ?? '').replace(/<!-- -->/g, ''));
    const [label = '', ...rest] = cells;
    out[label] = rest;
  }
  return out;
}
const label = (start: string, end: string) => `${formatDay(start)}–${formatDay(end)}`;
const BUSY = label(BUSY_WEEK, '2026-06-13');
const EMPTY = label(EMPTY_WEEK, '2026-06-06');

describe('Weekly', () => {
  test('all sources: one row per week, the figures in their columns, dashes in the empty week', () => {
    const db = tempDb();
    seedAllSources(db);
    const r = rows(render(db, ['oura', 'tonal', 'peloton', 'withings']));
    expect(r.Week).toEqual(['Workouts', 'Training', 'Sleep', 'Readiness', 'Weight']);
    expect(r[BUSY]).toEqual(['3', '95 min', '82', '73', '+0.4 kg']);
    expect(r[EMPTY]).toEqual(['—', '—', '—', '—', '—']);
    expect(Object.keys(r)).toHaveLength(13);
    expect(r['This week']).toBeDefined();
  });

  test('a session Tonal and Oura both recorded shows once, with Tonal’s minutes', () => {
    const db = tempDb();
    workout(db, 'tonal', '2026-06-09', 9, 2700);
    workout(db, 'oura', '2026-06-09', 9, 1800, { minute: 5 });
    expect(rows(render(db, ['oura', 'tonal']))[BUSY]).toEqual(['1', '45 min']);
  });

  test('an unticked workout type is left out', () => {
    const db = tempDb();
    workout(db, 'oura', '2026-06-09', 7, 1200);
    workout(db, 'oura', '2026-06-10', 7, 600, { kind: 'Yoga' });
    writeSettings(db, { excludedKinds: [nameKey('Yoga')] });
    expect(rows(render(db, ['oura']))[BUSY]).toEqual(['1', '20 min']);
  });

  test('weight change in the chosen unit, with its sign', () => {
    const db = tempDb();
    seedAllSources(db);
    expect(rows(render(db, ['withings'], 'lb'))[BUSY]).toEqual(['60', '+0.9 lb']);
  });

  test('nothing to show: a note', () => {
    expect(render(tempDb(), ['oura'])).toContain('No weekly data yet from the connected sources.');
  });

  // No browser runs in the tests, so this is a static check of what would make the page wider than a phone.
  test('at 390 px wide: the table shares the card and nothing sets a width wider than it', async () => {
    const css = await Bun.file(join(import.meta.dir, 'styles.css')).text();
    const weeklyRules = [...css.matchAll(/\.weekly[\w-]*[^{]*\{([^}]*)\}/g)].map((m) => m[1] ?? '');
    expect(weeklyRules.length).toBeGreaterThan(3);
    for (const body of weeklyRules) {
      for (const [, px] of body.matchAll(/(?:^|\s)(?:min-)?width:\s*(\d+)px/g)) expect(Number(px)).toBeLessThanOrEqual(358);
      expect(body).not.toContain('nowrap');
    }
    const rule = (selector: string) => css.match(new RegExp(`\\n${selector.replace('.', '\\.')}\\s*\\{([^}]*)\\}`))?.[1] ?? '';
    expect(rule('.weekly-card')).toContain('min-width: 0');
    expect(rule('.weekly-table')).toContain('table-layout: fixed');
    expect(rule('.weekly-table')).toContain('width: 100%');
    const db = tempDb();
    seedAllSources(db);
    expect(render(db, ['oura', 'tonal', 'peloton', 'withings'])).not.toContain('style=');
  });
});

const IDS: SourceId[] = SOURCES.map((s) => s.id);
/** Every combination of the sources that exist, including none. */
const COMBOS: SourceId[][] = IDS.reduce<SourceId[][]>((acc, id) => [...acc, ...acc.map((c) => [...c, id])], [[]]);

describe.each(COMBOS.map((c) => [c.join('+') || 'none', c] as const))('connected: %s', (_, connected) => {
  test('a header for each column only when a connected source provides it, and dashes in the empty week', () => {
    const db = tempDb();
    seedAllSources(db);
    const html = render(db, connected);
    if (connected.length === 0) {
      expect(html).toContain('No weekly data yet');
      return;
    }
    const has = (id: SourceId) => connected.includes(id);
    const headers = [
      ...(has('oura') || has('tonal') || has('peloton') ? ['Workouts', 'Training'] : []),
      ...(has('oura') || has('withings') ? ['Sleep'] : []),
      ...(has('oura') ? ['Readiness'] : []),
      ...(has('withings') ? ['Weight'] : []),
    ];
    const r = rows(html);
    expect(r.Week).toEqual(headers);
    expect(r[EMPTY]).toEqual(headers.map(() => '—'));
  });
});
