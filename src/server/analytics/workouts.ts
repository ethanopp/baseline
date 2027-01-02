import type { Database } from 'bun:sqlite';
import { atMidnight, daysBetween, INTENSITIES, localDate, placeWorkouts } from '../db';
import { SOURCES, type SourceId, sourceLabel } from '../sources';
import { type PerformanceMetric, storedPerformance } from '../sources/peloton';
import { displayName, kindLabel, WORKOUT_TYPES, type WorkoutType } from '../workout-types';
import { EFFORT_TYPES, type Effort, effortContext, withSamples, workoutEffort } from './cardio-effort';
import { workoutZones, type ZoneTime } from './cardio-zones';
import { type FigureColumn, type Member, type MergedWorkout, RESOLVED, type ResolvedColumn, canMergeByHand } from './merge';
import { MERGE_RULES } from './merge-rules';
import { measureLabel } from './measures';
import { workoutSources } from './overview';
import { parseRange, type RangeId, rangeSince } from './ranges';
import { type TonalSection, tonalSection } from './tonal-workout';
import { mergedWorkoutList, mergedWorkouts } from './workout-records';

/** How many workouts the list shows first, and how many more each "Show more" adds. */
export const HISTORY_PAGE = 20;
/** The most pages one request may ask for (1000 workouts). */
export const HISTORY_MAX_PAGES = 50;

/**
 * One row of Workout History: one merged workout (workout-records.ts), a session two sources
 * recorded listed once. A field no member reports is null.
 */
export type HistoryWorkout = {
  /** The merged workout's id. */
  id: string;
  /** The lead record's source: the one that names the workout. */
  source: SourceId;
  /**
   * The workout's sources as labels (`sourceChips`): the lead first, then the others with what each
   * supplied; one entry for a workout of one record.
   */
  sources: SourceLabel[];
  /** The workout's display name (displayName). */
  name: string;
  /** The source's activity name (a discipline, say), as its label (kindLabel). */
  kind: string;
  custom: boolean | null;
  program: string | null;
  workoutType: WorkoutType;
  durationS: number | null;
  exerciseCount: number | null;
  /** Total volume lifted, in kg; the screen converts it to the person's units. */
  volumeKg: number | null;
  /** Total output in kJ. */
  output: number | null;
  /** Distance in metres, as merging resolved it; null when no member reports one above 0. The screen converts it to the person's unit. */
  distanceM: number | null;
  /** Average heart rate in bpm, as merging resolved it; null when no member reports one above 0. */
  avgHr: number | null;
  startedAt: string;
  /** The server-local date the workout started. */
  day: string;
  /** Calendar days from `day` to today; 0 is today. */
  daysAgo: number;
  /** Its kind is unticked in Settings, so no figure counts it; it is still listed. */
  excluded: boolean;
  /** It has a sheet (`hasSheet`), so its name opens it. */
  opens: boolean;
};

/**
 * Newest first; `more` says older workouts exist beyond these. `sources` are the connected sources
 * that record workouts, which the list can be filtered by.
 */
export type WorkoutHistory = {
  workouts: HistoryWorkout[];
  more: boolean;
  sources: { id: SourceId; label: string }[];
};

type SourceLabel = { id: SourceId; label: string };
const labelled = (members: readonly { source: SourceId }[]): SourceLabel[] =>
  members.map((m) => ({ id: m.source, label: sourceLabel(m.source) }));

/** The columns naming which member supplied each resolved column, as the History query selects them. */
const SOURCE_COLUMNS = Object.keys(RESOLVED).map((c) => `${c}_source`);

/** What `sourceChips` reads of a merged workout: its lead's source, its members and who supplied each resolved column. */
type Supplied = { source: SourceId; members: readonly Pick<Member, 'source' | 'imported'>[] } & {
  [C in `${ResolvedColumn}_source`]: SourceId | null;
};

