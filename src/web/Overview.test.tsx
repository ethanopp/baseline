import { afterEach, describe, expect, test } from 'bun:test';
import type { Database } from 'bun:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { activity } from '../server/analytics/activity';
import { cardioEffort } from '../server/analytics/cardio';
import { muscleMap } from '../server/analytics/muscles';
import { type KpiSection, kpiTiles } from '../server/analytics/overview';
import { localDate, openDb, replaceWorkoutSets, upsertDailyScores, upsertWorkoutSummary } from '../server/db';
import { SOURCES, type SourceId, type SourceStatus } from '../server/sources';
import type { WorkoutType } from '../server/workout-types';
import { CardioEffortCard } from './CardioEffort';
import { Heatmap } from './Heatmap';
import { MuscleMapCard } from './MuscleMap';
import { Overview } from './Overview';

const dirs: string[] = [];
function tempDb(): Database {
  const dir = mkdtempSync(join(tmpdir(), 'baseline-overview-view-'));
  dirs.push(dir);
  return openDb(dir);
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const NOW = new Date('2026-06-15T12:00:00Z');
const noon = (n: number) => new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate() - n, 12);
/** Days back that fall in this 30-day window and the previous one. */
const CURRENT = 5;
const PREVIOUS = 35;

function bodyMeasure(db: Database, type: number, daysAgo: number, value: number, unit: number) {
  db.query('INSERT INTO body_measures (source, group_id, type, measured_at, value, unit) VALUES (?, ?, ?, ?, ?, ?)').run(
    'withings',
    `g-${daysAgo}`,
    type,
    noon(daysAgo).toISOString(),
    value,
    unit,
  );
}

function workout(
  db: Database,
  source: SourceId,
  daysAgo: number,
  {
    workoutType = 'other',
    effort = null,
    volumeKg = null,
  }: { workoutType?: WorkoutType; effort?: number | null; volumeKg?: number | null } = {},
) {
  const start = noon(daysAgo);
  upsertWorkoutSummary(db, {
    source,
    vendorId: `${source}-${daysAgo}`,
    startedAt: start.toISOString(),
    endedAt: new Date(start.getTime() + 1_800_000).toISOString(),
    kind: 'workout',
    workoutType,
    name: null,
    durationS: 1800,
    calories: null,
    distanceM: null,
    avgHr: null,
    maxHr: null,
    output: null,
    effort,
    custom: null,
    program: null,
    exerciseCount: null,
    volumeKg,
    hrSeries: null,
    intensity: null,
  });
}

/**
 * Every source's data, written through the real writers whatever is connected: the common records
 * each adapter writes (Peloton has no adapter yet, so its fakes are the records it will write).
 * Only Peloton's rides carry an effort (its Strive Score): Oura's adapter stores none. Only Tonal's
 * workouts carry a volume and recorded sets with muscles, and only Tonal stores a strength score.
 */
function fixtures(db: Database) {
  for (const [daysAgo, grams, fat, sleep] of [
    [PREVIOUS, 80_000, 2300, 60],
    [CURRENT, 76_000, 2240, 60],
  ] as const) {
    bodyMeasure(db, 1, daysAgo, grams, -3);
    bodyMeasure(db, 6, daysAgo, fat, -2);
    upsertDailyScores(db, { source: 'withings', day: localDate(noon(daysAgo)), sleep });
  }
  // Oura's newest sleep is above its 30-day average and its newest readiness below.
  upsertDailyScores(db, { source: 'oura', day: localDate(noon(PREVIOUS)), sleep: 60, readiness: 60, activity: 60 });
  upsertDailyScores(db, { source: 'oura', day: localDate(noon(CURRENT + 5)), sleep: 70, readiness: 80, activity: 70 });
  upsertDailyScores(db, { source: 'oura', day: localDate(noon(CURRENT)), sleep: 77, readiness: 72, activity: 70 });
  workout(db, 'oura', CURRENT);
  workout(db, 'oura', PREVIOUS);
  workout(db, 'tonal', CURRENT, { workoutType: 'strength', volumeKg: 2400 });
  workout(db, 'tonal', PREVIOUS, { workoutType: 'strength', volumeKg: 2000 });
  replaceWorkoutSets(db, 'tonal', `tonal-${CURRENT}`, [{ movementId: 'mv-bench', muscles: ['chest', 'triceps'] }]);
  upsertDailyScores(db, { source: 'tonal', day: localDate(noon(PREVIOUS)), strength: 470 });
  upsertDailyScores(db, { source: 'tonal', day: localDate(noon(CURRENT)), strength: 487 });
  workout(db, 'peloton', CURRENT, { workoutType: 'cardio', effort: 300 });
  workout(db, 'peloton', PREVIOUS, { workoutType: 'cardio', effort: 250 });
}

