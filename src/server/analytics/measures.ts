import type { Database } from 'bun:sqlite';
import { localDate } from '../db';
import { readSettings } from '../settings';
import { SOURCES, type SourceId, sourceLabel } from '../sources';

/** Where a measure's values are stored. */
export type Storage =
  | { table: 'body_measures'; type: number }
  | {
      table: 'daily_scores';
      column:
        | 'sleep_score'
        | 'readiness_score'
        | 'activity_score'
        | 'steps'
        | 'strength_score'
        | 'resting_hr'
        | 'hrv'
        | 'vo2_max';
    }
  | {
      table: 'workout_summaries';
      column: 'avg_hr' | 'calories' | 'duration_s' | 'distance_m' | 'output' | 'effort' | 'volume_kg' | 'name';
    };

/**
 * Whether a measure's change is good or bad: `normal` (an increase is good), `neutral` (neither,
 * such as body weight) or `inverted` (a decrease is good, such as body fat).
 */
export type ChangeTone = 'normal' | 'neutral' | 'inverted';

type Measure = {
  id: string;
  label: string;
  storage: Storage;
  order: readonly SourceId[];
  /** Left out for `normal`. */
  tone?: Exclude<ChangeTone, 'normal'>;
};

const WEARABLE = ['oura', 'withings'] as const;
const TRAINING = ['tonal', 'peloton'] as const;

/**
 * Every measure the app shows, where it is stored and the shipped default order of sources.
 * Body signals prefer the wearable (Oura, then Withings); what a training platform measures
 * prefers Tonal or Peloton; effort prefers Oura then Peloton. Any source a default leaves out
 * follows in `SOURCES` order.
 */
// Withings measure types; values are stored as received, value × 10^unit.
const WEIGHT = {
  id: 'weight',
  label: 'Weight',
  storage: { table: 'body_measures', type: 1 },
  order: ['withings'],
  tone: 'neutral',
} as const;

export const MEASURES = [
  WEIGHT,
  {
    id: 'bodyFat',
    label: 'Body fat',
    storage: { table: 'body_measures', type: 6 },
    order: ['withings'],
    tone: 'inverted',
  },
  { id: 'muscleMass', label: 'Muscle mass', storage: { table: 'body_measures', type: 76 }, order: ['withings'] },
  { id: 'boneMass', label: 'Bone mass', storage: { table: 'body_measures', type: 88 }, order: ['withings'] },
  { id: 'sleepScore', label: 'Sleep score', storage: { table: 'daily_scores', column: 'sleep_score' }, order: WEARABLE },
  {
    id: 'readiness',
    label: 'Readiness',
    storage: { table: 'daily_scores', column: 'readiness_score' },
    order: WEARABLE,
  },
  // Withings has no activity score, so nothing of Withings' is mixed into this 0–100 score.
  // Its daily activity reaches the app as steps, which Oura also reports: that is the overlap.
  {
    id: 'activityScore',
    label: 'Activity score',
    storage: { table: 'daily_scores', column: 'activity_score' },
    order: WEARABLE,
  },
  {
    id: 'steps',
    label: 'Steps (daily activity)',
    storage: { table: 'daily_scores', column: 'steps' },
    order: WEARABLE,
  },
  {
    id: 'restingHeartRate',
    label: 'Resting heart rate',
    storage: { table: 'daily_scores', column: 'resting_hr' },
    order: WEARABLE,
    tone: 'inverted',
  },
  { id: 'hrv', label: 'HRV', storage: { table: 'daily_scores', column: 'hrv' }, order: WEARABLE },
  { id: 'vo2Max', label: 'VO2 max', storage: { table: 'daily_scores', column: 'vo2_max' }, order: WEARABLE },
  { id: 'heartRate', label: 'Heart rate', storage: { table: 'workout_summaries', column: 'avg_hr' }, order: WEARABLE },
  { id: 'calories', label: 'Calories', storage: { table: 'workout_summaries', column: 'calories' }, order: TRAINING },
  { id: 'duration', label: 'Duration', storage: { table: 'workout_summaries', column: 'duration_s' }, order: TRAINING },
  { id: 'distance', label: 'Distance', storage: { table: 'workout_summaries', column: 'distance_m' }, order: TRAINING },
  { id: 'output', label: 'Output', storage: { table: 'workout_summaries', column: 'output' }, order: TRAINING },
  { id: 'effort', label: 'Effort', storage: { table: 'workout_summaries', column: 'effort' }, order: ['oura', 'peloton'] },
  { id: 'volume', label: 'Volume', storage: { table: 'workout_summaries', column: 'volume_kg' }, order: TRAINING },
  // Which record a merged workout is named after (merge.ts): the class the person took, so the
  // training platforms first. Its own row, so re-ranking a figure never renames a workout.
  { id: 'workoutName', label: 'Workout name', storage: { table: 'workout_summaries', column: 'name' }, order: TRAINING },
  {
    id: 'strengthScore',
    label: 'Strength score',
    storage: { table: 'daily_scores', column: 'strength_score' },
    order: ['tonal'],
  },
] as const satisfies readonly Measure[];

