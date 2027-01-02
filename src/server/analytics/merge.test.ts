import { describe, expect, test } from 'bun:test';
import { SOURCES, type SourceId } from '../sources';
import { workoutType } from '../workout-types';
import { MEASURES, type MeasureId, type Overrides } from './measures';
import { type MergeRecord, type MergedWorkout, type Placements, RESOLVED, canMergeByHand, mergeWorkouts, sameSession } from './merge';
import { MERGE_RULES } from './merge-rules';

const NOON = Date.parse('2026-06-14T12:00:00.000Z');
const iso = (seconds: number) => new Date(NOON + seconds * 1000).toISOString();

/** A stored record from `start` seconds after noon lasting `minutes`, every measure empty. */
function rec(source: SourceId, vendorId: string, start: number, minutes: number, extra: Partial<MergeRecord> = {}): MergeRecord {
  const kind = extra.kind ?? 'running';
  return {
    source,
    vendor_id: vendorId,
    started_at: iso(start),
    ended_at: iso(start + minutes * 60),
    kind,
    workout_type: workoutType(kind),
    name: null,
    duration_s: null,
    calories: null,
    distance_m: null,
    avg_hr: null,
    max_hr: null,
    output: null,
    effort: null,
    volume_kg: null,
    hr_series: null,
    imported: null,
    planned_s: null,
    excluded: 0,
    ...extra,
  };
}

const merge = (records: MergeRecord[], overrides: Overrides = {}, placements: Placements = new Map(), minLengthS = 0) =>
  mergeWorkouts(records, overrides, placements, minLengthS);
/** Placements from groups of record keys, each group under its own id. */
const placed = (...groups: string[][]): Placements => new Map(groups.flatMap((g, i) => g.map((key) => [key, `g${i}`] as const)));
const groups = (merged: MergedWorkout[]) => merged.map((w) => w.members.map((m) => `${m.source}:${m.vendorId}`));

describe('which records are one session', () => {
  test("a Peloton treadmill class and the Oura run recorded during it are one workout: Peloton's class and output, Oura's heart rate", () => {
    const peloton = rec('peloton', 'p', 120, 30, {
      name: '30 min Tempo Run',
      output: 310,
      duration_s: 1800,
      avg_hr: 150,
      hr_series: '[[0,150]]',
      effort: 40,
      imported: 0,
    });
    const oura = rec('oura', 'o', 0, 32, { avg_hr: 148, hr_series: '[[0,148]]', effort: 75, duration_s: 1920 });
    const [w, ...rest] = merge([peloton, oura]);
    expect(rest).toEqual([]);
    expect(w).toMatchObject({
      id: 'oura:o',
      source: 'peloton',
      name: '30 min Tempo Run',
      started_at: peloton.started_at,
      output: 310,
      output_source: 'peloton',
      duration_s: 1800,
      avg_hr: 148,
      avg_hr_source: 'oura',
      hr_series: '[[0,148]]',
      effort: 75,
      effort_source: 'oura',
    });
    expect(groups([w as MergedWorkout])).toEqual([['oura:o', 'peloton:p']]);
  });

  test('back-to-back workouts are two', () => {
    expect(groups(merge([rec('oura', 'o', 0, 30), rec('peloton', 'p', 30 * 60, 30)]))).toEqual([['oura:o'], ['peloton:p']]);
  });

  test('two records of one source that are not copies never merge, even through a record of another source matching both', () => {
    const merged = merge([rec('peloton', 'p1', 0, 30), rec('peloton', 'p2', 120, 30), rec('oura', 'o', 30, 30)]);
    expect(groups(merged)).toEqual([['peloton:p1', 'oura:o'], ['peloton:p2']]);
  });

  test('a record joins a workout through any member it matches itself, and only then', () => {
    // Peloton's run matches Oura's; Tonal's matches Peloton's but not Oura's, so it joins through Peloton's.
    const chain = merge([rec('oura', 'o', 0, 60), rec('peloton', 'p', 30 * 60, 40), rec('tonal', 't', 55 * 60, 20)]);
    expect(groups(chain)).toEqual([['oura:o', 'peloton:p', 'tonal:t']]);
    // Tonal's overlapping only Oura's, and by too little, joins nothing.
    const apart = merge([rec('oura', 'o', 0, 60), rec('peloton', 'p', 10 * 60, 40), rec('tonal', 't', 55 * 60, 60)]);
    expect(groups(apart)).toEqual([['oura:o', 'peloton:p'], ['tonal:t']]);
  });

  test('less than half of the shorter one is not enough; exactly half is', () => {
    const shorter = 20 * 60;
    const at = (overlap: number) => rec('peloton', 'p', 30 * 60 - overlap, shorter / 60);
    expect(MERGE_RULES.minOverlapOfShorter).toBe(0.5);
    expect(merge([rec('oura', 'o', 0, 30), at(shorter / 2 - 1)])).toHaveLength(2);
    expect(merge([rec('oura', 'o', 0, 30), at(shorter / 2)])).toHaveLength(1);
  });

  test('different kinds of activity never merge on overlap; an unlisted activity merges only with the same name', () => {
    expect(merge([rec('tonal', 't', 0, 30, { kind: 'Strength training' }), rec('oura', 'o', 0, 30)])).toHaveLength(2);
    expect(merge([rec('peloton', 'p', 0, 30, { kind: 'yoga' }), rec('oura', 'o', 0, 30, { kind: 'meditation' })])).toHaveLength(2);
    expect(merge([rec('peloton', 'p', 0, 30, { kind: 'yoga' }), rec('oura', 'o', 0, 30, { kind: 'Yoga' })])).toHaveLength(1);
  });
});

