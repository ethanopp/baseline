import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { renderToString } from 'react-dom/server';
import type { RangeId } from '../server/analytics/ranges';
import type { HistoryWorkout, WorkoutHistory } from '../server/analytics/workouts';
import type { Units } from '../server/settings';
import type { SourceId } from '../server/sources';
import type { WorkoutType } from '../server/workout-types';
import { WorkoutHistoryCard } from './WorkoutHistory';

const base: HistoryWorkout = {
  id: 'oura:a',
  source: 'oura',
  sources: [{ id: 'oura', label: 'Oura' }],
  name: 'Morning run',
  kind: 'running',
  custom: null,
  program: null,
  workoutType: 'cardio',
  durationS: 2700,
  exerciseCount: null,
  volumeKg: null,
  output: null,
  distanceM: null,
  avgHr: null,
  startedAt: '2026-06-15T10:00:00.000Z',
  day: '2026-06-15',
  daysAgo: 0,
  excluded: false,
  opens: false,
};

const FULL: HistoryWorkout = {
  ...base,
  id: 'tonal:b',
  source: 'tonal',
  sources: [{ id: 'tonal', label: 'Tonal' }],
  name: 'Upper Push',
  kind: 'Strength training',
  custom: true,
  program: 'Build Strength',
  workoutType: 'strength',
  durationS: 3000,
  exerciseCount: 8,
  volumeKg: 12345.6,
  startedAt: '2026-06-14T10:00:00.000Z',
  day: '2026-06-14',
  daysAgo: 1,
};

const RIDE: HistoryWorkout = {
  ...base,
  id: 'peloton:e',
  source: 'peloton',
  sources: [{ id: 'peloton', label: 'Peloton' }],
  name: '30 min Climb Ride',
  kind: 'cycling',
  durationS: 1800,
  output: 312.6,
};

const OTHER: HistoryWorkout = {
  ...base,
  id: 'oura:c',
  name: 'yoga',
  kind: 'yoga',
  workoutType: 'other',
  durationS: null,
  exerciseCount: 1,
  day: '2026-06-05',
  daysAgo: 10,
};

/** A history from one source (no source filter) unless `sources` says otherwise. */
const of = (workouts: HistoryWorkout[], more = false, sources: WorkoutHistory['sources'] = [{ id: 'oura', label: 'Oura' }]) => ({
  workouts,
  more,
  sources,
});
const TWO_SOURCES: WorkoutHistory['sources'] = [
  { id: 'tonal', label: 'Tonal' },
  { id: 'peloton', label: 'Peloton' },
];

function render(
  history: WorkoutHistory | null,
  {
    type = null,
    source = null,
    range = 'all',
    units = 'kg',
    loading = false,
  }: { type?: WorkoutType | null; source?: SourceId | null; range?: RangeId; units?: Units; loading?: boolean } = {},
): string {
  return renderToString(
    <WorkoutHistoryCard
      history={history}
      type={type}
      onType={() => {}}
      source={source}
      onSource={() => {}}
      range={range}
      onMore={() => {}}
      loading={loading}
      units={units}
      onOpen={() => {}}
    />,
  );
}

/** The text of the page: tags dropped, entities decoded. */
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, ' ');

/** Each row's markup, in order. */
const rows = (html: string) => html.split(/<li class="workout-row[^"]*">/).slice(1);

