import type { Database } from 'bun:sqlite';
import { type Intensity, addDays, localDate } from '../db';
import {
  MUSCLES,
  type MuscleId,
  type MuscleNames,
  type MuscleShares,
  type ReportedMuscles,
  muscleOf,
  nameKey,
  sharesOf,
} from '../muscles';
import { type MaxHeartRate, readSettings } from '../settings';
import { SOURCES, type SourceId, sourceLabel } from '../sources';
import { displayName, muscleLoads } from '../workout-types';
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
import { type MuscleReadinessView, READINESS_SOURCE, muscleReadiness } from './readiness';
import { type Relation, connectedWorkouts, countedWorkouts } from './workout-records';
import { opensSheet } from './workouts';

/**
 * How a workout's sets were found: counted from its recorded sets, or estimated from its ranked
 * effort, from its time in heart-rate zones, or from its duration and intensity.
 */
export type MuscleBasis = 'recorded' | 'effort' | 'heartRate' | 'duration';

export type MuscleWorkout = {
  /** The merged workout's id (workout-records.ts). */
  id: string;
  source: SourceId;
  sourceLabel: string;
  name: string;
  startedAt: string;
  /** The sets this workout put on this muscle, to one decimal. */
  sets: number;
  basis: MuscleBasis;
  /** It has a sheet (`opensSheet`). */
  opens: boolean;
};

export type MuscleLoad = {
  id: MuscleId;
  label: string;
  /** Sets over the window, to one decimal. */
  sets: number;
  /** The readiness reading's level when `levelFrom` is 'reading', else from the unrounded sets. */
  level: Level;
  levelFrom: LevelFrom;
  /** The reading's score (0 to 100) when `levelFrom` is 'reading', else null. */
  score: number | null;
  /** The workouts that loaded it, newest first. */
  workouts: MuscleWorkout[];
};

/**
 * Where a muscle's level came from: the readiness source's own reading, or Baseline's set-count
 * estimate. Not MuscleBasis, which is how one workout's sets were found.
 */
export type LevelFrom = 'reading' | 'estimate';

/** The card's account of the readiness reading; present only while the readiness source is connected. */
export type ReadingSummary = {
  /** The readiness source's label, so the card never names it itself. */
  sourceLabel: string;
  /** used: within READINESS_MAX_AGE_MS; stale: older; none: nothing stored (never read, refused or failed). */
  state: 'used' | 'stale' | 'none';
  /** When the source was asked; null when nothing is stored. */
  readAt: string | null;
  /** reading: every muscle from the reading; estimate: none; mixed: some. */
  levels: 'reading' | 'estimate' | 'mixed';
};

/** Every muscle in MUSCLES order, and the readiness reading's account (null when its source is not connected). */
export type MuscleMap = { muscles: MuscleLoad[]; reading: ReadingSummary | null };

/** A counted (merged) workout, as `countedWorkouts` gives it. */
export type LoadRow = {
  id: string;
  /** The lead record's source. */
  source: SourceId;
  startedAt: string;
  durationS: number | null;
  kind: string;
  name: string | null;
  /** The ranked effort, and the source it came from (null when no member has one). */
  effort: number | null;
  effortSource: SourceId | null;
  hrSeries: [number, number][] | null;
  intensity: Intensity | null;
  muscleShares: MuscleShares | null;
};

export type LoadInput = {
  /** Every counted workout, each session once. */
  workouts: readonly LoadRow[];
  /** Each workout's recorded sets, by workout id: the muscles of each set. */
  sets: ReadonlyMap<string, readonly (readonly MuscleId[])[]>;
  /** Each source's stored efforts, for comparing a workout with its source's usual effort. */
  effortHistory: Partial<Record<SourceId, readonly { startedAt: string; effort: number }[]>>;
  maxHeartRate: MaxHeartRate | null;
  /** Server-local `YYYY-MM-DD`. */
  today: string;
  /**
   * The readiness source's reading: null when that source is not connected; `view` null when it is
   * connected with nothing stored.
   */
  readiness: { view: MuscleReadinessView | null } | null;
  /** Whether a workout, by id, has a sheet (`opensSheet`). */
  opens: (id: string) => boolean;
};

const DAY_MS = 86_400_000;
const oneDecimal = (n: number) => Math.round(n * 10) / 10;

/** The first day that counts: today and the WINDOW_DAYS - 1 days before it. */
const firstDay = (today: string) => addDays(today, -(WINDOW_DAYS - 1));

