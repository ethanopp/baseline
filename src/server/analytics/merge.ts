import { nameKey } from '../muscles';
import { SOURCES, type SourceId } from '../sources';
import { type MeasureId, type Overrides, effectiveOrder, resolve } from './measures';
import { coverage } from './hr-samples';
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
  /** The length of the class the record was taken from, in seconds, where the source records one. */
  planned_s: number | null;
  excluded: number;
  [column: string]: unknown;
};

/**
 * Each column a merged workout resolves from its members, by the ranking of the measure it belongs
 * to. hr_series is the exception: it comes from the member whose samples cover most of the workout
 * (`fullestSeries`), an imported copy included; an original wins a tie, and the heart rate ranking
 * breaks the rest (PRD "Fixes from the owner's check").
 */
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
export type ResolvedColumn = keyof typeof RESOLVED;

/** The resolved columns a member carries as its own figures: all but the heart-rate series, kept out to stay small. */
const FIGURES = ['avg_hr', 'max_hr', 'calories', 'duration_s', 'distance_m', 'output', 'effort', 'volume_kg'] as const;
export type FigureColumn = (typeof FIGURES)[number];

/**
 * Columns where a source's 0 means it did not measure it (Peloton sends 0 for what a class does not
 * measure; a heart rate of 0 is no reading). Output, calories, effort, duration and volume keep a real 0.
 */
export const ZERO_MEANS_ABSENT = ['avg_hr', 'max_hr', 'distance_m'] as const satisfies readonly FigureColumn[];

/** The record with each ZERO_MEANS_ABSENT column of 0 read as null; a copy, never the stored row changed. */
function measured(r: MergeRecord): MergeRecord {
  if (!ZERO_MEANS_ABSENT.some((c) => r[c] === 0)) return r;
  const out: MergeRecord = { ...r };
  for (const c of ZERO_MEANS_ABSENT) if (out[c] === 0) out[c] = null;
  return out;
}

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
 * Its `intensity` is the lead's, else that of the next member by the Workout name rank that has one.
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

/** How long a record ran, in seconds: its start to its end, whatever length was planned. */
const ranS = (r: MergeRecord) => (ms(r.ended_at) - ms(r.started_at)) / 1000;

/** The columns a fold keeps from its kept record even when null: the record's identity. */
const IDENTITY = new Set(['source', 'vendor_id', 'imported', 'excluded']);

/** How many of the figures and the name a record has. */
const fullness = (r: MergeRecord) => [...Object.keys(RESOLVED), 'name'].filter((c) => r[c] !== null && r[c] !== undefined).length;

/** Two records of one source whose starts and ends are each within MERGE_RULES.sameSourceMatchS. */
function sameSourceMatch(a: MergeRecord, b: MergeRecord): boolean {
  const tolerance = MERGE_RULES.sameSourceMatchS * 1000;
  return (
    a.source === b.source &&
    Math.abs(ms(a.started_at) - ms(b.started_at)) <= tolerance &&
    Math.abs(ms(a.ended_at) - ms(b.ended_at)) <= tolerance
  );
}

/** How far two records overlap, in ms, when it is at least MERGE_RULES.minOverlapOfShorter of the shorter; else 0. */
function halfOverlap(a: MergeRecord, b: MergeRecord): number {
  const overlap = Math.min(ms(a.ended_at), ms(b.ended_at)) - Math.max(ms(a.started_at), ms(b.started_at));
  const shorter = Math.min(ranS(a), ranS(b)) * 1000;
  return overlap > 0 && overlap >= MERGE_RULES.minOverlapOfShorter * shorter ? overlap : 0;
}