describe('Workout History', () => {
  test('the card fills the height left and its list scrolls inside it, "Show more" staying below the list', () => {
    expect(render({ ...of([base]), more: true })).toMatch(
      /^<section class="card workouts fill-height".*<ul class="workout-list fill-scroll">.*<\/ul><button type="button" class="workouts-more"/,
    );
  });

  test('each row shows name, type, duration, counts, volume, date, days ago and source', () => {
    const html = render(of([base, FULL, OTHER]));
    const [run, lift, yoga] = rows(html).map(text);
    expect(run).toContain('Morning run');
    expect(run).toContain('Cardio');
    expect(run).toContain('45 min');
    expect(run).toContain('Jun 15');
    expect(run).toContain('today');
    expect(run).toContain('Oura');
    expect(lift).toContain('Upper Push');
    expect(lift).toContain('Custom');
    expect(lift).toContain('Build Strength');
    expect(lift).toContain('Strength');
    expect(lift).toContain('50 min');
    expect(lift).toContain('8 exercises');
    expect(lift).toContain('12345.6 kg');
    expect(lift).toContain('Jun 14');
    expect(lift).toContain('1 day ago');
    expect(lift).toContain('Tonal');
    expect(yoga).toContain('Other');
    expect(yoga).toContain('1 exercise ');
    expect(yoga).toContain('Jun 5');
    expect(yoga).toContain('10 days ago');
  });

  test('a workout of an excluded type is still listed, muted and marked Excluded', () => {
    const html = render(of([base, { ...OTHER, excluded: true }]));
    const [counted, excluded] = rows(html);
    expect(text(excluded ?? '')).toContain('Excluded');
    expect(text(excluded ?? '')).toContain('yoga');
    expect(text(counted ?? '')).not.toContain('Excluded');
    expect(html).toContain('<li class="workout-row excluded">');
    expect(html.match(/<li class="workout-row">/g)).toHaveLength(1);
  });

  test('volume is shown in the chosen unit', () => {
    expect(text(render(of([FULL]), { units: 'lb' }))).toContain('27217.4 lb');
  });

  test('a field the record lacks leaves nothing in its place', () => {
    const programWorkout = { ...FULL, id: 'tonal:d', custom: false };
    const [full, bare, notCustom] = rows(render(of([{ ...FULL, distanceM: 1000, avgHr: 120 }, base, programWorkout])));
    for (const cls of ['workout-custom', 'workout-program', 'workout-exercises', 'workout-volume', 'workout-distance', 'workout-hr']) {
      expect(full).toContain(`class="${cls}"`);
      expect(bare).not.toContain(`class="${cls}"`);
    }
    // A program workout (custom false) carries no Custom tag either.
    expect(notCustom).not.toContain('class="workout-custom"');
    // No duration either: no element, no dash.
    const [noDuration] = rows(render(of([OTHER])));
    expect(noDuration).not.toContain('workout-duration');
    expect(noDuration).not.toContain('—');
  });

  test('a row shows its distance in the chosen unit and its average heart rate after the duration, each only when it has one', () => {
    const both = { ...base, distanceM: 5000, avgHr: 141.6 };
    const [kmRow, distanceOnly, hrOnly] = rows(render(of([both, { ...base, distanceM: 5000 }, { ...base, avgHr: 142 }])));
    expect(text(kmRow ?? '')).toMatch(/45 min\s*5\.00 km\s*142 bpm/);
    expect(distanceOnly).toContain('class="workout-distance"');
    expect(distanceOnly).not.toContain('class="workout-hr"');
    expect(hrOnly).toContain('class="workout-hr"');
    expect(hrOnly).not.toContain('class="workout-distance"');
    expect(text(render(of([both]), { units: 'lb' }))).toContain('3.11 mi');
  });

  test('"Show more" appears only when there are more, and waits while loading', () => {
    expect(render(of([base]))).not.toContain('Show more');
    expect(render(of([base], true))).toMatch(/<button[^>]*class="workouts-more"[^>]*>Show more/);
    expect(render(of([base], true), { loading: true })).toMatch(/<button[^>]*disabled=""[^>]*>Show more/);
  });

  test('the type filter marks the current choice', () => {
    const pressed = (html: string) => [...html.matchAll(/aria-pressed="true"[^>]*>([^<]+)</g)].map((m) => m[1]);
    expect(pressed(render(of([])))).toEqual(['All']);
    expect(pressed(render(of([]), { type: 'strength' }))).toEqual(['Strength']);
  });

  test('an empty list says so, naming the filters and the period', () => {
    expect(text(render(of([])))).toContain('No workouts yet');
    expect(text(render(of([]), { type: 'cardio' }))).toContain('No cardio workouts');
    expect(text(render(of([], false, TWO_SOURCES), { source: 'peloton' }))).toContain('No workouts from Peloton');
    expect(text(render(of([], false, TWO_SOURCES), { type: 'cardio', source: 'tonal' }))).toContain('No cardio workouts from Tonal');
    expect(text(render(of([]), { range: '30d' }))).toContain('No workouts in the last 30 days');
    expect(text(render(of([], false, TWO_SOURCES), { type: 'cardio', source: 'tonal', range: '90d' }))).toContain(
      'No cardio workouts from Tonal in the last 90 days',
    );
  });

  test('a source filter appears once two or more sources record workouts, and marks the current choice', () => {
    const group = (html: string) => html.match(/<div class="segmented" role="group" aria-label="Source">(.*?)<\/div>/)?.[1];
    expect(group(render(of([base])))).toBeUndefined();
    const two = render(of([FULL, RIDE], false, TWO_SOURCES), { source: 'peloton' });
    expect(text(group(two) ?? '')).toBe(' All Tonal Peloton ');
    expect(group(two)).toMatch(/aria-pressed="true"[^>]*>Peloton</);
  });

  test("a ride shows its discipline beside its name and its total output in kJ, mixed with other sources' rows", () => {
    const [lift, ride, run] = rows(render(of([FULL, RIDE, base], false, TWO_SOURCES))).map(text);
    expect(ride).toContain('30 min Climb Ride');
    expect(ride).toContain('cycling');
    expect(ride).toContain('Cardio');
    expect(ride).toContain('30 min');
    expect(ride).toContain('313 kJ');
    expect(ride).toContain('Peloton');
    expect(lift).not.toContain('kJ');
    // A name that is its kind is not repeated.
    expect(text(rows(render(of([OTHER])))[0] ?? '').match(/yoga/g)).toHaveLength(1);
    expect(run).toContain('running');
  });

  test('a name opens the sheet when the server says the workout has one, whatever the sources; each row has its sources stacked, the main source first', () => {
    expect(render(of([base, OTHER], false, TWO_SOURCES))).not.toContain('<button type="button" class="text-button workout-open"');
    // A lone Tonal connection: its workout opens.
    expect(render(of([{ ...FULL, opens: true }]))).toMatch(/<button type="button" class="text-button workout-open">Upper Push<\/button>/);
    const merged: HistoryWorkout = { ...RIDE, opens: true, sources: [{ id: 'peloton', label: 'Peloton' }, { id: 'oura', label: 'Oura: heart rate' }] };
    const html = render(of([{ ...FULL, opens: true }, merged], false, TWO_SOURCES));
    const [lift, ride] = rows(html);
    expect(lift).toMatch(/<button type="button" class="text-button workout-open">Upper Push<\/button>/);
    expect(lift).toContain('<span class="workout-sources"><span class="workout-source">Tonal</span></span>');
    expect(ride).toContain(
      '<span class="workout-sources"><span class="workout-source">Peloton</span><span class="workout-source">Oura: heart rate</span></span>',
    );
  });

  // No browser runs in the tests, so this is a static check of what would make a row wider than a phone.
  test('at 390 px wide: rows wrap and nothing sets a width wider than the card', async () => {
    const css = await Bun.file(join(import.meta.dir, 'styles.css')).text();
    const rule = (selector: string) => {
      const m = css.match(new RegExp(`(?:^|\\n)${selector.replace('.', '\\.')}\\s*\\{([^}]*)\\}`));
      if (!m?.[1]) throw new Error(`no rule for ${selector}`);
      return m[1];
    };
    for (const selector of ['.workout-row', '.workout-facts']) {
      expect(rule(selector)).toContain('flex-wrap: wrap');
      expect(rule(selector)).toContain('min-width: 0');
    }
    expect(rule('.workout-main')).toContain('min-width: 0');
    // A long source label ("Oura: heart rate, calories") wraps inside the row's right column.
    expect(rule('.workout-source')).toContain('overflow-wrap: anywhere');
    const workoutRules = [...css.matchAll(/\.workouts?[\w-]*[^{]*\{([^}]*)\}/g)].map((m) => m[1] ?? '');
    for (const body of workoutRules) {
      for (const [, px] of body.matchAll(/(?:^|\s)(?:min-)?width:\s*(\d+)px/g)) expect(Number(px)).toBeLessThanOrEqual(358);
      expect(body).not.toContain('nowrap');
    }
    expect(render(of([FULL, base, OTHER], true))).not.toContain('style=');
  });
});
