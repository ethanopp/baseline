import type { Database } from 'bun:sqlite';
import { localDate } from '../db';
import type { SourceId } from '../sources';
import { RANGES, type RangeId, rangeSince } from './ranges';

/** The movement chart's range when none is asked for; the choices are RANGES (ranges.ts). */
export const DEFAULT_MOVEMENT_RANGE: RangeId = '1y';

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
  bestKg: number;
  /** The server-local day `bestKg` was first reached. */
  bestDay: string;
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
  /** Last value minus first; null with fewer than two workouts. */
  changeKg: number | null;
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
 * Every movement Tonal has sets for, most recently trained first, with its best value and the
 * day it was first reached. A movement with neither a one-rep max nor a weight is left out.
 */
export function movementList(db: Database, connected: readonly SourceId[]): MovementRow[] {
  if (!connected.includes('tonal')) return [];
  const rows: MovementRow[] = [];
  for (const [id, sets] of groupBy(setsOf(db))) {
    const basis = basisOf(sets);
    const points = workoutValues(sets, basis);
    // Oldest first and only a strictly higher value replaces it, so a tie keeps the earliest day.
    const best = points.reduce<MovementPoint | null>((b, p) => (b === null || p.valueKg > b.valueKg ? p : b), null);
    if (!best) continue;
    const last = sets.at(-1)?.startedAt ?? best.startedAt;
    rows.push({ id, ...movementInfo(db, id), basis, bestKg: best.valueKg, bestDay: best.day, lastDay: localDate(new Date(last)) });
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
  const r = RANGES.find((x) => x.id === range);
  const from = r ? rangeSince(localDate(now), r) : null;
  const points = from === null ? all : all.filter((p) => p.day >= from);
  const values = points.map((p) => p.valueKg);
  const first = points[0];
  const last = points.at(-1);
  return {
    id,
    name: movementInfo(db, id).name,
    basis,
    range,
    points,
    sessions: points.length,
    lowKg: values.length ? Math.min(...values) : null,
    highKg: values.length ? Math.max(...values) : null,
    changeKg: first && last && points.length >= 2 ? last.valueKg - first.valueKg : null,
  };
}

export type MovementRangeQuery = { ok: true; range: RangeId } | { ok: false; error: string };

/** The `range` query: one of RANGES' ids, DEFAULT_MOVEMENT_RANGE when absent. */
export function parseMovementRange(q?: string): MovementRangeQuery {
  if (!q) return { ok: true, range: DEFAULT_MOVEMENT_RANGE };
  const r = RANGES.find((x) => x.id === q);
  return r ? { ok: true, range: r.id } : { ok: false, error: `Unknown range: ${q}` };
}
