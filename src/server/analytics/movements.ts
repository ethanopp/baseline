import type { Database } from 'bun:sqlite';
import { localDate } from '../db';
import { bodyRegion, movementRegion } from '../muscles';
import { readSettings } from '../settings';
import type { SourceId } from '../sources';
import { changeOver, changeReadings, type ScoreChange } from './overview';
import { cardRanges, perRange, type RangeId, rangeSince } from './ranges';

/** What a movement's value is: Tonal's own estimated one-rep max, else the heaviest weight lifted. */
export type ValueBasis = 'tonal-1rm' | 'heaviest';

/** One row of the movement list. Weights are kg; the screen converts them. */
export type MovementRow = {
  id: string;
  /** Null when Tonal gave no movement record for it. */
  name: string | null;
  muscleGroups: string[];
  equipment: string | null;
  basis: ValueBasis;
  /** Its value in its latest workout that has one: the highest estimate, or the heaviest set. */
  currentKg: number;
  /** `currentKg`'s change over each range, as a score's (`changeOver`). */
  change: Record<RangeId, ScoreChange>;
  /** The server-local day it was last trained. */
  lastDay: string;
};

/** A movement's value in one workout. */
export type MovementPoint = { day: string; startedAt: string; valueKg: number };

/** A movement's progression over a range: its value per workout, oldest first, and the summary. */
export type MovementProgress = {
  id: string;
  name: string | null;
  basis: ValueBasis;
  range: RangeId;
  points: MovementPoint[];
  sessions: number;
  lowKg: number | null;
  highKg: number | null;
  /**
   * The latest value minus the baseline the list row's change is measured from (`changeReadings`):
   * the last workout before the range, else the first in it. Null when there is nothing to compare.
   */
  changeKg: number | null;
  /**
   * The list row's change for this range (`MovementRow.change[range].change`): a whole percent from
   * `changeOver` over the same readings. Null when there is nothing to compare, or the baseline is 0.
   */
  changePct: number | null;
};

type SetRow = {
  movementId: string;
  activityId: string;
  startedAt: string;
  weightKg: number | null;
  oneRepMaxKg: number | null;
};
type InfoRow = { name: string | null; muscleGroups: string | null; equipment: string | null };

/** Every stored Tonal set, oldest first, optionally of one movement. */
function setsOf(db: Database, id?: string): SetRow[] {
  return db
    .query<SetRow, string[]>(
      `SELECT movement_id AS movementId, activity_id AS activityId, started_at AS startedAt,
         weight_kg AS weightKg, one_rep_max_kg AS oneRepMaxKg
       FROM strength_sets WHERE source = 'tonal'${id === undefined ? '' : ' AND movement_id = ?'}
       ORDER BY started_at, activity_id, position`,
    )
    .all(...(id === undefined ? [] : [id]));
}

/** A Tonal movement's name, muscle groups and equipment; null and [] when Tonal gave no movement record. */
export function movementInfo(db: Database, id: string) {
  const r = db
    .query<InfoRow, [string]>(
      `SELECT name, muscle_groups AS muscleGroups, equipment FROM movements WHERE source = 'tonal' AND vendor_id = ?`,
    )
    .get(id);
  return {
    name: r?.name ?? null,
    muscleGroups: r?.muscleGroups ? (JSON.parse(r.muscleGroups) as string[]) : [],
    equipment: r?.equipment ?? null,
  };
}

/** Decided over every stored set of the movement, so the label never changes with the range. */
function basisOf(sets: readonly SetRow[]): ValueBasis {
  return sets.some((s) => s.oneRepMaxKg !== null) ? 'tonal-1rm' : 'heaviest';
}

/** The movement's value in each workout, oldest first; a workout with no value for the basis is left out. */
function workoutValues(sets: readonly SetRow[], basis: ValueBasis): MovementPoint[] {
  const field = basis === 'tonal-1rm' ? 'oneRepMaxKg' : 'weightKg';
  const byWorkout = new Map<string, MovementPoint>();
  for (const s of sets) {
    const v = s[field];
    if (v === null) continue;
    const p = byWorkout.get(s.activityId);
    if (!p) byWorkout.set(s.activityId, { day: localDate(new Date(s.startedAt)), startedAt: s.startedAt, valueKg: v });
    else if (v > p.valueKg) p.valueKg = v;
  }
  // Sets come oldest first, so the map is in workout order.
  return [...byWorkout.values()];
}

/** A movement's workout values as the readings its change is measured over. */
const readingsOf = (points: readonly MovementPoint[]) => points.map((p) => ({ day: p.day, value: p.valueKg }));

const groupBy = (sets: readonly SetRow[]) => {
  const m = new Map<string, SetRow[]>();
  for (const s of sets) {
    const list = m.get(s.movementId);
    if (list) list.push(s);
    else m.set(s.movementId, [s]);
  }
  return m;
};

/**
 * Every movement Tonal has sets for, most recently trained first, with its current value and that
 * value's change over each range ending `now`. A movement with neither a one-rep max nor a weight is
 * left out. `region` (a `?region=` value, `bodyRegion`) keeps only the movements of that region
 * (`movementRegion`: its first listed muscle's).
 */
export function movementList(db: Database, connected: readonly SourceId[], now: Date, region: string | null = null): MovementRow[] {
  if (!connected.includes('tonal')) return [];
  const ranges = cardRanges(localDate(now));
  const applied = bodyRegion(region);
  const owner = readSettings(db).muscleNames;
  const rows: MovementRow[] = [];
  for (const [id, sets] of groupBy(setsOf(db))) {
    const info = movementInfo(db, id);
    if (applied !== null && movementRegion(info.muscleGroups, owner) !== applied) continue;
    const basis = basisOf(sets);
    const points = workoutValues(sets, basis);
    const current = points.at(-1);
    if (!current) continue;
    const readings = readingsOf(points);
    const last = sets.at(-1)?.startedAt ?? current.startedAt;
    rows.push({
      id,
      ...info,
      basis,
      currentKg: current.valueKg,
      change: perRange(ranges, ({ since }) => changeOver(readings, since)),
      lastDay: localDate(new Date(last)),
    });
  }
  return rows.sort(
    (a, b) =>
      b.lastDay.localeCompare(a.lastDay) || (a.name ?? a.id).localeCompare(b.name ?? b.id) || a.id.localeCompare(b.id),
  );
}

/** One movement's value per workout over a range ending today; null when it has no valued sets. */
export function movementProgress(
  db: Database,
  connected: readonly SourceId[],
  id: string,
  now: Date,
  range: RangeId,
): MovementProgress | null {
  if (!connected.includes('tonal')) return null;
  const sets = setsOf(db, id);
  const basis = basisOf(sets);
  const all = workoutValues(sets, basis);
  if (all.length === 0) return null;
  const from = rangeSince(localDate(now), range);
  const points = from === null ? all : all.filter((p) => p.day >= from);
  const values = points.map((p) => p.valueKg);
  const readings = readingsOf(all);
  const { latest, baseline } = changeReadings(readings, from);
  return {
    id,
    name: movementInfo(db, id).name,
    basis,
    range,
    points,
    sessions: points.length,
    lowKg: values.length ? Math.min(...values) : null,
    highKg: values.length ? Math.max(...values) : null,
    changeKg: latest && baseline && latest !== baseline ? latest.value - baseline.value : null,
    changePct: changeOver(readings, from).change,
  };
}