function statuses(connected: readonly SourceId[]): SourceStatus[] {
  return SOURCES.map(({ id, label }) => ({
    id,
    label,
    available: id === 'withings' || id === 'oura',
    missingEnv: [],
    connect: id === 'withings' || id === 'oura' ? { kind: 'oauth' as const } : null,
    connected: connected.includes(id),
    lastSuccessfulSyncAt: null,
    lastError: null,
    syncing: false,
  }));
}

/** What each tile needs: it shows when any of these sources is connected (the fixtures' reports table). */
const REPORTED_BY: Record<string, readonly SourceId[]> = {
  Workouts: ['oura', 'tonal', 'peloton'],
  'Training time': ['oura', 'tonal', 'peloton'],
  Weight: ['withings'],
  'Body fat': ['withings'],
  'Sleep score': ['oura', 'withings'],
  Readiness: ['oura'],
  'Activity score': ['oura'],
  Volume: ['tonal'],
  'Strength score': ['tonal'],
};

/** Each tile's HTML by its label. */
function tilesIn(html: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of html.split('<li class="kpi">').slice(1)) {
    const label = /<h3 class="label">([^<]+)<\/h3>/.exec(part)?.[1];
    if (label) out[label] = part.slice(0, part.indexOf('</li>'));
  }
  return out;
}

const SUBSETS: SourceId[][] = Array.from({ length: 2 ** SOURCES.length }, (_, mask) =>
  SOURCES.filter((_, i) => mask & (1 << i)).map((s) => s.id),
);

const render = (
  connected: readonly SourceId[],
  kpis: KpiSection[],
  units: 'lb' | 'kg' = 'kg',
  slots: { heatmap?: ReactNode; soreness?: ReactNode; cardio?: ReactNode } = {},
) => renderToString(<Overview kpis={kpis} sources={statuses(connected)} units={units} now={NOW} {...slots} />);

describe('every combination of sources', () => {
  test.each(SUBSETS.map((s) => [s.join(' + ') || 'none', s] as const))('%s', (_, connected) => {
    const db = tempDb();
    fixtures(db);
    const heatmap = <Heatmap activity={activity(db, connected, NOW)} />;
    const effort = cardioEffort(db, connected, NOW);
    const cardio = effort && <CardioEffortCard data={effort} />;
    const muscles = muscleMap(db, connected, NOW);
    const soreness = muscles && <MuscleMapCard data={muscles} />;
    const html = render(connected, kpiTiles(db, connected, NOW), 'kg', { heatmap, soreness, cardio });
    const tiles = tilesIn(html);
    const on = (ids: readonly SourceId[]) => ids.some((id) => connected.includes(id));

    expect(html.includes('aria-label="Activity"')).toBe(on(['oura', 'tonal', 'peloton']));

    expect(html).not.toMatch(/error|could not/i);
    for (const [label, by] of Object.entries(REPORTED_BY)) {
      expect([label, label in tiles]).toEqual([label, on(by)]);
    }
    // The cardio card only where a connected source stores effort (Peloton here); the muscle card only
    // where one has workouts with muscles (Tonal's recorded sets here), on the left; a lone card fills the row.
    expect(html.includes('Cardio effort')).toBe(on(['peloton']));
    expect(html.includes('Muscle load')).toBe(on(['tonal']));
    const pair = html.split('<div class="overview-pair">')[1]?.split('</section></div>')[0] ?? '';
    if (on(['tonal'])) expect(pair.startsWith('<section class="card muscles"')).toBe(true);
    if (on(['peloton']) && !on(['tonal'])) {
      expect(html).toMatch(/<div class="overview-pair"><section class="card cardio"[^]*<\/section><\/div>/);
      expect(pair).not.toContain('</section>');
    }
    if (on(['tonal']) && !on(['peloton'])) expect(pair.split('</section>')).toHaveLength(1);
    if (connected.length === 0) {
      expect(html).toContain('Connect a source');
      expect(html).not.toContain('Key figures');
    }

    // A tag only where two connected sources report the measure: sleep, with Oura and Withings.
    const both = connected.includes('oura') && connected.includes('withings');
    const tagged = Object.entries(tiles).filter(([, t]) => t.includes('class="tag"'));
    expect(tagged.map(([label, t]) => [label, /from (\w+)/.exec(t)?.[1]])).toEqual(both ? [['Sleep score', 'Oura']] : []);

    if (on(['oura'])) {
      expect(tiles['Sleep score']).toContain('class="change up"');
      expect(tiles['Readiness']).toContain('class="change down"');
      expect(tiles['Activity score']).toContain('class="change flat"');
    } else if (on(['withings'])) {
      expect(tiles['Sleep score']).toContain('class="change flat"');
    }
    if (on(['withings'])) {
      expect(tiles['Weight']).toContain('class="change neutral"');
      // Body fat falls 23.0 → 22.4, in percentage points, and a fall is good.
      expect(tiles['Body fat']).toContain('class="change down inverted"');
      expect(tiles['Body fat']).toContain('▼ 0.6 pts vs prior 30d');
    }
    if (on(['oura', 'tonal', 'peloton'])) {
      const n = connected.filter((id) => id !== 'withings').length;
      expect(tiles['Workouts']).toContain(`>${n}<`);
      // Split by source only when two or more of them have workouts.
      expect(tiles['Workouts']?.includes('kpi-parts')).toBe(n >= 2);
    }
    if (on(['tonal'])) {
      expect(tiles['Strength score']).toContain('>487<');
      expect(tiles['Volume']).toContain('>2.4K<');
      expect(tiles['Volume']).toContain('class="change up"');
    }
  });
});

