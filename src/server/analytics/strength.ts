import type { Database } from 'bun:sqlite';
import { localDate, type Region } from '../db';
import { MUSCLES, type MuscleId } from '../muscles';
import { readSettings } from '../settings';
import { type SourceId, sourceLabel } from '../sources';
import { displayName } from '../workout-types';
import { muscleSplit, parseShares, recordedSets } from './muscles';
import { type ChangeUnit, changeBetween } from './overview';
import { RANGES, type RangeId, rangeSince } from './ranges';
import { countedWorkouts } from './workout-records';

/**
 * The source whose strength scores the page shows. Strength is a source-named page; this is the
 * only place it names a source, and the all-sources part never reads it.
 */
export const SCORE_SOURCE = 'tonal' satisfies SourceId;

/** The score series, in display order, with the page's own labels. */
export const REGIONS = [
  { id: 'overall', label: 'Overall' },
  { id: 'upper', label: 'Upper body' },
  { id: 'lower', label: 'Lower body' },
  { id: 'core', label: 'Core' },
] as const satisfies readonly { id: 'overall' | Region; label: string }[];

export type RegionId = (typeof REGIONS)[number]['id'];

/** How many muscles each of the strongest and weakest lists holds at most. */
const RANKING_SIZE = 3;

/** How many recent strength workouts the page lists. */
export const RECENT_WORKOUTS = 20;

/** Volume lifted per muscle group when every movement names one, otherwise per movement; largest first. */
export type VolumeBreakdown = { by: 'muscle' | 'movement'; groups: { name: string; volumeKg: number }[] };

/** One range's strength workouts from every connected source's common records. */
export type TrainingFigures = {
  sessions: number;
  /** Null when no workout in the range reports a duration. */
  trainingS: number | null;
  /** Null when no workout in the range reports a volume. */
  volumeKg: number | null;
  /** Null when no workout in the range has per-movement volume. */
  volumeBy: VolumeBreakdown | null;
};

/** One server-local day's scores; a series the day lacks is null. */
export type ScorePoint = { day: string } & Record<RegionId, number | null>;

export type ScoreTile = {
  region: RegionId;
  label: string;
  /** The latest reading. */
  current: number;
  /** Whole percent per range (see changeOver); null when there is nothing to compare. */
  change: Record<RangeId, number | null>;
};

export type RankedMuscle = { muscle: string; region: Region; score: number; rank: number };

export type MuscleRanking = {
  /** Highest score first. */
  strongest: RankedMuscle[];
  /** Lowest score first; never repeats a strongest muscle. */
  weakest: RankedMuscle[];
  /** Upper, lower, core, with empty regions left out; each highest score first. */
  groups: { region: Region; label: string; muscles: RankedMuscle[] }[];
};

/** One strength workout from any connected source, as the page lists it. */
export type StrengthWorkout = {
  /** The merged workout's id (workout-records.ts). */
  id: string;
  source: SourceId;
  sourceLabel: string;
  /** Its display name (displayName). */
  name: string;
  /** Server-local `YYYY-MM-DD` it started. */
  day: string;
  durationS: number | null;
  /** The muscles it worked, in MUSCLES order (see muscleSplit); empty when nothing says which. */
  muscles: MuscleId[];
};

export type StrengthPage = {
  /** The range choices, each with its server-local first day (null for all time). */
  ranges: { id: RangeId; label: string; since: string | null }[];
  /** Null when no connected source has a strength workout. */
  training: Record<RangeId, TrainingFigures> | null;
  /** The newest RECENT_WORKOUTS strength workouts, each session once, newest first; null when there are none. */
  workouts: StrengthWorkout[] | null;
  /** Null unless SCORE_SOURCE is connected and has a score. */
  scores: {
    /** Every day with a reading, oldest first. */
    history: ScorePoint[];
    /** One per series with any reading. */
    tiles: ScoreTile[];
    /** Null when the source has no muscle scores. */
    muscles: MuscleRanking | null;
  } | null;
};

type Reading = { day: string; value: number };

/**
 * A score's change over a range: the latest reading against a baseline, which is the last reading
 * on a day before `since`, else the first reading on or after it (for all time, `since` is null and
 * the baseline is the first reading), in whole percent or percentage points (changeBetween). Null
 * when the baseline is the latest reading itself. `readings` are oldest first.
 */
