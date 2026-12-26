import { afterEach, describe, expect, test } from 'bun:test';
import type { Database } from 'bun:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type WorkoutSummary, localDate, openDb, upsertRaw, upsertWorkoutSummary } from '../db';
import { writeSettings } from '../settings';
import { SOURCES, type SourceId } from '../sources';
import { WORKOUT_TYPES, type WorkoutType } from '../workout-types';
import { NOW as SESSIONS_NOW, seedMergeSessions } from './merge.fixture';
import {
  HISTORY_MAX_PAGES,
  HISTORY_PAGE,
  mergeWorkoutsByHand,
  parseHistoryQuery,
  splitWorkout,
  workoutDetail,
  workoutHistory,
} from './workouts';

const dirs: string[] = [];
function tempDb(): Database {
  const dir = mkdtempSync(join(tmpdir(), 'baseline-workouts-'));
  dirs.push(dir);
  return openDb(dir);
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const NOW = new Date('2026-06-15T12:00:00Z');
/** Local noon `n` days before NOW, so the day never depends on the machine's zone. */
const noon = (n: number, hour = 12) => new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate() - n, hour);

function workout(db: Database, source: SourceId, daysAgo: number, extra: Partial<WorkoutSummary> = {}, hour = 12) {
  const start = noon(daysAgo, hour);
  upsertWorkoutSummary(db, {
    source,
    vendorId: `${source}-${daysAgo}`,
    startedAt: start.toISOString(),
    endedAt: new Date(start.getTime() + 1_800_000).toISOString(),
    kind: 'workout',
    workoutType: 'other',
    name: null,
    durationS: 1800,
    calories: null,
    distanceM: null,
    avgHr: null,
    maxHr: null,
    output: null,
    effort: null,
    custom: null,
    program: null,
    exerciseCount: null,
    volumeKg: null,
    hrSeries: null,
    intensity: null,
    ...extra,
  });
}

const all = { type: null, source: null, limit: HISTORY_PAGE };