/**
 * The records that are real sessions, each once: the first step of `mergeWorkouts`, applied to
 * every record, placed or not, in this order (thresholds in MERGE_RULES):
 *
 * 1. A record that ran (start to end) less than `minLengthS` is ignored; 0 turns this off.
 * 2. A class record that ran less than `restartUnderShare` of its planned length (`planned_s`) is
 *    ignored when the same source started a class of the same name (`nameKey`) at or after its
 *    start and within `restartWithinS` of its end. A record with no planned length never is.
 * 3. Records of one source that are copies of one session are folded into one, oldest first: their
 *    starts and ends each within `sameSourceMatchS`; and an imported copy that matched no original
 *    so joins the one original of its source it overlaps most, by at least `minOverlapOfShorter`
 *    of the shorter. The kept record is an original over an imported copy,
 *    then the one with more figures, then the longer, then the earlier; each column it lacks is
 *    filled from the others. It keeps its own placement, or takes a folded copy's when it has none.
 *
 * Nothing is stored: this runs on every read, and every stored record stays as received.
 */
export function sessionRecords(
  records: readonly MergeRecord[],
  minLengthS: number,
  placements: Placements,
): { records: MergeRecord[]; placements: Placements } {
  const long = [...records].sort(byStart).filter((r) => !(minLengthS > 0 && ranS(r) < minLengthS));
  const restarted = (a: MergeRecord) =>
    a.planned_s !== null &&
    a.planned_s > 0 &&
    ranS(a) < MERGE_RULES.restartUnderShare * a.planned_s &&
    long.some(
      (b) =>
        b !== a &&
        b.source === a.source &&
        typeof a.name === 'string' &&
        typeof b.name === 'string' &&
        nameKey(a.name) === nameKey(b.name) &&
        ms(b.started_at) >= ms(a.started_at) &&
        ms(b.started_at) - ms(a.ended_at) <= MERGE_RULES.restartWithinS * 1000,
    );
  const sessions = long.filter((r) => !restarted(r));

  const matched: MergeRecord[][] = [];
  for (const r of sessions) {
    const group = matched.find((g) => g.some((c) => sameSourceMatch(c, r)));
    if (group) group.push(r);
    else matched.push([r]);
  }
  // A copy made only of imports that matched no original joins the one original of its source it
  // overlaps most, so one long import never folds two classes together.
  const originals = matched.filter((g) => !g.every(isImported));
  const copies = matched.filter((g) => {
    if (!g.every(isImported)) return true;
    const reach = (h: MergeRecord[]) => Math.max(...g.flatMap((c) => h.map((d) => (c.source === d.source ? halfOverlap(c, d) : 0))));
    const best = originals.reduce<MergeRecord[] | null>((top, h) => (reach(h) > (top ? reach(top) : 0) ? h : top), null);
    best?.push(...g);
    return best === null;
  });
  const placed = new Map(placements);
  const folded = copies.map((group) => {
    const [kept, ...others] = [...group].sort(
      (a, b) => Number(isImported(a)) - Number(isImported(b)) || fullness(b) - fullness(a) || ranS(b) - ranS(a) || byStart(a, b),
    ) as [MergeRecord, ...MergeRecord[]];
    if (others.length === 0) return kept;
    const fold: MergeRecord = { ...kept };
    for (const other of others) {
      for (const [column, value] of Object.entries(other)) {
        if (!IDENTITY.has(column) && (fold[column] === null || fold[column] === undefined)) fold[column] = value;
      }
    }
    const key = recordKey(kept.source, kept.vendor_id);
    const carried = others.map((o) => placements.get(recordKey(o.source, o.vendor_id))).find((g) => g !== undefined);
    if (!placed.has(key) && carried !== undefined) placed.set(key, carried);
    return fold;
  });
  return { records: folded, placements: placed };
}

/** The same kind of activity: one workout type, and for an activity the table does not list, one name. */
const sameKind = (a: MergeRecord, b: MergeRecord) =>
  a.workout_type === b.workout_type && (a.workout_type !== 'other' || nameKey(a.kind) === nameKey(b.kind));

/**
 * Whether two records from different sources are one session: they overlap by at least
 * MERGE_RULES.minOverlapOfShorter of the shorter one and are the same kind of activity, or one is
 * an imported copy whose start and end each fall within MERGE_RULES.importedMatchS of the other's.
 * Two records of one source are never two members of one workout: copies of one session are
 * already folded into one record by `sessionRecords`.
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
 * Two coverage shares count as equal within this, so float rounding in summing sample gaps never
 * decides between two series that cover the same time. One second of a day is about 1.2e-5.
 */