/**
 * Max heart rate from age, the published formula (Tanaka, Monahan and Seals 2001): base − perYear ×
 * age. The effort score uses it as is (cardio-effort.ts effortMaxHrOn), the heart rate zones rounded
 * down to whole bpm, as Oura's app does (cardio-zones.ts zoneMaxHrOn). The one pair of coefficients.
 */
export const AGE_MAX_HR_TANAKA = { base: 208, perYear: 0.7 } as const;

/**
 * The max heart rate on a day: as set, or `fromAge` of the whole years of age then (by default
 * AGE_MAX_HR minus age, the muscle map's rule). The one place age on a day is worked out.
 */
export function maxHrOn(
  setting: MaxHeartRate | null,
  day: string,
  fromAge: (age: number) => number = (age) => AGE_MAX_HR - age,
): number | null {
  if (!setting) return null;
  if (setting.kind === 'max') return setting.bpm;
  const [by = 0, bm = 0, bd = 0] = setting.date.split('-').map(Number);
  const [y = 0, m = 0, d = 0] = day.split('-').map(Number);
  const age = y - by - (m < bm || (m === bm && d < bd) ? 1 : 0);
  return fromAge(age);
}

/** The middle value, or the mean of the two middle values of an even count; 0 for none. */
export function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? (sorted[mid] ?? 0) : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

