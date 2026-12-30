import { describe, expect, test } from 'bun:test';
import { SOURCES, type SourceId } from '../server/sources';
import { WORKOUT_TYPES, type WorkoutType } from '../server/workout-types';
import { type Page, PAGES, tabsFor, viewFor } from './pages';

const IDS: SourceId[] = SOURCES.map((s) => s.id);

/** Every combination of the sources that exist, including none. */
const COMBOS: SourceId[][] = IDS.reduce<SourceId[][]>((acc, id) => [...acc, ...acc.map((c) => [...c, id])], [[]]);

// Rows that do not exist yet, so the filter is proved for each source and for a page of several.
// The ids are cast: PageId only names pages that exist.
const row = (id: string, anyOf: SourceId[]): Page => ({ id: id as Page['id'], label: id, icon: 'overview', anyOf });
const typed = (id: string, workouts: WorkoutType | 'any'): Page => ({ id: id as Page['id'], label: id, icon: 'overview', workouts });

/** The workout-type sets the connected sources can have. */
const TYPE_SETS: WorkoutType[][] = [[], ['strength'], ['cardio'], ['other'], ['strength', 'cardio']];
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
    expect(tabsFor(connected, [], TEST_PAGES).map((t) => t.id as string)).toEqual(expected);
  });
});

test('the tabs read Overview, Strength, Cardio, Body, Workout History', () => {
  const order = ['Overview', 'Strength', 'Cardio', 'Body', 'Workout History'];
  expect(PAGES.map((p) => p.label)).toEqual(order);
  expect(tabsFor(['withings', 'tonal'], WORKOUT_TYPES).map((t) => t.label)).toEqual(order);
});

test('the address names the view; anything else is the Overview', () => {
  const tabs = tabsFor(['withings'], [], TEST_PAGES);
  expect(viewFor('', tabs)).toBe('overview');
  expect(viewFor('#overview', tabs)).toBe('overview');
  expect(viewFor('#settings', tabs)).toBe('settings');
  expect(viewFor('#nope', tabs)).toBe('overview');
  expect(viewFor('#only-withings', tabs) as string).toBe('only-withings');
  // A page whose source is not connected has no tab, so its address falls back.
  expect(viewFor('#only-oura', tabs)).toBe('overview');
});

describe.each(TYPE_SETS.map((t) => [t.join('+') || 'none', t] as const))('workout types: %s', (_, types) => {
  test('a workout-type page has a tab only when the connected sources have workouts of its type', () => {
    const pages = [PAGES[0]!, ...WORKOUT_TYPES.map((t) => typed(`only-${t}`, t)), typed('any', 'any')];
    const expected = [
      'overview',
      ...WORKOUT_TYPES.filter((t) => types.includes(t)).map((t) => `only-${t}`),
      ...(types.length > 0 ? ['any'] : []),
    ];
    expect(tabsFor([], types, pages).map((t) => t.id as string)).toEqual(expected);
  });
});

const REAL = COMBOS.flatMap((c) => TYPE_SETS.map((t) => [`${c.join('+') || 'none'} / ${t.join('+') || 'no workouts'}`, c, t] as const));

describe.each(REAL)('real pages, %s', (_, connected, types) => {
  const tabs = tabsFor(connected, types);
  const has = (id: string) => tabs.some((t) => t.id === id);

  test('Strength has a tab exactly when Tonal is connected or a connected source has strength workouts', () => {
    const strength = connected.includes('tonal') || types.includes('strength');
    expect(has('strength')).toBe(strength);
    expect(viewFor('#strength', tabs)).toBe(strength ? 'strength' : 'overview');
  });

  test('there is no Movements tab: an old #movements address gives what #strength does', () => {
    expect(has('movements')).toBe(false);
    expect(viewFor('#movements', tabs)).toBe(viewFor('#strength', tabs));
  });

  test('Cardio has a tab exactly when a connected source has cardio workouts', () => {
    expect(has('cardio')).toBe(types.includes('cardio'));
    expect(viewFor('#cardio', tabs)).toBe(types.includes('cardio') ? 'cardio' : 'overview');
  });

  test('there is no Weekly page: an old #weekly address gives the Overview', () => {
    expect(has('weekly')).toBe(false);
    expect(viewFor('#weekly', tabs)).toBe('overview');
  });

  test('Workout History has a tab exactly when a connected source has any workout', () => {
    expect(has('workouts')).toBe(types.length > 0);
    expect(viewFor('#workouts', tabs)).toBe(types.length > 0 ? 'workouts' : 'overview');
  });
});

test('the Body page has a tab only while Withings is connected', () => {
  const hasBody = (connected: SourceId[]) => tabsFor(connected, []).some((t) => t.id === 'body');
  for (const connected of COMBOS) expect(hasBody(connected)).toBe(connected.includes('withings'));
});
