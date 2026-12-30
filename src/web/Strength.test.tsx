import { afterEach, describe, expect, test } from 'bun:test';
import type { Database } from 'bun:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { renderToString } from 'react-dom/server';
import type { RangeId } from '../server/analytics/ranges';
import { type RegionId, strengthPage } from '../server/analytics/strength';
import { localDate, openDb, replaceMuscleScores, replaceStrengthSets, upsertDailyScores, upsertMovement, upsertWorkoutSummary } from '../server/db';
import type { Units } from '../server/settings';
import type { SourceId } from '../server/sources';
import { StrengthView } from './Strength';

const dirs: string[] = [];
function tempDb(): Database {
  const dir = mkdtempSync(join(tmpdir(), 'baseline-strength-view-'));
  dirs.push(dir);
  return openDb(dir);
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const NOW = new Date('2026-06-15T12:00:00Z');
const noon = (n: number) => new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate() - n, 12);
const dayAgo = (n: number) => localDate(noon(n));

function workout(
  db: Database,
  source: SourceId,
  daysAgo: number,
  durationS: number,
  volumeKg: number | null,
): string {
  const vendorId = `${source}-${daysAgo}`;
  const start = noon(daysAgo);
  upsertWorkoutSummary(db, {
    source,
    vendorId,
    startedAt: start.toISOString(),
    endedAt: new Date(start.getTime() + durationS * 1000).toISOString(),
    kind: 'Strength training',
    workoutType: 'strength',
    name: null,
    durationS,
    calories: null,
    distanceM: null,
    avgHr: null,
    maxHr: null,
    output: null,
    effort: null,
    custom: null,
    program: null,
    exerciseCount: null,
    volumeKg,
    hrSeries: null,
    intensity: null,
  });
  return vendorId;
}

/** Oura and Peloton strength workouts: two in the last 30 days, one more in the last 90. */
function twoSources(db: Database) {
  workout(db, 'oura', 5, 1800, null);
  workout(db, 'peloton', 10, 3600, 1200);
  workout(db, 'peloton', 60, 5400, 800);
}

/** Tonal scores on three days and seven muscles. */
function tonal(db: Database) {
  upsertDailyScores(db, { source: 'tonal', day: dayAgo(100), strength: 400, strengthUpper: 420, strengthLower: 380, strengthCore: 300 });
  upsertDailyScores(db, { source: 'tonal', day: dayAgo(40), strength: 440, strengthUpper: 480, strengthLower: 400, strengthCore: 330 });
  upsertDailyScores(db, { source: 'tonal', day: dayAgo(2), strength: 484, strengthUpper: 504, strengthLower: 440, strengthCore: 396 });
  const m = (muscle: string, region: 'upper' | 'lower' | 'core', score: number) => ({ muscle, region, score, updatedAt: null });
  replaceMuscleScores(db, 'tonal', [
    m('Chest', 'upper', 520),
    m('Back', 'upper', 500),
    m('Shoulders', 'upper', 480),
    m('Quads', 'lower', 470),
    m('Glutes', 'lower', 460),
    m('Hamstrings', 'lower', 440),
    m('Abs', 'core', 400),
  ]);
  const w = workout(db, 'tonal', 3, 2400, 2000);
  upsertMovement(db, { source: 'tonal', vendorId: 'b', name: 'Bench Press', muscleGroups: ['Chest'], equipment: null });
  upsertMovement(db, { source: 'tonal', vendorId: 's', name: 'Squat', muscleGroups: ['Quads'], equipment: null });
  const set = (movementId: string, weightKg: number) => ({
    movementId,
    startedAt: noon(3).toISOString(),
    weightKg,
    volumeKg: weightKg * 10,
    reps: 10,
    oneRepMaxKg: null,
  });
  replaceStrengthSets(db, 'tonal', w, [set('b', 30), set('b', 30), set('b', 30), set('s', 110)]);
}

function render(
  db: Database,
  connected: SourceId[],
  {
    range = '90d',
    shown = ['overall', 'upper', 'lower', 'core'],
    units = 'kg',
  }: { range?: RangeId; shown?: RegionId[]; units?: Units } = {},
): string {
  return renderToString(
    <StrengthView
      data={strengthPage(db, connected, NOW)}
      units={units}
      range={range}
      shown={shown}
      onToggle={() => {}}
    />,
  );
}

