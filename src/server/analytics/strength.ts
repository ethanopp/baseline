import type { Database } from 'bun:sqlite';
import { localDate, type Region } from '../db';
import { MUSCLES, type MuscleNames, muscleOf, nameKey } from '../muscles';
import { readSettings } from '../settings';
import type { SourceId } from '../sources';
import { type ChangeUnit, changeBetween } from './overview';
import { recordKey } from './merge';
import { estimatedShares, parseShares } from './muscles';
import { type CardRange, cardRanges, previousSince, type RangeId } from './ranges';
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

/** One muscle's training time and volume in a range (see `credits` for what each counts). */
export type MuscleRow = {
  key: string;
  label: string;
  timeS: number;
  /** Whole percent of every muscle's time in the range added up; null when none has any. */
  timePct: number | null;
  /** Null when no volume in the range. */
  volumeKg: number | null;
  /** The volume in the period of the same length just before; null when it had none, and for all time. */
  previousVolumeKg: number | null;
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
  ranges: CardRange[];
  /** Null when no connected source has a strength workout. */
  training: Record<RangeId, TrainingFigures> | null;
  /** Every range, most time first, then by volume, then by label; empty when there is no strength workout at all. */
  muscles: Record<RangeId, MuscleRow[]>;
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
const perRange = <T>(ranges: StrengthPage['ranges'], build: (range: CardRange) => T) =>
  Object.fromEntries(ranges.map((r) => [r.id, build(r)])) as Record<RangeId, T>;

/** The rows on or after `since`; every row when it is null. */
const inRange = <T extends { day: string }>(rows: readonly T[], since: string | null) =>
  since === null ? rows : rows.filter((r) => r.day >= since);

type StrengthWorkout = {
  day: string;
  durationS: number | null;
  volumeKg: number | null;
  kind: string;
  name: string | null;
  /** As stored: the source's own names and weights. */
  muscleShares: string | null;
  /** The record of each source that recorded this session. */
  members: { source: string; vendorId: string }[];
};

/** The connected sources' counted strength workouts, from the common workout records only: what the whole page counts. */
function strengthWorkouts(db: Database, connected: readonly SourceId[]): StrengthWorkout[] {
  if (connected.length === 0) return [];
  const counted = countedWorkouts(db, connected);
  return db
    .query<Omit<StrengthWorkout, 'day' | 'members'> & { startedAt: string; members: string }, string[]>(
      `SELECT started_at AS startedAt, duration_s AS durationS, volume_kg AS volumeKg, kind, name,
         muscle_shares AS muscleShares, members
       FROM ${counted.sql} w WHERE workout_type = 'strength'`,
    )
    .all(...counted.params)
    .map(({ startedAt, members, ...w }) => ({
      ...w,
      day: localDate(new Date(startedAt)),
      members: JSON.parse(members) as StrengthWorkout['members'],
    }));
}

function training(workouts: readonly StrengthWorkout[], ranges: StrengthPage['ranges']): StrengthPage['training'] {
  if (workouts.length === 0) return null;
  return perRange(ranges, ({ since }) => {
    const ws = inRange(workouts, since);
    return {
      sessions: ws.length,
      trainingS: sumOrNull(ws.map((w) => w.durationS)),
      volumeKg: sumOrNull(ws.map((w) => w.volumeKg)),
    };
  });
}

/** One workout's sets of one movement, added up: each figure as its source reports it, null when no set has it. */
type MovementTotals = { muscleGroups: string[]; timeS: number | null; volumeKg: number | null };

/** Every workout record's movements, by `recordKey`; a record with no sets has no entry. */
function movementTotals(db: Database, connected: readonly SourceId[]): Map<string, MovementTotals[]> {
  const byRecord = new Map<string, MovementTotals[]>();
  for (const { source, vendorId, muscleGroups, ...totals } of db
    .query<{ source: string; vendorId: string; muscleGroups: string | null; timeS: number | null; volumeKg: number | null }, string[]>(
      `SELECT s.source, s.activity_id AS vendorId, m.muscle_groups AS muscleGroups,
         SUM(s.duration_s) AS timeS, SUM(s.volume_kg) AS volumeKg
       FROM strength_sets s LEFT JOIN movements m ON m.source = s.source AND m.vendor_id = s.movement_id
       WHERE s.source IN (${connected.map(() => '?').join(', ')})
       GROUP BY s.source, s.activity_id, s.movement_id`,
    )
    .all(...connected)) {
    const list = byRecord.get(recordKey(source, vendorId)) ?? [];
    list.push({ ...totals, muscleGroups: muscleGroups === null ? [] : (JSON.parse(muscleGroups) as string[]) });
    byRecord.set(recordKey(source, vendorId), list);
  }
  return byRecord;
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

/** What a set gives each muscle its movement lists after the first, which gets the whole set: the owner's rule for this card. */
const OTHER_MUSCLE_CREDIT = 0.5;

/** The rows a movement's muscle names credit, each once, and how much of the movement's time and volume each gets. */
function creditedRows(names: readonly string[], owner: MuscleNames): { key: string; label: string; weight: number }[] {
  const rows = new Map(names.map((name) => rowOf(name, owner)).map((r) => [r.key, r]));
  return [...rows.values()].map((r, i) => ({ ...r, weight: i === 0 ? 1 : OTHER_MUSCLE_CREDIT }));
}

/** Time and volume one workout gave one muscle. */
type Credit = { day: string; key: string; label: string; timeS: number; volumeKg: number | null };

/**
 * What each workout gave each muscle. A workout with recorded sets, whichever of its members has
 * them, gives its sets' own time and volume (`creditedRows`); any other gives its whole duration,
 * spread by the muscle map's `estimatedShares`, and no volume.
 */
function credits(db: Database, connected: readonly SourceId[], workouts: readonly StrengthWorkout[]): Credit[] {
  const owner = readSettings(db).muscleNames;
  const recorded = movementTotals(db, connected);
  return workouts.flatMap((w): Credit[] => {
    const { day } = w;
    const movements = w.members.flatMap((m) => recorded.get(recordKey(m.source, m.vendorId)) ?? []);
    if (movements.length > 0) {
      return movements.flatMap((m) =>
        creditedRows(m.muscleGroups, owner).map(({ key, label, weight }) => ({
          day,
          key,
          label,
          timeS: (m.timeS ?? 0) * weight,
          volumeKg: m.volumeKg === null ? null : m.volumeKg * weight,
        })),
      );
    }
    const estimate = estimatedShares({ ...w, muscleShares: parseShares(w.muscleShares, owner) });
    return [...(estimate?.shares ?? [])].map(([id, share]) => ({
      day,
      key: id,
      label: LABELS.get(id) ?? id,
      timeS: (w.durationS ?? 0) * share,
      volumeKg: null,
    }));
  });
}

/** Per range, a row for each of the twelve muscles, trained or not, and for each other name with a figure. */
function muscles(
  db: Database,
  connected: readonly SourceId[],
  workouts: readonly StrengthWorkout[],
  ranges: StrengthPage['ranges'],
  today: string,
): StrengthPage['muscles'] {
  if (workouts.length === 0) return perRange(ranges, () => []);
  const all = credits(db, connected, workouts).filter((c) => c.timeS > 0 || c.volumeKg !== null);
  return perRange(ranges, ({ id, since }) => {
    const rows = new Map<string, MuscleRow>();
    const row = ({ key, label }: { key: string; label: string }): MuscleRow => {
      const r = rows.get(key) ?? { key, label, timeS: 0, timePct: null, volumeKg: null, previousVolumeKg: null };
      rows.set(key, r);
      return r;
    };
    for (const m of MUSCLES) row({ key: m.id, label: m.label });
    for (const c of inRange(all, since)) {
      const r = row(c);
      r.timeS += c.timeS;
      r.volumeKg = sumOrNull([r.volumeKg, c.volumeKg]);
    }
    const before = previousSince(today, id);
    if (since !== null && before !== null) {
      for (const c of all) {
        if (c.volumeKg === null || c.day < before || c.day >= since) continue;
        const r = row(c);
        r.previousVolumeKg = (r.previousVolumeKg ?? 0) + c.volumeKg;
      }
    }
    const totalS = [...rows.values()].reduce((sum, r) => sum + r.timeS, 0);
    return [...rows.values()]
      .map((r) => ({ ...r, timePct: totalS > 0 ? Math.round((r.timeS / totalS) * 100) : null }))
      .sort((a, b) => b.timeS - a.timeS || (b.volumeKg ?? 0) - (a.volumeKg ?? 0) || a.label.localeCompare(b.label));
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
    return [{ region: r.id, label: r.label, current: latest.value, change: perRange(ranges, ({ since }) => changeOver(readings, since)) }];
  });
  return { history, tiles };
}

/**
 * The Strength page's scores, totals and muscles from stored data: every connected source's strength
 * workouts, with the time and volume each muscle got, and, with SCORE_SOURCE connected, its strength
 * scores. Every range's figures come at once. The page's movements are movements.ts'.
 */
export function strengthPage(db: Database, connected: readonly SourceId[], now: Date): StrengthPage {
  const today = localDate(now);
  const ranges = cardRanges(today);
  const workouts = strengthWorkouts(db, connected);
  return {
    ranges,
    training: training(workouts, ranges),
    muscles: muscles(db, connected, workouts, ranges, today),
    scores: scores(db, connected, ranges),
  };
}
