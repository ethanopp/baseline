import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { renderToString } from 'react-dom/server';
import { type BodyMeasure, type BodyPage, bodyPage } from '../server/analytics/body';
import type { Units } from '../server/settings';
import type { RangeId } from '../server/analytics/ranges';
import { openDb } from '../server/db';
import { Body } from './Body';

const RANGES: BodyPage['ranges'] = [
  { id: '30d', label: '30 days', since: '2026-05-17' },
  { id: '90d', label: '90 days', since: '2026-03-18' },
  { id: '1y', label: '1 year', since: '2025-06-16' },
  { id: 'all', label: 'All time', since: null },
];

/** The same change in every range, as the server sends it for readings that start between 90 days and a year ago. */
const change = (n: number): BodyMeasure['change'] => ({
  '30d': { change: n, against: 'start' },
  '90d': { change: n, against: 'start' },
  '1y': { change: n, against: 'first' },
  all: { change: n, against: 'first' },
});
/** A single reading's: nothing to compare. */
const NO_CHANGE = { change: null, against: 'first' } as const;

const COMPOSITION: BodyPage = {
  ranges: RANGES,
  measures: [
    {
      id: 'bodyFat',
      label: 'Body fat',
      unit: 'percent',
      source: null,
      points: [
        { day: '2026-01-10', value: 21 },
        { day: '2026-05-06', value: 21 },
        { day: '2026-06-15', value: 20.5 },
      ],
      change: change(-0.5),
      changeUnit: 'points',
      tone: 'inverted',
    },
    {
      id: 'muscleMass',
      label: 'Muscle mass',
      unit: 'kg',
      source: { id: 'withings', label: 'Withings' },
      points: [
        { day: '2026-01-10', value: 35 },
        { day: '2026-05-06', value: 35 },
        { day: '2026-06-15', value: 35.2 },
      ],
      change: change(1),
      changeUnit: 'percent',
      tone: 'normal',
    },
    {
      id: 'boneMass',
      label: 'Bone mass',
      unit: 'kg',
      source: null,
      points: [{ day: '2026-06-15', value: 3.1 }],
      change: { '30d': NO_CHANGE, '90d': NO_CHANGE, '1y': NO_CHANGE, all: NO_CHANGE },
      changeUnit: 'percent',
      tone: 'normal',
    },
  ],
};

const WEIGHT: BodyPage['measures'][number] = {
  id: 'weight',
  label: 'Weight',
  unit: 'kg',
  source: null,
  points: [
    { day: '2026-01-10', value: 82 },
    { day: '2026-05-06', value: 82 },
    { day: '2026-06-15', value: 80 },
  ],
  change: change(-2),
  changeUnit: 'percent',
  tone: 'neutral',
};

const WEIGHT_ONLY: BodyPage = { ranges: RANGES, measures: [WEIGHT] };

/** The rendered page as plain text, one space between pieces, plus its markup. */
function render(data: BodyPage, units: Units, range: RangeId = '90d') {
  const html = renderToString(<Body data={data} units={units} range={range} />);
  const text = html.replace(/<!-- -->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  return { html, text };
}

/** The text of the card labelled `label`. */
const card = (text: string, label: string, next?: string) => {
  const from = text.indexOf(` ${label} `);
  return text.slice(from, next ? text.indexOf(` ${next} `, from + 1) : undefined);
};

/** How many points each card's chart draws: one curve segment between each two, or its lone dot. */
const chartPoints = (html: string) =>
  html
    .split('<svg class="trend-chart"')
    .slice(1)
    .map((svg) => {
      const d = svg.match(/<path class="line" d="([^"]*)"/)?.[1];
      return d ? (d.match(/C/g)?.length ?? 0) + 1 : Number(svg.includes('class="dot"'));
    });