const SHARE_TIE = 1e-9;

/**
 * Of `ranked` (members in heart rate order, originals first), the one whose heart-rate samples
 * cover the largest share of a `durationS`-long workout (`coverage`), imported copies included; on
 * equal shares an original, then the order (the sort is stable). Null when fewer than two have
 * samples, so the ranked choice stands. Only then are the series parsed: this runs over all
 * history on every read.
 */
function fullestSeries(ranked: readonly MergeRecord[], durationS: number | null): MergeRecord | null {
  const withSeries = ranked.filter((m) => typeof m.hr_series === 'string');
  if (withSeries.length < 2) return null;
  const covered = withSeries
    .map((m) => ({ m, share: coverage(JSON.parse(m.hr_series as string) as [number, number][], durationS ?? ranS(m)) }))
    .filter((c) => c.share > 0);
  covered.sort(
    (a, b) =>
      (Math.abs(b.share - a.share) > SHARE_TIE ? b.share - a.share : 0) ||
      Number(isImported(a.m)) - Number(isImported(b.m)),
  );
  return covered[0]?.m ?? null;
}

/**
 * The connected sources' workout records as real-world workouts, oldest first. Nothing it decides
 * is stored: this runs on read, from the stored records, the person's manual choices, the current
 * ranks and the minimum workout length, so a ranking change, a manual choice or a new minimum
 * reaches every merged workout at once.
 *
 * A record's 0 in a ZERO_MEANS_ABSENT column (average or max heart rate, distance) counts as no
 * figure from the start, so it never wins a figure, fills one or counts toward a fold's fullness.
 *
 * First `sessionRecords` ignores records shorter than `minLengthS` and backed-out class starts,
 * and folds one source's copies of one session into one record; what it ignores appears nowhere
 * and joins nothing. The rest runs on what it returns.
 *
 * Records are taken oldest first (then SOURCES order, then vendor id). Each joins the earliest
 * workout that has no record from its source yet and holds a record it is one session with
 * (`sameSession`); otherwise it starts a workout of its own. So a workout holds at most one record
 * per source, and a record joins only through a record it matches itself.
 *
 * Per measure, members rank by the measure's order (`effectiveOrder`: the person's override, then
 * the shipped default), except that an imported copy always ranks below every original. The
 * heart-rate series is the exception: it comes from the member whose samples cover most of the
 * workout (`fullestSeries`), an imported copy included; an original wins a tie, then the heart
 * rate ranking. The lead, whose identity (source, times, kind, name, muscles, excluded) the workout takes, is the best by
 * the Workout name measure, its own row in Measure sources: with shipped defaults Tonal, then
 * Peloton's own recordings, then Oura and the rest, then imported copies, whatever the figures'
 * ranks. Its intensity mark (only Oura reports one) is the lead's, else that of the best-ranked
 * member by the same rank that has one. A workout of one record is that record as it is.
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
  placements: Placements,
  minLengthS: number,
): MergedWorkout[] {
  const sessions = sessionRecords(records.map(measured), minLengthS, placements);
  const sorted = [...sessions.records].sort(byStart);
  const placed = new Map<string, MergeRecord[]>();
  const unplaced: MergeRecord[] = [];
  for (const r of sorted) {
    const group = sessions.placements.get(recordKey(r.source, r.vendor_id));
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
    const fullest = fullestSeries(ranked(members, RESOLVED.hr_series), typeof out.duration_s === 'number' ? out.duration_s : null);
    if (fullest) {
      out.hr_series = fullest.hr_series;
      out.hr_series_source = fullest.source;
    }
    // Oura's easy/moderate/hard mark: the lead's, else the next member by the Workout name rank that
    // has one (PRD "Keep Oura's mark on merged workouts").
    out.intensity = ranked(members, 'workoutName').find((m) => m.intensity != null)?.intensity ?? null;
    return out as MergedWorkout;
  });
}