/**
 * A workout's sources as History labels: the lead (the source that names it) first, then each other
 * member in member order with the measures merging took from it ("Oura: heart rate, calories").
 * An imported copy reads "Peloton copy". Only reads what mergeWorkouts decided, never ranks again.
 */
export function sourceChips(w: Supplied): SourceLabel[] {
  const leads = (m: { source: SourceId }) => m.source === w.source;
  const suppliedBy = (source: SourceId) => [
    ...new Set(
      Object.entries(RESOLVED)
        .filter(([column]) => w[`${column as ResolvedColumn}_source`] === source)
        .map(([, measure]) => measureLabel(measure).toLowerCase()),
    ),
  ];
  return [...w.members.filter(leads), ...w.members.filter((m) => !leads(m))].map((m) => {
    const base = `${sourceLabel(m.source)}${m.imported ? ' copy' : ''}`;
    const supplied = leads(m) ? [] : suppliedBy(m.source);
    return { id: m.source, label: supplied.length ? `${base}: ${supplied.join(', ')}` : base };
  });
}

/**
 * A figure a row has, or null. A source's 0 means it did not measure it (Peloton reports 0 for what
 * a class does not measure, and a heart rate of 0 is no reading), so the row shows nothing.
 */
const present = (v: number | null) => (v !== null && v > 0 ? v : null);

type Row = {
  id: string;
  source: SourceId;
  members: string;
  startedAt: string;
  kind: string;
  workoutType: WorkoutType;
  name: string | null;
  durationS: number | null;
  custom: number | null;
  program: string | null;
  exerciseCount: number | null;
  volumeKg: number | null;
  output: number | null;
  distanceM: number | null;
  avgHr: number | null;
  excluded: number;
} & { [C in `${ResolvedColumn}_source`]: SourceId | null };

/**
 * The newest `limit` merged workouts of the connected sources whose server-local day is in `range`,
 * optionally of one type or one that a source recorded, each marked when its kind is excluded
 * (never left out). Reads only the merged common workout records and the type stored with them, so
 * every source appears the same way.
 */
export function workoutHistory(
  db: Database,
  connected: readonly SourceId[],
  now: Date,
  opts: { type: WorkoutType | null; source: SourceId | null; range: RangeId; limit: number },
): WorkoutHistory {
  const w = mergedWorkouts(db, connected);
  const today = localDate(now);
  const since = rangeSince(today, opts.range);
  // A source filter keeps every workout that source recorded, whichever member leads.
  const filters = [
    ['workout_type = ?', opts.type],
    [`EXISTS (SELECT 1 FROM json_each(w.members) m WHERE json_extract(m.value, '$.source') = ?)`, opts.source],
    // Every source stores the start as toISOString writes it, so comparing the text compares the instants.
    ['started_at >= ?', since === null ? null : atMidnight(since).toISOString()],
  ].filter((f): f is [string, string] => f[1] !== null);
  const where = filters.length ? `WHERE ${filters.map(([condition]) => condition).join(' AND ')}` : '';
  const params: (string | number)[] = [...w.params, ...filters.map(([, value]) => value), opts.limit + 1];
  const rows = db
    .query<Row, (string | number)[]>(
      `SELECT id, source, members, started_at AS startedAt, kind, workout_type AS workoutType, name,
         duration_s AS durationS, custom, program, exercise_count AS exerciseCount, volume_kg AS volumeKg, output,
         distance_m AS distanceM, avg_hr AS avgHr, excluded,
         ${SOURCE_COLUMNS.join(', ')}
       FROM ${w.sql} w
       ${where}
       ORDER BY started_at DESC, id
       LIMIT ?`,
    )
    .all(...params);
  const sourceIds = workoutSources(db, connected);
  const opens = opensSheet(db, connected);
  const workouts = rows.slice(0, opts.limit).map((r): HistoryWorkout => {
    const day = localDate(new Date(r.startedAt));
    const members = JSON.parse(r.members) as Member[];
    return {
      id: r.id,
      source: r.source,
      sources: sourceChips({ ...r, members }),
      name: displayName(r.name, r.kind),
      kind: kindLabel(r.kind),
      custom: r.custom === null ? null : r.custom === 1,
      program: r.program,
      workoutType: r.workoutType,
      durationS: r.durationS,
      exerciseCount: r.exerciseCount,
      volumeKg: r.volumeKg,
      output: r.output,
      distanceM: present(r.distanceM),
      avgHr: present(r.avgHr),
      startedAt: r.startedAt,
      day,
      daysAgo: daysBetween(day, today),
      excluded: r.excluded === 1,
      opens: opens(r.id),
    };
  });
  const sources = sourceIds.map((id) => ({ id, label: sourceLabel(id) }));
  return { workouts, more: rows.length > opts.limit, sources };
}