describe('workoutHistory', () => {
  test('newest first, with the local day and how many days ago', () => {
    const db = tempDb();
    workout(db, 'oura', 10);
    workout(db, 'oura', 0);
    workout(db, 'oura', 1);
    workout(db, 'oura', 0, { vendorId: 'oura-0-late' }, 18);
    const { workouts, more } = workoutHistory(db, ['oura'], NOW, all);
    expect(workouts.map((w) => w.id)).toEqual(['oura:oura-0-late', 'oura:oura-0', 'oura:oura-1', 'oura:oura-10']);
    expect(workouts.map((w) => w.daysAgo)).toEqual([0, 0, 1, 10]);
    expect(workouts.map((w) => w.day)).toEqual([0, 0, 1, 10].map((n) => localDate(noon(n))));
    expect(more).toBe(false);
  });

  test('a page of 20 says there is more; a larger limit shows the rest', () => {
    const db = tempDb();
    for (let n = 0; n < 25; n++) workout(db, 'oura', n);
    const first = workoutHistory(db, ['oura'], NOW, all);
    expect(first.workouts).toHaveLength(20);
    expect(first.more).toBe(true);
    expect(first.workouts.at(-1)?.daysAgo).toBe(19);
    const rest = workoutHistory(db, ['oura'], NOW, { type: null, source: null, limit: 40 });
    expect(rest.workouts).toHaveLength(25);
    expect(rest.more).toBe(false);
  });

  test('a type filter lists only workouts of that type, as stored', () => {
    const db = tempDb();
    const types: WorkoutType[] = ['strength', 'cardio', 'other', 'cardio', 'strength', 'cardio'];
    types.forEach((workoutType, n) => workout(db, 'oura', n, { workoutType }));
    for (const type of WORKOUT_TYPES) {
      const { workouts } = workoutHistory(db, ['oura'], NOW, { type, source: null, limit: HISTORY_PAGE });
      expect(workouts.map((w) => w.workoutType)).toEqual(types.filter((t) => t === type));
    }
  });

  test('the name falls back to the kind; the history fields come through and nulls stay null', () => {
    const db = tempDb();
    workout(db, 'tonal', 1, { name: 'Upper Push', custom: true, program: 'Build', exerciseCount: 8, volumeKg: 5600.5 });
    workout(db, 'tonal', 2, { custom: false, kind: 'strength_training' });
    workout(db, 'tonal', 3);
    const [full, notCustom, bare] = workoutHistory(db, ['tonal'], NOW, all).workouts;
    expect(full).toMatchObject({
      name: 'Upper Push',
      sourceLabel: 'Tonal',
      custom: true,
      program: 'Build',
      exerciseCount: 8,
      volumeKg: 5600.5,
      durationS: 1800,
    });
    expect(notCustom).toMatchObject({ name: 'strength_training', custom: false });
    expect(bare).toMatchObject({ custom: null, program: null, exerciseCount: null, volumeKg: null });
  });

  test('a workout of an unticked kind is still listed, marked excluded, also under its type filter', () => {
    const db = tempDb();
    workout(db, 'oura', 1, { kind: 'running', workoutType: 'cardio' });
    workout(db, 'oura', 2, { kind: 'Walking', workoutType: 'cardio' });
    const marks = (type: WorkoutType | null) =>
      workoutHistory(db, ['oura'], NOW, { type, source: null, limit: HISTORY_PAGE }).workouts.map((w) => [w.name, w.excluded]);
    expect(marks(null)).toEqual([
      ['running', false],
      ['Walking', false],
    ]);
    writeSettings(db, { excludedKinds: ['walking'] });
    for (const type of [null, 'cardio'] as const) {
      expect(marks(type)).toEqual([
        ['running', false],
        ['Walking', true],
      ]);
    }
  });

  test('sources mix by date; a source filter lists only that source, and the sources that record workouts are offered', () => {
    const db = tempDb();
    workout(db, 'tonal', 1, { name: 'Full Body', workoutType: 'strength', kind: 'Strength training' });
    workout(db, 'peloton', 2, { name: '30 min Climb Ride', kind: 'cycling', workoutType: 'cardio', output: 312.5 });
    workout(db, 'tonal', 3, { workoutType: 'strength' });
    const connected: SourceId[] = ['oura', 'tonal', 'peloton'];
    const history = workoutHistory(db, connected, NOW, all);
    expect(history.workouts.map((w) => [w.sourceLabel, w.name, w.kind, w.output])).toEqual([
      ['Tonal', 'Full Body', 'Strength training', null],
      ['Peloton', '30 min Climb Ride', 'cycling', 312.5],
      ['Tonal', 'workout', 'workout', null],
    ]);
    // Oura is connected but has recorded no workout, so it is no filter.
    expect(history.sources).toEqual([
      { id: 'tonal', label: 'Tonal' },
      { id: 'peloton', label: 'Peloton' },
    ]);
    const only = (source: SourceId, type: WorkoutType | null = null) =>
      workoutHistory(db, connected, NOW, { type, source, limit: HISTORY_PAGE }).workouts.map((w) => w.id);
    expect(only('peloton')).toEqual(['peloton:peloton-2']);
    expect(only('tonal')).toEqual(['tonal:tonal-1', 'tonal:tonal-3']);
    expect(only('tonal', 'cardio')).toEqual([]);
    expect(only('oura')).toEqual([]);
  });

  test('lists only the connected sources, and nothing with none connected', () => {
    const db = tempDb();
    SOURCES.forEach((s, n) => workout(db, s.id, n));
    const connected: SourceId[] = ['oura', 'peloton'];
    expect(workoutHistory(db, connected, NOW, all).workouts.map((w) => w.source)).toEqual(
      SOURCES.map((s) => s.id).filter((id) => connected.includes(id)),
    );
    expect(workoutHistory(db, [], NOW, all)).toEqual({ workouts: [], more: false, sources: [] });
  });
});

