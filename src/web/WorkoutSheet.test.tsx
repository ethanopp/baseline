import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { renderToString } from 'react-dom/server';
import type { WorkoutDetail } from '../server/analytics/workouts';
import type { Units } from '../server/settings';
import { WorkoutSheet } from './WorkoutSheet';

const figures = (f: Partial<WorkoutDetail['members'][number]['figures']>) => ({
  avg_hr: null,
  max_hr: null,
  calories: null,
  duration_s: null,
  distance_m: null,
  output: null,
  effort: null,
  volume_kg: null,
  ...f,
});

/** A Peloton run and the Oura run recorded during it. */
const RUN: WorkoutDetail = {
  id: 'oura:s1',
  name: '30 min Tempo Run',
  day: '2026-06-13',
  workoutType: 'cardio',
  sources: [
    { id: 'peloton', label: 'Peloton' },
    { id: 'oura', label: 'Oura' },
  ],
  members: [
    {
      source: 'oura',
      sourceLabel: 'Oura',
      imported: false,
      figures: figures({ avg_hr: 148, effort: 80, duration_s: 1920, distance_m: 5000 }),
    },
    {
      source: 'peloton',
      sourceLabel: 'Peloton',
      imported: false,
      figures: figures({ avg_hr: 150, effort: 50, duration_s: 1800, output: 300 }),
    },
  ],
  used: [
    { measure: 'heartRate', column: 'avg_hr', value: 148, source: 'oura', sourceLabel: 'Oura' },
    { measure: 'calories', column: 'calories', value: null, source: null, sourceLabel: null },
    { measure: 'duration', column: 'duration_s', value: 1800, source: 'peloton', sourceLabel: 'Peloton' },
    { measure: 'distance', column: 'distance_m', value: 5000, source: 'oura', sourceLabel: 'Oura' },
    { measure: 'output', column: 'output', value: 300, source: 'peloton', sourceLabel: 'Peloton' },
    { measure: 'effort', column: 'effort', value: 80, source: 'oura', sourceLabel: 'Oura' },
  ],
  canSplit: true,
  candidates: [
    { id: 'tonal:s2', name: 'Full Body', day: '2026-06-13', sources: [{ id: 'tonal', label: 'Tonal' }] },
  ],
  performance: null,
};

const series = (...values: number[]): [number, number][] => values.map((v, i) => [i * 5, v]);
/** A Peloton ride's performance with all four metrics, 45 minutes long. */
const ALL_FOUR: NonNullable<WorkoutDetail['performance']> = [
  { slug: 'output', points: [...series(100, 200, 150), [2700, 180]] },
  { slug: 'cadence', points: [...series(80, 90, 85), [2700, 88]] },
  { slug: 'resistance', points: [...series(30, 45, 40), [2700, 42]] },
  { slug: 'heart_rate', points: [...series(120, 150, 160), [2700, 170]] },
];
/** A Peloton ride alone: one source, no split or merge. */
const RIDE: WorkoutDetail = {
  ...RUN,
  id: 'peloton:r1',
  sources: [{ id: 'peloton', label: 'Peloton' }],
  members: RUN.members.filter((m) => m.source === 'peloton'),
  canSplit: false,
  candidates: [],
  performance: ALL_FOUR,
};
const performance = (html: string) => html.match(/<section class="sheet-performance"[^>]*>(.*?)<\/section>/s)?.[1] ?? null;

const render = (detail: WorkoutDetail, units: Units = 'kg', error: string | null = null) =>
  renderToString(
    <WorkoutSheet detail={detail} units={units} busy={false} error={error} onSplit={() => {}} onMerge={() => {}} onClose={() => {}} />,
  );

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, ' ');

/** Each figure row's text, by its label. */
const figureRows = (html: string) =>
  Object.fromEntries(
    html
      .split('<li class="sheet-figure">')
      .slice(1)
      .map((row) => {
        const [, label = '', rest = ''] = row.split('</li>')[0]?.match(/<span class="label">([^<]*)<\/span>(.*)/) ?? [];
        return [label, text(rest).trim()];
      }),
  );

