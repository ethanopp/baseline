import type { Database } from 'bun:sqlite';
import { type Intensity, addDays, localDate } from '../db';
import { MUSCLES, type MuscleId, muscleOf } from '../muscles';
import { type MaxHeartRate, readSettings } from '../settings';
import { type SourceId, sourceLabel } from '../sources';
import { muscleLoads } from '../workout-types';
import { SESSION_ORDER, effectiveOrder, resolve } from './measures';
import {
  AGE_MAX_HR,
  EFFORT_NORMAL,
  HR_ZONES,
  INTENSITY_FACTOR,
  type Level,
  MODERATE_MINUTES,
  MODERATE_POINTS,
  POINTS_PER_SET,
  WINDOW_DAYS,
  ZONE_POINTS_PER_MIN,
  levelOf,
} from './muscle-load';
import { connectedWorkouts, countedWorkouts, oneRecordPerSession } from './workout-records';

/**
 * How a workout's sets were found: counted from its recorded sets, or estimated from its ranked
 * effort, from its time in heart-rate zones, or from its duration and intensity.
 */
export type MuscleBasis = 'recorded' | 'effort' | 'heartRate' | 'duration';

export type MuscleWorkout = {
  /** `${source}:${vendorId}`, unique across sources. */
  id: string;
  source: SourceId;
  sourceLabel: string;
  name: string;
  startedAt: string;
  /** The sets this workout put on this muscle, to one decimal. */
  sets: number;
  basis: MuscleBasis;
};

export type MuscleLoad = {
  id: MuscleId;
  label: string;
  /** Sets over the window, to one decimal. */
  sets: number;
  /** From the unrounded sets. */
  level: Level;
  /** The workouts that loaded it, newest first. */
  workouts: MuscleWorkout[];
};

/** Every muscle in MUSCLES order. */
export type MuscleMap = { muscles: MuscleLoad[] };

/** A workout as stored in the common workout table. */
export type LoadRow = {
  source: SourceId;
  vendorId: string;
  startedAt: string;
  endedAt: string;
  durationS: number | null;
  kind: string;
  name: string | null;
  effort: number | null;
  hrSeries: [number, number][] | null;
  intensity: Intensity | null;
};

export type LoadInput = {
  /** Every counted workout; where records of two sources overlap, only the one first in `sessionOrder` counts. */
  workouts: readonly LoadRow[];
  /** Each workout's recorded sets, by `${source}:${vendorId}`: the muscles of each set. */
  sets: ReadonlyMap<string, readonly (readonly MuscleId[])[]>;
  /** Each source's stored efforts, for comparing a workout with its source's usual effort. */
  effortHistory: Partial<Record<SourceId, readonly { startedAt: string; effort: number }[]>>;
  /** Sources best first for effort, from the measure resolver. */
  effortOrder: readonly SourceId[];
  /** Sources best first for standing for a session two recorded (SESSION_ORDER). */
  sessionOrder: readonly SourceId[];
  maxHeartRate: MaxHeartRate | null;
  /** Server-local `YYYY-MM-DD`. */
  today: string;
};

const DAY_MS = 86_400_000;
const keyOf = (w: { source: string; vendorId: string }) => `${w.source}:${w.vendorId}`;
const oneDecimal = (n: number) => Math.round(n * 10) / 10;

/** The first day that counts: today and the WINDOW_DAYS - 1 days before it. */
const firstDay = (today: string) => addDays(today, -(WINDOW_DAYS - 1));

