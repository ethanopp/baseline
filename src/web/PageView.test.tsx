import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ButtonHTMLAttributes, ReactElement, ReactNode } from 'react';

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement>;
import { renderToString } from 'react-dom/server';
import {
  type CardioPage,
  type EffortWeek,
  cardioFigures,
  cardioSignalFigures,
  cardioWorkoutTiles,
  heartRateZones,
} from '../server/analytics/cardio';
import { effortByMovement } from '../server/analytics/effort-by-movement';
import { movementList, movementProgress } from '../server/analytics/movements';
import type { KpiFigures, KpiTile } from '../server/analytics/overview';
import { cardRanges, DEFAULT_RANGE, perRange, RANGES, type RangeId } from '../server/analytics/ranges';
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
import type { Region } from '../server/muscles';
import type { Settings } from '../server/settings';
import { SOURCES, type SourceId, type SourceStatus } from '../server/sources';
import { createQueryClient, queries } from './api';
import { App } from './App';
import { PageFilters, StrengthRegionFilter } from './PageFilters';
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
  expect(asked(<PageView id={id} range="90d" cardioType={null} strengthRegion={null} report={() => {}} />)).toEqual(EXPECTED[id]);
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

test("every page's frame is the whole window, Settings' too", () => {
  const g = globalThis as { window?: unknown };
  const frame = (hash: string) => {
    g.window = { location: Object.assign(new URL(`http://baseline.local/${hash}`), { hash }) };
    return /<main class="([^"]*)"/.exec(renderToString(<App client={createQueryClient()} />))?.[1];
  };
  try {
    for (const id of [...PAGES.map((p) => p.id), 'settings']) expect([id, frame(`#${id}`)]).toEqual([id, 'page wide']);
  } finally {
    delete g.window;
  }
});

/** The Overview's key figures with these sections in every range. */
const kpiAnswer = (...sections: KpiFigures['sections'][RangeId]): KpiFigures => {
  const ranges = cardRanges('2026-12-27');
  return { ranges, sections: perRange(ranges, () => sections) };
};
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
    return filters === 1;
  };

  test('one on every page, 90 days at first; none on Settings', () => {
    expect(['#overview', '#body', '#strength', '#cardio', '#workouts', '#settings'].map((h) => hasFilter(h))).toEqual([true, true, true, true, true, false]);
    const { html } = appAt('#cardio');
    const at = html.slice(html.indexOf('aria-label="Date range"'));
    expect([...at.matchAll(/aria-pressed="(\w+)">([^<]+)</g)].slice(0, 4).map((m) => [m[2], m[1]])).toEqual([
      ['30 days', 'false'],
      ['90 days', 'true'],
      ['1 year', 'false'],
      ['All time', 'false'],
    ]);
  });

  test('it goes when the page has nothing it changes: no key figure and no effort weeks on the Overview, no measure on Body', () => {
    const overview = (weeks: EffortWeek[] | null, kpis?: KpiFigures) => (c: QueryClient) => {
      c.setQueryData(queries.cardioEffort.queryKey, weeks && { ranges: [], weeks, needsMaxHeartRate: true });
      if (kpis) c.setQueryData(queries.kpis.queryKey, kpis);
    };
    const figures = kpiAnswer({ id: 'latest', tiles: [RESTING] });
    expect(hasFilter('#overview', overview([], kpiAnswer()))).toBe(false);
    expect(hasFilter('#overview', overview(null, kpiAnswer()))).toBe(false);
    expect(hasFilter('#overview', overview([WEEK], kpiAnswer()))).toBe(true);
    expect(hasFilter('#overview', overview(null, figures))).toBe(true);
    // Until both have answered it is taken to have some.
    expect(hasFilter('#overview', overview(null))).toBe(true);
    expect(hasFilter('#body', (c) => c.setQueryData(queries.body.queryKey, { ranges: [], measures: [] }))).toBe(false);
  });

  test("no page fetches another's data to decide", () => {
    // A read that is not `enabled` holds a place in the cache and is never sent.
    const fetched = (hash: string) =>
      appAt(hash).client.getQueryCache().getAll().filter((q) => (q.options as { enabled?: boolean }).enabled !== false).map((q) => String(q.queryKey[0]));
    for (const { id } of PAGES) expect([...new Set(fetched(`#${id}`))].sort()).toEqual([...new Set([...EXPECTED[id].filter((k) => k !== 'movement'), 'sources', 'workoutTypes'])].sort());
  });

  test("Workout History's list is asked for over the page's range", () => {
    for (const { id: range } of RANGES) {
      const client = createQueryClient();
      render(client, <PageView id="workouts" range={range} cardioType={null} strengthRegion={null} report={() => {}} />);
      const keys = client.getQueryCache().getAll().map((q) => q.queryKey).filter((k) => k[0] === 'workouts');
      expect(keys).toEqual([['workouts', { type: null, source: null, range, pages: 1 }]]);
    }
  });

  test("the movement's progression is asked for over the page's range", () => {
    for (const { id: range } of RANGES) {
      const client = createQueryClient();
      client.setQueryData(queries.movements(null).queryKey, [
        { id: 'b', name: 'Bench Press', muscleGroups: [], equipment: null, basis: 'heaviest' as const, currentKg: 50, change: NO_CHANGE, lastDay: '2026-12-01' },
      ]);
      render(client, <PageView id="strength" range={range} cardioType={null} strengthRegion={null} report={() => {}} />);
      const keys = client.getQueryCache().getAll().map((q) => q.queryKey).filter((k) => k[0] === 'movement');
      expect(keys).toEqual([['movement', 'b', range]]);
    }
  });
});

