import { nameKey } from '../muscles';
import { SOURCES, type SourceId } from '../sources';
import { type MeasureId, type Overrides, effectiveOrder, resolve } from './measures';
import { MERGE_RULES } from './merge-rules';

/**
 * One workout record as stored in `workout_summaries`, with `excluded` (1 when its kind is
 * unticked in Settings). Columns merging does not read pass through untouched.
 */
export type MergeRecord = {
  source: SourceId;
  vendor_id: string;
  started_at: string;
  ended_at: string;
  kind: string;
  workout_type: string;
  /** 1 when the source marks the record as an imported copy. */
  imported: number | null;
  excluded: number;
  [column: string]: unknown;
};

/** Each column a merged workout resolves from its members, by the ranking of the measure it belongs to. */
export const RESOLVED = {
  avg_hr: 'heartRate',
  max_hr: 'heartRate',
  hr_series: 'heartRate',
  calories: 'calories',
  duration_s: 'duration',
  distance_m: 'distance',
  output: 'output',
  effort: 'effort',
  volume_kg: 'volume',
} as const satisfies Record<string, MeasureId>;
type ResolvedColumn = keyof typeof RESOLVED;

/** A source record that is part of a merged workout. */
export type Member = { source: SourceId; vendorId: string };

/**
 * One real-world workout: its lead record's columns, each resolved column taken from the best-ranked
 * member that has a value, and `<column>_source` naming that member's source (null when none has one).
 */
export type MergedWorkout = MergeRecord & {
  /** `${source}:${vendorId}` of the member that started first; a ranking change never changes it. */
  id: string;
  members: Member[];
} & { [C in `${ResolvedColumn}_source`]: SourceId | null };

/** The columns a merged workout has beyond a stored record's and `excluded`. */
export const MERGED_COLUMNS = ['id', 'members', ...Object.keys(RESOLVED).map((c) => `${c}_source`)] as const;

const ms = (iso: string) => Date.parse(iso);
const sourceIndex = (s: string) => SOURCES.findIndex((x) => x.id === s);
const isImported = (r: MergeRecord) => r.imported === 1;

/** The same kind of activity: one workout type, and for an activity the table does not list, one name. */
const sameKind = (a: MergeRecord, b: MergeRecord) =>
  a.workout_type === b.workout_type && (a.workout_type !== 'other' || nameKey(a.kind) === nameKey(b.kind));

/**
 * Whether two records from different sources are one session: they overlap by at least
 * MERGE_RULES.minOverlapOfShorter of the shorter one and are the same kind of activity, or one is
 * an imported copy whose start and end each fall within MERGE_RULES.importedMatchS of the other's.
 */
export function sameSession(a: MergeRecord, b: MergeRecord): boolean {
  if (a.source === b.source) return false;
  const [aStart, aEnd, bStart, bEnd] = [ms(a.started_at), ms(a.ended_at), ms(b.started_at), ms(b.ended_at)];
  const tolerance = MERGE_RULES.importedMatchS * 1000;
  if ((isImported(a) || isImported(b)) && Math.abs(aStart - bStart) <= tolerance && Math.abs(aEnd - bEnd) <= tolerance) {
    return true;
  }
  const overlap = Math.min(aEnd, bEnd) - Math.max(aStart, bStart);
  const shorter = Math.min(aEnd - aStart, bEnd - bStart);
  return overlap > 0 && overlap >= MERGE_RULES.minOverlapOfShorter * shorter && sameKind(a, b);
}

/**
 * The connected sources' workout records as real-world workouts, oldest first. Nothing is stored:
 * this runs on read, from the stored records and the current ranks, so a ranking change reaches
 * every merged workout at once.
 *
 * Records are taken oldest first (then SOURCES order, then vendor id). Each joins the earliest
 * workout that has no record from its source yet and holds a record it is one session with
 * (`sameSession`); otherwise it starts a workout of its own. So a workout holds at most one record
 * per source, and a record joins only through a record it matches itself.
 *
 * Per measure, members rank by the measure's order (`effectiveOrder`: the person's override, then
 * the shipped default), except that an imported copy always ranks below every original. The lead,
 * whose identity (source, times, kind, name, muscles, excluded) the workout takes, is the best by
 * the Workout name measure, its own row in Measure sources: with shipped defaults Tonal, then
 * Peloton's own recordings, then Oura and the rest, then imported copies, whatever the figures'
 * ranks. A workout of one record is that record as it is.
 */
export function mergeWorkouts(records: readonly MergeRecord[], overrides: Overrides): MergedWorkout[] {
  const sorted = [...records].sort(
    (a, b) =>
      ms(a.started_at) - ms(b.started_at) ||
      sourceIndex(a.source) - sourceIndex(b.source) ||
      a.vendor_id.localeCompare(b.vendor_id),
  );
  const reach = MERGE_RULES.importedMatchS * 1000;
  const groups: MergeRecord[][] = [];
  // Workouts a later record can still join: one ending before its start, less the import
  // tolerance, can match nothing that starts later.
  let open: { members: MergeRecord[]; end: number }[] = [];
  for (const r of sorted) {
    open = open.filter((g) => g.end >= ms(r.started_at) - reach);
    const joined = open.find((g) => g.members.every((m) => m.source !== r.source) && g.members.some((m) => sameSession(m, r)));
    if (joined) {
      joined.members.push(r);
      joined.end = Math.max(joined.end, ms(r.ended_at));
    } else {
      const group = { members: [r], end: ms(r.ended_at) };
      open.push(group);
      groups.push(group.members);
    }
  }

  const orders = new Map<MeasureId, SourceId[]>();
  const orderOf = (m: MeasureId) => orders.get(m) ?? orders.set(m, effectiveOrder(m, overrides)).get(m) ?? [];
  const ranked = (members: readonly MergeRecord[], measure: MeasureId) => {
    const order = orderOf(measure);
    return [...members].sort(
      (a, b) => Number(isImported(a)) - Number(isImported(b)) || order.indexOf(a.source) - order.indexOf(b.source),
    );
  };

  return groups.map((members) => {
    const first = members[0] as MergeRecord;
    const lead = ranked(members, 'workoutName')[0] as MergeRecord;
    const out: Record<string, unknown> = {
      ...lead,
      id: `${first.source}:${first.vendor_id}`,
      members: members.map((m) => ({ source: m.source, vendorId: m.vendor_id })),
    };
    for (const [column, measure] of Object.entries(RESOLVED)) {
      const won = resolve(
        ranked(members, measure).map((m) => m.source),
        Object.fromEntries(members.map((m) => [m.source, m[column]])),
      );
      out[column] = won?.value ?? null;
      out[`${column}_source`] = won?.source ?? null;
    }
    return out as MergedWorkout;
  });
}
