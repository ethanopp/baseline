import type { Database } from 'bun:sqlite';
import { upsertDailyScores, upsertWorkoutSummary } from '../db';
import type { SourceId } from '../sources';

/** Fixture data for the Weekly view's tests, server-side and on the page. */

/** Wednesday 17 June 2026, server-local noon: the current week started on Sunday 14 June. */
export const NOW = new Date(2026, 5, 17, 12);

/** A server-local day and hour as stored. */
export const at = (day: string, hour: number, minute = 0) =>
  new Date(`${day}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`).toISOString();

/** Store one workout record. */
export function workout(
  db: Database,
  source: SourceId,
  day: string,
  hour: number,
  durationS: number,
  { minute = 0, kind = 'walking' }: { minute?: number; kind?: string } = {},
) {
  const startedAt = at(day, hour, minute);
  upsertWorkoutSummary(db, {
    source,
    vendorId: `${source}-${day}-${hour}-${minute}-${kind}`,
    startedAt,
    endedAt: new Date(Date.parse(startedAt) + durationS * 1000).toISOString(),
    kind,
    workoutType: 'cardio',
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
    volumeKg: null,
    hrSeries: null,
    intensity: null,
  });
}

/** Store one weight reading, as Withings does (grams, unit -3). */
export function weigh(db: Database, source: SourceId, day: string, kg: number) {
  db.query('INSERT INTO body_measures (source, group_id, type, measured_at, value, unit) VALUES (?, ?, 1, ?, ?, -3)').run(
    source,
    `${source}-${day}`,
    at(day, 7),
    Math.round(kg * 1000),
  );
}

/** The week every source has data in, and the week none has. */
export const BUSY_WEEK = '2026-06-07';
export const EMPTY_WEEK = '2026-05-31';

/** Each training source's workout in the busy week, at different hours so none overlaps. */
export const BUSY_DURATIONS = { oura: 1200, tonal: 2700, peloton: 1800 } as const satisfies Partial<Record<SourceId, number>>;

/**
 * Every source with data: Oura sleep, readiness and a workout; Withings weight and a sleep score;
 * Tonal and Peloton a workout each. In the busy week Oura's sleep averages 82 and readiness 73,
 * Withings' sleep is 60 and weight rose 0.4 kg; nobody has data in the empty week.
 */
export function seedAllSources(db: Database) {
  workout(db, 'oura', '2026-06-09', 7, BUSY_DURATIONS.oura);
  workout(db, 'tonal', '2026-06-09', 9, BUSY_DURATIONS.tonal);
  workout(db, 'peloton', '2026-06-09', 18, BUSY_DURATIONS.peloton);
  upsertDailyScores(db, { source: 'oura', day: '2026-06-08', sleep: 80, readiness: 70 });
  upsertDailyScores(db, { source: 'oura', day: '2026-06-10', sleep: 84, readiness: 76 });
  upsertDailyScores(db, { source: 'withings', day: '2026-06-09', sleep: 60 });
  weigh(db, 'withings', '2026-01-10', 79);
  weigh(db, 'withings', '2026-05-20', 80);
  weigh(db, 'withings', '2026-06-10', 80.4);
}