export type HistoryQuery =
  | { ok: true; type: WorkoutType | null; source: SourceId | null; range: RangeId; limit: number }
  | { ok: false; error: string };

/**
 * The list's query string: `type` is one of WORKOUT_TYPES or absent (all); `source` is a source id
 * or absent (all); `range` is as `parseRange` reads it; `pages` is how many pages of HISTORY_PAGE to
 * show, a positive whole number, 1 when absent. The page size lives only here, so the browser asks
 * for pages and never needs to know it.
 */
export function parseHistoryQuery(q: { type?: string; source?: string; range?: string; pages?: string }): HistoryQuery {
  const type = WORKOUT_TYPES.find((t) => t === q.type) ?? null;
  if (q.type && !type) return { ok: false, error: `Unknown workout type: ${q.type}` };
  const source = SOURCES.find((s) => s.id === q.source)?.id ?? null;
  if (q.source && !source) return { ok: false, error: `Unknown source: ${q.source}` };
  const range = parseRange(q.range);
  if (!range.ok) return range;
  const pages = q.pages ? Number(q.pages) : 1;
  if (!Number.isInteger(pages) || pages < 1) return { ok: false, error: `Invalid pages: ${q.pages}` };
  return { ok: true, type, source, range: range.range, limit: Math.min(pages, HISTORY_MAX_PAGES) * HISTORY_PAGE };
}

/**
 * The measures a workout's sheet shows, each by the resolved column that holds it. Its effort is
 * Baseline's score (`WorkoutDetail.effort`), not a source's.
 */
const SHOWN = [
  ['heartRate', 'avg_hr'],
  ['calories', 'calories'],
  ['duration', 'duration_s'],
  ['distance', 'distance_m'],
  ['output', 'output'],
] as const satisfies readonly (readonly [string, FigureColumn])[];

/** Another workout the person may merge this one with. */
export type MergeCandidate = { id: string; name: string; day: string; sources: SourceLabel[] };

/**
 * A source's own part of a workout's sheet, for one of its records (by vendor id); null when it
 * has none for that record. `idOf` names the merged workout holding another record of the same
 * source, so a part can link to it without working out merging again.
 */
type SectionBuilder = (
  db: Database,
  connected: readonly SourceId[],
  vendorId: string,
  idOf: (vendorId: string) => string | null,
) => WorkoutSection | null;

/**
 * A Peloton recording's part of the sheet: each performance metric its stored graph reports over
 * the workout; empty when no graph or no usable metric was stored ("No detail available").
 */
export type PelotonSection = { kind: 'peloton'; metrics: PerformanceMetric[] };

/** Each source's own part of a workout's sheet, one per kind. */
export type WorkoutSection = TonalSection | PelotonSection;

/** The sources that add their own part to a workout's sheet. */
const SECTIONS: Partial<Record<SourceId, SectionBuilder>> = {
  tonal: tonalSection,
  peloton: (db, _connected, vendorId) => ({ kind: 'peloton', metrics: storedPerformance(db, vendorId) }),
};

/** Whether workouts can merge, given the connected sources that record workouts: two or more. */
const merging = (workoutSourceIds: readonly SourceId[]) => workoutSourceIds.length >= 2;

