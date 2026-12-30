import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import {
  type CardioPage,
  type CardioRow,
  type EffortWeek,
  cardioFigures,
  cardioLast30Workouts,
  cardioSignalFigures,
  heartRateZones,
  yourWorkouts,
} from '../server/analytics/cardio';
import { effortByMovement } from '../server/analytics/effort-by-movement';
import { movementList, movementProgress } from '../server/analytics/movements';
import type { KpiTile } from '../server/analytics/overview';
import { cardRanges, DEFAULT_RANGE, RANGES, type RangeId } from '../server/analytics/ranges';
import { type StrengthPage, strengthPage } from '../server/analytics/strength';
import {
  localDate,
  openDb,
  replaceMuscleScores,
  replaceStrengthSets,
  upsertDailyScores,
  upsertMovement,
  upsertWorkoutSummary,
} from '../server/db';
import type { Settings } from '../server/settings';
import { SOURCES, type SourceId, type SourceStatus } from '../server/sources';
import { createQueryClient, queries } from './api';
import { App } from './App';
import { PageView } from './PageView';
import { PAGES, type PageId } from './pages';
import { SettingsView } from './Settings';

const render = (client: QueryClient, node: ReactNode) =>
  renderToString(<QueryClientProvider client={client}>{node}</QueryClientProvider>);

/** The endpoints a view's cards asked for: the first part of every key in the cache. */
function asked(node: ReactNode): string[] {
  const client = createQueryClient();
  render(client, node);
  return [...new Set(client.getQueryCache().getAll().map((q) => String(q.queryKey[0])))].sort();
}

// Each page's own reads, and the shared ones (settings for the units, the statuses) it shows.
const EXPECTED: Record<PageId, string[]> = {
  overview: ['activity', 'cardioEffort', 'kpis', 'muscles', 'settings', 'sources'],
  body: ['body', 'settings'],
  // `movement` is asked for once the list names one to show.
  strength: ['effortByMovement', 'movement', 'movements', 'settings', 'strength'],
  cardio: ['cardio', 'cardioSignals', 'settings'],
  workouts: ['settings', 'workouts'],
};

test.each(PAGES.map((p) => p.id))('the %s page asks only for its own data', (id) => {
  expect(asked(<PageView id={id} range="90d" report={() => {}} />)).toEqual(EXPECTED[id]);
});

test('Settings asks only for the settings, the lists they choose from, and the statuses', () => {
  expect(asked(<SettingsView report={() => {}} />)).toEqual(['measureSources', 'muscleNames', 'settings', 'sources', 'workoutKinds']);
});

test('the top bar, the tabs and a placeholder per card show before any data has arrived', () => {
  const g = globalThis as { window?: unknown };
  g.window = { location: new URL('http://baseline.local/') };
  try {
    const html = renderToString(<App client={createQueryClient()} />);
    expect(html).toContain('<header class="topbar">');
    expect(html).toMatch(/<nav class="tabs" aria-label="Pages">.*href="#overview"/);
    const placeholders = [...html.matchAll(/aria-busy="true"><h2 class="label">([^<]+)</g)].map((m) => m[1]);
    expect(placeholders).toEqual(['Key figures', 'Activity', 'Muscle load', 'Cardio effort']);
  } finally {
    delete g.window;
  }
});

test("every page's frame is the whole window; only Settings keeps the narrow one", () => {
  const g = globalThis as { window?: unknown };
  const frame = (hash: string) => {
    g.window = { location: Object.assign(new URL(`http://baseline.local/${hash}`), { hash }) };
    return /<main class="([^"]*)"/.exec(renderToString(<App client={createQueryClient()} />))?.[1];
  };
  try {
    for (const { id } of PAGES) expect([id, frame(`#${id}`)]).toEqual([id, 'page wide']);
    expect(frame('#settings')).toBe('page');
  } finally {
    delete g.window;
  }
});

/** The week in progress, with nothing in it yet. */
const WEEK: EffortWeek = { start: '2026-12-27', end: '2027-01-02', effort: 0, range: null, status: null, inProgress: true, workouts: [] };