export type MeasureId = (typeof MEASURES)[number]['id'];
type DailyMeasure = Extract<(typeof MEASURES)[number], { storage: { table: 'daily_scores' } }>;
export type DailyMeasureId = DailyMeasure['id'];
export type BodyMeasureId = Extract<(typeof MEASURES)[number], { storage: { table: 'body_measures' } }>['id'];

/** The person's overrides as stored: measure id to source ids, best first. */
export type Overrides = Readonly<Record<string, readonly string[]>>;

const SOURCE_IDS: readonly SourceId[] = SOURCES.map((s) => s.id);
const isSourceId = (id: string): id is SourceId => (SOURCE_IDS as readonly string[]).includes(id);
const measureOf = (id: string): Measure | undefined => MEASURES.find((m) => m.id === id);

/** A measure's name as people read it ("Heart rate"). */
export const measureLabel = (id: MeasureId): string => measureOf(id)?.label ?? id;

/** Whether a measure's change is good, bad or neither (see ChangeTone). */
export const toneOf = (id: MeasureId): ChangeTone => measureOf(id)?.tone ?? 'normal';

/**
 * Every source, best first, for one measure: the person's override, then the shipped default,
 * then the rest in `SOURCES` order. Names that are not sources are skipped.
 */
export function effectiveOrder(measureId: MeasureId, overrides: Overrides): SourceId[] {
  const wanted = [...(overrides[measureId] ?? []), ...(measureOf(measureId)?.order ?? []), ...SOURCE_IDS];
  return [...new Set(wanted.filter(isSourceId))];
}

/** The value of the first source in order that has one. Only that source's value is used. */
export function resolve<T>(
  order: readonly SourceId[],
  values: Partial<Record<string, T | null | undefined>>,
): { source: SourceId; value: T } | null {
  for (const source of order) {
    const value = values[source];
    if (value !== null && value !== undefined) return { source, value };
  }
  return null;
}

export const overridesIn = (db: Database): Overrides => readSettings(db).measureSources;

export type WeightReading = { source: string; measuredAt: string; kg: number };

/** One stored body measure reading, its value as received times 10^unit, on its server-local day. */
export type BodyReading = { source: SourceId; measuredAt: string; day: string; value: number };

/**
 * A body measure's readings, newest first, at most `limit`. Each server-local day keeps every
 * reading of the source that wins that day by `order`, and no other source's.
 */
export function resolvedBodyReadings(
  db: Database,
  measureId: BodyMeasureId,
  order: readonly SourceId[],
  limit = Number.POSITIVE_INFINITY,
): BodyReading[] {
  const storage = measureOf(measureId)?.storage;
  if (storage?.table !== 'body_measures') return [];
  const rows = db
    .query<{ source: string; measured_at: string; value: number; unit: number }, [number]>(
      'SELECT source, measured_at, value, unit FROM body_measures WHERE type = ? ORDER BY measured_at DESC',
    )
    .all(storage.type);
  const out: BodyReading[] = [];
  let i = 0;
  while (i < rows.length && out.length < limit) {
    const day = localDate(new Date(rows[i]?.measured_at ?? ''));
    const bySource: Record<string, BodyReading[]> = {};
    for (; i < rows.length; i++) {
      const r = rows[i];
      if (!r || localDate(new Date(r.measured_at)) !== day) break;
      if (!isSourceId(r.source)) continue;
      (bySource[r.source] ??= []).push({ source: r.source, measuredAt: r.measured_at, day, value: r.value * 10 ** r.unit });
    }
    out.push(...(resolve(order, bySource)?.value ?? []).slice(0, limit - out.length));
  }
  return out;
}

