import { afterEach, describe, expect, test } from 'bun:test';
import type { Database } from 'bun:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../db';
import { SOURCES, type SourceId } from '../sources';
import { activity } from './activity';
import { cardioEffort } from './cardio';
import { NOW, SESSION_DAY, SESSION_WEEK, expectedSessions, seedMergeSessions } from './merge.fixture';
import { muscleMap } from './muscles';
import { type KpiSection, kpiTiles } from './overview';
import { strengthPage } from './strength';
import { weekly } from './weekly';
import { connectedWorkouts } from './workout-records';
import { workoutHistory } from './workouts';

const dirs: string[] = [];
function tempDb(): Database {
  const dir = mkdtempSync(join(tmpdir(), 'baseline-merged-totals-'));
  dirs.push(dir);
  return openDb(dir);
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const IDS: SourceId[] = SOURCES.map((s) => s.id);
/** Every combination of the sources that exist, including none. */
const COMBOS: SourceId[][] = IDS.reduce<SourceId[][]>((acc, id) => [...acc, ...acc.map((c) => [...c, id])], [[]]);

const tile = (sections: KpiSection[], id: string) => sections.flatMap((s) => s.tiles).find((t) => t.id === id)?.value ?? null;
const sum = (vs: number[]) => vs.reduce((a, b) => a + b, 0);

describe.each(COMBOS.map((c) => [c.join('+') || 'none', c] as const))('connected: %s', (_, connected) => {
  test('every total counts a session several sources recorded once, and each record as it is with one source', () => {
    const db = tempDb();
    seedMergeSessions(db);
    const sessions = expectedSessions(connected);
    const count = sessions.length || null;
    const minutes = sum(sessions.map((s) => s.durationS)) || null;
    const ofType = (type: string) => sessions.filter((s) => s.workoutType === type);
    // With fewer than two workout-recording sources, every stored record is a workout, as before merging.
    if (connected.filter((s) => s !== 'withings').length < 2) {
      const records = connectedWorkouts(db, connected);
      const stored = db.query<{ n: number }, string[]>(`SELECT count(*) AS n FROM ${records.sql} w`).get(...records.params);
      expect(sessions.length).toBe(stored?.n ?? 0);
    }

    // KPI bar: workouts and training time over the last 30 days.
    const kpis = kpiTiles(db, connected, NOW);
    expect(tile(kpis, 'workouts')).toBe(count);
    expect(tile(kpis, 'trainingTime')).toBe(minutes);

    // Heatmap: this month's workouts, and the day's minutes.
    const year = activity(db, connected, NOW);
    expect(year?.counts.month ?? null).toBe(count);
    expect(year?.days.find((d) => d.day === SESSION_DAY)?.minutes ?? null).toBe(minutes === null ? null : Math.round(minutes / 60));

    // Cardio effort: the last complete week's cardio workouts, charted once a source reports effort.
    const effort = cardioEffort(db, connected, NOW);
    const charted = connected.includes('oura') || connected.includes('peloton');
    expect(effort !== null).toBe(charted);
    if (effort) expect(effort.weeks.at(-1)?.workouts).toHaveLength(ofType('cardio').length);

    // Muscle map: the workouts that loaded any muscle.
    const map = muscleMap(db, connected, NOW);
    const loaded = new Set(map?.muscles.flatMap((m) => m.workouts.map((w) => w.id)));
    expect(loaded.size).toBe(sessions.filter((s) => s.loadsMuscles).length);

    // Workout History lists each once.
    expect(workoutHistory(db, connected, NOW, { type: null, source: null, limit: 100 }).workouts).toHaveLength(sessions.length);

    // Weekly: the week's workouts and training minutes.
    const week = weekly(db, connected, NOW)?.weeks.find((w) => w.start === SESSION_WEEK)?.values;
    expect(week?.workouts ?? null).toBe(count);
    expect(week?.trainingS ?? null).toBe(minutes);

    // Strength: sessions.
    expect(strengthPage(db, connected, NOW).training?.all.sessions ?? 0).toBe(ofType('strength').length);
  });

});

test('Workout History filtered by a source lists every workout it recorded, whichever record leads', () => {
  const db = tempDb();
  seedMergeSessions(db);
  const history = (source: SourceId) =>
    workoutHistory(db, IDS, NOW, { type: null, source, limit: 100 }).workouts.map((w) => w.source);
  // Oura recorded four sessions; Peloton leads one and Tonal another of them.
  expect(history('oura').sort()).toEqual(['oura', 'oura', 'peloton', 'tonal']);
  // Peloton recorded three, its imported copy of Oura's yardwork led by Oura.
  expect(history('peloton').sort()).toEqual(['oura', 'peloton', 'peloton']);
  expect(history('withings')).toEqual([]);
});