/** The max heart rate on a day: as set, or AGE_MAX_HR minus whole years of age then. */
export function maxHrOn(setting: MaxHeartRate | null, day: string): number | null {
  if (!setting) return null;
  if (setting.kind === 'max') return setting.bpm;
  const [by = 0, bm = 0, bd = 0] = setting.date.split('-').map(Number);
  const [y = 0, m = 0, d = 0] = day.split('-').map(Number);
  const age = y - by - (m < bm || (m === bm && d < bd) ? 1 : 0);
  return AGE_MAX_HR - age;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? (sorted[mid] ?? 0) : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

/** Points from the ranked effort against its source's median over the days before; null without enough history. */
function effortPoints(w: LoadRow, input: LoadInput): number | null {
  const won = resolve(input.effortOrder, { [w.source]: w.effort });
  if (!won) return null;
  const start = Date.parse(w.startedAt);
  const prior = (input.effortHistory[won.source] ?? [])
    .filter((h) => {
      const t = Date.parse(h.startedAt);
      return t < start && t >= start - EFFORT_NORMAL.days * DAY_MS;
    })
    .map((h) => h.effort);
  if (prior.length < EFFORT_NORMAL.minWorkouts) return null;
  const usual = median(prior);
  return usual > 0 ? (won.value / usual) * MODERATE_POINTS : null;
}

/** Points from minutes in each heart-rate zone; each sample stands for an equal share of the workout. */
function heartRatePoints(w: LoadRow, maxHeartRate: MaxHeartRate | null): number | null {
  const maxHr = maxHrOn(maxHeartRate, localDate(new Date(w.startedAt)));
  const series = w.hrSeries ?? [];
  if (maxHr === null || series.length === 0 || !w.durationS) return null;
  const minutesEach = w.durationS / series.length / 60;
  let points = 0;
  for (const [, bpm] of series) {
    const zone = HR_ZONES.filter((bound) => bpm / maxHr >= bound).length;
    if (zone > 0) points += minutesEach * (ZONE_POINTS_PER_MIN[zone - 1] ?? 0);
  }
  return points;
}

/** Points from duration and intensity: MODERATE_POINTS per MODERATE_MINUTES at moderate. */
function durationPoints(w: LoadRow): number {
  const minutes = w.durationS ? w.durationS / 60 : MODERATE_MINUTES;
  return MODERATE_POINTS * (minutes / MODERATE_MINUTES) * INTENSITY_FACTOR[w.intensity ?? 'moderate'];
}

/** The sets one workout puts on each muscle, and how they were found; null when it loads none. */
function workoutLoad(w: LoadRow, input: LoadInput): { basis: MuscleBasis; sets: Map<MuscleId, number> } | null {
  const sets = new Map<MuscleId, number>();
  const recorded = (input.sets.get(keyOf(w)) ?? []).filter((muscles) => muscles.length > 0);
  if (recorded.length > 0) {
    // Each set counts once for each muscle its movement works.
    for (const muscles of recorded) for (const m of muscles) sets.set(m, (sets.get(m) ?? 0) + 1);
    return { basis: 'recorded', sets };
  }
  const loads = muscleLoads(w.kind, w.name);
  if (loads.length === 0) return null;
  let basis: MuscleBasis = 'effort';
  let points = effortPoints(w, input);
  if (points === null) {
    basis = 'heartRate';
    points = heartRatePoints(w, input.maxHeartRate);
  }
  if (points === null) {
    basis = 'duration';
    points = durationPoints(w);
  }
  // The estimate is spread in equal shares over the muscles the workout loads.
  for (const m of loads) sets.set(m, points / POINTS_PER_SET / loads.length);
  return { basis, sets };
}

/**
 * Per muscle, the sets of the workouts started today or in the WINDOW_DAYS - 1 server-local days
 * before, each session once (oneRecordPerSession).
 */
export function muscleLoad(input: LoadInput): MuscleMap {
  const from = firstDay(input.today);
  const totals = new Map<MuscleId, number>();
  const byMuscle = new Map<MuscleId, MuscleWorkout[]>();
  const newestFirst = oneRecordPerSession(input.workouts, input.sessionOrder).sort(
    (a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt),
  );
  for (const w of newestFirst) {
    const day = localDate(new Date(w.startedAt));
    if (day < from || day > input.today) continue;
    const load = workoutLoad(w, input);
    if (!load) continue;
    for (const [m, sets] of load.sets) {
      totals.set(m, (totals.get(m) ?? 0) + sets);
      const list = byMuscle.get(m) ?? [];
      list.push({
        id: keyOf(w),
        source: w.source,
        sourceLabel: sourceLabel(w.source),
        name: w.name ?? w.kind,
        startedAt: w.startedAt,
        sets: oneDecimal(sets),
        basis: load.basis,
      });
      byMuscle.set(m, list);
    }
  }
  return {
    muscles: MUSCLES.map((m) => {
      const sets = totals.get(m.id) ?? 0;
      return { id: m.id, label: m.label, sets: oneDecimal(sets), level: levelOf(sets), workouts: byMuscle.get(m.id) ?? [] };
    }),
  };
}

/**
 * The Overview's muscle load map from the connected sources' common records, or null when no
 * connected source has ever had a workout with muscle information (recorded sets with muscles,
 * or an activity that loads muscles); the card is then absent. A quiet week gives an all-fresh map.
 */
export function muscleMap(db: Database, connected: readonly SourceId[], now: Date): MuscleMap | null {
  if (connected.length === 0) return null;
  const inSources = `source IN (${connected.map(() => '?').join(', ')})`;
  const muscled =
    db
      .query<{ n: number }, string[]>(`SELECT count(*) AS n FROM workout_sets WHERE ${inSources} AND muscles != '[]'`)
      .get(...connected)?.n ??
    0;
  // Whether the card exists at all: every connected workout, so unticking a kind never hides it.
  const all = connectedWorkouts(db, connected);
  const loading = db
    .query<{ kind: string }, string[]>(`SELECT DISTINCT kind FROM ${all.sql} w`)
    .all(...all.params)
    .some((r) => muscleLoads(r.kind).length > 0);
  if (muscled === 0 && !loading) return null;

  const today = localDate(now);
  // A day before the window, so a DST shift never drops a workout; muscleLoad's day filter is exact.
  const fetchFrom = new Date(`${addDays(firstDay(today), -1)}T00:00:00`);
  const w = countedWorkouts(db, connected);
  const rows = db
    .query<Omit<LoadRow, 'hrSeries'> & { hrSeries: string | null }, string[]>(
      `SELECT source, vendor_id AS vendorId, started_at AS startedAt, ended_at AS endedAt, duration_s AS durationS,
         kind, name, effort, hr_series AS hrSeries, intensity
       FROM ${w.sql} w WHERE started_at >= ?`,
    )
    .all(...w.params, fetchFrom.toISOString())
    .map((r): LoadRow => ({ ...r, hrSeries: r.hrSeries === null ? null : (JSON.parse(r.hrSeries) as [number, number][]) }));

  const historyFrom = new Date(fetchFrom.getTime() - EFFORT_NORMAL.days * DAY_MS).toISOString();
  const effortHistory: Partial<Record<SourceId, { startedAt: string; effort: number }[]>> = {};
  for (const h of db
    .query<{ source: SourceId; startedAt: string; effort: number }, string[]>(
      `SELECT source, started_at AS startedAt, effort FROM ${w.sql} w
       WHERE effort IS NOT NULL AND started_at >= ?`,
    )
    .all(...w.params, historyFrom)) {
    (effortHistory[h.source] ??= []).push(h);
  }

  const sets = new Map<string, MuscleId[][]>();
  for (const s of db
    .query<{ source: string; vendorId: string; muscles: string }, string[]>(
      `SELECT s.source, s.vendor_id AS vendorId, s.muscles FROM workout_sets s
       JOIN ${w.sql} w ON w.source = s.source AND w.vendor_id = s.vendor_id
       WHERE w.started_at >= ? ORDER BY s.idx`,
    )
    .all(...w.params, fetchFrom.toISOString())) {
    const list = sets.get(keyOf(s)) ?? [];
    // Read through muscleOf, so a set stored with an old id (lats, traps, lowerBack) counts once on back.
    const names = JSON.parse(s.muscles) as string[];
    list.push([...new Set(names.map(muscleOf).filter((m) => m !== null))]);
    sets.set(keyOf(s), list);
  }

  const settings = readSettings(db);
  return muscleLoad({
    workouts: rows,
    sets,
    effortHistory,
    effortOrder: effectiveOrder('effort', settings.measureSources),
    sessionOrder: SESSION_ORDER,
    maxHeartRate: settings.maxHeartRate,
    today,
  });
}