/** The app at an address, with what `seed` puts in its cache. */
function appAt(hash: string, seed: (client: QueryClient) => void = () => {}) {
  const g = globalThis as { window?: unknown };
  g.window = { location: Object.assign(new URL(`http://baseline.local/${hash}`), { hash }) };
  try {
    const client = createQueryClient();
    seed(client);
    return { html: renderToString(<App client={client} />), client };
  } finally {
    delete g.window;
  }
}

describe('the date filter', () => {
  const hasFilter = (hash: string, seed?: (client: QueryClient) => void) => {
    const { html } = appAt(hash, seed);
    const filters = html.match(/aria-label="Date range"/g)?.length ?? 0;
    expect(filters).toBeLessThanOrEqual(1);
    expect(html).not.toContain('aria-label="Range"');
    return filters === 1;
  };

  test('one on every page with dated charts, 90 days at first; none on Workout History and Settings', () => {
    expect(['#overview', '#body', '#strength', '#cardio', '#workouts', '#settings'].map((h) => hasFilter(h))).toEqual([true, true, true, true, false, false]);
    const { html } = appAt('#cardio');
    const at = html.slice(html.indexOf('aria-label="Date range"'));
    expect([...at.matchAll(/aria-pressed="(\w+)">([^<]+)</g)].slice(0, 4).map((m) => [m[2], m[1]])).toEqual([
      ['30 days', 'false'],
      ['90 days', 'true'],
      ['1 year', 'false'],
      ['All time', 'false'],
    ]);
  });

  test('it goes when the page has nothing dated: no effort weeks on the Overview, no measure on Body', () => {
    const effort = (weeks: EffortWeek[]) => (c: QueryClient) => c.setQueryData(queries.cardioEffort.queryKey, { ranges: [], weeks, needsMaxHeartRate: true });
    expect(hasFilter('#overview', effort([]))).toBe(false);
    expect(hasFilter('#overview', (c) => c.setQueryData(queries.cardioEffort.queryKey, null))).toBe(false);
    expect(hasFilter('#overview', effort([WEEK]))).toBe(true);
    expect(hasFilter('#body', (c) => c.setQueryData(queries.body.queryKey, { ranges: [], measures: [] }))).toBe(false);
  });

  test("no page fetches another's data to decide", () => {
    // A read that is not `enabled` holds a place in the cache and is never sent.
    const fetched = (hash: string) =>
      appAt(hash).client.getQueryCache().getAll().filter((q) => (q.options as { enabled?: boolean }).enabled !== false).map((q) => String(q.queryKey[0]));
    for (const { id } of PAGES) expect([...new Set(fetched(`#${id}`))].sort()).toEqual([...new Set([...EXPECTED[id].filter((k) => k !== 'movement'), 'sources', 'workoutTypes'])].sort());
  });

  test("the movement's progression is asked for over the page's range", () => {
    for (const { id: range } of RANGES) {
      const client = createQueryClient();
      client.setQueryData(queries.movements.queryKey, [
        { id: 'b', name: 'Bench Press', muscleGroups: [], equipment: null, basis: 'heaviest' as const, bestKg: 50, bestDay: '2026-12-01', lastDay: '2026-12-01' },
      ]);
      render(client, <PageView id="strength" range={range} report={() => {}} />);
      const keys = client.getQueryCache().getAll().map((q) => q.queryKey).filter((k) => k[0] === 'movement');
      expect(keys).toEqual([['movement', 'b', range]]);
    }
  });
});

const statuses: SourceStatus[] = SOURCES.map(({ id, label }) => ({
  id,
  label,
  available: true,
  missingEnv: [],
  connect: { kind: 'oauth' as const },
  connected: id === 'oura',
  lastSuccessfulSyncAt: null,
  lastError: null,
  syncing: false,
}));
const settings: Settings = { units: 'kg', measureSources: {}, maxHeartRate: null, excludedKinds: [], countedKinds: [], minWorkoutMinutes: 3, muscleNames: {} };

