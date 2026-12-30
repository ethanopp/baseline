import { afterEach, describe, expect, test } from 'bun:test';
import type { Database } from 'bun:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { type CardioRow, cardioFigures, cardioPage, type FitnessMetricId } from '../server/analytics/cardio';
import type { RangeId } from '../server/analytics/ranges';
import { addDays, openDb, upsertWorkoutSummary } from '../server/db';
import { writeSettings } from '../server/settings';
import { SOURCES, type SourceId } from '../server/sources';
import { CARDIO_FAMILIES, type CardioFamily } from '../server/workout-types';
import { CardioView, type CardioViewProps } from './Cardio';
import { HeartRateZonesCard } from './CardioZones';
import { CardioStrip } from './CardioStrip';
import { YOUR_WORKOUTS_VISIBLE_ROWS } from './layout';
import { YourWorkoutsCard } from './YourWorkouts';
import { SeriesPills } from './SeriesPills';

const dirs: string[] = [];
function tempDb(): Database {
  const dir = mkdtempSync(join(tmpdir(), 'baseline-cardio-view-'));
  dirs.push(dir);
  return openDb(dir);
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A Sunday, server-local noon. */
const NOW = new Date(2026, 5, 14, 12);
const TODAY = '2026-06-14';
const noonOf = (day: string) => new Date(`${day}T12:00:00`).toISOString();

let seq = 0;
const row = (source: SourceId, daysAgo: number, extra: Partial<CardioRow> = {}): CardioRow => ({
  id: `${source}:v${++seq}`,
  source,
  startedAt: noonOf(addDays(TODAY, -daysAgo)),
  endedAt: new Date(Date.parse(noonOf(addDays(TODAY, -daysAgo))) + 1_800_000).toISOString(),
  workoutType: 'cardio',
  name: null,
  kind: 'cycling',
  durationS: 1800,
  distanceM: null,
  avgHr: null,
  output: null,
  hrSeries: null,
  ...extra,
});

/** Rides and runs with output and heart rate over the last 30 days, and a run 60 days ago; only the runs have distance. */
const ROWS: CardioRow[] = [
  row('peloton', 29, { output: 200, avgHr: 100 }),
  row('peloton', 22, { output: 220, avgHr: 110 }),
  row('peloton', 8, { output: 240, avgHr: 100 }),
  row('oura', 28, { kind: 'running', output: 100, avgHr: 125, distanceM: 5000, durationS: 1500 }),
  row('oura', 21, { kind: 'running', output: 110, avgHr: 125, distanceM: 5000, durationS: 1350 }),
  row('oura', 7, { kind: 'running', output: 90, avgHr: 125, distanceM: 5000, durationS: 1500 }),
  row('oura', 60, { kind: 'running', output: 90, avgHr: 125, distanceM: 5000, durationS: 1500 }),
];
const LABELS = new Map([
  ['cycling', 'Cycling'],
  ['running', 'Running'],
  ['walking', 'Walking'],
]);

const DATA = cardioFigures(ROWS, LABELS, TODAY);
const render = (props: Partial<CardioViewProps> = {}) =>
  renderToString(
    <CardioView
      data={DATA}
      range="30d"
      metric="perBeat"
      hidden={[]}
      onMetric={() => {}}
      onToggle={() => {}}
      {...props}
    />,
  );

const text = (html: string) =>
  html
    .replace(/<!-- -->/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, ' ');

/** The pills: each one's label, whether it is pressed, and its dot's tone. */
const pills = (html: string) =>
  [...html.matchAll(/<button type="button" aria-pressed="(\w+)"><span class="series-dot (tone-\d)"[^>]*><\/span>([^<]+)<\/button>/g)].map(
    (m) => [m[3], m[1], m[2]],
  );
/** The tone of every line the chart draws. */
const paths = (html: string) => [...html.matchAll(/<g class="(tone-\d)">/g)].map((m) => m[1]);
/** Every point's y, line by line, to tell one set of lines from another. */
const shape = (html: string) => [...html.matchAll(/<path class="line" d="([^"]+)"/g)].map((m) => m[1]);

type Clickable = ReactElement<{ 'aria-label'?: string; onClick?: () => void; children?: ReactNode }>;
/** The native elements of a type in a rendered tree, found without a DOM. */
const find = (node: ReactNode, type: unknown): Clickable[] => {
  if (Array.isArray(node)) return node.flatMap((n) => find(n, type));
  if (!isValidElement<{ children?: ReactNode }>(node)) return [];
  const own = node.type === type ? [node as Clickable] : [];
  return [...own, ...find(node.props.children, type)];
};
const tree = (props: Partial<CardioViewProps>) =>
  CardioView({
    data: DATA,
    range: '30d',
    metric: 'perBeat',
    hidden: [],
    onMetric: () => {},
    onToggle: () => {},
    ...props,
  });

describe('Cardio', () => {
  test('a pill and a line per type with enough workouts, coloured in the order of the types', () => {
    expect(DATA.types.map((t) => t.key)).toEqual(['running', 'cycling']);
    const html = render();
    expect(pills(html)).toEqual([
      ['Running', 'true', 'tone-1'],
      ['Cycling', 'true', 'tone-2'],
    ]);
    expect(paths(html)).toEqual(['tone-1', 'tone-2']);
    expect(html).toContain('aria-label="Per heartbeat, percent change over 30 days: Running, Cycling"');
    expect(text(html)).toContain('+20%');
  });

  test('hiding a type removes its line and keeps its pill, unpressed; hiding every one says so', () => {
    const html = render({ hidden: ['running'] });
    expect(pills(html)).toEqual([
      ['Running', 'false', 'tone-1'],
      ['Cycling', 'true', 'tone-2'],
    ]);
    expect(paths(html)).toEqual(['tone-2']);
    expect(text(render({ hidden: ['running', 'cycling'] }))).toContain('Every line is hidden');
    // A pill's click (SeriesPills' own test presses them) asks to toggle its type.
    const toggled: string[] = [];
    const [group] = find(tree({ onToggle: (k) => toggled.push(k) }), SeriesPills) as unknown as ReactElement<{ onToggle: (k: string) => void }>[];
    group?.props.onToggle('cycling');
    expect(toggled).toEqual(['cycling']);
  });

  test('the metric switch: a button per metric, the chosen one pressed; pace lacks the type without distance', () => {
    const asked: string[] = [];
    const buttons = find(tree({ onMetric: (m) => asked.push(m) }), 'button');
    expect(buttons.map((b) => b.props.children)).toEqual(['Per heartbeat', 'Output', 'Pace']);
    for (const b of buttons) b.props.onClick?.();
    expect(asked).toEqual(['perBeat', 'output', 'pace']);

    const perBeat = render();
    const output = render({ metric: 'output' });
    expect(shape(output)).not.toEqual(shape(perBeat));
    const pace = render({ metric: 'pace' });
    expect(pills(pace)).toEqual([['Running', 'true', 'tone-1']]);
    // Said on screen, not only to a screen reader: a falling pace line is an improvement.
    expect(text(pace)).toContain('Pace: lower is faster, so a falling line is an improvement');
    expect(text(perBeat)).not.toContain('lower is faster');
    expect(text(output)).not.toContain('lower is faster');
    expect(pace).toContain(', lower is faster:');
    expect(pace).toContain('aria-pressed="true">Pace</button>');
  });

  test("the page's range chooses the points: a run 400 days ago shows only at all time", () => {
    const data = cardioFigures([...ROWS, row('oura', 400, { kind: 'running', output: 80, avgHr: 125 })], LABELS, TODAY);
    // Each line's points: one more than its curves.
    const counts = (range: RangeId) => shape(render({ data, range })).map((d) => (d?.match(/C/g)?.length ?? 0) + 1);
    // Running, then cycling: three steps each in 30 days, the run 60 days ago from 90 on, the old one at all time.
    expect((['30d', '90d', '1y', 'all'] as const).map(counts)).toEqual([[3, 3], [4, 3], [4, 3], [5, 3]]);
    expect(render({ data, range: 'all' })).toMatch(/class="axis axis-date"[^>]*>May 2025</);
    expect(render()).not.toContain('aria-label="Range"');
  });

  test('no type with enough workouts: a note saying what is missing, no pills, no chart', () => {
    const empty = (metric: FitnessMetricId) =>
      text(renderToString(
        <CardioView data={cardioFigures(ROWS.slice(0, 2), LABELS, TODAY)} range="30d" metric={metric} hidden={[]} onMetric={() => {}} onToggle={() => {}} />,
      ));
    expect(empty('perBeat')).toContain('Not enough cardio workouts with output and heart rate in this range');
    expect(empty('output')).toContain('Not enough cardio workouts with output in this range');
    expect(empty('pace')).toContain('Not enough cardio workouts with distance in this range');
    expect(empty('perBeat')).not.toContain('Workout types');
  });

  test('none of the old counts: no weekly bars, no time by discipline, no recent list', () => {
    const html = text(render());
    for (const gone of ['Workouts per week', 'Output per week', 'Time by discipline', 'Recent cardio workouts']) {
      expect(html).not.toContain(gone);
    }
  });

  test('at 390 px wide: nothing sets a width wider than the card, and no inline style', async () => {
    const css = await Bun.file(join(import.meta.dir, 'styles.css')).text();
    const cardioRules = [...css.matchAll(/\.cardio[\w-]*[^{]*\{([^}]*)\}/g)].map((m) => m[1] ?? '');
    expect(cardioRules.length).toBeGreaterThan(5);
    for (const body of cardioRules) {
      for (const [, px] of body.matchAll(/(?:^|\s)(?:min-)?width:\s*(\d+)px/g)) expect(Number(px)).toBeLessThanOrEqual(358);
    }
    expect(render()).not.toContain('style=');
  });
});

/** Every combination of the sources that exist, including none. */
const IDS: SourceId[] = SOURCES.map((s) => s.id);
const COMBOS: SourceId[][] = IDS.reduce<SourceId[][]>((acc, id) => [...acc, ...acc.map((c) => [...c, id])], [[]]);

/** Each source's own cardio kind, and the filter family it falls in (rowing is in none). */
const KIND: Record<SourceId, { kind: string; family: CardioFamily | null }> = {
  oura: { kind: 'running', family: 'run' },
  peloton: { kind: 'cycling', family: 'bike' },
  tonal: { kind: 'walking', family: 'walk' },
  withings: { kind: 'rowing', family: null },
};
const FAMILY_ORDER = CARDIO_FAMILIES.map((f) => f.id);

describe.each(COMBOS.map((c) => [c.join('+') || 'none', c] as const))('connected: %s', (_, connected) => {
  test('renders, with a line, a repeated workout and heart rate zones only for the connected sources', () => {
    const db = tempDb();
    writeSettings(db, { maxHeartRate: { kind: 'max', bpm: 190 } });
    for (const [i, source] of IDS.entries()) {
      // Each source's own kind, three days running, an hour apart from the others, so no two are one session.
      for (const day of [1, 2, 3]) {
        const start = Date.parse(noonOf(addDays(TODAY, -day))) - (i + 1) * 3_600_000;
        upsertWorkoutSummary(db, {
          source,
          vendorId: `${source}-${day}`,
          startedAt: new Date(start).toISOString(),
          // 20 minutes: a Your workouts length.
          endedAt: new Date(start + 1_200_000).toISOString(),
          kind: KIND[source].kind,
          workoutType: 'cardio',
          name: null,
          durationS: 1200,
          calories: null,
          distanceM: null,
          avgHr: 120,
          maxHr: null,
          output: 100 + day,
          effort: null,
          custom: null,
          program: null,
          exerciseCount: null,
          volumeKg: null,
          hrSeries: null,
          intensity: null,
        });
      }
    }
    const data = cardioPage(db, connected, NOW);
    const kinds = connected.map((c) => KIND[c].kind).sort();
    expect(data.types.map((t) => t.key).sort()).toEqual(kinds);
    const html = renderToString(
      <CardioView data={data} range="30d" metric="perBeat" hidden={[]} onMetric={() => {}} onToggle={() => {}} />,
    );
    expect(pills(html)).toHaveLength(connected.length);
    if (connected.length === 0) expect(text(html)).toContain('Not enough cardio workouts');
    // Each source's 20 minutes, done three times: its best the highest output, three days ago.
    expect(data.workouts.map((w) => [w.type, w.lengthLabel, w.times, w.best?.value]).sort()).toEqual(
      kinds.map((k) => [k, '20 min', 3, 103]),
    );
    const workouts = renderToString(<YourWorkoutsCard workouts={data.workouts} ranges={data.ranges} range="30d" units="kg" onOpen={() => {}} />);
    expect(workouts.match(/<li/g) ?? []).toHaveLength(Math.min(connected.length, YOUR_WORKOUTS_VISIBLE_ROWS));
    // No samples here: each connected source's three 20-minute workouts are without heart rate.
    const zones = text(renderToString(<HeartRateZonesCard data={data.heartRateZones} />));
    const minutes = connected.length * 3 * 20;
    expect(zones).toContain(connected.length === 0 ? 'No cardio workouts in the last 30 days' : `${minutes} min of ${minutes} min without heart rate`);
    // The strip: a family to filter by per connected source whose kind is in one, offered once there are two; its workout count; no body figure without one reported.
    const families = FAMILY_ORDER.filter((f) => connected.some((c) => KIND[c].family === f));
    expect(data.filter.types.map((t) => t.key)).toEqual(families);
    expect(data.last30.workouts.find((t) => t.id === 'workouts')?.value).toBe(connected.length === 0 ? null : connected.length * 3);
    const strip = renderToString(<CardioStrip data={data} units="kg" onType={() => {}} />);
    expect(strip.includes('aria-label="Workout type"')).toBe(families.length >= 2);
    expect(strip).not.toContain('>Body<');
  });
});
