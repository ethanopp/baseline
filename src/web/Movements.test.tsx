import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { renderToString } from 'react-dom/server';
import type { EffortByMovement, MovementEffort } from '../server/analytics/effort-by-movement';
import { EFFORT_WINDOW_DAYS } from '../server/analytics/effort-zones';
import type { MovementProgress, MovementRow } from '../server/analytics/movements';
import type { Units } from '../server/settings';
import { SIDE_BY_SIDE } from './layout';
import type { Read } from './Loaded';
import { type MovementFilter, MovementList, MovementsRow, NO_MUSCLE, movementLines, visibleMovements } from './Movements';

const BENCH: MovementRow = {
  id: 'bench',
  name: 'Bench Press',
  muscleGroups: ['Chest', 'Triceps'],
  equipment: 'Smart Handles',
  basis: 'tonal-1rm',
  bestKg: 60,
  bestDay: '2026-06-05',
  lastDay: '2026-06-05',
};
const ROW: MovementRow = {
  id: 'row',
  name: 'Bent Over Row',
  muscleGroups: ['Back'],
  equipment: null,
  basis: 'heaviest',
  bestKg: 45,
  bestDay: '2026-05-26',
  lastDay: '2026-06-10',
};
const SQUAT: MovementRow = {
  id: 'mv-squat',
  name: null,
  muscleGroups: [],
  equipment: null,
  basis: 'heaviest',
  bestKg: 80,
  bestDay: '2026-06-13',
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

const ALL: MovementFilter = { search: '', muscle: '', sort: 'recent' };

/** The chosen movement's read, as answered or as failed. */
const read = (data: MovementProgress | null, error: Error | null = null): Read<MovementProgress> => ({
  data: data ?? undefined,
  error,
  refetch: (() => Promise.reject(new Error('not called'))) as Read<MovementProgress>['refetch'],
});

function page(
  progress: MovementProgress | null,
  { units = 'kg' as Units, selected = progress?.id ?? null, effort = null as EffortByMovement | null, error = null as Error | null } = {},
) {
  return renderToString(
    <MovementsRow
      movements={LIST}
      progress={read(progress, error)}
      effort={effort}
      selected={selected}
      range={progress?.range ?? '1y'}
      onSelect={() => {}}
      onRange={() => {}}
      units={units}
    />,
  );
}

const list = (filter: Partial<MovementFilter>, effort: EffortByMovement | null = null) =>
  renderToString(
    <MovementList
      movements={LIST}
      effort={effort}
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
  test('each row shows its name, muscles, equipment, best value with its basis and the day it was reached', () => {
    const [squat, row, bench] = rows(page(null));
    expect(bench).toContain('Bench Press');
    expect(bench).toContain('Chest, Triceps · Smart Handles');
    expect(bench).toContain('60.0 kg');
    expect(bench).toContain('Est. 1RM · Jun 5');
    expect(row).toContain('Bent Over Row');
    expect(row).toContain('Back');
    expect(row).toContain('45.0 kg');
    expect(row).toContain('Heaviest · May 26');
    // No movement record: named by its id, and no muscle or equipment line.
    expect(squat).toContain('Movement mv-squat');
    expect(squat).toContain('80.0 kg');
    expect(squat).toContain('Heaviest · Jun 13');
    expect(squat).not.toContain(' · Heaviest');
  });

  test('best values show in the chosen unit', () => {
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
    expect(options).toEqual(['All muscles', 'Back', 'Chest', 'Triceps', 'No muscle group', 'Recently trained', 'Name']);
    expect(rows(list({ muscle: 'Back' }))).toHaveLength(1);
  });

  test('sorted by most recently trained, or by name', () => {
    expect(visible(ALL, [BENCH, ROW, SQUAT])).toEqual(['mv-squat', 'row', 'bench']);
    expect(visible({ ...ALL, sort: 'name' })).toEqual(['bench', 'row', 'mv-squat']);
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
  test("with Tonal's estimate: says so, and shows sessions, range and change, with a point per workout", () => {
    const html = page(BENCH_PROGRESS);
    const c = card(html);
    expect(c).toContain("Tonal's estimated one-rep max");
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

  test('without it: says the value is the heaviest weight; one session has no change and draws only its dot', () => {
    const html = page(ROW_PROGRESS);
    const c = card(html);
    expect(c).toContain('Heaviest weight lifted — Tonal gives no estimated one-rep max for this movement');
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

  test('the range control offers every range and marks the one shown', () => {
    const control = (html: string) => html.slice(html.indexOf('aria-label="Range"'));
    const labels = (html: string) => [...control(html).matchAll(/<button[^>]*>([^<]+)</g)].map((m) => m[1]);
    const pressed = (html: string) => [...control(html).matchAll(/aria-pressed="true"[^>]*>([^<]+)</g)].map((m) => m[1]);
    expect(labels(page(BENCH_PROGRESS))).toEqual(['30 days', '90 days', '1 year', 'All time']);
    expect(pressed(page(BENCH_PROGRESS))).toEqual(['1 year']);
    expect(pressed(page(ROW_PROGRESS))).toEqual(['30 days']);
  });

  test("an answer for another movement than the chosen one is not shown", () => {
    const html = page(BENCH_PROGRESS, { selected: 'row' });
    expect(html).not.toContain('aria-label="Progression"');
    expect(html).toContain('aria-busy="true"><h2 class="label">Bent Over Row</h2>');
  });

  test('a read that failed says so once, under the movement\'s name with Retry, and leaves the list', () => {
    const html = page(null, { selected: 'row', error: new Error('500') });
    expect([...html.matchAll(/role="alert"><h2 class="label">([^<]+)</g)].map((m) => m[1])).toEqual(['Bent Over Row']);
    expect(html).toContain('Retry');
    expect(rows(html)).toHaveLength(LIST.length);
  });

  test('what goes under the chosen row is in that row only, right after its button, and hides with it', () => {
    const under = (filter: Partial<MovementFilter>) =>
      renderToString(
        <MovementList
          movements={LIST}
          effort={null}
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
  for (const selector of ['.movement-filters', '.movement-row', '.movement-stats', '.movement-axis']) {
    expect(rule(selector)).toContain('flex-wrap: wrap');
    expect(rule(selector)).toContain('min-width: 0');
  }
  const movementRules = [...css.matchAll(/\.movements?[\w-]*[^{]*\{([^}]*)\}/g)].map((m) => m[1] ?? '');
  for (const body of movementRules) {
    for (const [, px] of body.matchAll(/(?:^|\s)(?:min-)?width:\s*(\d+)px/g)) expect(Number(px)).toBeLessThanOrEqual(358);
    expect(body).not.toContain('nowrap');
  }
  expect(page(BENCH_PROGRESS)).not.toContain('style=');
  // A row's effort wraps under its name, and its only inline widths are percents.
  expect(rule('.movement-effort-text')).toContain('flex-wrap: wrap');
  for (const selector of ['.movement-effort', '.effort-bar']) expect(rule(selector)).toContain('min-width: 0');
  for (const [, width] of page(null, { effort: EFFORT }).matchAll(/style="width:([^"]*)"/g)) expect(width).toMatch(/^[\d.]+%$/);
});

const effortRow = (id: string, name: string | null, zones: { easy: number; optimal: number; max: number }, roomToPush = false): MovementEffort => ({
  id,
  name,
  sessions: 3,
  sets: zones.easy + zones.optimal + zones.max,
  ...zones,
  roomToPush,
});
/** Effort for Bench Press and the unnamed squat, none for Bent Over Row, and Plank, which has effort but no best value. */
const EFFORT: EffortByMovement = {
  since: '2026-06-01',
  movements: [
    effortRow('bench', 'Bench Press', { easy: 7, optimal: 4, max: 1 }, true),
    effortRow('plank', 'Plank', { easy: 0, optimal: 3, max: 0 }),
    effortRow('mv-squat', null, { easy: 1, optimal: 1, max: 1 }),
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

  test("a row with effort holds its best and its effort figures; the tag only where the server set it", () => {
    const r = rowByName(page(null, { effort: EFFORT }));
    expect(r['Bench Press']).toContain('60.0 kg');
    expect(r['Bench Press']).toContain('Est. 1RM · Jun 5');
    expect(r['Bench Press']).toContain('Easy 58% · Optimal 33% · Max 8%');
    expect(r['Bench Press']).toContain('3 sessions · 12 sets');
    expect(r['Bench Press']).toContain('Room to push');
    expect(r['Movement mv-squat']).toContain('80.0 kg');
    expect(r['Movement mv-squat']).toContain('Easy 33% · Optimal 33% · Max 33%');
    expect(r['Movement mv-squat']).not.toContain('Room to push');
  });

  test('a row without effort keeps its best and shows no effort', () => {
    const r = rowByName(page(null, { effort: EFFORT }));
    expect(r['Bent Over']).toContain('45.0 kg');
    expect(r['Bent Over']).not.toContain('Easy');
    expect(r['Bent Over']).not.toContain('session');
  });

  test('a movement with effort and no best has a row that is not a button, with a dash for its best', () => {
    const html = page(null, { effort: EFFORT });
    const plank = html.split('<li>').find((li) => li.includes('Plank')) ?? '';
    expect(plank).not.toContain('<button');
    expect(text(plank)).toContain('—');
    expect(text(plank)).toContain('Easy 0% · Optimal 100% · Max 0%');
    // It has no muscle group, and it comes last in Recently trained.
    expect(rows(html).at(-1)).toContain('Plank');
    expect(visibleMovements(movementLines(LIST, EFFORT), { ...ALL, muscle: NO_MUSCLE }).map((l) => l.id)).toEqual(['mv-squat', 'plank']);
  });

  test('search, the muscle filter and the sort apply to the merged rows', () => {
    const ids = (filter: Partial<MovementFilter>) => visibleMovements(movementLines(LIST, EFFORT), { ...ALL, ...filter }).map((l) => l.id);
    expect(ids({ search: 'PLA' })).toEqual(['plank']);
    expect(ids({ search: 'mv-squat' })).toEqual(['mv-squat']);
    expect(ids({ muscle: 'Chest' })).toEqual(['bench']);
    expect(ids({ sort: 'name' })).toEqual(['bench', 'row', 'mv-squat', 'plank']);
    expect(rows(list({ search: 'plank' }, EFFORT))).toHaveLength(1);
  });

  test("the note says it is Tonal's estimate of reps left over the window, only with effort", () => {
    const t = text(page(BENCH_PROGRESS, { effort: EFFORT }));
    expect(t).toContain(`Tonal's estimate of reps left in each set (reps in reserve), last ${EFFORT_WINDOW_DAYS} days`);
    expect(t).toContain('Warm-up sets and sets without an estimate are left out');
    expect(text(page(BENCH_PROGRESS))).not.toContain('reps in reserve');
  });

  test('the bar: one segment per zone with sets, sized by its share, hidden from screen readers as the words say it', () => {
    const html = page(null, { effort: EFFORT });
    const bars = html.split('class="effort-bar"').slice(1).map((b) => b.slice(0, b.indexOf('</span></span>') + 7));
    expect(bars).toHaveLength(3);
    expect(html).toContain('class="effort-bar" aria-hidden="true"');
    const squat = bars[0] ?? '';
    const bench = bars[1] ?? '';
    expect([...bench.matchAll(/class="effort-(\w+)" style="width:([\d.]+)%"/g)].map((m) => [m[1], Number(m[2])])).toEqual([
      ['easy', (7 / 12) * 100],
      ['optimal', (4 / 12) * 100],
      ['max', (1 / 12) * 100],
    ]);
    expect([...squat.matchAll(/class="effort-(\w+)"/g)].map((m) => m[1])).toEqual(['easy', 'optimal', 'max']);
    const plank = bars[2] ?? '';
    expect([...plank.matchAll(/class="effort-(\w+)"/g)].map((m) => m[1])).toEqual(['optimal']);
  });
});
