import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { renderToString } from 'react-dom/server';
import type { EffortByMovement, MovementEffort } from '../server/analytics/effort-by-movement';
import { EFFORT_WINDOW_DAYS } from '../server/analytics/effort-zones';
import type { MovementProgress, MovementRow } from '../server/analytics/movements';
import type { ScoreChange } from '../server/analytics/overview';
import type { RangeId } from '../server/analytics/ranges';
import type { Units } from '../server/settings';
import { SIDE_BY_SIDE } from './layout';
import type { Read } from './Loaded';
import { type MovementFilter, MovementList, MovementsRow, NO_MUSCLE, movementLines, visibleMovements } from './Movements';

const none: ScoreChange = { change: null, against: 'first' };
const NO_CHANGE: Record<RangeId, ScoreChange> = { '30d': none, '90d': none, '1y': none, all: none };

const BENCH: MovementRow = {
  id: 'bench',
  name: 'Bench Press',
  muscleGroups: ['Chest', 'Triceps'],
  equipment: 'Smart Handles',
  basis: 'tonal-1rm',
  currentKg: 60,
  change: {
    '30d': { change: null, against: 'start' },
    '90d': { change: 9, against: 'start' },
    '1y': { change: 15, against: 'first' },
    all: { change: 15, against: 'first' },
  },
  lastDay: '2026-06-05',
};
const ROW: MovementRow = {
  id: 'row',
  name: 'Bent Over Row',
  muscleGroups: ['Back'],
  equipment: null,
  basis: 'heaviest',
  currentKg: 45,
  change: { ...NO_CHANGE, '90d': { change: -4, against: 'first' } },
  lastDay: '2026-06-10',
};
const SQUAT: MovementRow = {
  id: 'mv-squat',
  name: null,
  muscleGroups: [],
  equipment: null,
  basis: 'heaviest',
  currentKg: 80,
  change: NO_CHANGE,
  lastDay: '2026-06-13',
};
/** As the server sends them: most recently trained first. */
const LIST = [SQUAT, ROW, BENCH];

const BENCH_PROGRESS: MovementProgress = {
  id: 'bench',
  name: 'Bench Press',
  basis: 'tonal-1rm',
  range: '1y',
  points: [
    { day: '2025-11-27', startedAt: '2025-11-27T12:00:00.000Z', valueKg: 52 },
    { day: '2026-04-16', startedAt: '2026-04-16T12:00:00.000Z', valueKg: 55 },
    { day: '2026-06-05', startedAt: '2026-06-05T12:00:00.000Z', valueKg: 60 },
  ],
  sessions: 3,
  lowKg: 52,
  highKg: 60,
  changeKg: 8,
};
const ROW_PROGRESS: MovementProgress = {
  id: 'row',
  name: 'Bent Over Row',
  basis: 'heaviest',
  range: '30d',
  points: [{ day: '2026-06-10', startedAt: '2026-06-10T12:00:00.000Z', valueKg: 45 }],
  sessions: 1,
  lowKg: 45,
  highKg: 45,
  changeKg: null,
};
const EMPTY_PROGRESS: MovementProgress = { ...ROW_PROGRESS, points: [], sessions: 0, lowKg: null, highKg: null };

const ALL: MovementFilter = { search: '', muscle: '', effort: '' };

/** The chosen movement's read, answered or (null) not yet. */
const read = (data: MovementProgress | null): Read<MovementProgress> => ({
  data: data ?? undefined,
  error: null,
  refetch: (() => Promise.reject(new Error('not called'))) as Read<MovementProgress>['refetch'],
});

function page(
  progress: MovementProgress | null,
  {
    units = 'kg' as Units,
    selected = progress?.id ?? null,
    effort = null as EffortByMovement | null,
    range = '90d' as RangeId,
  } = {},
) {
  return renderToString(
    <MovementsRow
      movements={LIST}
      region={null}
      progress={read(progress)}
      effort={effort}
      range={range}
      selected={selected}
      onSelect={() => {}}
      units={units}
    />,
  );
}