describe("a workout's sheet, split and merge", () => {
  const ALL: SourceId[] = SOURCES.map((s) => s.id);

  test('a merged workout lists its sources, in History too, and each source\'s own figures', () => {
    const db = tempDb();
    seedMergeSessions(db);
    const run = workoutHistory(db, ALL, SESSIONS_NOW, all).workouts.find((w) => w.id === 'oura:s1');
    expect(run?.sources).toEqual([
      { id: 'oura', label: 'Oura' },
      { id: 'peloton', label: 'Peloton' },
    ]);
    const detail = workoutDetail(db, ALL, 'oura:s1');
    expect(detail).toMatchObject({ id: 'oura:s1', workoutType: 'cardio', sources: run?.sources, canSplit: true });
    expect(detail?.members).toEqual([
      expect.objectContaining({ source: 'oura', sourceLabel: 'Oura', imported: false, figures: expect.objectContaining({ avg_hr: 148, effort: 80, output: null }) }),
      expect.objectContaining({ source: 'peloton', sourceLabel: 'Peloton', imported: false, figures: expect.objectContaining({ avg_hr: 150, effort: 50, output: 300 }) }),
    ]);
    // Peloton's imported copy of Oura's yardwork is marked so.
    expect(workoutDetail(db, ALL, 'oura:s3')?.members.map((m) => [m.source, m.imported])).toEqual([
      ['oura', false],
      ['peloton', true],
    ]);
    // A workout of one record has nothing to split.
    expect(workoutDetail(db, ALL, 'oura:s4')?.canSplit).toBe(false);
    expect(workoutDetail(db, ALL, 'oura:nope')).toBeNull();
  });

  test('each measure marks the value used with its source, and follows a rank change', () => {
    const db = tempDb();
    seedMergeSessions(db);
    const used = () => Object.fromEntries((workoutDetail(db, ALL, 'oura:s1')?.used ?? []).map((u) => [u.measure, [u.value, u.sourceLabel]]));
    expect(used()).toEqual({
      heartRate: [148, 'Oura'],
      calories: [null, null],
      duration: [1800, 'Peloton'],
      distance: [null, null],
      output: [300, 'Peloton'],
      effort: [80, 'Oura'],
    });
    writeSettings(db, { measureSources: { heartRate: ['peloton'], effort: ['peloton'] } });
    expect(used()).toMatchObject({ heartRate: [150, 'Peloton'], effort: [50, 'Peloton'] });
  });

  test('it may be merged only with workouts of other sources starting within the window, nearest first', () => {
    const db = tempDb();
    seedMergeSessions(db);
    // A Tonal workout 13 hours after Peloton's 17:30 walk is outside the 12-hour window.
    const far = new Date(2026, 5, 14, 6, 30);
    workout(db, 'tonal', 0, { vendorId: 'far', startedAt: far.toISOString(), endedAt: new Date(far.getTime() + 1_800_000).toISOString() });
    const ids = (id: string) => workoutDetail(db, ALL, id)?.candidates.map((c) => c.id);
    // Oura's walk: only Peloton's walk right after it; every other workout that day has Oura in it.
    expect(ids('oura:s4')).toEqual(['peloton:s5']);
    // Peloton's walk: Oura's walk, then the Tonal-and-Oura lift at 11:00; never a workout Peloton recorded.
    expect(ids('peloton:s5')).toEqual(['oura:s4', 'tonal:s2']);
  });

  test('two workouts sharing a source are refused; nothing is ever deleted from the records', () => {
    const db = tempDb();
    seedMergeSessions(db);
    const records = () => db.query('SELECT * FROM workout_summaries ORDER BY source, vendor_id').all();
    const stored = records();
    expect(mergeWorkoutsByHand(db, ALL, 'oura:s1', 'oura:s4')).toEqual({
      ok: false,
      status: 400,
      error: 'Only workouts from different sources can be merged',
    });
    expect(mergeWorkoutsByHand(db, ALL, 'oura:s4', 'oura:s4').ok).toBe(false);
    expect(mergeWorkoutsByHand(db, ALL, 'oura:s4', 'oura:nope')).toMatchObject({ ok: false, status: 404 });
    expect(splitWorkout(db, ALL, 'oura:s4')).toMatchObject({ ok: false, status: 400 });
    expect(splitWorkout(db, ALL, 'oura:s1')).toEqual({ ok: true });
    expect(mergeWorkoutsByHand(db, ALL, 'oura:s4', 'peloton:s5')).toEqual({ ok: true });
    expect(mergeWorkoutsByHand(db, ALL, 'oura:s1', 'peloton:s1')).toEqual({ ok: true });
    expect(records()).toEqual(stored);
  });
});