/** Points from the ranked effort against its source's median over the days before; null without enough history. */
function effortPoints(w: LoadRow, input: LoadInput): number | null {
  if (w.effort === null || w.effortSource === null) return null;
  const start = Date.parse(w.startedAt);
  const prior = (input.effortHistory[w.effortSource] ?? [])
    .filter((h) => {
      const t = Date.parse(h.startedAt);
      return t < start && t >= start - EFFORT_NORMAL.days * DAY_MS;
    })
    .map((h) => h.effort);
  if (prior.length < EFFORT_NORMAL.minWorkouts) return null;
  const usual = median(prior);
  return usual > 0 ? (w.effort / usual) * MODERATE_POINTS : null;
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

/** Each recorded set's muscles, for a workout's recorded sets. */
type RecordedSets = readonly (readonly MuscleId[])[];

/** What decides a workout's muscles when it has no recorded sets. */
type Unrecorded = { kind: string; name: string | null; muscleShares: MuscleShares | null };
type EstimatedShares = { from: 'reported' | 'title' | 'activity'; shares: Map<MuscleId, number> };

/**
 * The muscles a workout without recorded sets worked, as shares that sum to 1: for an activity that
 * loads muscles, the shares its source reported, else equal shares over the muscles its title names,
 * else its activity's. Null when it loads none (an activity not listed loads nothing, even with
 * reported shares).
 */
export function estimatedShares(w: Unrecorded): EstimatedShares | null {
  const loads = muscleLoads(w.kind, w.name);
  if (loads.muscles.length === 0) return null;
  const reported = Object.entries(w.muscleShares ?? {}) as [MuscleId, number][];
  if (reported.length > 0) return { from: 'reported', shares: new Map(reported) };
  return { from: loads.from, shares: new Map(loads.muscles.map((m) => [m, 1 / loads.muscles.length])) };
}

/**
 * Which muscles a workout loaded: its recorded sets with muscles, counted whole; else its
 * `estimatedShares`. Null when it loads none.
 */
function muscleSplit(
  w: Unrecorded,
  recorded: RecordedSets,
): { from: 'recorded'; sets: Map<MuscleId, number> } | EstimatedShares | null {
  const withMuscles = recorded.filter((muscles) => muscles.length > 0);
  if (withMuscles.length > 0) {
    // Each set counts once for each muscle its movement works.
    const sets = new Map<MuscleId, number>();
    for (const muscles of withMuscles) for (const m of muscles) sets.set(m, (sets.get(m) ?? 0) + 1);
    return { from: 'recorded', sets };
  }
  return estimatedShares(w);
}

/** The sets one workout puts on each muscle, and how they were found; null when it loads none. */
function workoutLoad(w: LoadRow, input: LoadInput): { basis: MuscleBasis; sets: Map<MuscleId, number> } | null {
  const split = muscleSplit(w, input.sets.get(w.id) ?? []);
  if (!split) return null;
  if (split.from === 'recorded') return { basis: 'recorded', sets: split.sets };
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
  // The estimate is spread over the muscles by their shares.
  const sets = new Map<MuscleId, number>();
  for (const [m, share] of split.shares) sets.set(m, (points / POINTS_PER_SET) * share);
  return { basis, sets };
}

/**
 * A stored `muscle_shares` value (the source's names and weights) as shares, through `sharesOf`
 * with the owner's choices, so a change of mapping reaches history with no re-sync.
 */
export const parseShares = (json: string | null, owner: MuscleNames): MuscleShares | null =>
  json === null
    ? null
    : sharesOf(
        Object.entries(JSON.parse(json) as ReportedMuscles).map(([name, weight]) => ({ name, weight })),
        owner,
      );

/**
 * The recorded sets of the merged workouts in `relation` started at or after `fromIso`, by workout
 * id: each set's muscles, in order, from whichever of its members recorded them. The stored names
 * are read through `muscleOf` with the owner's choices, so a change of mapping reaches history
 * with no re-sync.
 */
function recordedSets(
  db: Database,
  relation: Relation,
  fromIso: string,
  owner: MuscleNames,
): Map<string, MuscleId[][]> {
  const sets = new Map<string, MuscleId[][]>();
  for (const s of db
    .query<{ id: string; muscles: string }, string[]>(
      `SELECT w.id, s.muscles FROM ${relation.sql} w, json_each(w.members) m
       JOIN workout_sets s ON s.source = json_extract(m.value, '$.source') AND s.vendor_id = json_extract(m.value, '$.vendorId')
       WHERE w.started_at >= ? ORDER BY s.source, s.idx`,
    )
    .all(...relation.params, fromIso)) {
    const list = sets.get(s.id) ?? [];
    const names = JSON.parse(s.muscles) as string[];
    list.push([...new Set(names.map((n) => muscleOf(n, owner)).filter((m) => m !== null))]);
    sets.set(s.id, list);
  }
  return sets;
}

/**
 * Per muscle, the sets of the workouts started today or in the WINDOW_DAYS - 1 server-local days
 * before, and its level: the readiness reading's, as is, when the reading is not stale and scores
 * that muscle; otherwise the estimate from those sets. Never a blend of the two.
 */
export function muscleLoad(input: LoadInput): MuscleMap {
  const from = firstDay(input.today);
  const totals = new Map<MuscleId, number>();
  const byMuscle = new Map<MuscleId, MuscleWorkout[]>();
  const newestFirst = [...input.workouts].sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
  for (const w of newestFirst) {
    const day = localDate(new Date(w.startedAt));
    if (day < from || day > input.today) continue;
    const load = workoutLoad(w, input);
    if (!load) continue;
    for (const [m, sets] of load.sets) {
      totals.set(m, (totals.get(m) ?? 0) + sets);
      const list = byMuscle.get(m) ?? [];
      list.push({
        id: w.id,
        source: w.source,
        sourceLabel: sourceLabel(w.source),
        name: displayName(w.name, w.kind),
        startedAt: w.startedAt,
        sets: oneDecimal(sets),
        basis: load.basis,
        opens: input.opens(w.id),
      });
      byMuscle.set(m, list);
    }
  }
  const view = input.readiness?.view ?? null;
  const muscles = MUSCLES.map((m): MuscleLoad => {
    const sets = totals.get(m.id) ?? 0;
    const r = view && !view.stale ? view.muscles.find((x) => x.id === m.id) : undefined;
    const level =
      r?.score != null && r.level != null
        ? { level: r.level, levelFrom: 'reading' as const, score: r.score }
        : { level: levelOf(sets), levelFrom: 'estimate' as const, score: null };
    return { id: m.id, label: m.label, sets: oneDecimal(sets), ...level, workouts: byMuscle.get(m.id) ?? [] };
  });
  const fromReading = muscles.filter((m) => m.levelFrom === 'reading').length;
  return {
    muscles,
    reading: input.readiness && {
      sourceLabel: sourceLabel(READINESS_SOURCE),
      state: view ? (view.stale ? 'stale' : 'used') : 'none',
      readAt: view?.readAt ?? null,
      levels: fromReading === muscles.length ? 'reading' : fromReading === 0 ? 'estimate' : 'mixed',
    },
  };
}

/**
 * The Overview's muscle load map from the connected sources' common records, or null when no
 * connected source has ever had a workout with muscle information (recorded sets with muscles,
 * or an activity that loads muscles); the card is then absent. A quiet week gives an all-fresh map.
 * With the readiness source connected, its stored reading (`muscleReadiness`) is passed to
 * `muscleLoad`, which decides each level.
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
    .some((r) => muscleLoads(r.kind).muscles.length > 0);
  if (muscled === 0 && !loading) return null;

  const settings = readSettings(db);
  const today = localDate(now);
  // A day before the window, so a DST shift never drops a workout; muscleLoad's day filter is exact.
  const fetchFrom = new Date(`${addDays(firstDay(today), -1)}T00:00:00`);
  const w = countedWorkouts(db, connected);
  const rows = db
    .query<Omit<LoadRow, 'hrSeries' | 'muscleShares'> & { hrSeries: string | null; muscleShares: string | null }, string[]>(
      `SELECT id, source, started_at AS startedAt, duration_s AS durationS, kind, name, effort,
         effort_source AS effortSource, hr_series AS hrSeries, intensity, muscle_shares AS muscleShares
       FROM ${w.sql} w WHERE started_at >= ?`,
    )
    .all(...w.params, fetchFrom.toISOString())
    .map(
      (r): LoadRow => ({
        ...r,
        hrSeries: r.hrSeries === null ? null : (JSON.parse(r.hrSeries) as [number, number][]),
        muscleShares: parseShares(r.muscleShares, settings.muscleNames),
      }),
    );

  const historyFrom = new Date(fetchFrom.getTime() - EFFORT_NORMAL.days * DAY_MS).toISOString();
  // Each source's own figure in the counted workouts: a usual effort is measured on that source's scale.
  const effortHistory: Partial<Record<SourceId, { startedAt: string; effort: number }[]>> = {};
  for (const h of db
    .query<{ source: SourceId; startedAt: string; effort: number }, string[]>(
      `SELECT json_extract(m.value, '$.source') AS source, w.started_at AS startedAt,
         json_extract(m.value, '$.figures.effort') AS effort
       FROM ${w.sql} w, json_each(w.members) m
       WHERE effort IS NOT NULL AND w.started_at >= ?`,
    )
    .all(...w.params, historyFrom)) {
    (effortHistory[h.source] ??= []).push(h);
  }

  const sets = recordedSets(db, w, fetchFrom.toISOString(), settings.muscleNames);

  return muscleLoad({
    workouts: rows,
    sets,
    effortHistory,
    maxHeartRate: settings.maxHeartRate,
    today,
    readiness: connected.includes(READINESS_SOURCE) ? { view: muscleReadiness(db, now) } : null,
    opens: opensSheet(db, connected),
  });
}

/** One entry of Settings' Muscle names list. */
export type MuscleName = { key: string; label: string; sourceLabels: string[] };

/**
 * Every distinct muscle name the connected sources have reported (in recorded sets, reported shares,
 * served movements and muscle scores), one per `nameKey`, labelled by its alphabetically first
 * spelling, sorted by label, each with the labels of the sources that reported it in SOURCES order. Every connected
 * workout's, so unticking a kind never hides a name. What each counts toward is `muscleChoiceOf`.
 */
export function muscleNames(db: Database, connected: readonly SourceId[]): MuscleName[] {
  if (connected.length === 0) return [];
  const inSources = `source IN (${connected.map(() => '?').join(', ')})`;
  const all = connectedWorkouts(db, connected);
  const found = db
    .query<{ source: SourceId; name: string }, string[]>(
      `SELECT DISTINCT source, name FROM (
         SELECT s.source, m.value AS name FROM workout_sets s, json_each(s.muscles) m WHERE ${inSources}
         UNION SELECT w.source, m.key AS name FROM ${all.sql} w, json_each(w.muscle_shares) m
           WHERE w.muscle_shares IS NOT NULL
         UNION SELECT v.source, m.value AS name FROM movements v, json_each(v.muscle_groups) m WHERE ${inSources}
         UNION SELECT source, muscle AS name FROM muscle_scores WHERE ${inSources}
       ) WHERE name != '' ORDER BY name`,
    )
    .all(...connected, ...all.params, ...connected, ...connected);
  const byKey = new Map<string, { label: string; sources: Set<SourceId> }>();
  for (const { source, name } of found) {
    const entry = byKey.get(nameKey(name)) ?? { label: name, sources: new Set<SourceId>() };
    entry.sources.add(source);
    byKey.set(nameKey(name), entry);
  }
  return [...byKey]
    .map(([key, { label, sources }]) => ({
      key,
      label,
      sourceLabels: SOURCES.filter((s) => sources.has(s.id)).map((s) => s.label),
    }))
    .sort((a, b) => a.label.localeCompare(b.label));
}