describe('imported copies', () => {
  const tolerance = MERGE_RULES.importedMatchS;

  test(`an imported Peloton copy whose start is within ${tolerance} s of an Oura workout and that overlaps it by half merges whatever the names; Oura leads`, () => {
    const copy = rec('peloton', 'p', 2, 45, { kind: 'cardio', imported: 1, duration_s: 2700, calories: 300 });
    const oura = rec('oura', 'o', 0, 45, { kind: 'yardwork', duration_s: 2702, calories: null });
    const [w, ...rest] = merge([copy, oura]);
    expect(rest).toEqual([]);
    expect(w).toMatchObject({ id: 'oura:o', source: 'oura', kind: 'yardwork', duration_s: 2702, calories: 300, calories_source: 'peloton' });
  });

  test('whatever the end: an imported copy of another type ending 10 minutes after its original is one workout the original names and types', () => {
    const copy = rec('peloton', 'p', 2, 45, { kind: 'cardio', imported: 1 });
    const oura = rec('oura', 'o', 0, 35, { kind: 'yardwork' });
    const [w, ...rest] = merge([copy, oura]);
    expect(rest).toEqual([]);
    expect(w).toMatchObject({ id: 'oura:o', source: 'oura', kind: 'yardwork', workout_type: 'other', ended_at: oura.ended_at });
    expect(groups([w as MergedWorkout])).toEqual([['oura:o', 'peloton:p']]);
  });

  test('starts within the tolerance are not enough: the copy must overlap by half of the shorter', () => {
    // A 4 s original and a 4 s copy starting 3 s later overlap by 1 s, under the 2 s half.
    const oura = { ...rec('oura', 'o', 0, 0, { kind: 'yardwork' }), ended_at: iso(4) };
    const copy = { ...rec('peloton', 'p', 3, 0, { kind: 'cardio', imported: 1 }), ended_at: iso(7) };
    expect(sameSession(oura, copy)).toBe(false);
    expect(sameSession(oura, { ...copy, started_at: iso(2), ended_at: iso(6) })).toBe(true);
  });

  test('the relaxed rule is for imported copies only: two originals of different types stay two', () => {
    const peloton = rec('peloton', 'p', 2, 45, { kind: 'cardio', imported: 0 });
    expect(merge([peloton, rec('oura', 'o', 0, 35, { kind: 'yardwork' })])).toHaveLength(2);
  });

  test('a copy matching two originals of different types joins them into one workout, in either order', () => {
    const oura = rec('oura', 'o', 0, 30);
    const copy = rec('peloton', 'c', 2, 35, { kind: 'cardio', imported: 1 });
    const tonal = rec('tonal', 't', 4, 40, { kind: 'Strength training' });
    for (const records of [
      [oura, copy, tonal],
      [tonal, copy, oura],
    ]) {
      const merged = merge(records);
      expect(groups(merged)).toEqual([['oura:o', 'peloton:c', 'tonal:t']]);
      expect(merged[0]).toMatchObject({ id: 'oura:o', source: 'tonal', kind: 'Strength training' });
    }
  });

  test(`${tolerance + 1} s off, the import rule does not match`, () => {
    const copy = rec('peloton', 'p', tolerance + 1, 45, { kind: 'cardio', imported: 1 });
    expect(merge([copy, rec('oura', 'o', 0, 45, { kind: 'yardwork' })])).toHaveLength(2);
  });

  test('an imported copy nothing else recorded is a workout of its own, as stored', () => {
    const copy = rec('peloton', 'p', 0, 30, { imported: 1, duration_s: 1800 });
    expect(merge([copy, rec('oura', 'o', 3600, 30)])).toEqual([
      expect.objectContaining({ ...copy, id: 'peloton:p', duration_s: 1800, duration_s_source: 'peloton' }),
      expect.objectContaining({ id: 'oura:o' }),
    ]);
  });

  test('under every ranking of every measure, an imported copy never supplies a value an original has', () => {
    const sources = SOURCES.map((s) => s.id);
    const orders = (rest: SourceId[]): SourceId[][] =>
      rest.length === 0 ? [[]] : rest.flatMap((s) => orders(rest.filter((x) => x !== s)).map((o) => [s, ...o]));
    const values = Object.fromEntries(Object.keys(RESOLVED).map((c) => [c, 1]));
    const copy = rec('peloton', 'p', 0, 30, { imported: 1, ...values });
    const originals = [rec('oura', 'o', 1, 30, values), rec('tonal', 't', 2, 30, values)];
    for (const measure of MEASURES.map((m) => m.id as MeasureId)) {
      for (const order of orders(sources)) {
        const [w] = merge([copy, ...originals], { [measure]: order });
        // hr_series here is a number, not a series, so the samples rule (the heart-rate series
        // block, where a fuller imported copy wins) does not apply to it.
        for (const column of Object.keys(RESOLVED)) {
          expect(w?.[`${column}_source` as keyof MergedWorkout]).not.toBe('peloton');
        }
        expect(w?.source).not.toBe('peloton');
      }
    }
  });
});

