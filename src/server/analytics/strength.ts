import type { Database } from 'bun:sqlite';
import { localDate, type Region } from '../db';
import { MUSCLES, type MuscleNames, muscleOf, nameKey } from '../muscles';
import { readSettings } from '../settings';
import type { SourceId } from '../sources';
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

/** One range's strength workouts from every connected source's common records. */
export type TrainingFigures = {
  sessions: number;
  /** Null when no workout in the range reports a duration. */
  trainingS: number | null;
  /** Null when no workout in the range reports a volume. */
  volumeKg: number | null;
};

/** One muscle: its scores and its volume in the range. */
export type MuscleRow = {
  key: string;
  label: string;
  /** Highest first; empty when SCORE_SOURCE gave none. More than one only when several of its names mean this muscle. */
  scores: number[];
  /** Null when no volume in the range. */
  volumeKg: number | null;
};

/** One range's muscles, strongest first, and the volume that belongs to none of them. */
export type MuscleBreakdown = {
  /** Highest score first, then those with no score by volume, largest first; ties by label. */
  rows: MuscleRow[];
  /** Volume of the movements that name no muscle group, by movement, largest first. */
  noMuscle: { name: string; volumeKg: number }[];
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

export type StrengthPage = {
  /** The range choices, each with its server-local first day (null for all time). */
  ranges: { id: RangeId; label: string; since: string | null }[];
  /** Null when no connected source has a strength workout. */
  training: Record<RangeId, TrainingFigures> | null;
  /** Every range, with empty lists when there is nothing. */
  muscles: Record<RangeId, MuscleBreakdown>;
  /** Null unless SCORE_SOURCE is connected and has a score. */
  scores: {
    /** Every day with a reading, oldest first. */
    history: ScorePoint[];
    /** One per series with any reading. */
    tiles: ScoreTile[];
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

/** `build` for each range. */
const perRange = <T>(ranges: StrengthPage['ranges'], build: (since: string | null) => T) =>
  Object.fromEntries(ranges.map((r) => [r.id, build(r.since)])) as Record<RangeId, T>;

/** The rows on or after `since`; every row when it is null. */
const inRange = <T extends { day: string }>(rows: readonly T[], since: string | null) =>
  since === null ? rows : rows.filter((r) => r.day >= since);

/** The connected sources' counted strength workouts per range, from the common workout records only. */
function training(db: Database, connected: readonly SourceId[], ranges: StrengthPage['ranges']): StrengthPage['training'] {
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
  return perRange(ranges, (since) => {
    const ws = inRange(workouts, since);
    return {
      sessions: ws.length,
      trainingS: sumOrNull(ws.map((w) => w.durationS)),
      volumeKg: sumOrNull(ws.map((w) => w.volumeKg)),
    };
  });
}

type MovementVolume = { day: string; movement: string; muscleGroup: string | null; volumeKg: number };

/**
 * Each counted strength workout's volume per movement: the sum of its sets' stored volume, as its
 * source reports it. It belongs, once, to the movement's primary (first listed) muscle group.
 */
function movementVolumes(db: Database, connected: readonly SourceId[]): MovementVolume[] {
  if (connected.length === 0) return [];
  const counted = countedWorkouts(db, connected);
  // Every member record of each counted workout, so a session's sets count whichever member leads,
  // and an unticked kind's sets drop out.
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
  return db
    .query<{ source: string; vendorId: string } & Omit<MovementVolume, 'day'>, string[]>(
      `SELECT s.source, s.activity_id AS vendorId, COALESCE(m.name, s.movement_id) AS movement,
         json_extract(m.muscle_groups, '$[0]') AS muscleGroup, SUM(s.volume_kg) AS volumeKg
       FROM strength_sets s LEFT JOIN movements m ON m.source = s.source AND m.vendor_id = s.movement_id
       WHERE s.source IN (${connected.map(() => '?').join(', ')}) AND s.volume_kg IS NOT NULL
       GROUP BY s.source, s.activity_id, s.movement_id`,
    )
    .all(...connected)
    .flatMap((m) => {
      const day = dayOf.get(`${m.source}\u0000${m.vendorId}`);
      return day === undefined ? [] : [{ ...m, day }];
    });
}

const LABELS = new Map(MUSCLES.map((m) => [m.id, m.label]));

/**
 * The row a source's muscle name belongs to: the muscle it means (`muscleOf`, with the owner's
 * choices), else, for an unknown or ignored name, one under the source's own name, so no figure is
 * dropped. The two kinds of key never meet: an ignored `Chest` stays apart from the muscle Chest.
 */
function rowOf(name: string, owner: MuscleNames): { key: string; label: string } {
  const id = muscleOf(name, owner);
  return id ? { key: id, label: LABELS.get(id) ?? id } : { key: `name:${nameKey(name)}`, label: name };
}

/** Per range, one row per muscle with SCORE_SOURCE's scores (current, whatever the range) and the range's volume. */
function muscles(db: Database, connected: readonly SourceId[], ranges: StrengthPage['ranges']): StrengthPage['muscles'] {
  const owner = readSettings(db).muscleNames;
  const scored = connected.includes(SCORE_SOURCE)
    ? db
        .query<{ muscle: string; score: number }, [string]>(
          'SELECT muscle, score FROM muscle_scores WHERE source = ? ORDER BY score DESC, muscle',
        )
        .all(SCORE_SOURCE)
    : [];
  const volumes = movementVolumes(db, connected);
  return perRange(ranges, (since) => {
    const rows = new Map<string, MuscleRow>();
    const row = (name: string): MuscleRow => {
      const { key, label } = rowOf(name, owner);
      const r = rows.get(key) ?? { key, label, scores: [], volumeKg: null };
      rows.set(key, r);
      return r;
    };
    for (const s of scored) row(s.muscle).scores.push(s.score);
    const noMuscle = new Map<string, number>();
    for (const v of inRange(volumes, since)) {
      if (v.muscleGroup === null) {
        noMuscle.set(v.movement, (noMuscle.get(v.movement) ?? 0) + v.volumeKg);
      } else {
        const r = row(v.muscleGroup);
        r.volumeKg = (r.volumeKg ?? 0) + v.volumeKg;
      }
    }
    const score = (r: MuscleRow) => r.scores[0] ?? -1;
    const unscoredKg = (r: MuscleRow) => (r.scores.length > 0 ? 0 : (r.volumeKg ?? 0));
    return {
      rows: [...rows.values()].sort(
        (a, b) => score(b) - score(a) || unscoredKg(b) - unscoredKg(a) || a.label.localeCompare(b.label),
      ),
      noMuscle: [...noMuscle]
        .map(([name, volumeKg]) => ({ name, volumeKg }))
        .sort((a, b) => b.volumeKg - a.volumeKg || a.name.localeCompare(b.name)),
    };
  });
}

/** The score history and tiles; null unless SCORE_SOURCE is connected and has a score. */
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
    return [{ region: r.id, label: r.label, current: latest.value, change: perRange(ranges, (since) => changeOver(readings, since)) }];
  });
  return { history, tiles };
}

/**
 * The Strength page's scores, totals and muscles from stored data: every connected source's strength
 * workouts and their volume by muscle, and, with SCORE_SOURCE connected, its strength scores and each
 * muscle's. Every range's figures come at once. The page's movements are movements.ts'.
 */
export function strengthPage(db: Database, connected: readonly SourceId[], now: Date): StrengthPage {
  const today = localDate(now);
  const ranges = RANGES.map((r) => ({ id: r.id, label: r.label, since: rangeSince(today, r) }));
  return {
    ranges,
    training: training(db, connected, ranges),
    muscles: muscles(db, connected, ranges),
    scores: scores(db, connected, ranges),
  };
}