describe("a Peloton workout's sheet", () => {
  /** A stored performance graph with these metrics, four samples each, every 5 seconds. */
  const storeGraph = (db: Database, vendorId: string, slugs: string[]) =>
    upsertRaw(db, {
      source: 'peloton',
      kind: 'performance_graph',
      vendorId,
      payload: { seconds_since_pedaling_start: [0, 5, 10, 15], metrics: slugs.map((slug) => ({ slug, values: [100, 120, 140, 130] })) },
      fetchedAt: NOW,
    });
  const slugs = (db: Database, connected: SourceId[], id: string) => workoutDetail(db, connected, id)?.performance?.map((m) => m.slug);

  test('with Peloton alone a ride opens its sheet with one metric per metric stored, or none when no graph was stored', () => {
    const db = tempDb();
    for (const n of [1, 2, 3]) workout(db, 'peloton', n);
    storeGraph(db, 'peloton-1', ['output', 'cadence', 'resistance', 'heart_rate']);
    storeGraph(db, 'peloton-2', ['heart_rate']);
    expect(workoutHistory(db, ['peloton'], NOW, all).workouts.map((w) => w.opens)).toEqual([true, true, true]);
    expect(slugs(db, ['peloton'], 'peloton:peloton-1')).toEqual(['output', 'cadence', 'resistance', 'heart_rate']);
    expect(slugs(db, ['peloton'], 'peloton:peloton-2')).toEqual(['heart_rate']);
    expect(workoutDetail(db, ['peloton'], 'peloton:peloton-3')).toMatchObject({ performance: [], canSplit: false, candidates: [] });
  });

  test("a merged Oura and Peloton workout has Peloton's performance and can be split; a workout without Peloton has none", () => {
    const db = tempDb();
    seedMergeSessions(db);
    storeGraph(db, 's1', ['output', 'heart_rate']);
    const ALL: SourceId[] = SOURCES.map((s) => s.id);
    const run = workoutDetail(db, ALL, 'oura:s1');
    expect(run?.canSplit).toBe(true);
    expect(run?.performance?.map((m) => m.slug)).toEqual(['output', 'heart_rate']);
    expect(workoutDetail(db, ALL, 'oura:s4')?.performance).toBeNull();
  });

  // Every combination of the sources that exist, including none.
  const COMBOS = SOURCES.map((s) => s.id).reduce<SourceId[][]>((acc, id) => [...acc, ...acc.map((c) => [...c, id])], [[]]);
  test.each(COMBOS.map((c) => [c.join('+') || 'none', c] as const))(
    'connected %s: a workout opens a sheet exactly when Peloton recorded it or two sources record workouts',
    (_, connected) => {
      const db = tempDb();
      SOURCES.forEach((s, n) => {
        workout(db, s.id, n);
        storeGraph(db, `${s.id}-${n}`, ['heart_rate']);
      });
      const rows = workoutHistory(db, connected, NOW, all);
      const many = rows.sources.length >= 2;
      for (const w of rows.workouts) {
        expect(w.opens).toBe(many || w.source === 'peloton');
        const detail = workoutDetail(db, connected, w.id);
        expect(detail !== null).toBe(w.opens);
        expect(detail?.performance != null).toBe(w.source === 'peloton');
      }
    },
  );
});

describe('parseHistoryQuery', () => {
  test('a type is one of the workout types; absent or empty is all', () => {
    expect(parseHistoryQuery({})).toEqual({ ok: true, type: null, source: null, limit: HISTORY_PAGE });
    expect(parseHistoryQuery({ type: '' })).toEqual({ ok: true, type: null, source: null, limit: HISTORY_PAGE });
    expect(parseHistoryQuery({ type: 'cardio' })).toEqual({ ok: true, type: 'cardio', source: null, limit: HISTORY_PAGE });
    expect(parseHistoryQuery({ type: 'yoga' }).ok).toBe(false);
  });

  test('a source is one of the sources; absent or empty is all', () => {
    expect(parseHistoryQuery({ source: 'peloton' })).toMatchObject({ ok: true, source: 'peloton' });
    expect(parseHistoryQuery({ source: '' })).toMatchObject({ ok: true, source: null });
    expect(parseHistoryQuery({ source: 'strava' })).toEqual({ ok: false, error: 'Unknown source: strava' });
  });

  test('pages is a positive whole number of pages, at most HISTORY_MAX_PAGES', () => {
    expect(parseHistoryQuery({ pages: '2' })).toMatchObject({ ok: true, limit: 2 * HISTORY_PAGE });
    expect(parseHistoryQuery({ pages: '999999' })).toMatchObject({ ok: true, limit: HISTORY_MAX_PAGES * HISTORY_PAGE });
    for (const pages of ['0', '-5', '2.5', 'ten']) expect(parseHistoryQuery({ pages }).ok).toBe(false);
  });
});