describe('each measure', () => {
  test('falls back to the next-ranked member when the best has no value', () => {
    const tonal = rec('tonal', 't', 0, 30, { duration_s: 1800, calories: null, avg_hr: 140 });
    const oura = rec('oura', 'o', 0, 30, { duration_s: null, calories: 250, avg_hr: null });
    const [w] = merge([tonal, oura]);
    expect(w).toMatchObject({
      duration_s: 1800,
      duration_s_source: 'tonal',
      calories: 250,
      calories_source: 'oura',
      avg_hr: 140,
      avg_hr_source: 'tonal',
      distance_m: null,
      distance_m_source: null,
    });
  });

  test("a source's 0 heart rate or distance is no figure, so the next source's real one wins even ranked below; a 0 output is kept", () => {
    const peloton = rec('peloton', 'p', 0, 30, { avg_hr: 0, max_hr: 0, distance_m: 0, output: 0 });
    const oura = rec('oura', 'o', 0, 30, { avg_hr: 148, max_hr: 171, distance_m: 5200, output: 120 });
    const overrides: Overrides = { heartRate: ['peloton', 'oura'], distance: ['peloton', 'oura'], output: ['peloton', 'oura'] };
    const [w] = merge([peloton, oura], overrides);
    expect(w).toMatchObject({
      avg_hr: 148,
      avg_hr_source: 'oura',
      max_hr: 171,
      max_hr_source: 'oura',
      distance_m: 5200,
      distance_m_source: 'oura',
      output: 0,
      output_source: 'peloton',
    });
    expect(w?.members.find((m) => m.source === 'peloton')?.figures).toMatchObject({ avg_hr: null, max_hr: null, distance_m: null, output: 0 });
    expect(peloton).toMatchObject({ avg_hr: 0, max_hr: 0, distance_m: 0 });
  });

  test('with no override, the lead is Tonal, then Peloton’s own recording, then Oura, then an imported copy', () => {
    const lead = (records: MergeRecord[]) => merge(records)[0]?.source;
    const tonal = rec('tonal', 't', 0, 30);
    const peloton = rec('peloton', 'p', 0, 30, { imported: 0 });
    const oura = rec('oura', 'o', 0, 30);
    const copy = rec('peloton', 'c', 0, 30, { imported: 1 });
    expect(lead([oura, peloton, tonal])).toBe('tonal');
    expect(lead([oura, peloton])).toBe('peloton');
    expect(lead([oura, copy])).toBe('oura');
  });

  test("a ranking change changes the values but never the workout's id", () => {
    const records = [rec('peloton', 'p', 0, 30, { avg_hr: 150 }), rec('oura', 'o', 60, 30, { avg_hr: 140 })];
    const before = merge(records)[0];
    const after = merge(records, { heartRate: ['peloton'] })[0];
    expect(before?.avg_hr).toBe(140);
    expect(after?.avg_hr).toBe(150);
    expect(after?.id).toBe(before?.id as string);
  });

  test('only the Workout name rank picks the lead: ranking a figure, Duration included, never renames a workout', () => {
    const peloton = rec('peloton', 'p', 0, 30, { name: '30 min Tempo Run', duration_s: 1800 });
    const oura = rec('oura', 'o', 60, 30, { name: 'Running', duration_s: 1790 });
    const figuresFirst = Object.fromEntries(MEASURES.filter((m) => m.id !== 'workoutName').map((m) => [m.id, ['oura']]));
    expect(merge([peloton, oura], figuresFirst)[0]).toMatchObject({
      source: 'peloton',
      name: '30 min Tempo Run',
      started_at: peloton.started_at,
      duration_s: 1790,
      duration_s_source: 'oura',
    });
    expect(merge([peloton, oura], { workoutName: ['oura'] })[0]).toMatchObject({
      source: 'oura',
      name: 'Running',
      started_at: oura.started_at,
      duration_s: 1800,
    });
    // An imported copy is never the name, whatever the rank.
    const copy = rec('peloton', 'c', 0, 30, { imported: 1, name: 'Imported' });
    expect(merge([copy, oura], { workoutName: ['peloton'] })[0]?.source).toBe('oura');
  });

  test("the lead's excluded flag is the workout's", () => {
    const [w] = merge([rec('tonal', 't', 0, 30, { excluded: 1 }), rec('oura', 'o', 0, 30)]);
    expect(w?.excluded).toBe(1);
  });
});