test('a failed read shows on its own card only; the other cards show their figures', async () => {
  const client = createQueryClient();
  client.setQueryData(queries.settings.queryKey, settings);
  client.setQueryData(queries.sources.queryKey, statuses);
  client.setQueryData(queries.kpis.queryKey, [
    {
      id: 'latest',
      label: 'Latest',
      tiles: [
        { id: 'readiness', label: 'Readiness', unit: 'score', value: 70, source: null, change: null, changeUnit: 'percent', against: 'average', tone: 'normal', parts: [] },
      ],
    },
  ]);
  client.setQueryData(queries.muscles.queryKey, null);
  client.setQueryData(queries.cardioEffort.queryKey, null);
  // The failure stays as it is while rendering, rather than showing as a new attempt.
  client.setQueryDefaults(queries.activity.queryKey, { retryOnMount: false });
  await client.prefetchQuery({ ...queries.activity, retry: false, queryFn: () => Promise.reject(new Error('500 Internal Server Error')) });

  const html = render(client, <PageView id="overview" range="90d" report={() => {}} />);
  const alerts = [...html.matchAll(/role="alert"><h2 class="label">([^<]+)</g)].map((m) => m[1]);
  expect(alerts).toEqual(['Activity']);
  expect(html).toContain('Could not load: <!-- -->500 Internal Server Error');
  expect(html).toContain('<h3 class="label">Readiness</h3>');
  expect(html).not.toContain('Loading');
});

test('on the Overview the range changes the cardio effort alone: the key figures, the activity and the muscle load stay', () => {
  const tile: KpiTile = { ...RESTING, id: 'workouts', label: 'Workouts' };
  const client = createQueryClient();
  client.setQueryData(queries.settings.queryKey, settings);
  client.setQueryData(queries.sources.queryKey, statuses);
  client.setQueryData(queries.kpis.queryKey, [{ id: 'latest', label: 'Latest', tiles: [RESTING] }, { id: 'last30', label: 'Last 30 days', tiles: [tile] }]);
  client.setQueryData(queries.activity.queryKey, { days: [{ day: '2026-12-27', minutes: 30, level: 2 as const, workouts: [] }] });
  client.setQueryData(queries.muscles.queryKey, { reading: null, muscles: [] });
  client.setQueryData(queries.cardioEffort.queryKey, {
    ranges: cardRanges('2026-12-27'),
    weeks: [{ ...WEEK, start: '2025-02-02', end: '2025-02-08' }, WEEK],
    needsMaxHeartRate: false,
  });
  const parts = (range: RangeId) => render(client, <PageView id="overview" range={range} report={() => {}} />).split('aria-label="Cardio effort"');
  const [month, all] = [parts('30d'), parts('all')];
  expect(month[0]).toContain('aria-label="Key figures"');
  expect(month[0]).toContain('aria-label="Activity"');
  expect(month[0]).toContain('aria-label="Muscle load"');
  expect(all[0]).toBe(month[0] ?? '');
  expect([month, all].map((p) => p[1]?.match(/class="week-target"/g)?.length)).toEqual([1, 2]);
});

test('with no source connected the Overview points to Settings', () => {
  const client = createQueryClient();
  client.setQueryData(queries.sources.queryKey, statuses.map((s) => ({ ...s, connected: false })));
  const html = render(client, <PageView id="overview" range="90d" report={() => {}} />);
  expect(html).toContain('Connect a source');
  expect(html).toContain('href="#settings"');
  expect(html).not.toContain('Key figures');
});

/** The day the Strength page's answers are for. */
const FIXTURE_NOW = new Date(2026, 11, 27, 12);
const NOTHING = { rows: [], noMuscle: [] };
const NO_MUSCLES: StrengthPage['muscles'] = { '30d': NOTHING, '90d': NOTHING, '1y': NOTHING, all: NOTHING };
const RANGE_LIST: StrengthPage['ranges'] = RANGES.map((r) => ({ id: r.id, label: r.label, since: null }));
const COMBOS = SOURCES.reduce<SourceId[][]>((acc, { id }) => [...acc, ...acc.map((c) => [...c, id])], [[]]);