/** A movement's change over every range when it has one workout only. */
const NO_CHANGE = perRange(cardRanges('2026-12-31'), () => ({ change: null, against: 'first' as const }));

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
  client.setQueryData(queries.kpis.queryKey, kpiAnswer({
    id: 'latest',
    tiles: [
      { id: 'readiness', label: 'Readiness', unit: 'score', value: 70, source: null, change: null, changeUnit: 'percent', against: 'start', tone: 'normal', parts: [] },
    ],
  }));
  client.setQueryData(queries.muscles.queryKey, null);
  client.setQueryData(queries.cardioEffort.queryKey, null);
  // The failure stays as it is while rendering, rather than showing as a new attempt.
  client.setQueryDefaults(queries.activity.queryKey, { retryOnMount: false });
  await client.prefetchQuery({ ...queries.activity, retry: false, queryFn: () => Promise.reject(new Error('500 Internal Server Error')) });

  const html = render(client, <PageView id="overview" range="90d" cardioType={null} strengthRegion={null} report={() => {}} />);
  const alerts = [...html.matchAll(/role="alert"><h2 class="label">([^<]+)</g)].map((m) => m[1]);
  expect(alerts).toEqual(['Activity']);
  expect(html).toContain('Could not load: <!-- -->500 Internal Server Error');
  expect(html).toContain('<h3 class="label">Readiness</h3>');
  expect(html).not.toContain('Loading');
});

test('on the Overview the range changes the key figures, the totals and the effort; the year heatmap and the muscle map stay', () => {
  const client = createQueryClient();
  client.setQueryData(queries.settings.queryKey, settings);
  client.setQueryData(queries.sources.queryKey, statuses);
  const ranges = cardRanges('2026-12-27');
  const values = { '30d': 1, '90d': 2, '1y': 3, all: 4 };
  client.setQueryData(queries.kpis.queryKey, {
    ranges,
    sections: perRange(ranges, ({ id }) => [
      { id: 'latest' as const, tiles: [{ ...RESTING, against: id === 'all' ? ('first' as const) : ('start' as const), change: values[id] }] },
      { id: 'totals' as const, tiles: [{ ...RESTING, id: 'workouts', label: 'Workouts', unit: 'count' as const, value: values[id] }] },
    ]),
  });
  client.setQueryData(queries.activity.queryKey, {
    // One day before the 30 days and one in them, so a filtered heatmap would differ.
    days: ['2026-02-01', '2026-12-27'].map((day) => ({ day, minutes: 30, level: 2 as const, workouts: [] })),
  });
  client.setQueryData(queries.muscles.queryKey, { reading: null, muscles: [] });
  client.setQueryData(queries.cardioEffort.queryKey, {
    ranges,
    weeks: [{ ...WEEK, start: '2025-02-02', end: '2025-02-08' }, WEEK],
    needsMaxHeartRate: false,
  });
  const page = (range: RangeId) => {
    const html = render(client, <PageView id="overview" range={range} cardioType={null} strengthRegion={null} report={() => {}} />);
    const part = (from: string, to: string) => html.slice(html.indexOf(from), html.indexOf(to, html.indexOf(from)));
    return {
      figures: part('aria-label="Key figures"', '</section>'),
      totals: part('<div class="heatmap-side">', '</section>'),
      heatmap: part('<div class="heatmap-scroll"', '<div class="heatmap-side">'),
      muscles: part('aria-label="Muscle load"', '</section>'),
      weeks: html.match(/class="week-target"/g)?.length,
    };
  };
  const [month, all] = [page('30d'), page('all')];
  expect(month.figures).toContain('▲ 1% over 30 days');
  expect(all.figures).toContain('▲ 4% since first reading');
  expect(month.totals).toMatch(/>Workouts<.*>1<.*▼ 4% vs prior 30d/);
  expect(all.totals).toMatch(/>Workouts<.*>4</);
  expect([month.weeks, all.weeks]).toEqual([1, 2]);
  expect(month.heatmap).toContain('class="heatmap-grid"');
  expect(all.heatmap).toBe(month.heatmap);
  expect(month.muscles).toContain('Muscle load');
  expect(all.muscles).toBe(month.muscles);
});

