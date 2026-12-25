import type { Database } from 'bun:sqlite';
import { addDays, localDate } from '../db';
import type { SourceId } from '../sources';

/** The Movements page's range choices (design.md's card ranges); `days` null is every workout. */
export const MOVEMENT_RANGES = [
  { id: '30d', label: '30 days', days: 30 },
  { id: '90d', label: '90 days', days: 90 },
  { id: '1y', label: '1 year', days: 365 },
  { id: 'all', label: 'All time', days: null },
] as const;
export type MovementRangeId = (typeof MOVEMENT_RANGES)[number]['id'];
export const DEFAULT_MOVEMENT_RANGE: MovementRangeId = '1y';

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
  range: MovementRangeId;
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

function infoOf(db: Database, id: string) {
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
    rows.push({ id, ...infoOf(db, id), basis, bestKg: best.valueKg, bestDay: best.day, lastDay: localDate(new Date(last)) });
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
  range: MovementRangeId,
): MovementProgress | null {
  if (!connected.includes('tonal')) return null;
  const sets = setsOf(db, id);
  const basis = basisOf(sets);
  const all = workoutValues(sets, basis);
  if (all.length === 0) return null;
  const days = MOVEMENT_RANGES.find((r) => r.id === range)?.days ?? null;
  const from = days === null ? null : addDays(localDate(now), -(days - 1));
  const points = from === null ? all : all.filter((p) => p.day >= from);
  const values = points.map((p) => p.valueKg);
  const first = points[0];
  const last = points.at(-1);
  return {
    id,
    name: infoOf(db, id).name,
    basis,
    range,
    points,
    sessions: points.length,
    lowKg: values.length ? Math.min(...values) : null,
    highKg: values.length ? Math.max(...values) : null,
    changeKg: first && last && points.length >= 2 ? last.valueKg - first.valueKg : null,
  };
}

export type MovementRangeQuery = { ok: true; range: MovementRangeId } | { ok: false; error: string };

/** The `range` query: one of MOVEMENT_RANGES' ids, DEFAULT_MOVEMENT_RANGE when absent. */
export function parseMovementRange(q?: string): MovementRangeQuery {
  if (!q) return { ok: true, range: DEFAULT_MOVEMENT_RANGE };
  const r = MOVEMENT_RANGES.find((x) => x.id === q);
  return r ? { ok: true, range: r.id } : { ok: false, error: `Unknown range: ${q}` };
}