describe('the heart-rate series', () => {
  /** A made-up sample every minute over the first `minutes`, as a stored series. */
  const every60 = (minutes: number, bpm: number) => JSON.stringify(Array.from({ length: minutes }, (_, i) => [i * 60, bpm]));

  test('comes from the member whose samples cover most of the workout, though another ranks first for heart rate', () => {
    const peloton = rec('peloton', 'p', 0, 30, { duration_s: 1800, hr_series: every60(30, 150), imported: 0 });
    const oura = rec('oura', 'o', 0, 30, { duration_s: 1800, hr_series: every60(5, 120), avg_hr: 120 });
    const [w] = merge([peloton, oura]);
    expect(w).toMatchObject({ hr_series: every60(30, 150), hr_series_source: 'peloton' });
    // Average heart rate still follows the heart rate ranking (Oura first by default).
    expect(w).toMatchObject({ avg_hr: 120, avg_hr_source: 'oura' });
  });

  test('equal coverage goes to the top-ranked member for heart rate', () => {
    const peloton = rec('peloton', 'p', 0, 30, { duration_s: 1800, hr_series: every60(10, 150), imported: 0 });
    const oura = rec('oura', 'o', 0, 30, { duration_s: 1800, hr_series: every60(10, 120) });
    expect(merge([peloton, oura])[0]).toMatchObject({ hr_series: every60(10, 120), hr_series_source: 'oura' });
    expect(merge([peloton, oura], { heartRate: ['peloton'] })[0]).toMatchObject({ hr_series_source: 'peloton' });
  });

  test('an imported copy that covers more beats an original with a few samples', () => {
    const copy = rec('peloton', 'p', 0, 30, { duration_s: 1800, hr_series: every60(30, 150), imported: 1, avg_hr: 150 });
    const oura = rec('oura', 'o', 0, 30, { duration_s: 1800, hr_series: every60(5, 120), avg_hr: 120 });
    for (const overrides of [{}, { heartRate: ['oura'] }] as Record<string, SourceId[]>[]) {
      const [w] = merge([copy, oura], overrides);
      expect(w).toMatchObject({ hr_series: every60(30, 150), hr_series_source: 'peloton' });
      // Only the samples: the original still supplies average heart rate.
      expect(w).toMatchObject({ avg_hr: 120, avg_hr_source: 'oura' });
    }
  });

  test('an original wins a tie with an imported copy, though the copy ranks first for heart rate', () => {
    const copy = rec('peloton', 'p', 0, 30, { duration_s: 1800, hr_series: every60(30, 150), imported: 1 });
    const oura = rec('oura', 'o', 0, 30, { duration_s: 1800, hr_series: every60(30, 120) });
    expect(merge([copy, oura], { heartRate: ['peloton'] })[0]).toMatchObject({ hr_series: every60(30, 120), hr_series_source: 'oura' });
  });
});