test('with no source connected the Overview points to Settings', () => {
  const client = createQueryClient();
  client.setQueryData(queries.sources.queryKey, statuses.map((s) => ({ ...s, connected: false })));
  const html = render(client, <PageView id="overview" range="90d" cardioType={null} strengthRegion={null} report={() => {}} />);
  expect(html).toContain('Connect a source');
  expect(html).toContain('href="#settings"');
  expect(html).not.toContain('Key figures');
});

/** The day the Strength page's answers are for. */
const FIXTURE_NOW = new Date(2026, 11, 27, 12);
const NO_MUSCLES: StrengthPage['muscles'] = { '30d': [], '90d': [], '1y': [], all: [] };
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
        replaceStrengthSets(db, 'tonal', 'tonal-lift', [{ movementId: 'b', startedAt, weightKg: 40, volumeKg: 100, reps: 5, oneRepMaxKg: 50, durationS: 30 }]);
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
      client.setQueryData(queries.strength(null).queryKey, strengthPage(db, connected, FIXTURE_NOW));
      const list = movementList(db, connected, FIXTURE_NOW);
      client.setQueryData(queries.movements(null).queryKey, list);
      client.setQueryData(queries.effortByMovement(null).queryKey, effortByMovement(db, connected, FIXTURE_NOW));
      for (const m of list) {
        const progress = movementProgress(db, connected, m.id, FIXTURE_NOW, DEFAULT_RANGE);
        if (progress) client.setQueryData(queries.movement(m.id, DEFAULT_RANGE).queryKey, progress);
      }
      const html = render(client, <PageView id="strength" range="90d" cardioType={null} strengthRegion={null} report={() => {}} />);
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
  const noList = await failing(queries.movements(null).queryKey);
  noList.setQueryData(queries.strength(null).queryKey, { region: null, ranges: RANGE_LIST, training: null, muscles: NO_MUSCLES, scores: null });
  const top = render(noList, <PageView id="strength" range="90d" cardioType={null} strengthRegion={null} report={() => {}} />);
  expect(alerts(top)).toEqual(['Movements']);
  expect(top).toContain('No strength workouts yet');

  const noStrength = await failing(queries.strength(null).queryKey);
  noStrength.setQueryData(queries.movements(null).queryKey, []);
  noStrength.setQueryData(queries.effortByMovement(null).queryKey, {
    since: '2026-12-01',
    movements: [{ id: 'p', name: 'Plank', sessions: 1, sets: 1, easy: 1, optimal: 0, max: 0, tag: 'room-to-push' }],
  });
  const bottom = render(noStrength, <PageView id="strength" range="90d" cardioType={null} strengthRegion={null} report={() => {}} />);
  expect(alerts(bottom)).toEqual(['Strength']);
  expect(bottom).toContain('Plank');

  // The chosen movement's own read fails in its place: the list stays, with no failure of its own.
  const noProgress = await failing(queries.movement('b', DEFAULT_RANGE).queryKey);
  noProgress.setQueryData(queries.strength(null).queryKey, { region: null, ranges: RANGE_LIST, training: null, muscles: NO_MUSCLES, scores: null });
  noProgress.setQueryData(queries.effortByMovement(null).queryKey, null);
  noProgress.setQueryData(queries.movements(null).queryKey, [
    { id: 'b', name: 'Bench Press', muscleGroups: ['Chest'], equipment: null, basis: 'heaviest', currentKg: 40, change: NO_CHANGE, lastDay: '2026-12-20' },
  ]);
  const list = render(noProgress, <PageView id="strength" range="90d" cardioType={null} strengthRegion={null} report={() => {}} />);
  expect(alerts(list)).toEqual(['Bench Press']);
  expect(list).toContain('class="movement-row"');
});