export function changeOver(
  readings: readonly Reading[],
  since: string | null,
  changeUnit: ChangeUnit = 'percent',
): number | null {
  const latest = readings.length - 1;
  if (latest < 0) return null;
  const before = since === null ? -1 : readings.findLastIndex((r) => r.day < since);
  const baseline = before >= 0 ? before : 0;
  if (baseline === latest) return null;
  return changeBetween(readings[latest]?.value ?? null, readings[baseline]?.value ?? null, changeUnit);
}

const sumOrNull = (vs: (number | null)[]): number | null => {
  const known = vs.filter((v): v is number => v !== null);
  return known.length ? known.reduce((a, b) => a + b, 0) : null;
};

/** The connected sources' counted strength workouts per range, from the common workout, set and movement records only. */
function training(
  db: Database,
  connected: readonly SourceId[],
  ranges: StrengthPage['ranges'],
): StrengthPage['training'] {
  if (connected.length === 0) return null;
  const counted = countedWorkouts(db, connected);
  const workouts = db
    .query<{ startedAt: string; durationS: number | null; volumeKg: number | null }, string[]>(
      `SELECT started_at AS startedAt, duration_s AS durationS, volume_kg AS volumeKg
       FROM ${counted.sql} w WHERE workout_type = 'strength'`,
    )
    .all(...counted.params)
    .map((w) => ({ ...w, day: localDate(new Date(w.startedAt)) }));
  if (workouts.length === 0) return null;
  // Every member record of each counted workout, so a session's sets count whichever member leads.
  const dayOf = new Map(
    db
      .query<{ startedAt: string; source: string; vendorId: string }, string[]>(
        `SELECT w.started_at AS startedAt, json_extract(m.value, '$.source') AS source,
           json_extract(m.value, '$.vendorId') AS vendorId
         FROM ${counted.sql} w, json_each(w.members) m WHERE w.workout_type = 'strength'`,
      )
      .all(...counted.params)
      .map((m) => [`${m.source}\u0000${m.vendorId}`, localDate(new Date(m.startedAt))]),
  );
  const inSources = `source IN (${connected.map(() => '?').join(', ')})`;
  // Only the sets of the counted workouts above (dayOf), so an unticked kind's sets drop out too.
  // Each workout's volume (each set's stored volume, as its source reports it) per movement, counted once, toward the movement's primary
  // (first listed) muscle group, so a breakdown by muscle group adds up to the sets' total.
  const movements = db
    .query<
      { source: string; vendorId: string; movementId: string; movement: string | null; muscleGroup: string | null; volumeKg: number },
      string[]
    >(
      `SELECT s.source, s.activity_id AS vendorId, s.movement_id AS movementId, m.name AS movement,
         json_extract(m.muscle_groups, '$[0]') AS muscleGroup, SUM(s.volume_kg) AS volumeKg
       FROM strength_sets s LEFT JOIN movements m ON m.source = s.source AND m.vendor_id = s.movement_id
       WHERE s.${inSources} AND s.volume_kg IS NOT NULL
       GROUP BY s.source, s.activity_id, s.movement_id`,
    )
    .all(...connected)
    .flatMap((m) => {
      const day = dayOf.get(`${m.source}\u0000${m.vendorId}`);
      return day === undefined ? [] : [{ ...m, day }];
    });

  const figures = (since: string | null): TrainingFigures => {
    const inRange = <T extends { day: string }>(rows: T[]) => (since === null ? rows : rows.filter((r) => r.day >= since));
    const ws = inRange(workouts);
    const ms = inRange(movements);
    let volumeBy: VolumeBreakdown | null = null;
    if (ms.length) {
      const by = ms.every((m) => m.muscleGroup !== null) ? 'muscle' : 'movement';
      const totals = new Map<string, number>();
      for (const m of ms) {
        const name = (by === 'muscle' ? m.muscleGroup : m.movement) ?? m.movementId;
        totals.set(name, (totals.get(name) ?? 0) + m.volumeKg);
      }
      const groups = [...totals].map(([name, volumeKg]) => ({ name, volumeKg }));
      groups.sort((a, b) => b.volumeKg - a.volumeKg || a.name.localeCompare(b.name));
      volumeBy = { by, groups };
    }
    return {
      sessions: ws.length,
      trainingS: sumOrNull(ws.map((w) => w.durationS)),
      volumeKg: sumOrNull(ws.map((w) => w.volumeKg)),
      volumeBy,
    };
  };
  return Object.fromEntries(ranges.map((r) => [r.id, figures(r.since)])) as Record<RangeId, TrainingFigures>;
}

/**
 * The connected sources' newest counted strength workouts, each session once, with the muscles
 * each worked by the one order muscleSplit keeps. A strength title with no clue names no muscles, so
 * its list is empty rather than every muscle.
 */