describe('body page', () => {
  test('fat, muscle and bone each get a trend chart with their latest value, mass in kg', () => {
    const { html, text } = render(COMPOSITION, 'kg');
    for (const label of ['Body fat over 90 days', 'Muscle mass over 90 days', 'Bone mass over 90 days']) {
      expect(html).toContain(`role="img" aria-label="${label}"`);
    }
    expect(card(text, 'Body fat', 'Muscle mass')).toContain('20.5 %');
    expect(html).toContain('<p class="change down inverted">▼ 0.5 pts over 90 days</p>');
    expect(html).toContain('<p class="change up">▲ 1% over 90 days</p>');
    expect(card(text, 'Muscle mass', 'Bone mass')).toContain('from Withings');
    expect(card(text, 'Muscle mass', 'Bone mass')).toContain('35.2 kg');
    expect(card(text, 'Muscle mass', 'Bone mass')).toContain('▲ 1% over 90 days');
    expect(card(text, 'Bone mass')).toContain('3.1 kg');
    // No card has a line of its readings, their span and change.
    expect(text).not.toMatch(/\d+ readings? ·/);
    expect(html).not.toMatch(/<div class="body-figures">(?:(?!<\/section>).)*<p class="note">/);
  });

  test('in pounds, mass is converted and body fat stays a percentage', () => {
    const { text } = render(COMPOSITION, 'lb');
    expect(card(text, 'Muscle mass', 'Bone mass')).toContain('77.6 lb');
    expect(card(text, 'Bone mass')).toContain('6.8 lb');
    expect(card(text, 'Body fat', 'Muscle mass')).toContain('20.5 %');
  });

  test('a reading before the range is left out of the chart; the newest one in it is the value', () => {
    // 2026-05-06 is inside 90 days but before 30: the 30-day chart has only the newest reading.
    const month = card(render(COMPOSITION, 'kg', '30d').text, 'Muscle mass', 'Bone mass');
    expect(month).toContain(' 35.2 kg ');
    expect(chartPoints(render(COMPOSITION, 'kg', '30d').html)).toEqual([1, 1, 1]);
    expect(chartPoints(render(COMPOSITION, 'kg').html)).toEqual([2, 2, 1]);
  });

  test.each([
    ['weight', '58.0 kg'],
    ['bodyFat', '58.0 %'],
    ['muscleMass', '58.0 kg'],
    ['boneMass', '58.0 kg'],
  ] as const)('%s with readings only before the range keeps its card, its value a dash with no unit', (id, value) => {
    const m = [WEIGHT, ...COMPOSITION.measures].find((x) => x.id === id);
    if (!m) throw new Error(`no measure ${id}`);
    const old = { ...m, points: [{ day: '2026-04-01', value: 60 }, { day: '2026-05-06', value: 58 }] };
    const figures = (range: RangeId) =>
      [...render({ ranges: RANGES, measures: [old] }, 'kg', range).html.matchAll(/<p class="kpi-value">(.*?)<\/p>/g)].map((k) =>
        k[1]?.replace(/<[^>]+>/g, ''),
      );
    expect(figures('30d')).toEqual(['—']);
    expect(figures('90d')).toEqual([value]);
  });

  test("the page's range drives every card's chart; there is no control here", () => {
    const points = ['2024-01-10', '2025-08-01', '2026-04-20', '2026-06-01', '2026-06-15'].map((day, i) => ({ day, value: 80 + i }));
    const data: BodyPage = { ranges: RANGES, measures: [{ ...WEIGHT, points }, ...COMPOSITION.measures.slice(0, 1).map((m) => ({ ...m, points }))] };
    const seen = (range: RangeId) => {
      const { html } = render(data, 'kg', range);
      expect(html).not.toMatch(/<select|<button/);
      return chartPoints(html);
    };
    expect((['30d', '90d', '1y', 'all'] as const).map(seen)).toEqual([[2, 2], [3, 3], [4, 4], [5, 5]]);
    expect(render(data, 'kg', 'all').text).toContain('since first reading');
  });

  // Readings 40, 20 and 0 days ago: only the 30 days have one before them.
  test.each([
    ['30d', 'over 30 days'],
    ['90d', 'since first reading'],
    ['1y', 'since first reading'],
    ['all', 'since first reading'],
  ] as const)('%s: the figure says what the change is measured from, %s', (range, over) => {
    const now = new Date('2026-06-15T12:00:00Z');
    const dir = mkdtempSync(join(tmpdir(), 'baseline-body-view-'));
    try {
      const db = openDb(dir);
      for (const [n, kg] of [[40, 80], [20, 78], [0, 76]] as const) {
        const at = new Date(now.getFullYear(), now.getMonth(), now.getDate() - n, 12).toISOString();
        db.query("INSERT INTO body_measures (source, group_id, type, measured_at, value, unit) VALUES ('withings', ?, 1, ?, ?, 0)").run(at, at, kg);
      }
      const { html, text } = render(bodyPage(db, ['withings'], now), 'kg', range);
      expect(html).toContain(`<p class="change neutral">▼ 5% ${over}</p>`);
      expect(text).not.toContain(' kg · ');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('weight gets its trend chart, in the person\'s units, with the note while the scale reports only weight', () => {
    const lb = render(WEIGHT_ONLY, 'lb');
    expect(lb.html).toContain('role="img" aria-label="Weight over 90 days"');
    expect(card(lb.text, 'Weight')).toContain('176.4 lb');
    expect(lb.html).toContain('<p class="change neutral">▼ 2% over 90 days</p>');
    expect(lb.text).toContain('Body fat, muscle mass and bone mass appear here once your scale reports them.');
    expect(card(render(WEIGHT_ONLY, 'kg').text, 'Weight')).toContain('80.0 kg');
    // Once it reports more, weight comes first and the note goes.
    const all = render({ ...COMPOSITION, measures: [WEIGHT, ...COMPOSITION.measures] }, 'kg');
    expect(all.text.indexOf(' Weight ')).toBeLessThan(all.text.indexOf(' Body fat '));
    expect(all.text).not.toContain('appear here once');
  });

  test('with no measures at all it renders the note and no chart', () => {
    const { html, text } = render({ ranges: RANGES, measures: [] }, 'kg');
    expect(text).toContain('Body composition');
    expect(html).not.toContain('<svg');
  });
});

// No browser runs in the tests, so this is a static check of what would make the page wider than a phone.
test('at 390 px wide: cards shrink to the screen, the head wraps and the charts take the card width', async () => {
  const { join } = await import('node:path');
  const css = await Bun.file(join(import.meta.dir, 'styles.css')).text();
  // The rule a selector starts, alone or first in a group.
  const rule = (selector: string) => css.match(new RegExp(`(?:^|\\n)\\${selector}(?:,[^{]*)?\\s*\\{([^}]*)\\}`))?.[1] ?? '';
  expect(rule('.card-head')).toContain('flex-wrap: wrap');
  expect(rule('.card-head')).toContain('min-width: 0');
  expect(rule('.body-card')).toContain('min-width: 0');
  const { html } = render(COMPOSITION, 'lb');
  expect(html).toContain('width="100%"');
  expect(html).not.toContain('style=');
});

test('one measure card to a row at every width, in the server order, its figures before its chart', async () => {
  const { join } = await import('node:path');
  const css = await Bun.file(join(import.meta.dir, 'styles.css')).text();
  const { html } = render(COMPOSITION, 'kg');
  // Every measure card is in the grid; with nothing to note there is no card above it.
  const grid = html.slice(html.indexOf('<div class="body-grid fill-height">'));
  expect(html).not.toContain('Body composition');
  const cards = grid.split('<section ').slice(1);
  expect(cards.map((c) => c.match(/^class="card body-card" aria-label="([^"]+)"/)?.[1])).toEqual(['Body fat', 'Muscle mass', 'Bone mass']);
  for (const c of cards) expect(c).toMatch(/<div class="body-figures">.*class="kpi".*<div class="chart-box fill">/);
  const columns = [...css.matchAll(/\.body-grid \{([^}]*)\}/g)].flatMap((m) => m[1]?.match(/grid-template-columns: [^;]+/g) ?? []);
  expect(columns).toEqual(['grid-template-columns: minmax(0, 1fr)']);
  expect(render({ ranges: RANGES, measures: [] }, 'kg').html).not.toContain('body-grid');
});

test('every chart is dated over the same days, whichever days each has', () => {
  // Bone mass has only the newest day of the two the others have.
  const { html } = render(COMPOSITION, 'kg');
  const dates = html
    .split('<section ')
    .slice(1)
    .map((c) => [...c.matchAll(/class="axis axis-date"[^>]*>([^<]+)</g)].map((m) => m[1]));
  expect(dates).toEqual([['May 6', 'Jun 15'], ['May 6', 'Jun 15'], ['May 6', 'Jun 15']]);
});
