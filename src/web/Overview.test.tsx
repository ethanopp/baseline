import { afterEach, describe, expect, test } from 'bun:test';
import type { Database } from 'bun:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ReactNode } from 'react';
import type { ActivityYear } from '../server/analytics/activity';
import { renderToString } from 'react-dom/server';
import { activity } from '../server/analytics/activity';
import { cardioEffort } from '../server/analytics/cardio';
import { muscleMap } from '../server/analytics/muscles';
import { type KpiFigures, kpiTiles } from '../server/analytics/overview';
import { cardRanges, perRange, RANGES, type RangeId } from '../server/analytics/ranges';
import { localDate, openDb, replaceWorkoutSets, upsertDailyScores, upsertWorkoutSummary } from '../server/db';
import { writeSettings } from '../server/settings';
import { SOURCES, type SourceId } from '../server/sources';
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
    hrSeries = null,
    minutesLater = 0,
  }: {
    workoutType?: WorkoutType;
    effort?: number | null;
    volumeKg?: number | null;
    hrSeries?: [number, number][] | null;
    minutesLater?: number;
  } = {},
) {
  const start = new Date(noon(daysAgo).getTime() + minutesLater * 60_000);
  upsertWorkoutSummary(db, {
    source,
    vendorId: `${source}-${daysAgo}${minutesLater ? `-${minutesLater}` : ''}`,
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
    hrSeries,
    intensity: null,
  });
}

/**
 * Every source's data, written through the real writers whatever is connected: the common records
 * each adapter writes (Peloton has no adapter yet, so its fakes are the records it will write).
 * Only Peloton's rides carry an effort (its Strive Score) and heart-rate samples: Oura's adapter
 * stores neither. Only Tonal's workouts carry a volume and recorded sets with muscles, and only Tonal
 * stores a strength score. A max heart rate is set, so the rides are scored from heart rate.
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
  // Oura's sleep rose since the last reading before the range, its readiness fell and its activity stayed.
  upsertDailyScores(db, { source: 'oura', day: localDate(noon(PREVIOUS)), sleep: 60, readiness: 80, activity: 70 });
  upsertDailyScores(db, { source: 'oura', day: localDate(noon(CURRENT + 5)), sleep: 70, readiness: 60, activity: 60 });
  upsertDailyScores(db, { source: 'oura', day: localDate(noon(CURRENT)), sleep: 77, readiness: 72, activity: 70 });
  workout(db, 'oura', CURRENT);
  workout(db, 'oura', PREVIOUS);
  workout(db, 'tonal', CURRENT, { workoutType: 'strength', volumeKg: 2400 });
  workout(db, 'tonal', PREVIOUS, { workoutType: 'strength', volumeKg: 2000 });
  replaceWorkoutSets(db, 'tonal', `tonal-${CURRENT}`, [{ movementId: 'mv-bench', muscles: ['chest', 'triceps'] }]);
  upsertDailyScores(db, { source: 'tonal', day: localDate(noon(PREVIOUS)), strength: 470 });
  upsertDailyScores(db, { source: 'tonal', day: localDate(noon(CURRENT)), strength: 487 });
  workout(db, 'peloton', CURRENT, { workoutType: 'cardio', effort: 300, hrSeries: [[0, 150]] });
  workout(db, 'peloton', PREVIOUS, { workoutType: 'cardio', effort: 250, hrSeries: [[0, 150]] });
  writeSettings(db, { maxHeartRate: { kind: 'max', bpm: 190 } });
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
  kpis: KpiFigures,
  units: 'lb' | 'kg' = 'kg',
  slots: { activity?: ActivityYear | null; soreness?: ReactNode; cardio?: ReactNode } = {},
  range: RangeId = '30d',
) =>
  renderToString(
    <Overview kpis={kpis} range={range} units={units} anyConnected={connected.length > 0} activity={slots.activity ?? null} {...slots} />,
  );

/** The HTML of the card with this aria-label, or '' when there is none. */
function card(html: string, label: string): string {
  const at = html.indexOf(`aria-label="${label}"`);
  return at === -1 ? '' : html.slice(at, html.indexOf('</section>', at));
}
const keyFigures = (html: string) => card(html, 'Key figures');
const activityCard = (html: string) => card(html, 'Activity');

