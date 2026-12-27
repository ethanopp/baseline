import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { renderToString } from 'react-dom/server';
import type { EffortByMovement, MovementEffort } from '../server/analytics/effort-by-movement';
import { EFFORT_VISIBLE_ROWS, EFFORT_WINDOW_DAYS } from '../server/analytics/effort-zones';
import type { MovementProgress, MovementRow } from '../server/analytics/movements';
import type { Units } from '../server/settings';
import {
  EffortByMovementCard,
  type MovementFilter,
  MovementList,
  MovementsPage,
  NO_MUSCLE,
  visibleEffort,
  visibleMovements,
} from './Movements';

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

function page(
  progress: MovementProgress | null,
  { units = 'kg' as Units, selected = progress?.id ?? null, effort = null as EffortByMovement | null } = {},
) {
  return renderToString(
    <MovementsPage
      movements={LIST}
      progress={progress}
      effort={effort}
      selected={selected}
      range={progress?.range ?? '1y'}
      onSelect={() => {}}
      onRange={() => {}}
      units={units}
    />,
  );
}

const list = (filter: Partial<MovementFilter>, units: Units = 'kg') =>
  renderToString(
    <MovementList movements={LIST} filter={{ ...ALL, ...filter }} onFilter={() => {}} selected={null} onSelect={() => {}} units={units} />,
  );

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
    expect(visibleMovements(LIST, { ...ALL, search: 'BEN' }).map((m) => m.id)).toEqual(['row', 'bench']);
    expect(visibleMovements(LIST, { ...ALL, search: ' press ' }).map((m) => m.id)).toEqual(['bench']);
    expect(visibleMovements(LIST, { ...ALL, search: 'squat' }).map((m) => m.id)).toEqual(['mv-squat']);
    expect(rows(list({ search: 'press' }))).toHaveLength(1);
    expect(text(list({ search: 'deadlift' }))).toContain('No movements match');
  });

  test('the muscle filter matches any of a movement\'s groups, and "No muscle group" those without', () => {
    expect(visibleMovements(LIST, { ...ALL, muscle: 'Triceps' }).map((m) => m.id)).toEqual(['bench']);
    expect(visibleMovements(LIST, { ...ALL, muscle: NO_MUSCLE }).map((m) => m.id)).toEqual(['mv-squat']);
    const options = [...list({}).matchAll(/<option[^>]*>([^<]+)</g)].map((m) => m[1]);
    expect(options).toEqual(['All muscles', 'Back', 'Chest', 'Triceps', 'No muscle group', 'Recently trained', 'Name']);
    expect(rows(list({ muscle: 'Back' }))).toHaveLength(1);
  });

  test('sorted by most recently trained, or by name', () => {
    expect(visibleMovements([BENCH, ROW, SQUAT], ALL).map((m) => m.id)).toEqual(['mv-squat', 'row', 'bench']);
    expect(visibleMovements(LIST, { ...ALL, sort: 'name' }).map((m) => m.id)).toEqual(['bench', 'row', 'mv-squat']);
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
    expect(page(BENCH_PROGRESS, { selected: 'row' })).not.toContain('aria-label="Progression"');
  });
});

test('with no movements yet the page says so', () => {
  const html = renderToString(
    <MovementsPage movements={[]} progress={null} effort={null} selected={null} range="1y" onSelect={() => {}} onRange={() => {}} units="kg" />,
  );
  expect(text(html)).toContain('No movements yet');
});

