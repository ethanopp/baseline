import { describe, expect, test } from 'bun:test';
import { SOURCES, type SourceId } from '../server/sources';
import { type Page, PAGES, tabsFor, viewFor } from './pages';

const IDS: SourceId[] = SOURCES.map((s) => s.id);

/** Every combination of the sources that exist, including none. */
const COMBOS: SourceId[][] = IDS.reduce<SourceId[][]>((acc, id) => [...acc, ...acc.map((c) => [...c, id])], [[]]);

// Rows that do not exist yet, so the filter is proved for each source and for a page of several.
// The ids are cast: PageId only names pages that exist.
const row = (id: string, anyOf: SourceId[]): Page => ({ id: id as Page['id'], label: id, icon: 'overview', anyOf });
const TEST_PAGES: Page[] = [
  PAGES[0]!,
  ...IDS.map((id) => row(`only-${id}`, [id])),
  row('tonal-or-peloton', ['tonal', 'peloton']),
];

test('there is one combination per subset of the sources, including none', () => {
  expect(COMBOS).toHaveLength(2 ** IDS.length);
});

describe.each(COMBOS.map((c) => [c.join('+') || 'none', c] as const))('connected: %s', (_, connected) => {
  test("a source's page has a tab only when one of its sources is connected, in table order", () => {
    const expected = [
      'overview',
      ...IDS.filter((id) => connected.includes(id)).map((id) => `only-${id}`),
      ...(connected.includes('tonal') || connected.includes('peloton') ? ['tonal-or-peloton'] : []),
    ];
    expect(tabsFor(connected, TEST_PAGES).map((t) => t.id as string)).toEqual(expected);
  });
});

test('the address names the view; anything else is the Overview', () => {
  const tabs = tabsFor(['withings'], TEST_PAGES);
  expect(viewFor('', tabs)).toBe('overview');
  expect(viewFor('#overview', tabs)).toBe('overview');
  expect(viewFor('#settings', tabs)).toBe('settings');
  expect(viewFor('#nope', tabs)).toBe('overview');
  expect(viewFor('#only-withings', tabs) as string).toBe('only-withings');
  // A page whose source is not connected has no tab, so its address falls back.
  expect(viewFor('#only-oura', tabs)).toBe('overview');
});

describe.each(COMBOS.map((c) => [c.join('+') || 'none', c] as const))('real pages, connected: %s', (_, connected) => {
  const training = connected.some((id) => id === 'oura' || id === 'tonal' || id === 'peloton');
  test('Strength and Workout History have tabs exactly when a training source is connected', () => {
    const tabs = tabsFor(connected);
    expect(tabs.some((t) => t.id === 'strength')).toBe(training);
    expect(tabs.some((t) => t.id === 'workouts')).toBe(training);
    expect(viewFor('#workouts', tabs)).toBe(training ? 'workouts' : 'overview');
    expect(viewFor('#strength', tabs)).toBe(training ? 'strength' : 'overview');
  });

  test('Weekly has a tab exactly when any source is connected', () => {
    const tabs = tabsFor(connected);
    expect(tabs.some((t) => t.id === 'weekly')).toBe(connected.length > 0);
    expect(viewFor('#weekly', tabs)).toBe(connected.length > 0 ? 'weekly' : 'overview');
  });

  test('Movements has a tab exactly when Tonal is connected', () => {
    const tabs = tabsFor(connected);
    expect(tabs.some((t) => t.id === 'movements')).toBe(connected.includes('tonal'));
    expect(viewFor('#movements', tabs)).toBe(connected.includes('tonal') ? 'movements' : 'overview');
  });
});
