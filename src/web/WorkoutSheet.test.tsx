import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { renderToString } from 'react-dom/server';
import type { TonalSection } from '../server/analytics/tonal-workout';
import type { MergeDetail, PelotonSection, WorkoutDetail } from '../server/analytics/workouts';
import type { Units } from '../server/settings';
import { type Pager, pagerFor, sheetPages, swipeStep, WorkoutSheet } from './WorkoutSheet';

const figures = (f: Partial<MergeDetail['members'][number]['figures']>) => ({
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
const MERGE: MergeDetail = {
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
  ],
  canSplit: true,
  candidates: [
    { id: 'tonal:s2', name: 'Full Body', day: '2026-06-13', sources: [{ id: 'tonal', label: 'Tonal' }] },
  ],
};
const RUN: WorkoutDetail = {
  id: 'oura:s1',
  name: '30 min Tempo Run',
  day: '2026-06-13',
  workoutType: 'cardio',
  effort: { value: 41.6, estimated: false },
  zones: null,
  merge: MERGE,
  sections: [],
};

/** A Tonal workout's part with one of every measure on its first set and none but weight and reps on its second. */
const TONAL: TonalSection = {
  kind: 'tonal',
  times: { n: 3, of: 5 },
  last: { id: 'oura:prev', day: '2026-06-06', volumeChangeKg: -10, volumeChangePct: -2.5 },
  tiles: { durationS: 2700, volumeKg: 1000, work: 300, sets: 2, reps: 18, exercises: 1 },
  columns: ['warmUp', 'weight', 'reps', 'volume', 'oneRepMax', 'repsInReserve', 'rangeOfMotion', 'peakPower', 'work'],
  exercises: [
    {
      movementId: 'mv-bench',
      name: 'Bench Press',
      sets: 2,
      bestWeightKg: 50,
      oneRepMaxKg: 60,
      rows: [
        { warmUp: true, weightKg: 40, reps: 8, targetReps: 10, volumeKg: 320, oneRepMaxKg: 60, repsInReserve: 2, rangeOfMotion: 42.5, peakPower: 210.5, work: 300 },
        { warmUp: null, weightKg: 50, reps: 10, targetReps: null, volumeKg: 500, oneRepMaxKg: null, repsInReserve: null, rangeOfMotion: null, peakPower: null, work: null },
      ],
      totals: { reps: 18, volumeKg: 820, work: 300 },
    },
  ],
};
const LIFT: WorkoutDetail = {
  id: 'tonal:a1',
  name: 'Full Body Strength',
  day: '2026-06-13',
  workoutType: 'strength',
  effort: { value: 19.5, estimated: true },
  zones: null,
  merge: null,
  sections: [TONAL],
};

const series = (...values: number[]): [number, number][] => values.map((v, i) => [i * 5, v]);
/** A Peloton ride's part with all four metrics, 45 minutes long. */
const PERFORMANCE: PelotonSection = {
  kind: 'peloton',
  metrics: [
    { slug: 'output', points: [...series(100, 200, 150), [2700, 180]] },
    { slug: 'cadence', points: [...series(80, 90, 85), [2700, 88]] },
    { slug: 'resistance', points: [...series(30, 45, 40), [2700, 42]] },
    { slug: 'heart_rate', points: [...series(120, 150, 160), [2700, 170]] },
  ],
};
/** A Peloton ride alone: one source, no merge details. */
const RIDE: WorkoutDetail = {
  id: 'peloton:r1',
  name: '45 min Climb Ride',
  day: '2026-06-13',
  workoutType: 'cardio',
  effort: null,
  zones: null,
  merge: null,
  sections: [PERFORMANCE],
};
const ridePart = (metrics: PelotonSection['metrics']): WorkoutDetail => ({ ...RIDE, sections: [{ kind: 'peloton', metrics }] });
const performance = (html: string) => html.match(/<section class="sheet-performance"[^>]*>(.*?)<\/section>/s)?.[1] ?? null;

const render = (detail: WorkoutDetail, units: Units = 'kg', error: string | null = null, pager: Pager | null = null) =>
  renderToString(
    <WorkoutSheet
      detail={detail}
      units={units}
      busy={false}
      error={error}
      onSplit={() => {}}
      onMerge={() => {}}
      onOpenWorkout={() => {}}
      onClose={() => {}}
      pager={pager}
      onPage={() => {}}
    />,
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
      // Baseline's score, not a source's.
      Effort: '42',
    });
    // A measure nobody recorded has no row.
    expect(html).not.toContain('Calories');
    expect(figureRows(render(RUN, 'lb')).Distance).toBe('3.11 mi from Oura');
  });

  test('its effort is Baseline\'s score, "Est." when estimated from its length, and absent when not scored', () => {
    expect(figureRows(render(LIFT)).Effort).toBe('20 Est.');
    expect(figureRows(render(RIDE)).Effort).toBeUndefined();
  });

  test("a source's 0 heart rate or distance, which the merge makes no figure, shows no 0 bpm or 0.00 km", () => {
    // As the merge gives it: Peloton ranked first sent 0 for both, so Oura's heart rate is used and Peloton has none.
    const zeroed = {
      ...RUN,
      merge: {
        ...MERGE,
        members: MERGE.members.map((m) => (m.source === 'peloton' ? { ...m, figures: { ...m.figures, avg_hr: null } } : m)),
      },
    };
    expect(figureRows(render(zeroed))['Heart rate']).toBe('148 bpm from Oura');
    // A lone source's 0s: nothing used for either.
    const none = {
      ...RUN,
      merge: {
        ...MERGE,
        members: MERGE.members.map((m) => ({ ...m, figures: { ...m.figures, avg_hr: null, distance_m: null } })),
        used: MERGE.used.map((u) => (u.measure === 'heartRate' || u.measure === 'distance' ? { ...u, value: null, source: null, sourceLabel: null } : u)),
      },
    };
    const html = render(none);
    expect(figureRows(html)).not.toHaveProperty('Heart rate');
    expect(figureRows(html)).not.toHaveProperty('Distance');
    expect(text(html)).not.toMatch(/\b0 bpm|0\.00 km/);
  });

  test('an imported copy is marked so', () => {
    const copy = { ...RUN, merge: { ...MERGE, members: MERGE.members.map((m) => (m.source === 'peloton' ? { ...m, imported: true } : m)) } };
    expect(figureRows(render(copy))['Heart rate']).toBe('148 bpm from Oura Peloton (imported): 150 bpm');
    expect(text(render(copy))).toContain('Peloton: an imported copy');
  });

  test('Split appears only for a merged workout; Merge with lists the candidates as buttons, and only when there are some', () => {
    const html = render(RUN);
    expect(html).toMatch(/<button type="button" class="text-button">Split into separate workouts<\/button>/);
    expect(html).toContain('<summary class="text-button">Merge with…</summary>');
    expect(html).toMatch(/<button type="button" class="text-button">Full Body · Jun 13 · Tonal<\/button>/);
    const single = render({ ...RUN, merge: { ...MERGE, sources: [MERGE.sources[0] as MergeDetail['sources'][number]], canSplit: false, candidates: [] } });
    expect(single).not.toContain('Split into separate workouts');
    expect(single).not.toContain('Merge with');
    expect(text(single)).toContain('Recorded by Peloton');
    expect(single).toContain('>Close</button>');
  });

  test('with one source recording workouts there is no sources line, split or merge', () => {
    const html = render(LIFT);
    expect(html).not.toContain('Recorded by');
    expect(html).not.toContain('Split into separate workouts');
    expect(html).not.toContain('Merge with');
    expect(html).toContain('>Close</button>');
  });

  test('a merged workout with a Tonal recording keeps its sources and merge controls beside the Tonal part', () => {
    const html = render({ ...RUN, sections: [TONAL] });
    expect(text(html)).toContain('Recorded by Peloton and Oura');
    expect(html).toContain('Split into separate workouts');
    expect(text(html)).toContain('#3 of 5');
  });

  test("a Tonal part: the times pill, the change since last time with its date as a link, the tiles", () => {
    const t = text(render(LIFT));
    expect(t).toContain('#3 of 5');
    expect(t).toContain('▼ −10.0 kg (−2.5%) vs last time, Jun 6');
    expect(render(LIFT)).toMatch(/<button type="button" class="text-button">Jun 6<\/button>/);
    expect(t).toMatch(/Duration 45 min Volume 1000\.0 kg Work 300 Sets 2 Reps 18 Exercises 1/);
    // The first time: no pill when Tonal names no workout, and no comparison.
    const first = text(render({ ...LIFT, sections: [{ ...TONAL, times: null, last: null }] }));
    expect(first).not.toContain('#');
    expect(first).not.toContain('last time');
    // A tile with no value is left out, never shown as 0.
    const bare = text(render({ ...LIFT, sections: [{ ...TONAL, tiles: { ...TONAL.tiles, work: null, reps: null } }] }));
    expect(bare).toContain("Duration 45 min Volume 1000.0 kg Sets 2 Exercises 1 Weight is Tonal's average per cable. Compact view");
  });

  test('an exercise shows its sets, best weight and one-rep max, and its table has only the columns given, in the person\'s units', () => {
    const html = render(LIFT, 'lb');
    expect(text(html)).toContain('Bench Press 2 sets · best 110.2 lb · 1RM 132.3 lb');
    const head = [...(html.match(/<thead>(.*?)<\/thead>/s)?.[1] ?? '').matchAll(/<th scope="col">([^<]*)<\/th>/g)].map((m) => m[1]);
    expect(head).toEqual(['Set', 'Warm-up', 'Weight (lb)', 'Reps', 'Volume (lb)', '1RM (lb)', 'RIR', 'ROM', 'Peak power', 'Work']);
    const body = (html.match(/<tbody>(.*?)<\/tbody>/s)?.[1] ?? '').split('</tr>').map((r) => text(r).trim()).filter(Boolean);
    // Range of motion, peak power and work have unconfirmed units: bare numbers, no % and no W.
    expect(body).toEqual(['1 Yes 88.2 8/10 705.5 132.3 2 42.5 210.5 300', '2 110.2 10 1102.3']);
    expect(text(html.match(/<tfoot>(.*?)<\/tfoot>/s)?.[1] ?? '').trim()).toBe('Total 18 1807.8 300');
    for (const absent of ['tonal-effort', 'Mode', 'Consistency', ' W<']) expect(html).not.toContain(absent);
    expect(html.match(/<tbody>(.*?)<\/tbody>/s)?.[1]).not.toContain('%');

    // Only weight, reps, volume and one-rep max reported: only their columns.
    const minimal = render({ ...LIFT, sections: [{ ...TONAL, columns: ['weight', 'reps', 'volume', 'oneRepMax'] }] });
    const minHead = [...(minimal.match(/<thead>(.*?)<\/thead>/s)?.[1] ?? '').matchAll(/<th scope="col">([^<]*)<\/th>/g)].map((m) => m[1]);
    expect(minHead).toEqual(['Set', 'Weight (kg)', 'Reps', 'Volume (kg)', '1RM (kg)']);
  });

  test("the sheet says once that weight is Tonal's average per cable, and not at all when no set has a weight", () => {
    const note = "Weight is Tonal's average per cable.";
    const two = { ...TONAL, exercises: [TONAL.exercises[0]!, { ...TONAL.exercises[0]!, movementId: 'mv-row', name: 'Row' }] };
    expect(text(render({ ...LIFT, sections: [two] })).split(note)).toHaveLength(2);
    const noWeight = { ...two, columns: TONAL.columns.filter((c) => c !== 'weight') };
    expect(text(render({ ...LIFT, sections: [noWeight] }))).not.toContain(note);
  });

  test('a Peloton part shows one chart per metric it reported, labelled, with average, peak and its length', () => {
    const section = performance(render(RIDE)) ?? '';
    expect(section.match(/<svg/g)).toHaveLength(4);
    for (const label of ['Output', 'Cadence', 'Resistance', 'Heart rate']) expect(section).toContain(`aria-label="${label} over the workout`);
    expect(text(section)).toContain('Performance Output avg 158 · peak 200 W');
    expect(text(section)).toContain('Heart rate avg 150 · peak 170 bpm');
    expect(text(section)).toContain('0 min');
    expect(text(section)).toContain('45 min');
  });

  test('a metric Peloton did not report has no chart', () => {
    const section = performance(render(ridePart(PERFORMANCE.metrics.filter((m) => m.slug === 'heart_rate')))) ?? '';
    expect(section.match(/<svg/g)).toHaveLength(1);
    expect(section).toContain('Heart rate');
    expect(section).not.toContain('Cadence');
    expect(section).not.toContain('Output');
  });

  test('a Peloton part with no performance detail says "No detail available"; a workout without one has no Performance', () => {
    const empty = performance(render(ridePart([]))) ?? '';
    expect(text(empty)).toContain('No detail available');
    expect(empty).not.toContain('<svg');
    expect(render(RUN)).not.toContain('sheet-performance');
    expect(render(LIFT)).not.toContain('sheet-performance');
  });

  test('a merged workout with a Peloton recording shows its charts as well as its sources, split and merge', () => {
    const html = render({ ...RUN, sections: [PERFORMANCE] });
    expect(performance(html)?.match(/<svg/g)).toHaveLength(4);
    expect(text(html)).toContain('Recorded by Peloton and Oura');
    expect(html).toContain('Split into separate workouts');
    expect(html).toContain('Merge with…');
  });

  test("a cardio workout's heart rate zones, highest first with the time without heart rate, once above a Peloton part's own charts", () => {
    // Made-up bounds in bpm for the ride's day (a max heart rate of 183).
    const zones = [0, 91, 109, 128, 146, 164].map((from, i) => ({ from, seconds: [300, 600, 1200, 300, 0, 0][i] ?? 0 }));
    const html = render({ ...RIDE, zones: { zones, noHeartRateS: 300, totalS: 2700 } });
    expect(html.match(/<section class="sheet-zones"/g)).toHaveLength(1);
    expect(text(html)).toContain(
      'Heart rate zones Zone 5 164+ 0 min 0% Zone 4 146–163 0 min 0% Zone 3 128–145 5 min 13% Zone 2 109–127 20 min 50% Zone 1 91–108 10 min 25% Zone 0 under 91 5 min 13% 5 min of 45 min without heart rate Performance',
    );
    expect(performance(html)).toContain('aria-label="Heart rate over the workout');
    // Without a max heart rate: the card's note.
    const unset = render({ ...RIDE, zones: { zones: null, noHeartRateS: 0, totalS: 0 } });
    expect(unset).toMatch(/<section class="sheet-zones".*Set your max heart rate or birthday in <a href="#settings">Settings<\/a>/s);
    expect(unset).not.toContain('cardio-zone');
    expect(render(RIDE)).not.toContain('sheet-zones');
  });

  test('a split or merge that was not saved says why inside the sheet', () => {
    expect(render(RUN)).not.toContain('role="alert"');
    const html = render(RUN, 'kg', 'Your choice was not saved: Error: 404 Not Found: No such workout');
    expect(html).toMatch(/<section class="card sheet"[^>]*>.*<p class="note failed" role="alert">Your choice was not saved: Error: 404 Not Found: No such workout<\/p>.*<\/section>/s);
  });

  // No browser runs in the tests: a static check of what would make the sheet wider than a phone.
  test('at 390 px wide: the sheet fills the screen, its rows wrap and nothing sets a fixed width', async () => {
    const css = await Bun.file(join(import.meta.dir, 'styles.css')).text();
    const rule = (selector: string) => css.match(new RegExp(`(?:^|\\n)${selector.replace('.', '\\.')}\\s*\\{([^}]*)\\}`))?.[1] ?? '';
    expect(rule('.sheet')).toContain('width: 100%');
    expect(rule('.sheet')).toContain('min-width: 0');
    // The swipe takes sideways touches only: scrolling and pinch-zoom stay the browser's.
    expect(rule('.sheet')).toContain('touch-action: pan-y pinch-zoom');
    for (const selector of ['.sheet-figure', '.sheet-used', '.sheet-others', '.sheet-facts', '.sheet-pager']) expect(rule(selector)).toContain('flex-wrap: wrap');
    for (const [, body = ''] of css.matchAll(/\.sheet[\w-]*[^{]*\{([^}]*)\}/g)) {
      expect(body).not.toMatch(/(?:^|\s)(?:min-)?width:\s*\d+px/);
      // Text kept on one line is cut off with an ellipsis, so it can shrink rather than widen the sheet.
      if (body.includes('nowrap')) expect(body).toMatch(/overflow: hidden;[^}]*text-overflow: ellipsis/);
    }
    // The pager's arrows shrink to fit, their names cut off.
    expect(css).toMatch(/\.sheet-pager \.text-button \{[^}]*min-width: 0/);
    expect(rule('.sheet-page-name')).toContain('white-space: nowrap');
    expect(render(RUN)).not.toContain('style=');
    expect(render(LIFT)).not.toContain('style=');
    // The per-set table may be wider than a phone: it scrolls inside its own wrapper, never the page.
    expect(rule('.tonal-table-wrap')).toContain('overflow-x: auto');
    expect(rule('.tonal-table-wrap')).toContain('max-width: 100%');
    expect(render(LIFT)).toMatch(/<div class="tonal-table-wrap"><table class="tonal-table">/);
    // The performance charts scale to the sheet's width.
    const charts = render(RIDE).match(/<svg[^>]*>/g) ?? [];
    expect(charts).toHaveLength(4);
    for (const svg of charts) {
      expect(svg).toContain('viewBox=');
      expect(svg).toContain('width="100%"');
    }
  });

  describe('paging through several workouts', () => {
    const pages = [
      { id: 'a', name: 'Morning Ride' },
      { id: 'b', name: '30 min Tempo Run' },
      { id: 'c', name: 'Full Body' },
    ];

    describe('which workouts a card pages through (`sheetPages`)', () => {
      const entry = (id: string, hour: string, name: string, opens = true) => ({ id, name, startedAt: `2026-01-04T${hour}:00:00Z`, opens });

      test('none: no workouts, or none that has a sheet', () => {
        expect(sheetPages([])).toEqual([]);
        expect(sheetPages([entry('w', '08', 'Walk', false)])).toEqual([]);
      });

      test('those with a sheet, earliest first from a newest-first list; a tie keeps its order', () => {
        const newestFirst = [entry('t', '18', 'Tempo Run'), entry('f', '12', 'Full Body'), entry('w', '09', 'Walk', false), entry('m', '07', 'Morning Ride')];
        expect(sheetPages(newestFirst)).toEqual([
          { id: 'm', name: 'Morning Ride' },
          { id: 'f', name: 'Full Body' },
          { id: 't', name: 'Tempo Run' },
        ]);
        expect(sheetPages([entry('x', '08', 'First'), entry('y', '08', 'Second')]).map((p) => p.id)).toEqual(['x', 'y']);
      });
    });

    test('the shown workout\'s place: none for no pages, one page or a workout not among them', () => {
      expect(pagerFor([], 'a')).toBeNull();
      expect(pagerFor(pages.slice(0, 1), 'a')).toBeNull();
      expect(pagerFor(pages, 'x')).toBeNull();
      expect(pagerFor(pages, 'a')).toEqual({ at: 0, total: 3, prev: null, next: pages[1] ?? null });
      expect(pagerFor(pages, 'b')).toEqual({ at: 1, total: 3, prev: pages[0] ?? null, next: pages[2] ?? null });
      expect(pagerFor(pages, 'c')).toEqual({ at: 2, total: 3, prev: pages[1] ?? null, next: null });
    });

    test('without a pager the sheet has no pager row', () => {
      expect(render(RUN)).not.toContain('sheet-pager');
    });

    test('the middle of three says "2 of 3" and names both neighbours on its arrows', () => {
      const html = render(RUN, 'kg', null, pagerFor(pages, 'b'));
      expect(html).toContain('class="sheet-pager"');
      expect(html).toContain('>2 of 3<');
      expect(html).toContain('aria-label="Previous: Morning Ride"');
      expect(html).toContain('aria-label="Next: Full Body"');
    });

    test('the first has no previous arrow, the last no next: no wrap-around', () => {
      const first = render(RUN, 'kg', null, pagerFor(pages, 'a'));
      expect(first).toContain('>1 of 3<');
      expect(first).not.toContain('Previous:');
      expect(first).toContain('aria-label="Next: 30 min Tempo Run"');
      const last = render(RUN, 'kg', null, pagerFor(pages, 'c'));
      expect(last).toContain('aria-label="Previous: 30 min Tempo Run"');
      expect(last).not.toContain('Next:');
    });

    test('a swipe pages only when it moves far enough and mostly sideways; to the left is the next', () => {
      expect(swipeStep(-30, 0)).toBe(0);
      expect(swipeStep(-80, 70)).toBe(0);
      expect(swipeStep(-80, 10)).toBe(1);
      expect(swipeStep(80, -10)).toBe(-1);
    });
  });
});