describe("the person's manual merges and splits (placements)", () => {
  const oura = rec('oura', 'o', 0, 30, { avg_hr: 140, duration_s: 1800 });
  const peloton = rec('peloton', 'p', 60, 30, { avg_hr: 150, output: 300, name: 'Tempo Run', imported: 0 });
  // Back to back: detection keeps these apart.
  const walk = rec('oura', 'w', 3600, 30, { kind: 'walking' });
  const pelotonWalk = rec('peloton', 'pw', 3600 + 30 * 60, 30, { kind: 'walking', imported: 0 });

  test('records placed apart stay apart and records placed together are one, whatever detection says', () => {
    expect(groups(merge([oura, peloton]))).toEqual([['oura:o', 'peloton:p']]);
    expect(groups(merge([oura, peloton], {}, placed(['oura:o'], ['peloton:p'])))).toEqual([['oura:o'], ['peloton:p']]);
    expect(groups(merge([walk, pelotonWalk]))).toEqual([['oura:w'], ['peloton:pw']]);
    expect(groups(merge([walk, pelotonWalk], {}, placed(['oura:w', 'peloton:pw'])))).toEqual([['oura:w', 'peloton:pw']]);
  });

  test('a record nobody placed never joins a placed group, though detection would match it', () => {
    const tonal = rec('tonal', 't', 30, 30);
    expect(groups(merge([oura, peloton, tonal], {}, placed(['oura:o', 'peloton:p'])))).toEqual([['oura:o', 'peloton:p'], ['tonal:t']]);
    // Unplaced records still merge among themselves.
    expect(groups(merge([oura, peloton, tonal], {}, placed(['tonal:t'])))).toEqual([['oura:o', 'peloton:p'], ['tonal:t']]);
  });

  test('a placed group resolves its values and lead by the ranks, and an imported copy in it never wins', () => {
    const together = placed(['oura:w', 'peloton:pw']);
    const walkHr = { ...walk, avg_hr: 100 };
    const pelotonHr = { ...pelotonWalk, avg_hr: 110, name: 'Walk' };
    expect(merge([walkHr, pelotonHr], {}, together)[0]).toMatchObject({ id: 'oura:w', source: 'peloton', avg_hr: 100, avg_hr_source: 'oura' });
    expect(merge([walkHr, pelotonHr], { heartRate: ['peloton'] }, together)[0]).toMatchObject({ avg_hr: 110, avg_hr_source: 'peloton' });
    const copy = { ...pelotonHr, imported: 1 };
    expect(merge([walkHr, copy], { heartRate: ['peloton'], workoutName: ['peloton'] }, together)[0]).toMatchObject({
      source: 'oura',
      avg_hr: 100,
      avg_hr_source: 'oura',
    });
  });

  test('placed and detected workouts together come out oldest first', () => {
    const later = rec('tonal', 'late', 7200, 30, { kind: 'Strength training' });
    const merged = merge([later, pelotonWalk, peloton, walk, oura], {}, placed(['oura:w', 'peloton:pw'], ['tonal:late']));
    expect(groups(merged)).toEqual([['oura:o', 'peloton:p'], ['oura:w', 'peloton:pw'], ['tonal:late']]);
  });

  test('each member carries its own figures', () => {
    const [w] = merge([oura, peloton]);
    expect(w?.members).toEqual([
      {
        source: 'oura',
        vendorId: 'o',
        imported: false,
        figures: { avg_hr: 140, max_hr: null, calories: null, duration_s: 1800, distance_m: null, output: null, effort: null, volume_kg: null },
      },
      expect.objectContaining({ source: 'peloton', imported: false, figures: expect.objectContaining({ avg_hr: 150, output: 300 }) }),
    ]);
  });

  test('only two different workouts with no source in common can be merged by hand', () => {
    const [run] = merge([oura, peloton]);
    const [ouraWalk, pelotonWalkAlone] = merge([walk, pelotonWalk]);
    const [tonal] = merge([rec('tonal', 't', 9000, 30)]);
    if (!run || !ouraWalk || !pelotonWalkAlone || !tonal) throw new Error('fixture');
    expect(canMergeByHand(ouraWalk, pelotonWalkAlone)).toBe(true);
    expect(canMergeByHand(run, tonal)).toBe(true);
    expect(canMergeByHand(run, ouraWalk)).toBe(false);
    expect(canMergeByHand(ouraWalk, ouraWalk)).toBe(false);
  });
});

