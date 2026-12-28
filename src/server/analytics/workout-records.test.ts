import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import type { Database } from 'bun:sqlite';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../app';
import { EVENT_TYPES, type WorkoutSummary, openDb, placeWorkouts, recordEvent, upsertDailyScores, upsertWorkoutSummary } from '../db';
import { kindChoicePatch, readSettings, writeSettings } from '../settings';
import { SOURCES, type SourceId } from '../sources';
import { saveConnection } from '../sources/tokens';
import { WARM_UP_KEY } from '../workout-types';
import * as merge from './merge';
import { NOW, applyHandChoices, seedMergeSessions } from './merge.fixture';
import { overridesIn } from './measures';
import {
  connectedWorkoutTypes,
  connectedWorkouts,
  countedWorkouts,
  mergedWorkoutList,
  mergedWorkouts,
  workoutKinds,
} from './workout-records';

const dirs: string[] = [];
function tempDb(): Database {
  const dir = mkdtempSync(join(tmpdir(), 'baseline-workout-records-'));
  dirs.push(dir);
  return openDb(dir);
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function workout(db: Database, source: SourceId, vendorId: string, kind: string, extra: Partial<WorkoutSummary> = {}) {
  upsertWorkoutSummary(db, {
    source,
    vendorId,
    startedAt: '2026-06-14T10:00:00.000Z',
    endedAt: '2026-06-14T10:30:00.000Z',
    kind,
    workoutType: 'cardio',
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

/** `${source}:${vendorId}` of every row a relation gives (a merged workout's id), with its excluded flag. */
function rows(db: Database, r: { sql: string; params: string[] }) {
  return db
    .query<{ id: string; excluded: number }, string[]>(
      `SELECT source || ':' || vendor_id AS id, excluded FROM ${r.sql} w ORDER BY id`,
    )
    .all(...r.params)
    .map((x) => [x.id, x.excluded]);
}

/** 30 minutes from `h` hours after 10:00 UTC on 14 June 2026. */
const hour = (h: number) => ({
  startedAt: new Date(Date.parse('2026-06-14T10:00:00.000Z') + h * 3_600_000).toISOString(),
  endedAt: new Date(Date.parse('2026-06-14T10:30:00.000Z') + h * 3_600_000).toISOString(),
});

/** Four records, each a session of its own. */
function fixture() {
  const db = tempDb();
  workout(db, 'oura', 'a', 'Walking');
  workout(db, 'oura', 'b', 'running', hour(1));
  workout(db, 'peloton', 'c', 'walking', hour(2));
  workout(db, 'tonal', 'd', 'Strength', { workoutType: 'strength' });
  return db;
}

describe('connectedWorkouts and countedWorkouts', () => {
  test('nothing excluded: every connected workout counts, unconnected sources give nothing', () => {
    const db = fixture();
    expect(rows(db, connectedWorkouts(db, ['oura', 'peloton']))).toEqual([
      ['oura:a', 0],
      ['oura:b', 0],
      ['peloton:c', 0],
    ]);
    expect(rows(db, countedWorkouts(db, ['oura', 'peloton']))).toHaveLength(3);
  });

  test("'Walking' and 'walking' are one key: both excluded, both listed, back once ticked again", () => {
    const db = fixture();
    writeSettings(db, { excludedKinds: ['walking'] });
    expect(rows(db, connectedWorkouts(db, ['oura', 'peloton', 'tonal']))).toEqual([
      ['oura:a', 1],
      ['oura:b', 0],
      ['peloton:c', 1],
      ['tonal:d', 0],
    ]);
    expect(rows(db, countedWorkouts(db, ['oura', 'peloton', 'tonal']))).toEqual([
      ['oura:b', 0],
      ['tonal:d', 0],
    ]);
    writeSettings(db, { excludedKinds: [] });
    expect(rows(db, countedWorkouts(db, ['oura', 'peloton', 'tonal']))).toHaveLength(4);
  });

  test('a kind seen for the first time counts', () => {
    const db = fixture();
    writeSettings(db, { excludedKinds: ['walking'] });
    workout(db, 'oura', 'e', 'Yoga', hour(3));
    expect(workoutKinds(db, ['oura']).map((k) => k.key)).toContain('yoga');
    expect(rows(db, countedWorkouts(db, ['oura']))).toEqual([
      ['oura:b', 0],
      ['oura:e', 0],
    ]);
  });
});

describe('merged workouts', () => {
  /** A Peloton walk and the Oura walk recorded during it, each with heart rate; only Peloton's has output. */
  function session() {
    const db = tempDb();
    workout(db, 'oura', 'o', 'Walking', { avgHr: 120, durationS: 1790, effort: 70 });
    workout(db, 'peloton', 'p', 'walking', { avgHr: 130, output: 200, name: '30 min Walk' });
    return db;
  }
  const merged = (db: Database, connected: SourceId[] = ['oura', 'peloton']) => {
    const r = countedWorkouts(db, connected);
    return db
      .query<Record<string, unknown>, string[]>(
        `SELECT id, source, name, members, avg_hr, avg_hr_source, duration_s, output, output_source, effort, effort_source
         FROM ${r.sql} w`,
      )
      .all(...r.params);
  };

  test('one row, led by Peloton, each measure from its best-ranked member; both source records kept', () => {
    const db = session();
    expect(merged(db)).toEqual([
      {
        id: 'oura:o',
        source: 'peloton',
        name: '30 min Walk',
        members: expect.any(String),
        avg_hr: 120,
        avg_hr_source: 'oura',
        duration_s: 1800,
        output: 200,
        output_source: 'peloton',
        effort: 70,
        effort_source: 'oura',
      },
    ]);
    expect(rows(db, connectedWorkouts(db, ['oura', 'peloton']))).toHaveLength(2);
    // With one source connected, its record is a workout of its own, as stored.
    expect(merged(db, ['peloton'])).toEqual([
      expect.objectContaining({ id: 'peloton:p', avg_hr: 130, avg_hr_source: 'peloton', effort: null, effort_source: null }),
    ]);
  });

  test('a ranking changed in Settings changes the merged values at once, with no sync', () => {
    const db = session();
    writeSettings(db, { measureSources: { heartRate: ['peloton', 'oura'], duration: ['oura', 'peloton'] } });
    expect(merged(db)).toEqual([
      expect.objectContaining({ id: 'oura:o', source: 'peloton', avg_hr: 130, avg_hr_source: 'peloton', duration_s: 1790 }),
    ]);
    writeSettings(db, { measureSources: { workoutName: ['oura', 'peloton'] } });
    expect(merged(db)).toEqual([expect.objectContaining({ id: 'oura:o', source: 'oura', name: null, duration_s: 1800 })]);
  });

  test("unticking the lead's kind excludes the merged workout; History's relation still lists it, marked", () => {
    const db = session();
    writeSettings(db, { excludedKinds: ['walking'] });
    expect(merged(db)).toEqual([]);
    expect(rows(db, mergedWorkouts(db, ['oura', 'peloton']))).toEqual([['peloton:p', 1]]);
  });
});

describe('records gone at the source', () => {
  const gone = (db: Database, source: SourceId, vendorId: string) =>
    db.run("INSERT INTO gone_at_source (source, kind, vendor_id, gone_at) VALUES (?, 'workout', ?, '2026-06-15T00:00:00Z')", [source, vendorId]);
  const members = (db: Database) =>
    mergedWorkoutList(db, ['oura', 'peloton', 'tonal']).map((w) => w.members.map((m) => `${m.source}:${m.vendorId}`).sort());
  /** Three records the person merged by hand into one workout. */
  function placed() {
    const db = tempDb();
    workout(db, 'oura', 'o', 'Walking');
    workout(db, 'peloton', 'p', 'walking', hour(2));
    workout(db, 'tonal', 't', 'Strength', { ...hour(4), workoutType: 'strength' });
    placeWorkouts(db, [[{ source: 'oura', vendorId: 'o' }, { source: 'peloton', vendorId: 'p' }, { source: 'tonal', vendorId: 't' }]]);
    return db;
  }

  test('leave the records every workout is built from; nothing else of theirs is needed', () => {
    const db = fixture();
    gone(db, 'oura', 'b');
    expect(rows(db, connectedWorkouts(db, ['oura', 'peloton']))).toEqual([
      ['oura:a', 0],
      ['peloton:c', 0],
    ]);
  });

  test('a hand-made group with one member gone forms from the rest; with all gone it is gone; listed again, it is back', () => {
    const db = placed();
    expect(members(db)).toEqual([['oura:o', 'peloton:p', 'tonal:t']]);
    gone(db, 'peloton', 'p');
    expect(members(db)).toEqual([['oura:o', 'tonal:t']]);
    gone(db, 'oura', 'o');
    gone(db, 'tonal', 't');
    expect(members(db)).toEqual([]);
    db.run('DELETE FROM gone_at_source');
    expect(members(db)).toEqual([['oura:o', 'peloton:p', 'tonal:t']]);
  });
});

describe('workoutKinds', () => {
  test("one entry per key across the connected sources only, labelled by its first spelling in Title Case, keyed as stored, sorted", () => {
    const db = fixture();
    expect(workoutKinds(db, ['oura', 'peloton'])).toEqual([
      { key: 'running', label: 'Running' },
      { key: 'walking', label: 'Walking' },
    ]);
    expect(workoutKinds(db, ['tonal'])).toEqual([{ key: 'strength', label: 'Strength' }]);
    expect(workoutKinds(db, [])).toEqual([]);
  });
});

describe('warm-ups and cool-downs', () => {
  /** The fixture plus a Peloton warm-up ride at its own hour. */
  function withWarmUp() {
    const db = fixture();
    workout(db, 'peloton', 'w', 'cycling', { ...hour(4), workoutType: 'warmup', name: '5 min Warm Up Ride' });
    return db;
  }
  const all: SourceId[] = ['oura', 'peloton', 'tonal'];
  const flagOf = (db: Database) => rows(db, connectedWorkouts(db, all)).find(([id]) => id === 'peloton:w')?.[1];

  test('are one Workout types entry, labelled Warm-up & cool-down', () => {
    expect(workoutKinds(withWarmUp(), all)).toEqual([
      { key: 'running', label: 'Running' },
      { key: 'strength', label: 'Strength' },
      { key: 'walking', label: 'Walking' },
      { key: 'warmupcooldown', label: 'Warm-up & cool-down' },
    ]);
  });

  test('count nowhere with no saved choice, nor beside an unticked kind saved before; once ticked they count', () => {
    const db = withWarmUp();
    expect(flagOf(db)).toBe(1);
    expect(rows(db, countedWorkouts(db, all)).map(([id]) => id)).not.toContain('peloton:w');
    writeSettings(db, { excludedKinds: ['walking'] });
    expect(flagOf(db)).toBe(1);
    writeSettings(db, { countedKinds: [WARM_UP_KEY] });
    expect(flagOf(db)).toBe(0);
    expect(rows(db, countedWorkouts(db, all)).map(([id]) => id)).toContain('peloton:w');
  });
});

describe('connectedWorkoutTypes', () => {
  test('the types of the connected sources only, in WORKOUT_TYPES order, unticked kinds included', () => {
    const db = fixture();
    workout(db, 'oura', 'e', 'Meditation', { workoutType: 'other' });
    expect(connectedWorkoutTypes(db, ['oura', 'peloton', 'tonal'])).toEqual(['strength', 'cardio', 'other']);
    expect(connectedWorkoutTypes(db, ['peloton'])).toEqual(['cardio']);
    expect(connectedWorkoutTypes(db, ['withings'])).toEqual([]);
    expect(connectedWorkoutTypes(db, [])).toEqual([]);
    writeSettings(db, { excludedKinds: ['walking', 'strength'] });
    expect(connectedWorkoutTypes(db, ['peloton', 'tonal'])).toEqual(['strength', 'cardio']);
  });
});

describe('the merge runs once per change of its inputs', () => {
  // Taken before any spy replaces it: a fresh merge, uncounted.
  const freshMerge = merge.mergeWorkouts;
  const subsets: SourceId[][] = SOURCES.reduce<SourceId[][]>((acc, { id }) => [...acc, ...acc.map((s) => [...s, id])], [[]]);

  /** What a merge made today from the inputs as stored: the records, ranks, placements and minimum length. */
  function freshList(db: Database, connected: readonly SourceId[]) {
    const all = connectedWorkouts(db, connected);
    const records = db.query<merge.MergeRecord, string[]>(`SELECT * FROM ${all.sql} w`).all(...all.params);
    const placements = new Map(
      db
        .query<{ source: string; vendor_id: string; grp: string }, []>('SELECT source, vendor_id, grp FROM workout_placements')
        .all()
        .filter((r) => connected.includes(r.source as SourceId))
        .map((r) => [merge.recordKey(r.source, r.vendor_id), r.grp]),
    );
    return freshMerge(records, overridesIn(db), placements, readSettings(db).minWorkoutMinutes * 60);
  }

  /** Every column and its storage class, by id: a relation as the queries that count workouts see it. */
  function cells(db: Database, r: { sql: string; params: string[] }) {
    const columns = db.query<{ name: string }, []>(`SELECT name FROM pragma_table_info('workout_summaries')`).all().map((c) => c.name);
    const all = [...columns, 'excluded', ...merge.MERGED_COLUMNS];
    return db
      .query<Record<string, unknown>, string[]>(
        `SELECT ${all.map((c) => `w."${c}", typeof(w."${c}") AS "${c}:type"`).join(', ')} FROM ${r.sql} w ORDER BY w.id`,
      )
      .all(...r.params);
  }

  /** The relation as it was built before the cache: the fresh list, serialised and read back through json_each. */
  function jsonRelation(db: Database, list: readonly merge.MergedWorkout[]) {
    const stored = db.query<{ name: string }, []>(`SELECT name FROM pragma_table_info('workout_summaries')`).all().map((c) => c.name);
    const columns = [...stored, 'excluded', ...merge.MERGED_COLUMNS];
    return {
      sql: `(SELECT ${columns.map((c) => `json_extract(value, '$.${c}') AS ${c}`).join(', ')} FROM json_each(?))`,
      params: [JSON.stringify(list)],
    };
  }

  /** The cached list and relation equal a fresh merge, values and storage classes alike. */
  function expectFresh(db: Database, connected: readonly SourceId[]) {
    const fresh = freshList(db, connected);
    expect(mergedWorkoutList(db, connected)).toEqual(fresh);
    expect(cells(db, mergedWorkouts(db, connected))).toEqual(cells(db, jsonRelation(db, fresh)));
    const counted = countedWorkouts(db, connected);
    expect(db.query(`SELECT id FROM ${counted.sql} w ORDER BY id`).all(...counted.params)).toEqual(
      fresh.filter((w) => !w.excluded).map((w) => ({ id: w.id })).sort((a, b) => a.id.localeCompare(b.id)),
    );
  }

  /** The merge sessions, with heart-rate series and fractional values, Oura, Peloton and Tonal connected. */
  function seeded() {
    const db = tempDb();
    seedMergeSessions(db);
    workout(db, 'oura', 'hr', 'Cycling', { ...hour(40), avgHr: 131.5, calories: 412.25, hrSeries: [[0, 120], [5, 133]] });
    workout(db, 'peloton', 'hr', 'cycling', { ...hour(40), output: 250, distanceM: 15000.5, hrSeries: [[0, 121], [5, 134]] });
    for (const source of ['oura', 'peloton', 'tonal']) {
      db.query('INSERT INTO connections (source, connected_at) VALUES (?, ?)').run(source, NOW.toISOString());
    }
    return db;
  }
  const connected: SourceId[] = ['oura', 'tonal', 'peloton'];
  const appFor = (db: Database) =>
    createApp({ db, env: {}, fetch: (() => Promise.reject(new Error('no vendor calls'))) as unknown as typeof fetch, now: () => NOW, sleep: async () => {} });
  const READS = ['/api/workouts', '/api/kpis', '/api/strength', '/api/muscles', '/api/activity', '/api/weekly', '/api/cardio-effort', '/api/cardio'];

  test('every workout-reading endpoint shares one merge; writes the merge does not read keep it', async () => {
    const db = seeded();
    const app = appFor(db);
    const spy = spyOn(merge, 'mergeWorkouts');
    try {
      for (const path of READS) expect((await app.request(path)).status).toBe(200);
      const id = mergedWorkoutList(db, connected).find((w) => w.members.length >= 2)!.id;
      expect((await app.request(`/api/workouts/${encodeURIComponent(id)}`)).status).toBe(200);
      expect(spy).toHaveBeenCalledTimes(1);

      // The dashboard-opened event, a sync's bookkeeping and its daily scores are not merge inputs.
      expect((await app.request('/api/opened', { method: 'POST' })).status).toBe(204);
      recordEvent(db, EVENT_TYPES.dashboardOpened);
      db.query('INSERT INTO sync_runs (source, started_at, finished_at, ok) VALUES (?, ?, ?, 1)').run('oura', NOW.toISOString(), NOW.toISOString());
      upsertDailyScores(db, { source: 'oura', day: '2026-06-14', sleep: 80 });
      for (const path of READS) await app.request(path);
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
    }
  });

  test('a write of each kind the merge reads makes the next read merge again, and it equals a fresh merge', async () => {
    const db = seeded();
    const app = appFor(db);
    const at = (h: number) => hour(h);
    const writes: [string, () => unknown][] = [
      ['a synced summary', () => workout(db, 'oura', 'new1', 'Running', at(30))],
      ['another summary part way through the sync', () => workout(db, 'peloton', 'new1', 'running', { ...at(30), output: 180 })],
      ['raw UPDATE of a summary', () => db.run("UPDATE workout_summaries SET calories = 99.5 WHERE vendor_id = 'new1'")],
      ['raw DELETE of a summary', () => db.run("DELETE FROM workout_summaries WHERE source = 'oura' AND vendor_id = 'new1'")],
      ['minimum workout length', () => writeSettings(db, { minWorkoutMinutes: 40 })],
      ['unticking a kind', () => writeSettings(db, kindChoicePatch(readSettings(db), 'walking', false))],
      ['ticking it again', () => writeSettings(db, kindChoicePatch(readSettings(db), 'walking', true))],
      ['a measure rank in Settings', () => writeSettings(db, { measureSources: { heartRate: ['peloton', 'oura'] } })],
      [
        'a measure rank through its endpoint',
        () => app.request('/api/measure-sources/heartRate', { method: 'PUT', body: JSON.stringify({ order: ['oura', 'peloton'] }) }),
      ],
      ['raw settings SQL', () => db.run("INSERT OR REPLACE INTO settings (key, value) VALUES ('minWorkoutMinutes', '5')")],
      ['placing workouts', () => applyHandChoices(db, { split: true })],
      ['raw placement SQL', () => db.run('DELETE FROM workout_placements')],
      [
        'a record gone at the source',
        () => db.run("INSERT INTO gone_at_source (source, kind, vendor_id, gone_at) VALUES ('oura', 'workout', 'hr', '2026-06-15T00:00:00Z')"),
      ],
      ['listed again', () => db.run('DELETE FROM gone_at_source')],
      [
        'the split endpoint',
        () => {
          const id = mergedWorkoutList(db, connected).find((w) => w.members.length >= 2)!.id;
          return app.request(`/api/workouts/${encodeURIComponent(id)}/split`, { method: 'POST' });
        },
      ],
      [
        'the merge endpoint',
        () => app.request('/api/workouts/oura%3As4/merge', { method: 'POST', body: JSON.stringify({ with: 'peloton:s5' }) }),
      ],
    ];
    await app.request('/api/workouts');
    const spy = spyOn(merge, 'mergeWorkouts');
    try {
      for (const [name, write] of writes) {
        const before = mergedWorkoutList(db, connected);
        const runs = spy.mock.calls.length;
        const answer = await write();
        if (answer instanceof Response) expect({ name, status: answer.status }).toEqual({ name, status: 200 });
        expect((await app.request('/api/workouts')).status).toBe(200);
        await app.request('/api/kpis');
        expect({ name, runs: spy.mock.calls.length - runs }).toEqual({ name, runs: 1 });
        expectFresh(db, connected);
        if (name.endsWith('endpoint') || name === 'placing workouts' || name.startsWith('a measure')) {
          expect({ name, changed: mergedWorkoutList(db, connected) !== before }).toEqual({ name, changed: true });
        }
      }
      // Connecting a source changes the connected set, and so the merge.
      const runs = spy.mock.calls.length;
      saveConnection(db, 'withings', { accessToken: 'a', refreshToken: 'r', expiresInS: 3600 }, NOW);
      await app.request('/api/workouts');
      expect(spy.mock.calls.length - runs).toBe(1);
      expectFresh(db, [...connected, 'withings']);
    } finally {
      spy.mockRestore();
    }
  });

  test('equals a fresh merge for every combination of connected sources, before and after hand choices', () => {
    const db = seeded();
    for (const c of subsets) expectFresh(db, c);
    applyHandChoices(db, { split: true, merge: true });
    for (const c of subsets) expectFresh(db, c);
    writeSettings(db, { excludedKinds: ['walking'] });
    for (const c of subsets) expectFresh(db, c);
  });
});

// The one place that decides which workouts count, and how they merge: no other analytics module
// reads the records or the person's manual merges and splits.
test('only workout-records.ts reads workout_summaries, workout_placements and gone_at_source among the analytics', () => {
  const offenders = readdirSync(import.meta.dir)
    .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && f !== 'workout-records.ts')
    .filter((f) => /\b(FROM|JOIN)\s+(workout_(summaries|placements)|gone_at_source)\b/.test(readFileSync(join(import.meta.dir, f), 'utf8')));
  expect(offenders).toEqual([]);
});