/** A Cardio page answer, as the server sends it for every type, with nothing in it but what `over` gives. */
const cardioAnswer = (over: Partial<CardioPage> = {}): CardioPage => {
  const today = '2026-12-27';
  const ranges = cardRanges(today);
  return {
    ...cardioFigures([], new Map(), today),
    distance: [],
    heartRateZones: heartRateZones([], null, ranges, today),
    effort: null,
    figures: perRange(ranges, (r) => ({ workouts: cardioWorkoutTiles([], r, today) })),
    filter: { types: [], type: null },
    ...over,
  };
};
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
  { key: 'bike', label: 'Ride' },
];

test('the Cardio page is three rows: the strip, the fitness trend beside the effort from the same read, then distance, zones and body signals', () => {
  const client = createQueryClient();
  client.setQueryData(queries.cardio(null).queryKey, cardioAnswer({ effort: { ranges: [], weeks: [], needsMaxHeartRate: true } }));
  client.setQueryData(queries.settings.queryKey, settings);
  client.setQueryData(queries.cardioSignals.queryKey, SIGNALS);
  const html = render(client, <PageView id="cardio" range="90d" cardioType={null} strengthRegion={null} report={() => {}} />);
  expect(html).toMatch(
    /^<div class="cardio-page"><section class="card kpis cardio-strip" aria-label="Last 90 days">.*<div class="cardio-row cardio-middle fill-height"><section class="card cardio" aria-label="Fitness trend">.*<section class="card cardio" aria-label="Cardio effort">.*<div class="cardio-row cardio-bottom fill-height"><section class="card cardio" aria-label="Distance this year">.*aria-label="Heart rate zones">.*aria-label="Body signals"/,
  );
  // Every figure of the strip is there, even with no data: a dash.
  for (const label of ['Time', 'Workouts', 'Distance', 'Output', 'Avg heart rate']) expect(html).toContain(`<h3 class="label">${label}</h3>`);
  expect(html).not.toContain('Personal bests');
  expect(html).not.toContain('Your workouts');
  expect(html).not.toContain('Not filtered by type');
});

test('the Cardio page leaves out what the server says has nothing to show; the distance and zones cards are always there', () => {
  const client = createQueryClient();
  client.setQueryData(queries.cardio(null).queryKey, cardioAnswer());
  client.setQueryData(queries.settings.queryKey, settings);
  client.setQueryData(queries.cardioSignals.queryKey, null);
  const html = render(client, <PageView id="cardio" range="90d" cardioType={null} strengthRegion={null} report={() => {}} />);
  expect(html).toContain('aria-label="Fitness trend"');
  expect(html).toContain('aria-label="Heart rate zones"');
  expect(html).toContain('No workouts with distance this year, or by this day last year');
  for (const absent of ['Cardio effort', 'Body signals', 'aria-label="Workout type"', '>Body<']) expect(html).not.toContain(absent);
});

describe('the type filter', () => {
  const answers = (over: Partial<CardioPage>) => (client: QueryClient) => {
    client.setQueryData(queries.settings.queryKey, settings);
    client.setQueryData(queries.cardioSignals.queryKey, null);
    client.setQueryData(queries.cardio(null).queryKey, cardioAnswer(over));
  };
  /** The tab row's filters, each with its buttons and whether each is pressed. */
  const filters = (html: string) => {
    const row = html.slice(html.indexOf('<div class="page-filters">'), html.indexOf('class="cardio-page"'));
    return [...row.matchAll(/role="group" aria-label="([^"]+)">(.*?)<\/div>/g)].map((m) => [
      m[1],
      [...(m[2] ?? '').matchAll(/aria-pressed="(\w+)">([^<]+)</g)].map((b) => [b[2], b[1]]),
    ]);
  };

  test("sits before the date filter in the tab row, with All and the server's types, pressed as the server applied", () => {
    const { html } = appAt('#cardio', answers({ filter: { types: TYPES, type: 'bike' } }));
    const [type, date] = filters(html);
    expect(type).toEqual(['Workout type', [['All', 'false'], ['Run', 'false'], ['Ride', 'true']]]);
    expect(date?.[0]).toBe('Date range');
    // The strip names the type, and has no control of its own.
    expect(html).toContain('<h2 class="label">Last 90 days · Ride</h2>');
    expect(html.match(/aria-label="Workout type"/g)).toHaveLength(1);
  });

  test('is not there with one type, before the page has answered, or on another page', () => {
    for (const html of [
      appAt('#cardio', answers({ filter: { types: TYPES.slice(0, 1), type: null } })).html,
      appAt('#cardio').html,
      appAt('#overview', answers({ filter: { types: TYPES, type: null } })).html,
    ]) {
      expect(html).toContain('aria-label="Date range"');
      expect(html).not.toContain('aria-label="Workout type"');
    }
  });

  test('the page and the filter ask for the chosen type with one read', () => {
    const client = createQueryClient();
    render(
      client,
      <>
        <PageFilters view="cardio" range="90d" onRange={() => {}} type="bike" onType={() => {}} region={null} onRegion={() => {}} />
        <PageView id="cardio" range="90d" cardioType="bike" strengthRegion={null} report={() => {}} />
      </>,
    );
    expect(client.getQueryCache().getAll().map((q) => q.queryKey).filter((k) => k[0] === 'cardio')).toEqual([['cardio', 'bike']]);
  });
});