const list = (filter: Partial<MovementFilter>, effort: EffortByMovement | null = null) =>
  renderToString(
    <MovementList
      lines={movementLines(LIST, effort)}
      region={null}
      effort={effort}
      range="90d"
      filter={{ ...ALL, ...filter }}
      onFilter={() => {}}
      selected={null}
      onSelect={() => {}}
      units="kg"
    />,
  );
/** The ids a filter shows, from the list's rows and no effort. */
const visible = (filter: MovementFilter, movements: MovementRow[] = LIST) =>
  visibleMovements(movementLines(movements, null), filter).map((m) => m.id);

/** The text of the page: tags dropped, entities decoded. */
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, ' ');

/** Each list row's text, in order. */
const rows = (html: string) => html.split('<li>').slice(1).map(text);
/** The progression card's text. */
const card = (html: string) => text(html.slice(html.indexOf('aria-label="Progression"')));

describe('the movement list', () => {
  test('each row shows its name, muscles, equipment, and current value with its basis and no date', () => {
    const [squat, row, bench] = rows(page(null));
    expect(bench).toContain('Bench Press');
    expect(bench).toContain('Chest, Triceps · Smart Handles');
    expect(bench).toContain('60.0 kg');
    expect(bench).toContain('Est. 1RM');
    expect(bench).not.toContain('Est. 1RM ·');
    expect(bench).not.toContain('Jun 5');
    expect(row).toContain('Bent Over Row');
    expect(row).toContain('Back');
    expect(row).toContain('45.0 kg');
    expect(row).toContain('Heaviest');
    // No movement record: named by its id, and no muscle or equipment line.
    expect(squat).toContain('Movement mv-squat');
    expect(squat).toContain('80.0 kg');
    expect(squat).not.toContain(' · Heaviest');
  });

  test("each value's change over the page's range, worded and coloured as a score's; a dash when there is none", () => {
    const html = (range: RangeId) => page(null, { range }).split('<li>').slice(1);
    const [squat, row, bench] = html('90d');
    expect(text(bench ?? '')).toContain('▲ 9% over 90 days');
    expect(bench).toContain('class="change up"');
    expect(text(row ?? '')).toContain('▼ 4% since first reading');
    expect(row).toContain('class="change down"');
    expect(squat).toContain('<span class="change flat">—</span>');
    expect(text(html('1y')[2] ?? '')).toContain('▲ 15% since first reading');
    // No workout in the last 30 days.
    expect(html('30d')[2]).toContain('<span class="change flat">—</span>');
  });

  test('current values show in the chosen unit', () => {
    const [squat, row, bench] = rows(page(null, { units: 'lb' }));
    expect(bench).toContain('132.3 lb');
    expect(row).toContain('99.2 lb');
    expect(squat).toContain('176.4 lb');
  });

  test('search narrows the list, by name in any case, or by id when there is no name', () => {
    expect(visible({ ...ALL, search: 'BEN' })).toEqual(['row', 'bench']);
    expect(visible({ ...ALL, search: ' press ' })).toEqual(['bench']);
    expect(visible({ ...ALL, search: 'squat' })).toEqual(['mv-squat']);
    expect(rows(list({ search: 'press' }))).toHaveLength(1);
    expect(text(list({ search: 'deadlift' }))).toContain('No movements match');
  });

  test('the muscle filter matches any of a movement\'s groups, and "No muscle group" those without', () => {
    expect(visible({ ...ALL, muscle: 'Triceps' })).toEqual(['bench']);
    expect(visible({ ...ALL, muscle: NO_MUSCLE })).toEqual(['mv-squat']);
    const options = [...list({}).matchAll(/<option[^>]*>([^<]+)</g)].map((m) => m[1]);
    expect(options).toEqual(['All muscles', 'Back', 'Chest', 'Triceps', 'No muscle group']);
    expect(rows(list({ muscle: 'Back' }))).toHaveLength(1);
  });

  test('always most recently trained first, with no sort of its own', () => {
    expect(visible(ALL, [BENCH, ROW, SQUAT])).toEqual(['mv-squat', 'row', 'bench']);
    expect(text(list({}, EFFORT))).not.toContain('Sort');
  });

  test('the row fills the height left, its list scrolling in its card and its chart as tall as its box', () => {
    const html = page(BENCH_PROGRESS);
    expect(html).toContain('<div class="movements fill-height">');
    expect(html).toContain('<ul class="movement-rows fill-scroll">');
    expect(html).toContain('<div class="chart-box fill">');
  });

  test('the chosen movement is marked', () => {
    const pressed = [...page(BENCH_PROGRESS).matchAll(/aria-pressed="true"[^>]*>(.*?)<\/button>/g)].map((m) => text(m[1] ?? ''));
    expect(pressed[0]).toContain('Bench Press');
  });
});