describe('the KPI bar', () => {
  test('weight follows the units setting; body fat is a percent; training time is hours', () => {
    const db = tempDb();
    fixtures(db);
    const kpis = kpiTiles(db, ['withings', 'tonal'], NOW);
    const text = (units: 'lb' | 'kg') => tilesIn(render(['withings', 'tonal'], kpis, units));
    expect(text('kg')['Weight']).toMatch(/76\.0.*kg/);
    expect(text('lb')['Weight']).toMatch(/167\.6.*lb/);
    expect(text('kg')['Body fat']).toMatch(/22\.4.*%/);
    expect(text('kg')['Training time']).toMatch(/0\.5.*h/);
    expect(text('kg')['Weight']).toContain('▼ 5% vs prior 30d');
  });

  test('a score\'s change is against its 30-day average, and the tile says so', () => {
    const db = tempDb();
    fixtures(db);
    // Newest readiness 72 against a 30-day mean of 76.
    expect(tilesIn(render(['oura'], kpiTiles(db, ['oura'], NOW)))['Readiness']).toMatch(/>72<[^]*▼ 5% vs 30-day avg/);
  });

  test('Latest, then Last 30 days, with a divider only between two sections', () => {
    const db = tempDb();
    fixtures(db);
    const both = render(['oura', 'withings'], kpiTiles(db, ['oura', 'withings'], NOW));
    expect(both.match(/class="kpi-section"/g)?.length).toBe(2);
    expect(both.indexOf('>Latest<')).toBeGreaterThan(-1);
    expect(both.indexOf('>Latest<')).toBeLessThan(both.indexOf('>Last 30 days<'));
    const scores = tempDb();
    upsertDailyScores(scores, { source: 'oura', day: localDate(noon(CURRENT)), sleep: 77 });
    const latest = render(['oura'], kpiTiles(scores, ['oura'], NOW));
    expect(latest).toContain('>Latest<');
    expect(latest).not.toContain('Last 30 days');
    expect(latest.match(/class="kpi-section"/g)?.length).toBe(1);
  });

  test('a connected source with nothing in the window shows a dash, not zero', () => {
    const db = tempDb();
    upsertDailyScores(db, { source: 'oura', day: localDate(noon(PREVIOUS)), readiness: 80 });
    const readiness = tilesIn(render(['oura'], kpiTiles(db, ['oura'], NOW)))['Readiness'] ?? '';
    expect(readiness).toContain('—');
    expect(readiness).not.toMatch(/>0</);
  });
});