describe('the body region filter', () => {
  /** The tab row's body region buttons, each with whether it is pressed. */
  const regions = (html: string) => {
    const group = html.match(/role="group" aria-label="Body region">(.*?)<\/div>/)?.[1] ?? '';
    return [...group.matchAll(/aria-pressed="(\w+)">([^<]+)</g)].map((b) => [b[2], b[1]]);
  };

  test('on Strength only, before the date filter: All, Upper, Lower, Core, All pressed at first', () => {
    const { html } = appAt('#strength');
    expect(regions(html)).toEqual([['All', 'true'], ['Upper', 'false'], ['Lower', 'false'], ['Core', 'false']]);
    expect(html.indexOf('aria-label="Body region"')).toBeLessThan(html.indexOf('aria-label="Date range"'));
    for (const hash of ['#cardio', '#overview', '#body', '#workouts']) expect(appAt(hash).html).not.toContain('aria-label="Body region"');
  });

  test('a button names its region; the pressed one is the region chosen', () => {
    const chosen: (Region | null)[] = [];
    const filter = StrengthRegionFilter({ region: 'lower', onRegion: (r) => chosen.push(r) });
    const group = (filter.type as (p: typeof filter.props) => ReactElement<{ children: ReactElement<ButtonProps>[] }>)(filter.props);
    const buttons = group.props.children;
    expect(buttons.map((b) => [b.props.children, b.props['aria-pressed']])).toEqual([
      ['All', false],
      ['Upper', false],
      ['Lower', true],
      ['Core', false],
    ]);
    for (const b of buttons) b.props.onClick?.({} as never);
    expect(chosen).toEqual([null, 'upper', 'lower', 'core']);
  });

  test("the page asks for the region's figures, movements and effort, and shows the region's first movement", () => {
    const client = createQueryClient();
    client.setQueryData(queries.movements('lower').queryKey, [
      { id: 'squat', name: 'Squat', muscleGroups: ['Quads'], equipment: null, basis: 'heaviest' as const, currentKg: 80, change: NO_CHANGE, lastDay: '2026-12-01' },
    ]);
    render(client, <PageView id="strength" range="90d" cardioType={null} strengthRegion="lower" report={() => {}} />);
    const keys = client.getQueryCache().getAll().map((q) => q.queryKey);
    expect(keys.filter((k) => k[0] === 'strength')).toEqual([['strength', 'lower']]);
    // Every region's movements and effort too, only to decide whether there is a movements row.
    for (const name of ['movements', 'effortByMovement'])
      expect(new Set(keys.filter((k) => k[0] === name).map((k) => k[1]))).toEqual(new Set(['lower', null]));
    expect(keys.filter((k) => k[0] === 'movement')).toEqual([['movement', 'squat', '90d']]);
  });

  test('a region with no movement keeps the movements row, which says so, with no filters and no progression', () => {
    const client = createQueryClient();
    client.setQueryData(queries.settings.queryKey, settings);
    client.setQueryData(queries.strength('core').queryKey, { region: 'core', ranges: RANGE_LIST, training: null, muscles: NO_MUSCLES, scores: null });
    client.setQueryData(queries.movements(null).queryKey, [
      { id: 'squat', name: 'Squat', muscleGroups: ['Quads'], equipment: null, basis: 'heaviest' as const, currentKg: 80, change: NO_CHANGE, lastDay: '2026-12-01' },
    ]);
    client.setQueryData(queries.effortByMovement(null).queryKey, null);
    client.setQueryData(queries.movements('core').queryKey, []);
    client.setQueryData(queries.effortByMovement('core').queryKey, null);
    const html = render(client, <PageView id="strength" range="90d" cardioType={null} strengthRegion="core" report={() => {}} />);
    const sections = [...html.matchAll(/<section class="[^"]*" aria-label="([^"]+)"/g)].map((m) => m[1]);
    expect(sections).toEqual(['Muscles', 'Movements']);
    expect(html).toContain('<h2 class="label">Movements</h2><p class="note">No core movements yet</p></section>');
    expect(html).not.toContain('type="search"');
    expect(html).not.toContain('Loading');
    const keys = client.getQueryCache().getAll().map((q) => q.queryKey);
    expect(keys.filter((k) => k[0] === 'movement' && k[1] !== null)).toEqual([]);
  });
});

test("the Cardio strip and the heart rate zones show the chosen range's own figures", () => {
  const ranges = cardRanges('2026-12-27');
  const values = { '30d': 11, '90d': 22, '1y': 33, all: 44 };
  const client = createQueryClient();
  client.setQueryData(queries.settings.queryKey, settings);
  client.setQueryData(queries.cardioSignals.queryKey, null);
  client.setQueryData(
    queries.cardio(null).queryKey,
    cardioAnswer({
      figures: perRange(ranges, ({ id }) => ({
        workouts: [{ ...RESTING, id: 'workouts', label: 'Workouts', unit: 'count', value: values[id] }],
      })),
      heartRateZones: perRange(ranges, ({ id }) => ({ zones: [], noHeartRateS: values[id] * 60, totalS: values[id] * 60 })),
    }),
  );
  for (const { id } of RANGES) {
    const html = render(client, <PageView id="cardio" range={id} cardioType={null} strengthRegion={null} report={() => {}} />);
    const strip = html.slice(html.indexOf('cardio-strip'), html.indexOf('</section>'));
    expect([...strip.matchAll(/class="kpi-value">(\d+)/g)].map((v) => Number(v[1]))).toEqual([values[id]]);
    expect(html).toContain(`${values[id]} min of ${values[id]} min without heart rate`);
  }
});

test('resting heart rate shows once, in the body signals, which say while a type is chosen that it does not narrow them', () => {
  const restingHeartRate = { values: [{ day: '2026-12-27', source: 'oura' as const, value: 52 }], sources: ['oura' as const] };
  const client = createQueryClient();
  client.setQueryData(queries.settings.queryKey, settings);
  client.setQueryData(queries.cardioSignals.queryKey, cardioSignalFigures({ restingHeartRate, hrv, vo2Max: null }, '2026-12-27'));
  const page = (type: CardioPage['filter']['type']) => {
    // The page reads which type applied from the server's answer.
    client.setQueryData(queries.cardio(null).queryKey, cardioAnswer({ filter: { types: TYPES, type } }));
    return render(client, <PageView id="cardio" range="90d" cardioType={null} strengthRegion={null} report={() => {}} />);
  };
  const [all, runs] = [page(null), page('run')];
  expect(all).toContain('<h2 class="label">Last 90 days</h2>');
  expect(all).not.toContain('Not filtered by type');
  expect(runs).toContain('<h2 class="label">Last 90 days · Run</h2>');
  expect(runs.match(/Not filtered by type/g)).toHaveLength(1);
  expect(runs).toMatch(/aria-label="Body signals">.*Not filtered by type/);
  for (const html of [all, runs]) {
    const strip = html.slice(html.indexOf('cardio-strip'), html.indexOf('</section>'));
    expect(strip).toContain('Workouts');
    for (const absent of ['Resting heart rate', '>Body<']) expect(strip).not.toContain(absent);
    expect(html.match(/<h3 class="label">Resting heart rate<\/h3>/g)).toHaveLength(1);
    expect(html).toMatch(/aria-label="Body signals">.*<h3 class="label">Resting heart rate<\/h3>/);
  }
});

test('the Cardio page shows distance in the units of the settings', () => {
  const client = createQueryClient();
  client.setQueryData(queries.cardio(null).queryKey, cardioAnswer({ distance: [{ year: 2026, points: [{ day: '2026-01-01', value: 16_093.44 }] }] }));
  client.setQueryData(queries.cardioSignals.queryKey, null);
  client.setQueryData(queries.settings.queryKey, { ...settings, units: 'lb' });
  expect(render(client, <PageView id="cardio" range="90d" cardioType={null} strengthRegion={null} report={() => {}} />)).toContain('10.00 mi');
});