function recentWorkouts(db: Database, connected: readonly SourceId[]): StrengthWorkout[] | null {
  if (connected.length === 0) return null;
  const counted = countedWorkouts(db, connected);
  const rows = db
    .query<
      {
        id: string;
        source: SourceId;
        startedAt: string;
        durationS: number | null;
        kind: string;
        name: string | null;
        muscleShares: string | null;
      },
      (string | number)[]
    >(
      `SELECT id, source, started_at AS startedAt, duration_s AS durationS, kind, name, muscle_shares AS muscleShares
       FROM ${counted.sql} w WHERE workout_type = 'strength' ORDER BY started_at DESC LIMIT ?`,
    )
    .all(...counted.params, RECENT_WORKOUTS);
  const oldest = rows.at(-1);
  if (!oldest) return null;
  const owner = readSettings(db).muscleNames;
  const sets = recordedSets(db, counted, oldest.startedAt, owner);
  return rows.map((w) => {
    const split = muscleSplit({ ...w, muscleShares: parseShares(w.muscleShares, owner) }, sets.get(w.id) ?? []);
    const worked = !split || split.from === 'activity' ? null : split.from === 'recorded' ? split.sets : split.shares;
    return {
      id: w.id,
      source: w.source,
      sourceLabel: sourceLabel(w.source),
      name: displayName(w.name, w.kind),
      day: localDate(new Date(w.startedAt)),
      durationS: w.durationS,
      muscles: worked ? MUSCLES.map((m) => m.id).filter((m) => worked.has(m)) : [],
    };
  });
}

/** Every muscle ranked by score, highest first, ties by name; null when there are none. */
function muscleRanking(db: Database): MuscleRanking | null {
  const ranked = db
    .query<{ muscle: string; region: Region; score: number }, [string]>(
      'SELECT muscle, region, score FROM muscle_scores WHERE source = ? ORDER BY score DESC, muscle',
    )
    .all(SCORE_SOURCE)
    .map((m, i) => ({ ...m, rank: i + 1 }));
  if (ranked.length === 0) return null;
  const strongest = ranked.slice(0, RANKING_SIZE);
  const weakestCount = Math.min(RANKING_SIZE, ranked.length - strongest.length);
  return {
    strongest,
    weakest: ranked.slice(ranked.length - weakestCount).reverse(),
    groups: REGIONS.flatMap((r) => {
      if (r.id === 'overall') return [];
      const muscles = ranked.filter((m) => m.region === r.id);
      return muscles.length ? [{ region: r.id, label: r.label, muscles }] : [];
    }),
  };
}

/** The score history, tiles and muscle ranking; null unless SCORE_SOURCE is connected and has a score. */
function scores(db: Database, connected: readonly SourceId[], ranges: StrengthPage['ranges']): StrengthPage['scores'] {
  if (!connected.includes(SCORE_SOURCE)) return null;
  const history = db
    .query<ScorePoint, [string]>(
      `SELECT day, strength_score AS overall, strength_upper AS upper, strength_lower AS lower, strength_core AS core
       FROM daily_scores
       WHERE source = ? AND COALESCE(strength_score, strength_upper, strength_lower, strength_core) IS NOT NULL
       ORDER BY day`,
    )
    .all(SCORE_SOURCE);
  if (history.length === 0) return null;
  const tiles = REGIONS.flatMap((r): ScoreTile[] => {
    const readings = history.flatMap((p) => {
      const value = p[r.id];
      return value === null ? [] : [{ day: p.day, value }];
    });
    const latest = readings.at(-1);
    if (!latest) return [];
    const change = Object.fromEntries(ranges.map((g) => [g.id, changeOver(readings, g.since)])) as ScoreTile['change'];
    return [{ region: r.id, label: r.label, current: latest.value, change }];
  });
  return { history, tiles, muscles: muscleRanking(db) };
}

/**
 * The Strength page from stored data: every connected source's strength workouts and the newest of
 * them with their muscles, and with
 * SCORE_SOURCE connected its strength scores and muscle ranking. Every range's figures come at once.
 */
export function strengthPage(db: Database, connected: readonly SourceId[], now: Date): StrengthPage {
  const today = localDate(now);
  const ranges = RANGES.map((r) => ({ id: r.id, label: r.label, since: rangeSince(today, r) }));
  return {
    ranges,
    training: training(db, connected, ranges),
    workouts: recentWorkouts(db, connected),
    scores: scores(db, connected, ranges),
  };
}