describe("a workout's sheet", () => {
  test('says which sources recorded it, and marks each value used with its source beside the other source\'s figure', () => {
    const html = render(RUN);
    expect(text(html)).toContain('Recorded by Peloton and Oura');
    expect(figureRows(html)).toEqual({
      'Heart rate': '148 bpm from Oura Peloton: 150 bpm',
      Duration: '30 min from Peloton Oura: 32 min',
      Distance: '5.00 km from Oura',
      Output: '300 kJ from Peloton',
      Effort: '80 from Oura Peloton: 50',
    });
    // A measure nobody recorded has no row.
    expect(html).not.toContain('Calories');
    expect(figureRows(render(RUN, 'lb')).Distance).toBe('3.11 mi from Oura');
  });

  test('an imported copy is marked so', () => {
    const copy = { ...RUN, members: RUN.members.map((m) => (m.source === 'peloton' ? { ...m, imported: true } : m)) };
    expect(figureRows(render(copy))['Heart rate']).toBe('148 bpm from Oura Peloton (imported): 150 bpm');
    expect(text(render(copy))).toContain('Peloton: an imported copy');
  });

  test('Split appears only for a merged workout; Merge with lists the candidates as buttons, and only when there are some', () => {
    const html = render(RUN);
    expect(html).toMatch(/<button type="button" class="text-button">Split into separate workouts<\/button>/);
    expect(html).toContain('<summary class="text-button">Merge with…</summary>');
    expect(html).toMatch(/<button type="button" class="text-button">Full Body · Jun 13 · Tonal<\/button>/);
    const single = render({ ...RUN, sources: [RUN.sources[0] as WorkoutDetail['sources'][number]], canSplit: false, candidates: [] });
    expect(single).not.toContain('Split into separate workouts');
    expect(single).not.toContain('Merge with');
    expect(text(single)).toContain('Recorded by Peloton');
    expect(single).toContain('>Close</button>');
  });

  test('a split or merge that was not saved says why inside the sheet', () => {
    expect(render(RUN)).not.toContain('role="alert"');
    const html = render(RUN, 'kg', 'Your choice was not saved: Error: 404 Not Found: No such workout');
    expect(html).toMatch(/<section class="card sheet"[^>]*>.*<p class="note failed" role="alert">Your choice was not saved: Error: 404 Not Found: No such workout<\/p>.*<\/section>/s);
  });

  test('a Peloton ride shows one chart per metric it reported, labelled, with average, peak and its length', () => {
    const section = performance(render(RIDE)) ?? '';
    expect(section.match(/<svg/g)).toHaveLength(4);
    expect(text(section)).toContain('Performance Output avg 158 · peak 200 W');
    for (const label of ['Output', 'Cadence', 'Resistance', 'Heart rate']) expect(section).toContain(`aria-label="${label} over the workout`);
    expect(text(section)).toContain('Heart rate avg 150 · peak 170 bpm');
    expect(text(section)).toContain('0 min');
    expect(text(section)).toContain('45 min');
  });

  test('a metric Peloton did not report has no chart', () => {
    const section = performance(render({ ...RIDE, performance: ALL_FOUR.filter((m) => m.slug === 'heart_rate') })) ?? '';
    expect(section.match(/<svg/g)).toHaveLength(1);
    expect(section).toContain('Heart rate');
    expect(section).not.toContain('Cadence');
    expect(section).not.toContain('Output');
  });

  test('a Peloton recording with no performance detail says "No detail available"; a workout without one has no section', () => {
    const empty = performance(render({ ...RIDE, performance: [] })) ?? '';
    expect(text(empty)).toContain('No detail available');
    expect(empty).not.toContain('<svg');
    expect(render(RUN)).not.toContain('sheet-performance');
    expect(render(RUN)).not.toContain('Performance');
  });

  test('a merged workout with a Peloton recording shows its charts as well as its sources, split and merge', () => {
    const html = render({ ...RUN, performance: ALL_FOUR });
    expect(performance(html)?.match(/<svg/g)).toHaveLength(4);
    expect(text(html)).toContain('Recorded by Peloton and Oura');
    expect(html).toContain('Split into separate workouts');
    expect(html).toContain('Merge with…');
  });

  // No browser runs in the tests: a static check of what would make the sheet wider than a phone.
  test('at 390 px wide: the sheet fills the screen, its rows wrap and nothing sets a fixed width', async () => {
    const css = await Bun.file(join(import.meta.dir, 'styles.css')).text();
    const rule = (selector: string) => css.match(new RegExp(`(?:^|\\n)${selector.replace('.', '\\.')}\\s*\\{([^}]*)\\}`))?.[1] ?? '';
    expect(rule('.sheet')).toContain('width: 100%');
    expect(rule('.sheet')).toContain('min-width: 0');
    for (const selector of ['.sheet-figure', '.sheet-used', '.sheet-others', '.sheet-facts']) expect(rule(selector)).toContain('flex-wrap: wrap');
    for (const [, body] of css.matchAll(/\.sheet[\w-]*[^{]*\{([^}]*)\}/g)) {
      expect(body).not.toMatch(/(?:^|\s)(?:min-)?width:\s*\d+px/);
      expect(body).not.toContain('nowrap');
    }
    expect(render(RUN)).not.toContain('style=');
    const charts = render(RIDE).match(/<svg[^>]*>/g) ?? [];
    expect(charts).toHaveLength(4);
    for (const svg of charts) {
      expect(svg).toContain('viewBox=');
      expect(svg).toContain('width="100%"');
    }
  });
});