/** A merged workout's own heart-rate samples, [seconds from start, bpm]; null without any. */
function samplesOf(w: MergedWorkout): [number, number][] | null {
  const series = typeof w.hr_series === 'string' ? (JSON.parse(w.hr_series) as [number, number][]) : [];
  return series.length > 0 ? series : null;
}

/**
 * Whether a workout has a sheet: when workouts can merge (`merging`), so it can be split or merged,
 * when one of its sources adds its own part, or when it is cardio with heart-rate samples, so it has
 * heart rate zones. The one owner of that rule.
 */
function hasSheet(w: MergedWorkout, merges: boolean): boolean {
  return merges || w.members.some((m) => m.source in SECTIONS) || (w.workout_type === 'cardio' && samplesOf(w) !== null);
}

/** Whether a merged workout, by id, has a sheet (`hasSheet`); false for an id that is not listed. */
export function opensSheet(db: Database, connected: readonly SourceId[]): (id: string) => boolean {
  const byId = new Map(mergedWorkoutList(db, connected).map((w) => [w.id, w]));
  const merges = merging(workoutSources(db, connected));
  return (id) => {
    const w = byId.get(id);
    return w !== undefined && hasSheet(w, merges);
  };
}

/**
 * The sources that recorded a workout, each source's own record and figures, the value used for
 * each measure with the source it came from (as merging resolved it, never worked out again),
 * whether it can be split, and the workouts it may be merged with by hand.
 */
export type MergeDetail = {
  sources: SourceLabel[];
  members: (Pick<Member, 'source' | 'imported' | 'figures'> & { sourceLabel: string })[];
  used: {
    measure: (typeof SHOWN)[number][0];
    column: FigureColumn;
    value: number | null;
    source: SourceId | null;
    sourceLabel: string | null;
  }[];
  canSplit: boolean;
  /** Workouts of other sources only (`canMergeByHand`) starting within MERGE_RULES.handMergeWithinH, nearest first. */
  candidates: MergeCandidate[];
};

/**
 * A workout's sheet: its merge details (null when fewer than two connected sources record
 * workouts, as then nothing merges), its heart rate zones, then each of its sources' own parts (`SECTIONS`), in member order.
 */
export type WorkoutDetail = {
  id: string;
  name: string;
  day: string;
  workoutType: WorkoutType;
  /** Its score (`workoutEffort` in cardio-effort.ts), as the cardio effort chart lists it; null when not scored or not a scored type. */
  effort: Effort | null;
  /** Time in each heart rate zone, as the Heart rate zones card counts it; null unless it is a cardio workout with heart rate samples. */
  zones: ZoneTime | null;
  merge: MergeDetail | null;
  sections: WorkoutSection[];
};

/**
 * The merged workouts, or null when fewer than two connected sources record workouts: then
 * nothing can be merged, split or merged by hand.
 */
function mergeable(db: Database, connected: readonly SourceId[]): readonly MergedWorkout[] | null {
  return merging(workoutSources(db, connected)) ? mergedWorkoutList(db, connected) : null;
}

const startMs = (w: MergedWorkout) => Date.parse(w.started_at);
const dayOf = (w: MergedWorkout) => localDate(new Date(w.started_at));
const nameOf = (w: MergedWorkout) => displayName(typeof w.name === 'string' ? w.name : null, w.kind);
const num = (v: unknown) => (typeof v === 'number' ? v : null);

/**
 * A merged workout's effort (`workoutEffort`) and heart rate zones (`workoutZones`), both with the
 * all-day samples when it has none (`withSamples`): no effort for a type not scored, and no zones
 * unless it is cardio with samples.
 */