describe('the chosen movement', () => {
  test("with Tonal's estimate: titled its one rep max, and shows sessions, range and change, with a point per workout", () => {
    const html = page(BENCH_PROGRESS);
    const c = card(html);
    expect(html).toContain('aria-label="Progression"><h2 class="label">Bench Press One Rep Max</h2>');
    expect(c).not.toContain("Tonal's estimated one-rep max");
    expect(c).toContain('Sessions 3');
    expect(c).toContain('Range 52.0 – 60.0 kg');
    expect(c).toContain('Change +8.0 kg');
    expect(html).toContain('class="change up"');
    expect(html.match(/<circle/g)).toHaveLength(3);
    expect(html).toContain('class="line"');
    expect(c).toContain('Nov 27');
    expect(c).toContain('Jun 5');
  });

  test('in pounds', () => {
    const c = card(page(BENCH_PROGRESS, { units: 'lb' }));
    expect(c).toContain('Range 114.6 – 132.3 lb');
    expect(c).toContain('Change +17.6 lb');
  });

  test('a fall is shown as one', () => {
    const html = page({ ...BENCH_PROGRESS, changeKg: -2.5 });
    expect(card(html)).toContain('Change -2.5 kg');
    expect(html).toContain('class="change down"');
  });

  test('without it: titled its heaviest; one session has no change and draws only its dot', () => {
    const html = page(ROW_PROGRESS);
    const c = card(html);
    expect(html).toContain('aria-label="Progression"><h2 class="label">Bent Over Row Heaviest</h2>');
    expect(c).toContain('Sessions 1');
    expect(c).toContain('Range 45.0 – 45.0 kg');
    expect(c).toContain('Change —');
    expect(html.match(/<circle/g)).toHaveLength(1);
    expect(html).not.toContain('class="line"');
  });

  test('no sessions in the range says so, with dashes', () => {
    const c = card(page(EMPTY_PROGRESS));
    expect(c).toContain('Sessions 0');
    expect(c).toContain('Range —');
    expect(c).toContain('Change —');
    expect(c).toContain('No sessions in this range');
  });

  test('the chart has dates under its workouts, and no range control of its own', () => {
    const html = page(BENCH_PROGRESS);
    const dates = [...html.matchAll(/class="axis axis-date"[^>]*>([^<]+)</g)].map((m) => m[1]);
    expect(dates).toEqual(['Nov 27', 'Apr 16', 'Jun 5']);
    expect([...page(ROW_PROGRESS).matchAll(/class="axis axis-date"[^>]*>([^<]+)</g)].map((m) => m[1])).toEqual(['Jun 10']);
    expect(html).not.toContain('segmented');
  });

  test("an answer for another movement than the chosen one is not shown", () => {
    const html = page(BENCH_PROGRESS, { selected: 'row' });
    expect(html).not.toContain('aria-label="Progression"');
    expect(html).toContain('aria-busy="true"><h2 class="label">Bent Over Row</h2>');
  });

  test('a region with no movement says so, with no filters', () => {
    const html = renderToString(
      <MovementList
        lines={[]}
        region="core"
        effort={null}
        range="90d"
        filter={ALL}
        onFilter={() => {}}
        selected={null}
        onSelect={() => {}}
        units="kg"
      />,
    );
    expect(text(html)).toContain('No core movements yet');
    expect(html).not.toContain('movement-filters');
    expect(html).not.toContain('No movements match');
  });

  test('what goes under the chosen row is in that row only, right after its button, and hides with it', () => {
    const under = (filter: Partial<MovementFilter>) =>
      renderToString(
        <MovementList
          lines={movementLines(LIST, null)}
          region={null}
          effort={null}
          range="90d"
          filter={{ ...ALL, ...filter }}
          onFilter={() => {}}
          selected="row"
          onSelect={() => {}}
          units="kg"
          under={<p>its chart</p>}
        />,
      );
    const items = under({}).split('<li>').slice(1);
    expect(items.map((li) => li.includes('</button><p>its chart</p></li>'))).toEqual([false, true, false]);
    expect(under({}).match(/its chart/g)).toHaveLength(1);
    expect(under({ search: 'press' })).not.toContain('its chart');
  });
});

