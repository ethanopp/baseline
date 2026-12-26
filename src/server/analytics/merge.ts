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

/** The resolved columns a member carries as its own figures: all but the heart-rate series, kept out to stay small. */
const FIGURES = ['avg_hr', 'max_hr', 'calories', 'duration_s', 'distance_m', 'output', 'effort', 'volume_kg'] as const;
export type FigureColumn = (typeof FIGURES)[number];

/** A source record that is part of a merged workout, with its own figures as that source stored them. */
export type Member = {
  source: SourceId;
  vendorId: string;
  imported: boolean;
  figures: Record<FigureColumn, number | null>;
};

/** `${source}:${vendorId}`: a record's identity, and a merged workout's id. The one place the key is formatted. */
export const recordKey = (source: string, vendorId: string) => `${source}:${vendorId}`;

/**
 * The person's own groupings, by `recordKey` to a group id. A record listed here is placed: it
 * forms exactly the group the person made with the records sharing its group id, whatever
 * detection or the ranks say. Written only by `placeWorkouts` in db.ts.
 */
export type Placements = ReadonlyMap<string, string>;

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

/**
 * Whether the person may merge two workouts by hand: two different workouts with no source in
 * common, so the result still holds at most one record per source. The one owner of that rule.
 */
export function canMergeByHand(a: MergedWorkout, b: MergedWorkout): boolean {
  return a.id !== b.id && !a.members.some((m) => b.members.some((n) => n.source === m.source));
}

const ms = (iso: string) => Date.parse(iso);
const sourceIndex = (s: string) => SOURCES.findIndex((x) => x.id === s);
const isImported = (r: MergeRecord) => r.imported === 1;
const byStart = (a: MergeRecord, b: MergeRecord) =>
  ms(a.started_at) - ms(b.started_at) || sourceIndex(a.source) - sourceIndex(b.source) || a.vendor_id.localeCompare(b.vendor_id);
const asMember = (r: MergeRecord): Member => ({
  source: r.source,
  vendorId: r.vendor_id,
  imported: isImported(r),
  figures: Object.fromEntries(FIGURES.map((c) => [c, typeof r[c] === 'number' ? r[c] : null])) as Member['figures'],
});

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
 * The connected sources' workout records as real-world workouts, oldest first. Nothing it decides
 * is stored: this runs on read, from the stored records, the person's manual choices and the
 * current ranks, so a ranking change or a manual choice reaches every merged workout at once.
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
 *
 * The person's manual merges and splits come in as `placements`. A placed record is grouped exactly
 * as stored, with the other present records of its group, and detection never moves it; records
 * nobody placed are merged by detection among themselves only, so one never joins a placed group.
 * Splitting a workout places each of its members alone, however many there are. Values and the
 * lead of a placed group are resolved by the ranks like any other.
 */
export function mergeWorkouts(
  records: readonly MergeRecord[],
  overrides: Overrides,
  placements: Placements = new Map(),
): MergedWorkout[] {
  const sorted = [...records].sort(byStart);
  const placed = new Map<string, MergeRecord[]>();
  const unplaced: MergeRecord[] = [];
  for (const r of sorted) {
    const group = placements.get(recordKey(r.source, r.vendor_id));
    if (group === undefined) unplaced.push(r);
    else placed.set(group, [...(placed.get(group) ?? []), r]);
  }

  const reach = MERGE_RULES.importedMatchS * 1000;
  const groups: MergeRecord[][] = [...placed.values()];
  // Workouts a later record can still join: one ending before its start, less the import
  // tolerance, can match nothing that starts later.
  let open: { members: MergeRecord[]; end: number }[] = [];
  for (const r of unplaced) {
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

  // Oldest first by each workout's first member, placed and detected alike.
  groups.sort((a, b) => byStart(a[0] as MergeRecord, b[0] as MergeRecord));
  return groups.map((members) => {
    const first = members[0] as MergeRecord;
    const lead = ranked(members, 'workoutName')[0] as MergeRecord;
    const out: Record<string, unknown> = {
      ...lead,
      id: recordKey(first.source, first.vendor_id),
      members: members.map(asMember),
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