// No browser runs in the tests, so this is a static check of what would make the page wider than a phone.
test('at 390 px wide: list and chart stack, rows wrap and nothing sets a width wider than the card', async () => {
  const css = await Bun.file(join(import.meta.dir, 'styles.css')).text();
  const rule = (selector: string) => {
    const m = css.match(new RegExp(`(?:^|\\n)${selector.replace(/\./g, '\\.')}\\s*\\{([^}]*)\\}`));
    if (!m?.[1]) throw new Error(`no rule for ${selector}`);
    return m[1];
  };
  // One column by default; two only from 600 px.
  expect(rule('.movements')).toContain('grid-template-columns: minmax(0, 1fr)');
  expect(css).toMatch(/@media \(min-width: 600px\) \{\s*\.movements \{/);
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
  // Effort by movement spans the row; its header wraps and its bar can shrink. Its only inline widths are percents.
  expect(rule('.effort-card')).toContain('grid-column: 1 / -1');
  expect(rule('.effort-head')).toContain('flex-wrap: wrap');
  for (const selector of ['.effort-card', '.effort-head', '.effort-row', '.effort-bar']) expect(rule(selector)).toContain('min-width: 0');
  for (const [, width] of renderToString(<EffortByMovementCard effort={EFFORT} />).matchAll(/style="width:([^"]*)"/g)) {
    expect(width).toMatch(/^[\d.]+%$/);
  }
});

const effortRow = (id: string, name: string | null, zones: { easy: number; optimal: number; max: number }, roomToPush = false): MovementEffort => ({
  id,
  name,
  sessions: 3,
  sets: zones.easy + zones.optimal + zones.max,
  ...zones,
  roomToPush,
});
const EFFORT: EffortByMovement = {
  since: '2026-06-01',
  movements: [
    effortRow('bench', 'Bench Press', { easy: 7, optimal: 4, max: 1 }, true),
    effortRow('row', 'Bent Over Row', { easy: 0, optimal: 3, max: 0 }),
    effortRow('mv-squat', null, { easy: 1, optimal: 1, max: 1 }),
  ],
};
/** More movements than are shown before "Show all". */
const MANY: EffortByMovement = {
  since: '2026-06-01',
  movements: Array.from({ length: EFFORT_VISIBLE_ROWS + 2 }, (_, i) => effortRow(`mv-${i}`, `Move ${i}`, { easy: 1, optimal: 1, max: 1 })),
};
const effortCard = (html: string) => html.slice(html.indexOf('aria-label="Effort by movement"'));
/** Each effort row's text, in order. */
const effortRows = (html: string) => html.split('<li class="effort-row">').slice(1).map(text);

describe('effort by movement', () => {
  test('absent when the server has nothing to show', () => {
    expect(page(BENCH_PROGRESS)).not.toContain('Effort by movement');
  });

  test("on the page, saying it is Tonal's estimate of reps left over the window", () => {
    const t = text(effortCard(page(BENCH_PROGRESS, { effort: EFFORT })));
    expect(t).toContain('Effort by movement');
    expect(t).toContain(`Tonal's estimate of reps left in each set (reps in reserve), last ${EFFORT_WINDOW_DAYS} days`);
    expect(t).toContain('Warm-up sets and sets without an estimate are left out');
  });

  test('each row: name, the tag only where the server set it, counts, the bar and its percentages', () => {
    const r = effortRows(effortCard(page(null, { effort: EFFORT })));
    expect(r).toHaveLength(3);
    expect(r[0]).toContain('Bench Press Room to push 3 sessions · 12 sets');
    expect(r[0]).toContain('Easy 58% · Optimal 33% · Max 8%');
    expect(r[1]).not.toContain('Room to push');
    expect(r[1]).toContain('Easy 0% · Optimal 100% · Max 0%');
    expect(r[2]).toContain('Movement mv-squat');
    expect(r[2]).not.toContain('Room to push');
  });

  test('the bar: one segment per zone with sets, sized by its share, and labelled with the shares', () => {
    const html = renderToString(<EffortByMovementCard effort={EFFORT} />);
    const bars = html.split('class="effort-bar"').slice(1).map((b) => b.slice(0, b.indexOf('</div>')));
    expect(bars[0]).toContain('aria-label="Bench Press: Easy 58% · Optimal 33% · Max 8%"');
    expect([...(bars[0] ?? '').matchAll(/class="effort-(\w+)" style="width:([\d.]+)%"/g)].map((m) => [m[1], Number(m[2])])).toEqual([
      ['easy', (7 / 12) * 100],
      ['optimal', (4 / 12) * 100],
      ['max', (1 / 12) * 100],
    ]);
    expect([...(bars[1] ?? '').matchAll(/class="effort-(\w+)"/g)].map((m) => m[1])).toEqual(['optimal']);
  });

  test(`the first ${EFFORT_VISIBLE_ROWS} rows, then all after "Show all"`, () => {
    const html = renderToString(<EffortByMovementCard effort={MANY} />);
    expect(effortRows(html)).toHaveLength(EFFORT_VISIBLE_ROWS);
    expect(text(html)).toContain(`Show all (${MANY.movements.length})`);
    expect(visibleEffort(MANY.movements, '', false).rows).toHaveLength(EFFORT_VISIBLE_ROWS);
    expect(visibleEffort(MANY.movements, '', true).rows).toEqual(MANY.movements);
    expect(text(renderToString(<EffortByMovementCard effort={EFFORT} />))).not.toContain('Show all');
  });

  test('search filters by name, any case, falling back to the id label', () => {
    const ids = (search: string) => visibleEffort(EFFORT.movements, search, false).rows.map((m) => m.id);
    expect(ids('BENCH')).toEqual(['bench']);
    expect(ids(' b ')).toEqual(['bench', 'row']);
    expect(ids('mv-squat')).toEqual(['mv-squat']);
    expect(visibleEffort(EFFORT.movements, 'deadlift', false)).toEqual({ rows: [], matching: 0 });
    expect(visibleEffort(MANY.movements, 'move 1', false).matching).toBe(1);
  });
});