describe('records that are not sessions, and copies of one session (before merging)', () => {
  const MIN = 180;
  const CLASS = { name: '30 min Intervals Run', planned_s: 1800 };

  describe('the minimum length', () => {
    test('a record that ran 2:59 is ignored; one that ran exactly 3:00 counts', () => {
      expect(groups(merge([rec('oura', 'a', 0, 179 / 60), rec('oura', 'b', 3600, 3)], {}, new Map(), MIN))).toEqual([['oura:b']]);
    });

    test('0 turns it off: even a record that ran 0 s is kept', () => {
      expect(groups(merge([rec('peloton', 'z', 0, 0)], {}, new Map(), 0))).toEqual([['peloton:z']]);
    });

    test('a record the person placed is ignored too, and its group keeps the rest', () => {
      const records = [rec('oura', 'o', 0, 30), rec('peloton', 'junk', 30, 1)];
      expect(groups(merge(records, {}, placed(['oura:o', 'peloton:junk']), MIN))).toEqual([['oura:o']]);
    });
  });

  describe('a class started again', () => {
    test('a 60 s run of a 30 min class, started again 2 minutes later, is ignored', () => {
      const records = [rec('peloton', 'a', 0, 1, CLASS), rec('peloton', 'b', 180, 30, CLASS)];
      expect(groups(merge(records, {}, new Map(), 0))).toEqual([['peloton:b']]);
    });

    test('one that ran exactly half its planned length is kept', () => {
      const records = [rec('peloton', 'a', 0, 15, CLASS), rec('peloton', 'b', 900 + 120, 30, CLASS)];
      expect(groups(merge(records, {}, new Map(), 0))).toEqual([['peloton:a'], ['peloton:b']]);
    });

    test('started again exactly 15:00 after its end it is ignored; 15:01 after, it is kept', () => {
      const again = (gapS: number) => [rec('peloton', 'a', 0, 1, CLASS), rec('peloton', 'b', 60 + gapS, 30, CLASS)];
      expect(groups(merge(again(900), {}, new Map(), 0))).toEqual([['peloton:b']]);
      expect(groups(merge(again(901), {}, new Map(), 0))).toEqual([['peloton:a'], ['peloton:b']]);
    });

    test('a different class after it leaves it alone', () => {
      const records = [rec('peloton', 'a', 0, 1, CLASS), rec('peloton', 'b', 180, 30, { ...CLASS, name: '30 min Tempo Run' })];
      expect(groups(merge(records, {}, new Map(), 0))).toEqual([['peloton:a'], ['peloton:b']]);
    });

    test('a source that records no planned length (Oura) keeps a short walk and a longer one soon after', () => {
      const records = [
        rec('oura', 'w1', 0, 5, { kind: 'walking', name: 'walking' }),
        rec('oura', 'w2', 5 * 60 + 120, 20, { kind: 'walking', name: 'walking' }),
      ];
      expect(groups(merge(records, {}, new Map(), MIN))).toEqual([['oura:w1'], ['oura:w2']]);
    });
  });

  describe("one source's copies of one session", () => {
    test('starts and ends each within 60 s are one record; 61 s off at either end, two', () => {
      expect(groups(merge([rec('peloton', 'a', 0, 30), rec('peloton', 'b', 60, 30)])).map((g) => g.length)).toEqual([1]);
      expect(groups(merge([rec('peloton', 'a', 0, 30), rec('peloton', 'b', 61, 30)]))).toHaveLength(2);
      expect(groups(merge([rec('peloton', 'a', 0, 30), rec('peloton', 'b', 0, 30 + 61 / 60)]))).toHaveLength(2);
    });

    test('the fuller record is kept and its gaps are filled from the other', () => {
      const [w, ...rest] = merge([rec('peloton', 'a', 0, 30, { avg_hr: 150 }), rec('peloton', 'b', 30, 30, { output: 300, calories: 400 })]);
      expect(rest).toEqual([]);
      expect(w?.members.map((m) => m.vendorId)).toEqual(['b']);
      expect(w).toMatchObject({ vendor_id: 'b', output: 300, calories: 400, avg_hr: 150 });
    });

    test("an original is kept over a fuller imported copy, which fills the original's gaps", () => {
      const copy = rec('peloton', 'copy', 0, 30, { imported: 1, output: 300, calories: 400, avg_hr: 150 });
      const [w, ...rest] = merge([copy, rec('peloton', 'own', 20, 30, { imported: 0, name: 'Power Walk' })]);
      expect(rest).toEqual([]);
      expect(w?.members).toMatchObject([{ vendorId: 'own', imported: false, figures: { output: 300, avg_hr: 150 } }]);
      expect(w).toMatchObject({ imported: 0, name: 'Power Walk' });
    });

    test('an imported copy overlapping the original by half is folded into it, so the original joins the other source', () => {
      const records = [
        rec('oura', 'o', 0, 30),
        rec('peloton', 'copy', 300, 30, { imported: 1 }),
        rec('peloton', 'own', 0, 30, { imported: 0 }),
      ];
      expect(groups(merge(records))).toEqual([['oura:o', 'peloton:own']]);
    });

    test('one import spanning two classes folds into one of them only: both classes stay', () => {
      const records = [
        rec('peloton', 'ride', 0, 30, { imported: 0, name: '30 min Climb Ride' }),
        rec('peloton', 'climb', 31 * 60, 20, { imported: 0, name: '20 min Climb Ride' }),
        rec('peloton', 'copy', 2, 51, { imported: 1 }),
      ];
      expect(groups(merge(records, {}, new Map(), MIN))).toEqual([['peloton:ride'], ['peloton:climb']]);
    });

    test("the kept record takes a folded copy's placement when it has none of its own", () => {
      const records = [rec('oura', 'o', 0, 30), rec('peloton', 'own', 0, 30, { imported: 0 }), rec('peloton', 'copy', 30, 30, { imported: 1 })];
      expect(groups(merge(records, {}, placed(['oura:o', 'peloton:copy'])))).toEqual([['oura:o', 'peloton:own']]);
    });
  });

  describe("the owner's data", () => {
    test("2026-07-06: an 18 s Oura record no longer takes the Peloton Hike, which merges with Oura's 18 minute walk", () => {
      const records = [
        rec('peloton', 'hike', 0, 30, { kind: 'walking', name: '30 min Hike', imported: 0, planned_s: 1800 }),
        rec('oura', 'blip', 60, 18 / 60, { kind: 'walking' }),
        rec('oura', 'walk', 120, 18, { kind: 'walking', avg_hr: 112 }),
      ];
      const merged = merge(records, {}, new Map(), MIN);
      expect(groups(merged)).toEqual([['peloton:hike', 'oura:walk']]);
      expect(merged[0]).toMatchObject({ name: '30 min Hike', avg_hr: 112, avg_hr_source: 'oura' });
    });

    test("2026-01-22: Peloton's copy of an Oura run and a Power Walk 13 s later are one Peloton record, merged with Oura", () => {
      const records = [
        rec('oura', 'run', 0, 30, { kind: 'running', avg_hr: 140 }),
        rec('peloton', 'copy', 1, 30, { kind: 'running', imported: 1 }),
        rec('peloton', 'walk', 14, 30, { kind: 'walking', name: '30 min Power Walk', imported: 0, planned_s: 1800 }),
      ];
      const merged = merge(records, {}, new Map(), MIN);
      expect(groups(merged)).toEqual([['oura:run', 'peloton:walk']]);
      expect(merged[0]).toMatchObject({ source: 'peloton', vendor_id: 'walk', name: '30 min Power Walk', avg_hr: 140 });
    });

    test("2026-12-19: a 0 s Hip Hop Run is ignored, so the real run takes Oura's heart rate", () => {
      const records = [
        rec('peloton', 'hiphop', 0, 0, { name: '30 min Hip Hop Run', imported: 0, planned_s: 1800 }),
        rec('oura', 'run', 10, 30, { avg_hr: 150 }),
        rec('peloton', 'run', 30, 30, { name: '30 min Hip Hop Run', imported: 0, planned_s: 1800 }),
      ];
      const merged = merge(records, {}, new Map(), MIN);
      expect(groups(merged)).toEqual([['oura:run', 'peloton:run']]);
      expect(merged[0]).toMatchObject({ vendor_id: 'run', source: 'peloton', avg_hr: 150, avg_hr_source: 'oura' });
    });
  });
});