// No browser runs in the tests, so this is a static check of what would make the page wider than a phone.
test('at 390 px wide: the movements row is one column, rows wrap and nothing sets a width wider than the card', async () => {
  const css = await Bun.file(join(import.meta.dir, 'styles.css')).text();
  const rule = (selector: string) => {
    const m = css.match(new RegExp(`(?:^|\\n)${selector.replace(/\./g, '\\.')}\\s*\\{([^}]*)\\}`));
    if (!m?.[1]) throw new Error(`no rule for ${selector}`);
    return m[1];
  };
  // One column by default; two only from the width at which the chart leaves its row (useSideBySide).
  expect(rule('.movements')).toContain('grid-template-columns: minmax(0, 1fr)');
  expect(css.replace(/\s+/g, ' ')).toContain(`@media ${SIDE_BY_SIDE} { .movements {`);
  for (const selector of ['.movement-filters', '.movement-row', '.movement-stats']) {
    expect(rule(selector)).toContain('flex-wrap: wrap');
    expect(rule(selector)).toContain('min-width: 0');
  }
  const movementRules = [...css.matchAll(/\.movements?[\w-]*[^{]*\{([^}]*)\}/g)].map((m) => m[1] ?? '');
  for (const body of movementRules) {
    for (const [, px] of body.matchAll(/(?:^|\s)(?:min-)?width:\s*(\d+)px/g)) expect(Number(px)).toBeLessThanOrEqual(358);
    expect(body).not.toContain('nowrap');
  }
  expect(page(BENCH_PROGRESS)).not.toContain('style=');
  // The chosen movement's effort wraps under its figures, and its only inline sizes are flex shares.
  expect(rule('.movement-figures')).toContain('flex-wrap: wrap');
  for (const selector of ['.movement-effort', '.effort-bar']) expect(rule(selector)).toContain('min-width: 0');
  const styles = [...page(BENCH_PROGRESS, { effort: EFFORT }).matchAll(/style="([^"]*)"/g)].map((m) => m[1]);
  expect(styles).toHaveLength(3);
  for (const style of styles) expect(style).toMatch(/^flex:\d+ 1 0$/);
});