describe('the Strength page', () => {
  const dir = mkdtempSync(join(tmpdir(), 'baseline-strength-page-'));
  let db: ReturnType<typeof openDb>;
  // One strength workout per source, clear of each other, and Tonal's own data.
  beforeAll(() => {
    db = openDb(dir);
    db.transaction(() => {
      for (const [i, { id }] of SOURCES.entries()) {
        const startedAt = new Date(FIXTURE_NOW.getTime() - (i + 1) * 5 * 3_600_000).toISOString();
        upsertWorkoutSummary(db, {
          source: id,
          vendorId: `${id}-lift`,
          startedAt,
          endedAt: new Date(Date.parse(startedAt) + 1_800_000).toISOString(),
          kind: 'strength',
          workoutType: 'strength',
          name: 'Lift',
          durationS: 1800,
          calories: null,
          distanceM: null,
          avgHr: null,
          maxHr: null,
          output: null,
          effort: null,
          custom: null,
          program: null,
          exerciseCount: null,
          volumeKg: 100,
          hrSeries: null,
          intensity: null,
        });
        if (id !== 'tonal') continue;
        upsertDailyScores(db, { source: 'tonal', day: localDate(FIXTURE_NOW), strength: 500 });
        replaceMuscleScores(db, 'tonal', [{ muscle: 'Chest', region: 'upper', score: 520, updatedAt: null }]);
        upsertMovement(db, { source: 'tonal', vendorId: 'b', name: 'Bench Press', muscleGroups: ['Chest'], equipment: null });
        replaceStrengthSets(db, 'tonal', 'tonal-lift', [{ movementId: 'b', startedAt, weightKg: 40, volumeKg: 100, reps: 5, oneRepMaxKg: 50 }]);
      }
    })();
  });
  afterAll(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  test.each(COMBOS.map((c) => [c.join('+') || 'none', c] as const))(
    "connected %s: the scores and movements only with Tonal; the muscles always, with every source's workouts",
    (_, connected) => {
      const client = createQueryClient();
      client.setQueryData(queries.settings.queryKey, settings);
      client.setQueryData(queries.strength.queryKey, strengthPage(db, connected, FIXTURE_NOW));
      const list = movementList(db, connected);
      client.setQueryData(queries.movements.queryKey, list);
      client.setQueryData(queries.effortByMovement.queryKey, effortByMovement(db, connected, FIXTURE_NOW));
      for (const m of list) {
        const progress = movementProgress(db, connected, m.id, FIXTURE_NOW, DEFAULT_RANGE);
        if (progress) client.setQueryData(queries.movement(m.id, DEFAULT_RANGE).queryKey, progress);
      }
      const html = render(client, <PageView id="strength" range="90d" report={() => {}} />);
      expect(html).toMatch(/^<div class="strength-page fill-height">/);
      const sections = [...html.matchAll(/<section class="[^"]*" aria-label="([^"]+)"/g)].map((m) => m[1]);
      expect(sections).toEqual(connected.includes('tonal') ? ['Strength score', 'Muscles', 'Movements', 'Progression'] : ['Muscles']);
      const n = connected.length;
      const tile = (label: string, value: string) => `<h3 class="label">${label}</h3><p class="kpi-value">${value}`;
      if (n === 0) expect(html).toContain('No strength workouts yet');
      else for (const [label, value] of [['Sessions', `${n}</p>`], ['Training time', (n / 2).toFixed(1)], ['Volume', `${n}00.0`]] as const) expect(html).toContain(tile(label, value));
      expect(html).not.toContain('Loading');
    },
  );
});

test('on the Strength page a failed read leaves the rest: the movements, the scores and muscles, the chosen movement', async () => {
  const failing = async (key: readonly unknown[]) => {
    const client = createQueryClient();
    client.setQueryData(queries.settings.queryKey, settings);
    client.setQueryDefaults(key, { retryOnMount: false });
    await client.prefetchQuery({ queryKey: key, retry: false, queryFn: () => Promise.reject(new Error('500')) });
    return client;
  };
  const alerts = (html: string) => [...html.matchAll(/role="alert"><h2 class="label">([^<]+)</g)].map((m) => m[1]);
  const noList = await failing(queries.movements.queryKey);
  noList.setQueryData(queries.strength.queryKey, { ranges: RANGE_LIST, training: null, muscles: NO_MUSCLES, scores: null });
  const top = render(noList, <PageView id="strength" range="90d" report={() => {}} />);
  expect(alerts(top)).toEqual(['Movements']);
  expect(top).toContain('No strength workouts yet');

  const noStrength = await failing(queries.strength.queryKey);
  noStrength.setQueryData(queries.movements.queryKey, []);
  noStrength.setQueryData(queries.effortByMovement.queryKey, {
    since: '2026-12-01',
    movements: [{ id: 'p', name: 'Plank', sessions: 1, sets: 1, easy: 1, optimal: 0, max: 0, roomToPush: false }],
  });
  const bottom = render(noStrength, <PageView id="strength" range="90d" report={() => {}} />);
  expect(alerts(bottom)).toEqual(['Strength']);
  expect(bottom).toContain('Plank');

  // The chosen movement's own read fails in its place: the list stays, with no failure of its own.
  const noProgress = await failing(queries.movement('b', DEFAULT_RANGE).queryKey);
  noProgress.setQueryData(queries.strength.queryKey, { ranges: RANGE_LIST, training: null, muscles: NO_MUSCLES, scores: null });
  noProgress.setQueryData(queries.effortByMovement.queryKey, null);
  noProgress.setQueryData(queries.movements.queryKey, [
    { id: 'b', name: 'Bench Press', muscleGroups: ['Chest'], equipment: null, basis: 'heaviest', bestKg: 40, bestDay: '2026-12-20', lastDay: '2026-12-20' },
  ]);
  const list = render(noProgress, <PageView id="strength" range="90d" report={() => {}} />);
  expect(alerts(list)).toEqual(['Bench Press']);
  expect(list).toContain('class="movement-row"');
});

/** Two 30-minute runs at 0.3 s/m, as the server would send them: one Your workouts row. */
const run = (id: string, day: string): CardioRow => ({
  id,
  source: 'oura',
  startedAt: `${day}T12:00:00.000Z`,
  endedAt: `${day}T12:30:00.000Z`,
  workoutType: 'cardio',
  name: 'Morning run',
  kind: 'running',
  durationS: 1800,
  distanceM: 6000,
  avgHr: 140,
  output: null,
  hrSeries: null,
});
const RUNS = yourWorkouts([run('oura:r1', '2026-12-13'), run('oura:r2', '2026-12-20')], new Map(), () => true);

/** A Cardio page answer, as the server sends it for every type, with nothing in it but what `over` gives. */
const cardioAnswer = (over: Partial<CardioPage> = {}): CardioPage => ({
  ...cardioFigures([], new Map(), '2026-12-27'),
  workouts: [],
  heartRateZones: heartRateZones([], null, '2026-12-27'),
  effort: null,
  last30: { workouts: cardioLast30Workouts([], new Date(2026, 11, 27, 12)), body: [] },
  filter: { types: [], type: null },
  ...over,
});
const RESTING: KpiTile = {
  id: 'restingHeartRate',
  label: 'Resting heart rate',
  unit: 'bpm',
  value: 52,
  source: null,
  change: -4,
  changeUnit: 'percent',
  against: 'previous',
  tone: 'inverted',
  parts: [],
};
const hrv = { values: [{ day: '2026-12-27', source: 'oura' as const, value: 44 }], sources: ['oura' as const] };
const SIGNALS = cardioSignalFigures({ restingHeartRate: null, hrv, vo2Max: null }, '2026-12-27');
const TYPES: CardioPage['filter']['types'] = [
  { key: 'run', label: 'Run' },
  { key: 'bike', label: 'Bike' },
];

test('the Cardio page is three rows: the strip, the fitness trend beside the effort from the same read, then your workouts, zones and body signals', () => {
  const client = createQueryClient();
  client.setQueryData(queries.cardio(null).queryKey, cardioAnswer({ workouts: RUNS, effort: { ranges: [], weeks: [], needsMaxHeartRate: true } }));
  client.setQueryData(queries.settings.queryKey, settings);
  client.setQueryData(queries.cardioSignals.queryKey, SIGNALS);
  const html = render(client, <PageView id="cardio" range="90d" report={() => {}} />);
  expect(html).toMatch(
    /^<div class="cardio-page"><section class="card kpis cardio-strip" aria-label="Last 30 days">.*<div class="cardio-row cardio-middle"><section class="card cardio" aria-label="Fitness trend">.*<section class="card cardio" aria-label="Cardio effort">.*<div class="cardio-row cardio-bottom"><section class="card cardio" aria-label="Your workouts">.*aria-label="Heart rate zones">.*aria-label="Body signals"/,
  );
  // Every figure of the strip is there, even with no data: a dash.
  for (const label of ['Time', 'Workouts', 'Distance', 'Output', 'Avg heart rate']) expect(html).toContain(`<h3 class="label">${label}</h3>`);
  expect(html).not.toContain('Personal bests');
  expect(html).not.toContain('Not filtered by type');
});

test('the Cardio page leaves out what the server says has nothing to show; the zones card is always there', () => {
  const client = createQueryClient();
  client.setQueryData(queries.cardio(null).queryKey, cardioAnswer());
  client.setQueryData(queries.settings.queryKey, settings);
  client.setQueryData(queries.cardioSignals.queryKey, null);
  const html = render(client, <PageView id="cardio" range="90d" report={() => {}} />);
  expect(html).toContain('aria-label="Fitness trend"');
  expect(html).toContain('aria-label="Heart rate zones"');
  for (const absent of ['Cardio effort', 'Your workouts', 'Body signals', 'aria-label="Workout type"', '>Body<']) expect(html).not.toContain(absent);
});

test("the type filter offers All and the server's types, pressed as the server applied; none with one type", () => {
  const client = createQueryClient();
  client.setQueryData(queries.settings.queryKey, settings);
  client.setQueryData(queries.cardioSignals.queryKey, null);
  client.setQueryData(queries.cardio(null).queryKey, cardioAnswer({ filter: { types: TYPES, type: null } }));
  const html = render(client, <PageView id="cardio" range="90d" report={() => {}} />);
  const pills = [...html.matchAll(/<button type="button" aria-pressed="(true|false)">([^<]+)<\/button>/g)]
    .filter((m) => ['All', 'Bike', 'Run'].includes(m[2] ?? ''))
    .map((m) => [m[2], m[1]]);
  expect(pills).toEqual([
    ['All', 'true'],
    ['Run', 'false'],
    ['Bike', 'false'],
  ]);
  expect(html).toContain('aria-label="Workout type"');
  client.setQueryData(queries.cardio(null).queryKey, cardioAnswer({ filter: { types: TYPES.slice(0, 1), type: null } }));
  expect(render(client, <PageView id="cardio" range="90d" report={() => {}} />)).not.toContain('aria-label="Workout type"');
});

test('while a type is chosen, the body figures and the body signals say they are not filtered by it', () => {
  const client = createQueryClient();
  client.setQueryData(queries.settings.queryKey, settings);
  client.setQueryData(queries.cardioSignals.queryKey, SIGNALS);
  const body = { workouts: cardioLast30Workouts([], new Date(2026, 11, 27, 12)), body: [RESTING] };
  client.setQueryData(queries.cardio(null).queryKey, cardioAnswer({ last30: body, filter: { types: TYPES, type: null } }));
  const all = render(client, <PageView id="cardio" range="90d" report={() => {}} />);
  expect(all).toContain('<h2 class="label">Last 30 days</h2>');
  expect(all).toContain('<h3 class="label">Resting heart rate</h3>');
  expect(all).not.toContain('Not filtered by type');

  // The page reads which type applied from the server's answer.
  client.setQueryData(queries.cardio(null).queryKey, cardioAnswer({ last30: body, filter: { types: TYPES, type: 'run' } }));
  const runs = render(client, <PageView id="cardio" range="90d" report={() => {}} />);
  expect(runs).toContain('<h2 class="label">Last 30 days · Run</h2>');
  expect(runs.match(/Not filtered by type/g)).toHaveLength(2);
  expect(runs).toMatch(/<h2 class="label">Body<\/h2><p class="tag">Not filtered by type<\/p>/);
  expect(runs).toMatch(/aria-label="Body signals">.*Not filtered by type/);
});

test('the Cardio page shows your workouts in the units of the settings', () => {
  const client = createQueryClient();
  client.setQueryData(queries.cardio(null).queryKey, cardioAnswer({ workouts: RUNS }));
  client.setQueryData(queries.cardioSignals.queryKey, null);
  client.setQueryData(queries.settings.queryKey, { ...settings, units: 'lb' });
  expect(render(client, <PageView id="cardio" range="90d" report={() => {}} />)).toContain('8:03 /mi');
});