describe("Oura's intensity mark", () => {
  const oura = rec('oura', 'o', 0, 30, { kind: 'cycling', intensity: 'hard' });
  const peloton = rec('peloton', 'p', 60, 30, { kind: 'cycling', name: 'HIIT Ride', imported: 0 });
  const tonal = rec('tonal', 't', 60, 30, { kind: 'cycling', name: 'Cardio' });

  test('a workout named by Tonal or Peloton keeps the mark of the Oura record merged into it', () => {
    expect(merge([tonal, oura])[0]).toMatchObject({ source: 'tonal', intensity: 'hard' });
    expect(merge([peloton, oura])[0]).toMatchObject({ source: 'peloton', intensity: 'hard' });
    expect(merge([peloton, { ...oura, intensity: null }])[0]).toMatchObject({ source: 'peloton', intensity: null });
  });

  test('a workout Oura names keeps it too, and manual merges and splits follow the members', () => {
    expect(merge([peloton, oura], { workoutName: ['oura'] })[0]).toMatchObject({ source: 'oura', intensity: 'hard' });
    expect(merge([peloton, oura], {}, placed(['peloton:p', 'oura:o']))[0]).toMatchObject({ source: 'peloton', intensity: 'hard' });
    const split = merge([peloton, oura], {}, placed(['peloton:p'], ['oura:o']));
    expect(split.map((w) => [w.source, w.intensity])).toEqual([
      ['oura', 'hard'],
      ['peloton', null],
    ]);
  });
});