describe('every combination of sources', () => {
  test.each(SUBSETS.map((s) => [s.join(' + ') || 'none', s] as const))('%s', (_, connected) => {
    const db = tempDb();
    fixtures(db);
    const year = activity(db, connected, NOW);
    const effort = cardioEffort(db, connected, NOW);
    const cardio = effort && <CardioEffortCard data={effort} range="90d" />;
    const muscles = muscleMap(db, connected, NOW);
    const soreness = muscles && <MuscleMapCard data={muscles} />;
    const html = render(connected, kpiTiles(db, connected, NOW), 'kg', { activity: year, soreness, cardio });
    const tiles = tilesIn(html);
    const on = (ids: readonly SourceId[]) => ids.some((id) => connected.includes(id));

    expect(html.includes('aria-label="Activity"')).toBe(on(['oura', 'tonal', 'peloton']));

    expect(html).not.toMatch(/error|could not/i);
    for (const [label, by] of Object.entries(REPORTED_BY)) {
      expect([label, label in tiles]).toEqual([label, on(by)]);
    }
    // The cardio card only where a connected source has a scored workout (Peloton's rides from heart
    // rate, Tonal's lifts estimated); the muscle card only where one has workouts with muscles (Tonal's
    // recorded sets here), on the left; a lone card fills the row.
    expect(html.includes('Cardio effort')).toBe(on(['peloton', 'tonal']));
    expect(html.includes('Muscle load')).toBe(on(['tonal']));
    const pair = html.split('<div class="card-pair fill-height">')[1]?.split('</section></div>')[0] ?? '';
    if (on(['tonal'])) expect(pair.startsWith('<section class="card muscles"')).toBe(true);
    if (on(['peloton']) && !on(['tonal'])) {
      expect(html).toMatch(/<div class="card-pair fill-height"><section class="card cardio"[^]*<\/section><\/div>/);
      expect(pair).not.toContain('</section>');
    }
    // With Tonal both cards share the row: its lifts are scored (estimated), so the cardio card is there too.
    if (on(['tonal'])) expect(pair.split('</section>').map((p) => p.match(/^<section class="card (\w+)"/)?.[1])).toEqual(['muscles', 'cardio']);
    if (connected.length === 0) {
      expect(html).toContain('Connect a source');
      expect(html).toContain('href="#settings"');
      expect(html).not.toContain('Key figures');
    }
    expect(html).not.toContain('>Sources<');
    // The workout totals sit in the activity card, never in the KPI bar.
    for (const label of ['Workouts', 'Training time', 'Volume']) {
      expect([label, keyFigures(html).includes(`>${label}<`)]).toEqual([label, false]);
      if (label in tiles) expect([label, activityCard(html).includes(`>${label}<`)]).toEqual([label, true]);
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
      expect(tiles['Body fat']).toContain('▼ 0.6 pts over 30 days');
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
    const year = activity(db, ['withings', 'tonal'], NOW);
    const text = (units: 'lb' | 'kg') => tilesIn(render(['withings', 'tonal'], kpis, units, { activity: year }));
    expect(text('kg')['Weight']).toMatch(/76\.0.*kg/);
    expect(text('lb')['Weight']).toMatch(/167\.6.*lb/);
    expect(text('kg')['Body fat']).toMatch(/22\.4.*%/);
    expect(text('kg')['Training time']).toMatch(/0\.5.*h/);
    expect(text('kg')['Weight']).toContain('▼ 5% over 30 days');
  });

  test.each([
    ['30d', 'over 30 days', 'vs prior 30d'],
    ['90d', 'over 90 days', 'vs prior 90d'],
    ['1y', 'over 1 year', 'vs prior 1y'],
    ['all', 'since first reading', null],
  ] as const)('%s: each figure says its period, with no period label over the totals; a total over all time has no comparison at all', (range, over, before) => {
    const db = tempDb();
    for (const [n, sleep] of [[400, 50], [100, 60], [0, 90]] as const) upsertDailyScores(db, { source: 'oura', day: localDate(noon(n)), sleep });
    workout(db, 'oura', CURRENT);
    const html = render(['oura'], kpiTiles(db, ['oura'], NOW), 'kg', { activity: activity(db, ['oura'], NOW) }, range);
    expect(tilesIn(html)['Sleep score']).toMatch(new RegExp(`>90<.*% ${over}<`));
    const act = activityCard(html);
    const side = act.split('<div class="heatmap-side">')[1] ?? '';
    // The tiles straight away: no label over them.
    expect(side).toStartWith('<ul class="kpi-tiles">');
    expect(side).not.toMatch(/>(Last [^<]*|All time)</);
    const count = tilesIn(act)['Workouts'] ?? '';
    // Nothing in the period before: a dash; over all time no line.
    expect(count.includes('class="change')).toBe(before !== null);
    // A workout in the period before it too.
    if (before === null) return;
    workout(db, 'oura', CURRENT + (RANGES.find((r) => r.id === range)?.days ?? 0));
    expect(tilesIn(render(['oura'], kpiTiles(db, ['oura'], NOW), 'kg', { activity: activity(db, ['oura'], NOW) }, range))['Workouts']).toContain(`>0% ${before}<`);
  });

  // Readings 40, 20 and 0 days ago: only the 30 days have one before them.
  test.each([
    ['30d', 'over 30 days'],
    ['90d', 'since first reading'],
    ['1y', 'since first reading'],
    ['all', 'since first reading'],
  ] as const)('%s: a score says what its change is measured from, %s', (range, over) => {
    const db = tempDb();
    for (const [n, grams, strength] of [[40, 80_000, 400], [20, 78_000, 440], [0, 76_000, 480]] as const) {
      bodyMeasure(db, 1, n, grams, -3);
      upsertDailyScores(db, { source: 'tonal', day: localDate(noon(n)), strength });
    }
    const tiles = tilesIn(render(['withings', 'tonal'], kpiTiles(db, ['withings', 'tonal'], NOW), 'kg', {}, range));
    expect(tiles['Weight']).toContain(`>▼ 5% ${over}<`);
    expect(tiles['Strength score']).toContain(`>▲ 20% ${over}<`);
  });

  test('the KPI bar holds the newest figures with no title; the workout totals sit in the activity card', () => {
    const db = tempDb();
    fixtures(db);
    const connected: SourceId[] = ['oura', 'tonal', 'withings'];
    const html = render(connected, kpiTiles(db, connected, NOW), 'kg', { activity: activity(db, connected, NOW) });
    const bar = keyFigures(html);
    expect(Object.keys(tilesIn(bar))).toEqual(['Sleep score', 'Readiness', 'Activity score', 'Weight', 'Body fat', 'Strength score']);
    expect(bar).not.toContain('>Latest<');
    expect(bar).not.toContain('Last 30 days');
    const act = activityCard(html);
    expect(act).not.toContain('Last 30 days');
    expect(Object.keys(tilesIn(act))).toEqual(['Workouts', 'Training time', 'Volume']);
    expect(tilesIn(act)['Workouts']).toContain('>2<');
    expect(act).not.toMatch(/this week|this month|this year/);
    // The title, then the grid, then the tiles beside both.
    expect(act).toMatch(/<div class="heatmap-body"><h2 class="label">Activity<\/h2><div class="heatmap-scroll"/);
    const side = act.split('<div class="heatmap-side">')[1] ?? '';
    expect(Object.keys(tilesIn(side))).toEqual(['Workouts', 'Training time', 'Volume']);
    // Scores only: no activity card and no totals anywhere.
    const scores = tempDb();
    upsertDailyScores(scores, { source: 'oura', day: localDate(noon(CURRENT)), sleep: 77 });
    const latest = render(['oura'], kpiTiles(scores, ['oura'], NOW), 'kg', { activity: activity(scores, ['oura'], NOW) });
    expect(latest).toContain('aria-label="Key figures"');
    expect(latest).not.toContain('>Latest<');
    expect(latest).not.toContain('Last 30 days');
    expect(latest).not.toContain('aria-label="Activity"');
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
  test('the grid is one Tab stop, today at first', () => {
    const db = tempDb();
    fixtures(db);
    const year = activity(db, ['oura'], NOW);
    const buttons = (html: string) => html.match(/<button[^>]*>/g) ?? [];
    const label = (tag?: string) => /aria-label="([^"]*)"/.exec(tag ?? '')?.[1];
    const tabbable = (html: string) => buttons(html).filter((b) => b.includes('tabindex="0"')).map(label);
    const today = renderToString(<Heatmap activity={year} />);
    expect(tabbable(today)).toEqual([label(buttons(today).at(-1))]);
  });

  test('every day is a button, inside its own scrolling row', () => {
    const db = tempDb();
    fixtures(db);
    const year = activity(db, ['oura'], NOW);
    const html = renderToString(<Heatmap activity={year} />);
    expect(html).toContain('class="heatmap-scroll"');
    expect(html.match(/<button/g)?.length).toBe(year?.days.length);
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
  // No browser runs in the tests (`bun run fit` measures it): a px basis would count as content and
  // make the page taller than a window that would fit it.
  test('the row that takes the height left starts from 0', async () => {
    const css = await Bun.file(join(import.meta.dir, 'styles.css')).text();
    expect(css).toMatch(/\.page\.wide \.fill-height \{\s*flex: 1 1 0;\s*\}/);
  });

  // The one rule every page's long list and filling chart use; `bun run fit` measures the pages.
  test('a list and a chart take the height their card has left, by one rule each, from 600 px', async () => {
    const css = await Bun.file(join(import.meta.dir, 'styles.css')).text();
    const wide = css.match(/@media \(min-width: 600px\) \{\s*\.page\.wide \.fill-height \{[^]*?\n\}/)?.[0] ?? '';
    expect(wide).toMatch(/\.page\.wide \.fill-scroll \{[^}]*flex: 1 1 0;[^}]*overflow-y: auto;[^}]*contain: size;/);
    expect(wide).toMatch(/\.page\.wide \.chart-box\.fill \{\s*flex: 1 1 0;/);
    expect(css.match(/\.fill-scroll \{/g)).toHaveLength(1);
    expect(css.match(/\n\s*(?:\.page\.wide )?\.chart-box\.fill \{/g)).toHaveLength(2);
  });

  const ranges = cardRanges('2026-06-15');
  const sections: KpiFigures['sections'] = perRange(ranges, () => [
    {
      id: 'latest',
      tiles: [
        { id: 'readiness', label: 'Readiness', unit: 'score', value: 70, source: null, change: null, changeUnit: 'percent', against: 'start', tone: 'normal', parts: [] },
      ],
    },
  ]);
  const kpis: KpiFigures = { ranges, sections };
  const slot = (name: string) => <section className="card">{`${name}-slot`}</section>;
  const at = (html: string, s: string) => html.indexOf(s);
  const year = (): ActivityYear | null => {
    const db = tempDb();
    workout(db, 'oura', CURRENT);
    return activity(db, ['oura'], NOW);
  };

  test('the KPI bar, the activity card, then the pair of cards; no sources', () => {
    const html = renderToString(
      <Overview kpis={kpis} range="30d" units="kg" anyConnected activity={year()} soreness={slot('soreness')} cardio={slot('cardio')} />,
    );
    const order = ['Key figures', 'aria-label="Activity"', 'card-pair', 'soreness-slot', 'cardio-slot'].map((s) => at(html, s));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(html).not.toContain('Sources');
  });

  test('no pair row without cards; a lone card is the row\'s only child', () => {
    const none = renderToString(<Overview kpis={kpis} range="30d" units="kg" anyConnected activity={null} />);
    expect(none).not.toContain('card-pair');
    const lone = renderToString(<Overview kpis={kpis} range="30d" units="kg" anyConnected activity={null} cardio={slot('cardio')} />);
    expect(lone).toContain('<div class="card-pair fill-height"><section class="card">cardio-slot</section></div>');
  });
});