describe('the heatmap', () => {
  test('choosing a day lists exactly its workouts, each with its source label', () => {
    const db = tempDb();
    fixtures(db);
    workout(db, 'oura', CURRENT + 1);
    const year = activity(db, ['oura', 'peloton', 'withings'], NOW);
    const html = renderToString(<Heatmap activity={year} initialDay={localDate(noon(CURRENT))} />);
    const list = /<ul class="heatmap-day">(.*?)<\/ul>/.exec(html)?.[1] ?? '';
    const rows = list.split('<li').slice(1);
    expect(rows.length).toBe(2);
    expect(rows.map((r) => /class="tag">(\w+)</.exec(r)?.[1])).toEqual(['Oura', 'Peloton']);
    expect(html.match(/<li/g)?.length).toBe(2);
    expect(html).toContain('aria-pressed="true"');
  });

  test('the grid is one Tab stop: the chosen day, else today', () => {
    const db = tempDb();
    fixtures(db);
    const year = activity(db, ['oura'], NOW);
    const buttons = (html: string) => html.match(/<button[^>]*>/g) ?? [];
    const label = (tag?: string) => /aria-label="([^"]*)"/.exec(tag ?? '')?.[1];
    const tabbable = (html: string) => buttons(html).filter((b) => b.includes('tabindex="0"')).map(label);
    const today = renderToString(<Heatmap activity={year} />);
    expect(tabbable(today)).toEqual([label(buttons(today).at(-1))]);
    const chosen = renderToString(<Heatmap activity={year} initialDay={localDate(noon(CURRENT))} />);
    expect(tabbable(chosen)).toEqual([label(buttons(chosen).find((b) => b.includes('aria-pressed="true"')))]);
  });

  test('every day is a button, inside its own scrolling row', () => {
    const db = tempDb();
    fixtures(db);
    const year = activity(db, ['oura'], NOW);
    const html = renderToString(<Heatmap activity={year} />);
    expect(html).toContain('class="heatmap-scroll"');
    expect(html.match(/<button/g)?.length).toBe(year?.days.length);
    expect(html).toContain('0 this week · 1 this month · 2 this year');
    expect(html).not.toContain('heatmap-day');
  });

  test('with two sources the counts are split per source, one line each; with one there is no split', () => {
    const db = tempDb();
    fixtures(db);
    const counts = (connected: SourceId[]) =>
      [...renderToString(<Heatmap activity={activity(db, connected, NOW)} />).matchAll(/<p class="heatmap-counts">([^<]*)<\/p>/g)].map(
        (m) => m[1],
      );
    expect(counts(['oura'])).toEqual(['0 this week · 1 this month · 2 this year']);
    const both = counts(['oura', 'peloton']);
    expect(both).toHaveLength(3);
    expect(both[1]).toMatch(/^Oura: \d+ this week · \d+ this month · \d+ this year$/);
    expect(both[2]).toMatch(/^Peloton: \d+ this week · \d+ this month · \d+ this year$/);
  });

  test('rows run Sunday to Saturday, each labelled', () => {
    const db = tempDb();
    fixtures(db);
    const html = renderToString(<Heatmap activity={activity(db, ['oura'], NOW)} />);
    const labels = [...html.matchAll(/<span class="day-label">([^<]*)<\/span>/g)].map((m) => m[1]);
    expect(labels).toEqual(['S', 'M', 'T', 'W', 'T', 'F', 'S']);
    // Every full week: the labels column is aria-hidden and the newest week is short.
    const weeks = html.split('<div class="heatmap-week">').slice(1, -1);
    expect(weeks).toHaveLength(51);
    for (const week of weeks) {
      const days = [...week.matchAll(/aria-label="(\w+)/g)].map((m) => m[1]);
      expect(days).toEqual(['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']);
    }
  });
});

describe('layout', () => {
  const kpis: KpiSection[] = [
    {
      id: 'latest',
      label: 'Latest',
      tiles: [
        { id: 'readiness', label: 'Readiness', unit: 'score', value: 70, source: null, change: null, changeUnit: 'percent', against: 'average', tone: 'normal', parts: [] },
      ],
    },
  ];
  const slot = (name: string) => <section className="card">{`${name}-slot`}</section>;
  const at = (html: string, s: string) => html.indexOf(s);

  test('the KPI bar, the heatmap, the pair of cards, then the sources', () => {
    const html = renderToString(
      <Overview kpis={kpis} sources={statuses(['oura'])} units="kg" now={NOW} heatmap={slot('heatmap')} soreness={slot('soreness')} cardio={slot('cardio')} />,
    );
    const order = ['Key figures', 'heatmap-slot', 'overview-pair', 'soreness-slot', 'cardio-slot', 'Sources'].map((s) => at(html, s));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  test('no pair row without cards; a lone card is the row\'s only child', () => {
    const none = renderToString(<Overview kpis={kpis} sources={statuses(['oura'])} units="kg" now={NOW} />);
    expect(none).not.toContain('overview-pair');
    const lone = renderToString(<Overview kpis={kpis} sources={statuses(['oura'])} units="kg" now={NOW} cardio={slot('cardio')} />);
    expect(lone).toContain('<div class="overview-pair"><section class="card">cardio-slot</section></div>');
  });
});