const text = (html: string) =>
  html
    .replace(/<!-- -->/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ');

/** One section's markup, by its aria-label. */
const section = (html: string, label: string) => {
  const start = html.indexOf(`aria-label="${label}"`);
  if (start < 0) throw new Error(`no section ${label}`);
  return html.slice(start, html.indexOf('</section>', start));
};

describe('Strength', () => {
  test('two sources and no Tonal: sessions, hours and volume per range, and no score sections', () => {
    const db = tempDb();
    twoSources(db);
    const month = text(section(render(db, ['oura', 'peloton'], { range: '30d' }), 'Muscles'));
    expect(month).toContain('Sessions 2 ');
    expect(month).toContain('Training time 1.5 h');
    expect(month).toContain('Volume 1.2K kg');
    const quarter = render(db, ['oura', 'peloton']);
    expect(text(section(quarter, 'Muscles'))).toContain('Sessions 3 Training time 3.0 h Volume 2K kg');
    expect(text(quarter)).not.toContain('Strength score');
    // No source reports volume by muscle or a score, so there is no list.
    expect(quarter).not.toContain('muscle-list');
    expect(quarter).not.toContain('<svg class="trend-chart"');
  });

  test('no strength workouts says so, and lists none', () => {
    const html = render(tempDb(), ['oura']);
    expect(text(html)).toContain('No strength workouts yet');
    expect(html).not.toContain('muscle-list');
  });

  test('the score card: four figures with their change over the range, the pills and the one chart, in one card', () => {
    const db = tempDb();
    tonal(db);
    const card = section(render(db, ['tonal']), 'Strength score');
    const quarter = text(card);
    expect(quarter).toContain('Overall 484 ▲ 21% over 90 days');
    expect(quarter).toContain('Upper body 504 ▲ 20% over 90 days');
    expect(quarter).toContain('Lower body 440 ▲ 16% over 90 days');
    expect(quarter).toContain('Core 396 ▲ 32% over 90 days');
    expect(card.indexOf('class="series-pills"')).toBeGreaterThan(card.indexOf('strength-tiles'));
    expect(card.indexOf('class="trend-chart"')).toBeGreaterThan(card.indexOf('class="series-pills"'));
    const month = text(section(render(db, ['tonal'], { range: '30d' }), 'Strength score'));
    expect(month).toContain('Overall 484 ▲ 10% over 30 days');
    expect(month).toContain('Core 396 ▲ 20% over 30 days');
    expect(text(section(render(db, ['tonal'], { range: 'all' }), 'Strength score'))).toContain('Overall 484 ▲ 21% since first reading');
  });

  test('one progress chart: a coloured line per shown score, a pill per score, and no region charts', () => {
    const db = tempDb();
    tonal(db);
    // Each pill's label, with a * when it is pressed.
    const pills = (html: string) =>
      [...html.matchAll(/aria-pressed="(true|false)">(?:<span[^>]*><\/span>)?([^<]+)</g)].map(([, on, l]) => `${l}${on === 'true' ? '*' : ''}`);
    const lines = (html: string) => [...html.matchAll(/<g class="(tone-\d)"><path class="line"/g)].map(([, tone]) => tone);
    const lowestTick = (html: string) => Math.min(...[...html.matchAll(/class="axis"[^>]*>([^<]+)</g)].map(([, t]) => Number(t)));

    const page = render(db, ['tonal'], { range: 'all' });
    const all = section(page, 'Strength score');
    expect(pills(all)).toEqual(['Overall*', 'Upper body*', 'Lower body*', 'Core*']);
    expect(lines(all)).toEqual(['tone-1', 'tone-2', 'tone-3', 'tone-4']);
    expect(page.match(/<svg[^>]* class="trend-chart"/g)).toHaveLength(1);
    for (const label of ['Upper body score', 'Lower body score', 'Core score']) expect(page).not.toContain(`aria-label="${label}"`);

    const two = section(render(db, ['tonal'], { range: 'all', shown: ['overall', 'lower'] }), 'Strength score');
    expect(pills(two)).toEqual(['Overall*', 'Upper body', 'Lower body*', 'Core']);
    // Each score keeps its colour when others are hidden.
    expect(lines(two)).toEqual(['tone-1', 'tone-3']);
    // The axis fits the lines shown: core's 300 sets the floor until core is hidden.
    expect(lowestTick(all)).toBeLessThanOrEqual(300);
    expect(lowestTick(two)).toBeGreaterThan(300);
    expect(lowestTick(two)).toBeLessThanOrEqual(380);

    const none = section(render(db, ['tonal'], { range: 'all', shown: [] }), 'Strength score');
    expect(pills(none)).toEqual(['Overall', 'Upper body', 'Lower body', 'Core']);
    expect(text(none)).toContain('Every line is hidden');
    expect(none).not.toContain('<svg');
  });

  test("the page's range chooses the scores charted, with dates under them; the page has no control of its own", () => {
    const db = tempDb();
    tonal(db);
    const seen = (range: RangeId) => {
      const html = render(db, ['tonal'], { range });
      expect(html).toContain('class="axis axis-date"');
      expect(html).not.toMatch(/<select|aria-label="Range"/);
      return [...html.matchAll(/<path class="line" d="([^"]+)"/g)].map((m) => (m[1]?.match(/C/g)?.length ?? 0) + 1);
    };
    // Scores 100, 40 and 2 days ago: a line needs two of them.
    expect((['30d', '90d', '1y', 'all'] as const).map(seen)).toEqual([[], [2, 2, 2, 2], [3, 3, 3, 3], [3, 3, 3, 3]]);
  });

  test('the muscles: totals for the range, then one row per muscle, strongest first, with its rank, score and volume', () => {
    const db = tempDb();
    tonal(db);
    const card = section(render(db, ['tonal']), 'Muscles');
    const t = text(card);
    expect(t).toContain('Sessions 1 Training time 0.7 h Volume 2K kg');
    expect(t).toContain('1 Chest Score 520 Volume 900.0 kg 2 Back Score 500 Volume — 3 Shoulders Score 480 Volume — 4 Quads Score 470 Volume 1.1K kg');
    expect(t).toContain('7 Abs Score 400 Volume —');
    // A missing volume has no bar: seven scores and two volumes.
    expect(card.match(/<svg class="strength-bar"/g)).toHaveLength(9);
    expect(t).not.toContain('No muscle group');
  });

  test('without scores there are no ranks or score column; two scores for one muscle both show; ungrouped volume is by movement', () => {
    const lift = (db: Database) => {
      const set = (movementId: string, volumeKg: number) => ({ movementId, startedAt: noon(3).toISOString(), weightKg: 1, volumeKg, reps: 1, oneRepMaxKg: null });
      upsertMovement(db, { source: 'tonal', vendorId: 'r', name: 'Row', muscleGroups: ['Lats'], equipment: null });
      upsertMovement(db, { source: 'tonal', vendorId: 'p', name: 'Plank', muscleGroups: [], equipment: null });
      replaceStrengthSets(db, 'tonal', workout(db, 'tonal', 3, 600, 500), [set('r', 400), set('p', 100)]);
    };
    const plain = tempDb();
    lift(plain);
    const bare = section(render(plain, ['tonal']), 'Muscles');
    expect(text(bare)).toContain('Back Volume 400.0 kg No muscle group Plank Volume 100.0 kg');
    expect(bare).toContain('muscle-list no-scores');
    expect(bare).not.toContain('strength-rank');
    expect(text(bare)).not.toContain('Score');

    const scored = tempDb();
    lift(scored);
    replaceMuscleScores(scored, 'tonal', [
      { muscle: 'Traps', region: 'upper', score: 455, updatedAt: null },
      { muscle: 'Lats', region: 'upper', score: 520, updatedAt: null },
    ]);
    // No figure is made up for a movement's score: its cell is blank.
    expect(text(section(render(scored, ['tonal']), 'Muscles'))).toContain('1 Back Score 520 / 455 Volume 400.0 kg No muscle group Plank Volume 100.0 kg');
  });

  test('the row fills the height left; the muscles scroll in their card, named and a Tab stop', () => {
    const db = tempDb();
    tonal(db);
    const html = render(db, ['tonal']);
    expect(html).toMatch(/^<div class="strength-top fill-height">/);
    const scrollers = [...html.matchAll(/<\w+ class="[^"]*fill-scroll"[^>]*>/g)].map((m) => m[0]);
    expect(scrollers).toHaveLength(1);
    expect(scrollers[0]).toContain('aria-label="Muscles over 90 days, strongest first" tabindex="0"');
  });

  test('bars keep round ends at any width: sized in percent with a pixel radius, never stretched', () => {
    const db = tempDb();
    tonal(db);
    const html = render(db, ['tonal']);
    expect(html).not.toContain('preserveAspectRatio');
    const bars = [...html.matchAll(/<svg class="strength-bar"[^>]*>(.*?)<\/svg>/g)].map((m) => m[1] ?? '');
    expect(bars.length).toBeGreaterThan(0);
    for (const bar of bars) {
      expect(bar).toMatch(/^<rect class="track" width="100%" height="8" rx="4"><\/rect><rect class="fill" width="[\d.]+%" height="8" rx="4"><\/rect>$/);
    }
  });

  // No browser runs in the tests, so this is a static check of what would make the page wider than a phone.
  test('at 390 px wide: rows wrap, nothing sets a width wider than the card, and pills keep a touch-sized target', async () => {
    const css = await Bun.file(join(import.meta.dir, 'styles.css')).text();
    const rule = (selector: string) => {
      const m = css.match(new RegExp(`(?:^|\\n)${selector.replace('.', '\\.')}\\s*\\{([^}]*)\\}`));
      if (!m?.[1]) throw new Error(`no rule for ${selector}`);
      return m[1];
    };
    for (const selector of ['.card-head', '.strength-tiles', '.series-pills']) {
      expect(rule(selector)).toContain('flex-wrap: wrap');
      expect(rule(selector)).toContain('min-width: 0');
    }
    expect(rule('.strength-card')).toContain('min-width: 0');
    expect(rule('.trend-chart')).toContain('min-width: 0');
    expect(rule('.series-pills button')).toContain('min-height: 36px');
    const strengthRules = [...css.matchAll(/\.(?:strength|series|trend-chart)[\w-]*[^{]*\{([^}]*)\}/g)].map((m) => m[1] ?? '');
    expect(strengthRules.length).toBeGreaterThan(10);
    for (const body of strengthRules) {
      for (const [, px] of body.matchAll(/(?:^|\s)(?:min-)?width:\s*(\d+)px/g)) expect(Number(px)).toBeLessThanOrEqual(358);
      expect(body).not.toContain('nowrap');
    }
    const db = tempDb();
    twoSources(db);
    tonal(db);
    expect(render(db, ['oura', 'peloton', 'tonal'])).not.toContain('style=');
  });
});