/** The latest weight readings, newest first, resolved per day as resolvedBodyReadings does. */
export function resolvedWeights(db: Database, limit: number): WeightReading[] {
  return resolvedBodyReadings(db, WEIGHT.id, effectiveOrder(WEIGHT.id, overridesIn(db)), limit).map((r) => ({
    source: r.source,
    measuredAt: r.measuredAt,
    kg: r.value,
  }));
}

export type DailyValue = { day: string; source: SourceId; value: number };

/**
 * A daily measure's values, oldest first: on each day, the value of the source that wins that day
 * by `order`. A source not in `order` never wins. The one per-day resolver for daily measures.
 */
export function resolvedDailyValues(db: Database, measureId: DailyMeasureId, order: readonly SourceId[]): DailyValue[] {
  const storage = measureOf(measureId)?.storage;
  if (storage?.table !== 'daily_scores') return [];
  const c = storage.column;
  const byDay = new Map<string, Record<string, number>>();
  const rows = db
    .query<{ day: string; source: string; value: number }, []>(
      `SELECT day, source, ${c} AS value FROM daily_scores WHERE ${c} IS NOT NULL ORDER BY day`,
    )
    .all();
  for (const r of rows) byDay.set(r.day, { ...byDay.get(r.day), [r.source]: r.value });
  return [...byDay].flatMap(([day, bySource]) => {
    const won = resolve(order, bySource);
    return won ? [{ day, source: won.source, value: won.value }] : [];
  });
}

/** Each daily measure on the latest day any ranked source has it, from the best-ranked source that day. */
export function latestDaily(db: Database): Record<DailyMeasureId, DailyValue | null> {
  const overrides = overridesIn(db);
  const out = {} as Record<DailyMeasureId, DailyValue | null>;
  for (const m of MEASURES) {
    if (m.storage.table !== 'daily_scores') continue;
    const id = m.id as DailyMeasureId;
    out[id] = resolvedDailyValues(db, id, effectiveOrder(id, overrides)).at(-1) ?? null;
  }
  return out;
}

/** The sources that have at least one stored value for a measure. */
function sourcesWithValues(db: Database, storage: Storage): string[] {
  const query =
    storage.table === 'body_measures'
      ? db.query<{ source: string }, []>(`SELECT DISTINCT source FROM body_measures WHERE type = ${storage.type}`)
      : db.query<{ source: string }, []>(
          `SELECT DISTINCT source FROM ${storage.table} WHERE ${storage.column} IS NOT NULL`,
        );
  return query.all().map((r) => r.source);
}

/**
 * The connected sources that have stored values for a measure, best first.
 */
export function reportingSources(
  db: Database,
  measureId: MeasureId,
  connected: readonly SourceId[],
  overrides: Overrides = overridesIn(db),
): SourceId[] {
  const storage = measureOf(measureId)?.storage;
  if (!storage) return [];
  const reporting = new Set(sourcesWithValues(db, storage));
  return effectiveOrder(measureId, overrides).filter((id) => connected.includes(id) && reporting.has(id));
}

export type MeasureSources = { id: MeasureId; label: string; sources: { id: SourceId; label: string }[] };

/**
 * The measures the person can rank: those two or more connected sources have stored values
 * for, each with those sources best first.
 */
export function measureSourcesSection(db: Database, connected: readonly SourceId[]): MeasureSources[] {
  const overrides = overridesIn(db);
  const section: MeasureSources[] = [];
  for (const m of MEASURES) {
    const ids = reportingSources(db, m.id, connected, overrides);
    if (ids.length >= 2) section.push({ id: m.id, label: m.label, sources: ids.map((id) => ({ id, label: sourceLabel(id) })) });
  }
  return section;
}

export type ParsedOrder = { ok: true; id: MeasureId; order: SourceId[] } | { ok: false; error: string };

/** A request to rank one listed measure: `{order}`, an array of distinct, known source ids. */
export function parseOrder(section: readonly MeasureSources[], measureId: string, body: unknown): ParsedOrder {
  const listed = section.find((m) => m.id === measureId);
  if (!listed) return { ok: false, error: `No sources to rank for ${measureId}` };
  const order = (body as { order?: unknown } | null)?.order;
  if (!Array.isArray(order) || order.length === 0) return { ok: false, error: 'order must be a list of sources' };
  for (const id of order) {
    if (typeof id !== 'string' || !isSourceId(id)) return { ok: false, error: `Unknown source: ${JSON.stringify(id)}` };
  }
  if (new Set(order).size !== order.length) return { ok: false, error: 'order names a source twice' };
  return { ok: true, id: listed.id, order: order as SourceId[] };
}
