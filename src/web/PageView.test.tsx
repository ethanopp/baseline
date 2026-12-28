import { expect, test } from 'bun:test';
import { type QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { type CardioRow, cardioFigures, cardioSignalFigures, heartRateZones, yourWorkouts } from '../server/analytics/cardio';
import type { Settings } from '../server/settings';
import { SOURCES, type SourceStatus } from '../server/sources';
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
  movements: ['effortByMovement', 'movement', 'movements', 'settings'],
  strength: ['settings', 'strength'],
  cardio: ['cardio', 'cardioEffort', 'cardioSignals', 'settings'],
  workouts: ['settings', 'workouts'],
};

test.each(PAGES.map((p) => p.id))('the %s page asks only for its own data', (id) => {
  expect(asked(<PageView id={id} report={() => {}} />)).toEqual(EXPECTED[id]);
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

test("only the Overview's frame is wide; other pages keep the narrow frame", () => {
  const g = globalThis as { window?: unknown };
  const frame = (hash: string) => {
    g.window = { location: Object.assign(new URL(`http://baseline.local/${hash}`), { hash }) };
    return /<main class="([^"]*)"/.exec(renderToString(<App client={createQueryClient()} />))?.[1];
  };
  try {
    expect(frame('#overview')).toBe('page wide');
    expect(frame('#body')).toBe('page');
    expect(frame('#settings')).toBe('page');
  } finally {
    delete g.window;
  }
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

  const html = render(client, <PageView id="overview" report={() => {}} />);
  const alerts = [...html.matchAll(/role="alert"><h2 class="label">([^<]+)</g)].map((m) => m[1]);
  expect(alerts).toEqual(['Activity']);
  expect(html).toContain('Could not load: <!-- -->500 Internal Server Error');
  expect(html).toContain('<h3 class="label">Readiness</h3>');
  expect(html).not.toContain('Loading');
});

test('with no source connected the Overview points to Settings', () => {
  const client = createQueryClient();
  client.setQueryData(queries.sources.queryKey, statuses.map((s) => ({ ...s, connected: false })));
  const html = render(client, <PageView id="overview" report={() => {}} />);
  expect(html).toContain('Connect a source');
  expect(html).toContain('href="#settings"');
  expect(html).not.toContain('Key figures');
});

/** Two 30-minute runs at 0.3 s/m, as the server would send them: one Your workouts row. */
const run = (id: string, day: string): CardioRow => ({
  id,
  source: 'oura',
  startedAt: `${day}T12:00:00.000Z`,
  name: 'Morning run',
  kind: 'running',
  durationS: 1800,
  distanceM: 6000,
  avgHr: 140,
  output: null,
  effort: null,
  effortSource: null,
  hrSeries: null,
});
const RUNS = yourWorkouts([run('oura:r1', '2026-12-13'), run('oura:r2', '2026-12-20')], new Map(), () => true);

test("the Cardio page shows the fitness trend beside the Overview's weekly effort card, from the same cached read", () => {
  const client = createQueryClient();
  client.setQueryData(queries.cardio.queryKey, { ...cardioFigures([], new Map(), '2026-12-27'), workouts: [], heartRateZones: heartRateZones([], null, '2026-12-27') });
  client.setQueryData(queries.cardioEffort.queryKey, { weeks: [], needsMaxHeartRate: true });
  const html = render(client, <PageView id="cardio" report={() => {}} />);
  expect(html).toMatch(/^<div class="card-pair"><section class="card cardio" aria-label="Fitness trend">.*<section class="card cardio" aria-label="Cardio effort">/);
  // With no repeated workout the card is absent.
  expect(html).not.toContain('Your workouts');
  // The heart rate zones card is always there.
  expect(html).toContain('aria-label="Heart rate zones"');

  // As on the Overview, the effort card is absent when the server says it has nothing to show.
  client.setQueryData(queries.cardioEffort.queryKey, null);
  const without = render(client, <PageView id="cardio" report={() => {}} />);
  expect(without).toContain('aria-label="Fitness trend"');
  expect(without).not.toContain('Cardio effort');
});

test('the Cardio page shows the body signals under the pair, before your workouts, and leaves them out when the server says none', () => {
  const client = createQueryClient();
  client.setQueryData(queries.cardio.queryKey, { ...cardioFigures([], new Map(), '2026-12-27'), workouts: RUNS, heartRateZones: heartRateZones([], null, '2026-12-27') });
  client.setQueryData(queries.cardioEffort.queryKey, null);
  client.setQueryData(queries.settings.queryKey, settings);
  const hrv = { values: [{ day: '2026-12-27', source: 'oura' as const, value: 44 }], sources: ['oura' as const] };
  client.setQueryData(queries.cardioSignals.queryKey, cardioSignalFigures({ restingHeartRate: null, hrv, vo2Max: null }, '2026-12-27'));
  const html = render(client, <PageView id="cardio" report={() => {}} />);
  expect(html).toMatch(/^<div class="card-pair">.*aria-label="Fitness trend".*<\/div><section class="card body-card" aria-label="Body signals">.*aria-label="Heart rate zones">.*aria-label="Your workouts"/);
  expect(html).not.toContain('Personal bests');

  client.setQueryData(queries.cardioSignals.queryKey, null);
  expect(render(client, <PageView id="cardio" report={() => {}} />)).not.toContain('Body signals');
});

test('the Cardio page shows your workouts in place of personal bests, in the units of the settings', () => {
  const client = createQueryClient();
  client.setQueryData(queries.cardio.queryKey, { ...cardioFigures([], new Map(), '2026-12-27'), workouts: RUNS, heartRateZones: heartRateZones([], null, '2026-12-27') });
  client.setQueryData(queries.cardioEffort.queryKey, null);
  client.setQueryData(queries.cardioSignals.queryKey, null);
  client.setQueryData(queries.settings.queryKey, { ...settings, units: 'lb' });
  const html = render(client, <PageView id="cardio" report={() => {}} />);
  expect(html).toMatch(/<\/div><section class="card cardio" aria-label="Heart rate zones">.*<\/section><section class="card cardio" aria-label="Your workouts">/);
  expect(html).toContain('8:03 /mi');
});
