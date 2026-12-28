import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, placeWorkouts, upsertRaw, upsertWorkoutSummary } from '../db';
import { hoursSince } from './hours';
import { rebuildFromRaw, sourceStatuses } from './index';
import { FAKE_WITHINGS_ENV } from './withings.fake';

const dirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'baseline-sources-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function withRuns(runs: [finishedAt: string, ok: boolean, message: string | null][]) {
  const db = openDb(tempDir());
  db.run("INSERT INTO connections (source, connected_at) VALUES ('withings', '2026-06-01T00:00:00Z')");
  const insert = db.query('INSERT INTO sync_runs (source, started_at, finished_at, ok, message) VALUES (?, ?, ?, ?, ?)');
  for (const [at, ok, message] of runs) insert.run('withings', at, at, ok ? 1 : 0, message);
  return db;
}
const withings = (db: ReturnType<typeof openDb>) =>
  sourceStatuses(db, FAKE_WITHINGS_ENV).find((s) => s.id === 'withings');

describe('sourceStatuses', () => {
  test('with no variables set, Withings and Oura name what to add, Tonal and Peloton need none', () => {
    const statuses = sourceStatuses(openDb(tempDir()), {});
    expect(statuses.map((s) => [s.id, s.available, s.missingEnv, s.connect?.kind ?? null])).toEqual([
      ['withings', true, ['WITHINGS_CLIENT_ID', 'WITHINGS_CLIENT_SECRET', 'WITHINGS_REDIRECT_URI'], 'oauth'],
      ['oura', true, ['OURA_CLIENT_ID', 'OURA_CLIENT_SECRET', 'OURA_REDIRECT_URI'], 'oauth'],
      ['tonal', true, [], 'credentials'],
      ['peloton', true, [], 'credentials'],
    ]);
  });

  test('an empty variable counts as missing', () => {
    const env = { ...FAKE_WITHINGS_ENV, WITHINGS_CLIENT_SECRET: '' };
    expect(sourceStatuses(openDb(tempDir()), env)[0]?.missingEnv).toEqual(['WITHINGS_CLIENT_SECRET']);
  });

  test('freshness is the latest successful run; the error is shown only while the latest run failed', () => {
    const failedLast = withRuns([
      ['2026-06-15T01:00:00Z', true, null],
      ['2026-06-15T02:00:00Z', true, 'history backfill: 3 days left'],
      ['2026-06-15T03:00:00Z', false, 'Withings: HTTP 502'],
    ]);
    expect(withings(failedLast)).toMatchObject({
      connected: true,
      lastSuccessfulSyncAt: '2026-06-15T02:00:00Z',
      lastError: 'Withings: HTTP 502',
    });

    const recovered = withRuns([
      ['2026-06-15T01:00:00Z', false, 'Withings: HTTP 502'],
      ['2026-06-15T02:00:00Z', true, null],
    ]);
    expect(withings(recovered)).toMatchObject({ lastSuccessfulSyncAt: '2026-06-15T02:00:00Z', lastError: null });

    expect(withings(withRuns([]))).toMatchObject({ connected: true, lastSuccessfulSyncAt: null, lastError: null });
  });
});

test('hoursSince counts whole hours, rounded down', () => {
  const now = new Date('2026-06-15T12:00:00Z');
  expect(hoursSince('2026-06-15T11:01:00Z', now)).toBe(0);
  expect(hoursSince('2026-06-15T06:30:00Z', now)).toBe(5);
  expect(hoursSince('2026-06-14T12:00:00Z', now)).toBe(24);
});

/** A backed-out Peloton start stored raw, and what an earlier version stored for it: padded to the class's length. */
function seedPaddedPeloton(db: ReturnType<typeof openDb>): void {
  const start = Date.parse('2026-12-19T15:00:00Z') / 1000;
  // A backed-out start as Peloton lists it: COMPLETE, ending when it started.
  upsertRaw(db, {
    source: 'peloton',
    kind: 'workout',
    vendorId: 'hiphop',
    payload: {
      id: 'hiphop',
      status: 'COMPLETE',
      fitness_discipline: 'running',
      start_time: start,
      end_time: start,
      is_peloton_originated_workout: true,
      ride: { id: 'r1', title: '30 min Hip Hop Run', duration: 1800 },
    },
    fetchedAt: new Date('2026-12-20T00:00:00Z'),
  });
  upsertWorkoutSummary(db, summary('peloton', 'hiphop', new Date(start * 1000), 1800));
}

function summary(source: string, vendorId: string, startedAt: Date, durationS: number) {
  return {
    source,
    vendorId,
    startedAt: startedAt.toISOString(),
    endedAt: new Date(startedAt.getTime() + durationS * 1000).toISOString(),
    kind: 'running',
    workoutType: 'cardio',
    name: '30 min Hip Hop Run',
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
    volumeKg: null,
    hrSeries: null,
    intensity: null,
  } as const;
}

const rebuiltPeloton = {
  started_at: '2026-12-19T15:00:00.000Z',
  ended_at: '2026-12-19T15:00:00.000Z',
  duration_s: 0,
  planned_s: 1800,
};

describe('rebuildFromRaw', () => {
  test("rewrites a stored record from the raw ones with no sync, and keeps the person's placements", () => {
    const db = openDb(tempDir());
    seedPaddedPeloton(db);
    placeWorkouts(db, [[{ source: 'peloton', vendorId: 'hiphop' }]]);

    rebuildFromRaw(db);

    expect(db.query("SELECT started_at, ended_at, duration_s, planned_s FROM workout_summaries WHERE vendor_id = 'hiphop'").get()).toEqual(
      rebuiltPeloton,
    );
    expect(db.query('SELECT source, vendor_id FROM workout_placements').all()).toEqual([{ source: 'peloton', vendor_id: 'hiphop' }]);
  });

  test("one source's failing rebuild is recorded for it and stops neither the others nor its own stored records", () => {
    const db = openDb(tempDir());
    db.run("INSERT INTO connections (source, connected_at) VALUES ('tonal', '2026-12-01T00:00:00Z'), ('peloton', '2026-12-01T00:00:00Z')");
    upsertWorkoutSummary(db, summary('tonal', 'old', new Date('2026-12-10T10:00:00Z'), 1200));
    const tonalBefore = db.query("SELECT * FROM workout_summaries WHERE source = 'tonal'").all();
    // A stored Tonal record that is not JSON: Tonal's normalizer throws on it (and Tonal rebuilds before Peloton).
    db.run(
      "INSERT INTO raw_records (source, kind, vendor_id, payload, fetched_at) VALUES ('tonal', 'workout_activity', 'bad', '{not json', '2026-12-20T00:00:00Z')",
    );
    seedPaddedPeloton(db);

    expect(() => rebuildFromRaw(db, () => new Date('2026-12-28T00:00:00Z'))).not.toThrow();

    expect(db.query("SELECT started_at, ended_at, duration_s, planned_s FROM workout_summaries WHERE vendor_id = 'hiphop'").get()).toEqual(
      rebuiltPeloton,
    );
    expect(db.query("SELECT * FROM workout_summaries WHERE source = 'tonal'").all()).toEqual(tonalBefore);
    const statuses = sourceStatuses(db, {});
    expect(statuses.find((s) => s.id === 'tonal')?.lastError).toContain('rebuilding from stored records failed');
    expect(statuses.find((s) => s.id === 'peloton')?.lastError).toBeNull();
  });
});
