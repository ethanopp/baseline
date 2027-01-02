import type { Database } from 'bun:sqlite';
import { addDays, localDate } from '../db';
import { bodyRegion, movementRegion } from '../muscles';
import { readSettings } from '../settings';
import type { SourceId } from '../sources';
import { EFFORT_WINDOW_DAYS, type EffortTag, type EffortZone, effortTag, zoneOf } from './effort-zones';
import { movementInfo } from './movements';
import { tonalActivities } from './tonal-activities';

/** One movement's counted sets in the window, split by effort zone. */
export type MovementEffort = {
  id: string;
  name: string | null;
  /** Activities that gave this movement at least one counted set, so the counts match the bar. */
  sessions: number;
  /** Counted sets: easy + optimal + max. */
  sets: number;
  easy: number;
  optimal: number;
  max: number;
  /** From `effortTag`; the screen shows it as given. */
  tag: EffortTag;
};

export type EffortByMovement = {
  /** The first server-local day of the window. */
  since: string;
  movements: MovementEffort[];
};

/**
 * Each movement trained in the last `EFFORT_WINDOW_DAYS` days, today included, with its sets split
 * by Tonal's estimate of reps in reserve (zones from `effort-zones.ts`). A set counts when it has a
 * movement and an estimate and is not a warm-up. A movement with no counted set is not listed, and
 * with none at all (Tonal not connected, no sets in the window, no estimates) the answer is null, so
 * the section is absent. `region` (a `?region=` value, `bodyRegion`) keeps only the movements of that
 * region (`movementRegion`), so a region with none is null too. Decision: rows are ordered by most
 * counted sets, then name (else id), then id.
 */
export function effortByMovement(
  db: Database,
  connected: readonly SourceId[],
  now: Date,
  region: string | null = null,
): EffortByMovement | null {
  const since = addDays(localDate(now), -(EFFORT_WINDOW_DAYS - 1));
  const applied = bodyRegion(region);
  const owner = readSettings(db).muscleNames;
  const inRegion = (id: string) => applied === null || movementRegion(movementInfo(db, id).muscleGroups, owner) === applied;
  const byMovement = new Map<string, { sessions: Set<string>; zones: Record<EffortZone, number> }>();
  for (const a of tonalActivities(db, connected)) {
    if (localDate(new Date(a.start)) < since) continue;
    for (const s of a.sets) {
      if (s.movementId === null || s.repsInReserve === null || s.warmUp === true) continue;
      let m = byMovement.get(s.movementId);
      if (!m) {
        m = { sessions: new Set(), zones: { easy: 0, optimal: 0, max: 0 } };
        byMovement.set(s.movementId, m);
      }
      m.sessions.add(a.vendorId);
      m.zones[zoneOf(s.repsInReserve)]++;
    }
  }
  const shown = [...byMovement].filter(([id]) => inRegion(id));
  if (shown.length === 0) return null;
  const movements = shown.map(([id, { sessions, zones }]): MovementEffort => {
    const sets = zones.easy + zones.optimal + zones.max;
    return { id, name: movementInfo(db, id).name, sessions: sessions.size, sets, ...zones, tag: effortTag(zones.easy, zones.max, sets) };
  });
  movements.sort(
    (a, b) => b.sets - a.sets || (a.name ?? a.id).localeCompare(b.name ?? b.id) || a.id.localeCompare(b.id),
  );
  return { since, movements };
}