const effortRow = (
  id: string,
  name: string | null,
  zones: { easy: number; optimal: number; max: number },
  tag: MovementEffort['tag'],
): MovementEffort => ({ id, name, sessions: 3, sets: zones.easy + zones.optimal + zones.max, ...zones, tag });
/** Effort for Bench Press and the unnamed squat, none for Bent Over Row, and Plank, which has effort but no value. */
const EFFORT: EffortByMovement = {
  since: '2026-06-01',
  movements: [
    effortRow('bench', 'Bench Press', { easy: 7, optimal: 4, max: 1 }, 'room-to-push'),
    effortRow('plank', 'Plank', { easy: 0, optimal: 3, max: 0 }, 'on-target'),
    effortRow('mv-squat', null, { easy: 1, optimal: 1, max: 1 }, 'at-the-limit'),
  ],
};
/** Each list row's text by its movement's name. */
const rowByName = (html: string) => Object.fromEntries(rows(html).map((r) => [r.trim().split(' ').slice(0, 2).join(' '), r]));

describe('effort in the movement rows', () => {
  test('one line per movement: both parts together, a best without effort, effort without a best', () => {
    const lines = movementLines(LIST, EFFORT);
    expect(lines.map((l) => [l.id, l.row?.id ?? null, l.effort?.id ?? null])).toEqual([
      ['mv-squat', 'mv-squat', 'mv-squat'],
      ['row', 'row', null],
      ['bench', 'bench', 'bench'],
      ['plank', null, 'plank'],
    ]);
    expect(lines.find((l) => l.id === 'plank')?.name).toBe('Plank');
    expect(movementLines(LIST, null).every((l) => l.effort === null)).toBe(true);
  });

  test('one card, Movements, and no separate Effort by movement card', () => {
    const html = page(BENCH_PROGRESS, { effort: EFFORT });
    expect(html.match(/aria-label="Movements"/g)).toHaveLength(1);
    expect(html).not.toContain('Effort by movement');
    expect(html.match(/<section/g)).toHaveLength(2);
  });

  test("a row with effort holds its value and its tag, in the server's words, and no bar or shares", () => {
    const html = page(null, { effort: EFFORT });
    const r = rowByName(html);
    expect(r['Bench Press']).toContain('60.0 kg');
    expect(r['Bench Press']).toContain('Room to push');
    expect(r['Movement mv-squat']).toContain('80.0 kg');
    expect(r['Movement mv-squat']).toContain('At the limit');
    expect(rows(html).find((x) => x.includes('Plank'))).toContain('On target');
    expect(html).toContain('<span class="effort-tag">Room to push</span>');
    expect(html).not.toContain('effort-bar');
    expect(r['Bench Press']).not.toContain('Easy');
    expect(r['Bench Press']).not.toContain('session');
  });

  test('a row without effort keeps its value and shows no tag', () => {
    const r = rowByName(page(null, { effort: EFFORT }));
    expect(r['Bent Over']).toContain('45.0 kg');
    expect(r['Bent Over']).not.toContain('effort-tag');
    for (const words of ['Room to push', 'On target', 'At the limit']) expect(r['Bent Over']).not.toContain(words);
  });

  test('a movement with effort and no value has a row that is not a button, with a dash and no change', () => {
    const html = page(null, { effort: EFFORT });
    const plank = html.split('<li>').find((li) => li.includes('Plank')) ?? '';
    expect(plank).not.toContain('<button');
    expect(text(plank)).toContain('—');
    expect(plank).not.toContain('class="change');
    // It has no muscle group, and it comes last: it was never trained with a weight.
    expect(rows(html).at(-1)).toContain('Plank');
    expect(visibleMovements(movementLines(LIST, EFFORT), { ...ALL, muscle: NO_MUSCLE }).map((l) => l.id)).toEqual(['mv-squat', 'plank']);
  });

  test('search, the muscle filter and the effort filter apply to the merged rows; All keeps the rows with no effort', () => {
    const ids = (filter: Partial<MovementFilter>) => visibleMovements(movementLines(LIST, EFFORT), { ...ALL, ...filter }).map((l) => l.id);
    expect(ids({ search: 'PLA' })).toEqual(['plank']);
    expect(ids({ search: 'mv-squat' })).toEqual(['mv-squat']);
    expect(ids({ muscle: 'Chest' })).toEqual(['bench']);
    expect(ids({})).toEqual(['mv-squat', 'row', 'bench', 'plank']);
    expect(ids({ effort: 'room-to-push' })).toEqual(['bench']);
    expect(ids({ effort: 'on-target' })).toEqual(['plank']);
    expect(ids({ effort: 'at-the-limit' })).toEqual(['mv-squat']);
    expect(rows(list({ search: 'plank' }, EFFORT))).toHaveLength(1);
    expect(rows(list({ effort: 'at-the-limit' }, EFFORT))).toHaveLength(1);
  });

  test('the Effort filter, last of the filters, offers All and each tag; with no effort it is not there', () => {
    const html = list({}, EFFORT);
    const selects = html.split('<select').slice(1);
    expect(selects).toHaveLength(2);
    expect([...(selects[1] ?? '').matchAll(/<option[^>]*>([^<]+)</g)].map((m) => m[1])).toEqual([
      'All',
      'Room to push',
      'On target',
      'At the limit',
    ]);
    expect(text(html)).toContain('Effort');
    expect(list({}).split('<select')).toHaveLength(2);
  });

  test("the note says it is Tonal's estimate of reps left over the window, only with effort", () => {
    const t = text(page(BENCH_PROGRESS, { effort: EFFORT }));
    expect(t).toContain(`Tonal's estimate of reps left in each set (reps in reserve), last ${EFFORT_WINDOW_DAYS} days`);
    expect(t).toContain('Warm-up sets and sets without an estimate are left out');
    expect(text(page(BENCH_PROGRESS))).not.toContain('reps in reserve');
  });

  test("the bar sits in the chosen movement's card beside its figures: one segment per zone with sets, each holding its name and percent", () => {
    const bar = (id: string) => {
      const html = page(id === 'bench' ? BENCH_PROGRESS : { ...BENCH_PROGRESS, id, name: null }, { effort: EFFORT });
      const figures = html.slice(html.indexOf('class="movement-figures"'));
      const from = figures.slice(figures.indexOf('class="effort-bar"'));
      return from.slice(0, from.indexOf('</div>'));
    };
    const segments = (id: string) =>
      [...bar(id).matchAll(/class="effort-(\w+)" style="flex:(\d+) 1 0">([^<]+)</g)].map((m) => [m[1], Number(m[2]), m[3]]);
    expect(segments('bench')).toEqual([
      ['easy', 7, 'Easy 58%'],
      ['optimal', 4, 'Optimal 33%'],
      ['max', 1, 'Max 8%'],
    ]);
    expect(bar('bench')).toContain('role="img" aria-label="Effort: Easy 58%, Optimal 33%, Max 8%"');
    expect(segments('mv-squat').map((x) => x[2])).toEqual(['Easy 33%', 'Optimal 33%', 'Max 33%']);
    // A zone with no sets has no segment and no label.
    const html = page(BENCH_PROGRESS, { effort: { ...EFFORT, movements: [effortRow('bench', 'Bench Press', { easy: 0, optimal: 3, max: 1 }, 'on-target')] } });
    expect([...html.matchAll(/class="effort-(\w+)" style/g)].map((m) => m[1])).toEqual(['optimal', 'max']);
    expect(text(html)).not.toContain('Easy 0%');
    expect(card(page(BENCH_PROGRESS, { effort: EFFORT }))).toContain(`3 sessions · 12 sets · last ${EFFORT_WINDOW_DAYS} days`);
  });

  test('no bar in the card for a movement with no effort, or with no effort at all', () => {
    expect(page(ROW_PROGRESS, { effort: EFFORT })).not.toContain('effort-bar');
    expect(page(BENCH_PROGRESS)).not.toContain('effort-bar');
  });
});