function heartRateFigures(db: Database, connected: readonly SourceId[], w: MergedWorkout): Pick<WorkoutDetail, 'effort' | 'zones'> {
  const workoutType = EFFORT_TYPES.find((t) => t === w.workout_type);
  if (!workoutType) return { effort: null, zones: null };
  const ctx = effortContext(db, connected);
  const row = withSamples(
    {
      startedAt: w.started_at,
      endedAt: w.ended_at,
      workoutType,
      kind: w.kind,
      intensity: INTENSITIES.find((i) => i === w.intensity) ?? null,
      durationS: num(w.duration_s),
      avgHr: num(w.avg_hr),
      hrSeries: samplesOf(w),
    },
    ctx,
  );
  return {
    effort: workoutEffort(row, ctx),
    zones: workoutType === 'cardio' && row.hrSeries ? workoutZones(row, ctx.maxHeartRate) : null,
  };
}

function mergeDetail(all: readonly MergedWorkout[], w: MergedWorkout): MergeDetail {
  const within = MERGE_RULES.handMergeWithinH * 3_600_000;
  const candidates = all
    .filter((x) => canMergeByHand(w, x) && Math.abs(startMs(x) - startMs(w)) <= within)
    .sort((a, b) => Math.abs(startMs(a) - startMs(w)) - Math.abs(startMs(b) - startMs(w)))
    .map((x) => ({ id: x.id, name: nameOf(x), day: dayOf(x), sources: labelled(x.members) }));
  return {
    sources: labelled(w.members),
    members: w.members.map((m) => ({ source: m.source, sourceLabel: sourceLabel(m.source), imported: m.imported, figures: m.figures })),
    used: SHOWN.map(([measure, column]) => {
      const source = w[`${column}_source`];
      return {
        measure,
        column,
        value: typeof w[column] === 'number' ? (w[column] as number) : null,
        source,
        sourceLabel: source && sourceLabel(source),
      };
    }),
    canSplit: w.members.length >= 2,
    candidates,
  };
}

/** One workout's sheet; null when there is none by that id or it has no sheet (`hasSheet`). */
export function workoutDetail(db: Database, connected: readonly SourceId[], id: string): WorkoutDetail | null {
  const all = mergedWorkoutList(db, connected);
  const w = all.find((x) => x.id === id);
  const merges = merging(workoutSources(db, connected));
  if (!w || !hasSheet(w, merges)) return null;
  const idOf = (source: SourceId) => (vendorId: string) =>
    all.find((x) => x.members.some((m) => m.source === source && m.vendorId === vendorId))?.id ?? null;
  return {
    id: w.id,
    name: nameOf(w),
    day: dayOf(w),
    workoutType: w.workout_type as WorkoutType,
    ...heartRateFigures(db, connected, w),
    merge: merges ? mergeDetail(all, w) : null,
    sections: w.members.flatMap((m) => SECTIONS[m.source]?.(db, connected, m.vendorId, idOf(m.source)) ?? []),
  };
}

export type HandChoice = { ok: true } | { ok: false; status: 400 | 404; error: string };

/**
 * Split a merged workout into its sources' workouts: every member becomes a workout of its own,
 * however many there are, and stays so through later syncs, re-imports and rank changes.
 */
export function splitWorkout(db: Database, connected: readonly SourceId[], id: string): HandChoice {
  const w = mergeable(db, connected)?.find((x) => x.id === id);
  if (!w) return { ok: false, status: 404, error: 'No such workout' };
  if (w.members.length < 2) return { ok: false, status: 400, error: 'Only a merged workout can be split' };
  placeWorkouts(db, w.members.map((m) => [m]));
  return { ok: true };
}

/** Merge two workouts by hand into one, which stays so; only workouts from different sources (`canMergeByHand`). */
export function mergeWorkoutsByHand(db: Database, connected: readonly SourceId[], id: string, withId: string): HandChoice {
  const all = mergeable(db, connected);
  const [a, b] = [id, withId].map((x) => all?.find((w) => w.id === x));
  if (!a || !b) return { ok: false, status: 404, error: 'No such workout' };
  if (!canMergeByHand(a, b)) return { ok: false, status: 400, error: 'Only workouts from different sources can be merged' };
  placeWorkouts(db, [[...a.members, ...b.members]]);
  return { ok: true };
}
