import type { Database } from 'bun:sqlite';
import { localDate } from '../db';
import { type SourceId, sourceLabel } from '../sources';
import { MEASURES, type MeasureId, overridesIn, reportingSources, resolve, type Storage } from './measures';

/** Each KPI tile compares the last this-many days, today included, with the same span before it. */
export const WINDOW_DAYS = 30;

export const KPI_GROUPS = ['training', 'body', 'recovery', 'activity'] as const;

export type KpiUnit = 'count' | 'seconds' | 'kg' | 'percent' | 'score';

type Figure =
  /** Workout records from every connected source, counted as they are (merging is Phase 6). */
  | { kind: 'workouts'; agg: 'count' }
  /** One workout measure summed over every connected source's records. */
  | { kind: 'workouts'; agg: 'sum'; measure: 'duration' }
  /** One measure from the winning source: the mean of its window, or its newest reading. */
  | { kind: 'measure'; measure: MeasureId; agg: 'mean' | 'latest' };

type TileSpec = {
  id: string;
  group: (typeof KPI_GROUPS)[number];
  /** A measure tile without one takes the measure's own label. */
  label?: string;
  figure: Figure;
  unit: KpiUnit;
  /** A change that is neither good nor bad, such as body weight. */
  neutral?: boolean;
};

/**
 * The KPI bar's tiles, in group order. A tile appears only when a connected source reports what
 * it reads, so strength score (stored by no source yet) appears once Tonal's sync stores it.
 */
const KPI_TILES = [
  { id: 'workouts', group: 'training', label: 'Workouts', figure: { kind: 'workouts', agg: 'count' }, unit: 'count' },
  {
    id: 'trainingTime',
    group: 'training',
    label: 'Training time',
    figure: { kind: 'workouts', agg: 'sum', measure: 'duration' },
    unit: 'seconds',
  },
  { id: 'strengthScore', group: 'training', figure: { kind: 'measure', measure: 'strengthScore', agg: 'latest' }, unit: 'score' },
  { id: 'weight', group: 'body', figure: { kind: 'measure', measure: 'weight', agg: 'latest' }, unit: 'kg', neutral: true },
  { id: 'bodyFat', group: 'body', figure: { kind: 'measure', measure: 'bodyFat', agg: 'latest' }, unit: 'percent' },
  { id: 'sleepScore', group: 'recovery', figure: { kind: 'measure', measure: 'sleepScore', agg: 'mean' }, unit: 'score' },
  { id: 'readiness', group: 'recovery', figure: { kind: 'measure', measure: 'readiness', agg: 'mean' }, unit: 'score' },
  {
    id: 'activityScore',
    group: 'activity',
    figure: { kind: 'measure', measure: 'activityScore', agg: 'mean' },
    unit: 'score',
  },
] as const satisfies readonly TileSpec[];

export type KpiTile = {
  id: string;
  group: (typeof KPI_GROUPS)[number];
  label: string;
  unit: KpiUnit;
  /** Null when no source has data in the window: shown as a dash, never zero. */
  value: number | null;
  /** The source the value came from, named only when two or more connected sources report it. */
  source: { id: SourceId; label: string } | null;
  /** Whole percent against the previous window; null when either window has nothing to compare. */
  change: number | null;
  neutral: boolean;
};

/** A reading on a server-local day; `at` sorts in time order within a source. */
type Reading = { source: string; day: string; at: string; value: number };

/**
 * Server-local days: the previous window starts on `since`, the current one on `current`, and
 * both end before or on `today`. `fetchFrom` is an instant a day before `since`, so a DST shift
 * never drops a timed reading; the day filter is exact.
 */
type Windows = { since: string; current: string; today: string; fetchFrom: string };

/** Which window a server-local day falls in, if either. */
function windowOf(day: string, w: Windows): 'current' | 'previous' | null {
  if (day > w.today || day < w.since) return null;
  return day >= w.current ? 'current' : 'previous';
}

/** Every stored reading of a measure in either window, oldest first. */
function measureReadings(db: Database, storage: NonNullable<Storage>, w: Windows): Reading[] {
  if (storage.table === 'daily_scores') {
    return db
      .query<Reading, [string, string]>(
        `SELECT source, day, day AS at, ${storage.column} AS value FROM daily_scores
         WHERE ${storage.column} IS NOT NULL AND day >= ? AND day <= ? ORDER BY day`,
      )
      .all(w.since, w.today);
  }
  const rows =
    storage.table === 'body_measures'
      ? db
          .query<{ source: string; at: string; value: number; unit: number }, [number, string]>(
            `SELECT source, measured_at AS at, value, unit FROM body_measures
             WHERE type = ? AND measured_at >= ? ORDER BY measured_at`,
          )
          .all(storage.type, w.fetchFrom)
          .map((r) => ({ source: r.source, at: r.at, value: r.value * 10 ** r.unit }))
      : db
          .query<{ source: string; at: string; value: number }, [string]>(
            `SELECT source, started_at AS at, ${storage.column} AS value FROM workout_summaries
             WHERE ${storage.column} IS NOT NULL AND started_at >= ? ORDER BY started_at`,
          )
          .all(w.fetchFrom);
  return rows.map((r) => ({ ...r, day: localDate(new Date(r.at)) }));
}

/** Every workout record in either window, one reading each. */
function workoutReadings(db: Database, w: Windows): Reading[] {
  return db
    .query<{ source: string; at: string }, [string]>(
      'SELECT source, started_at AS at FROM workout_summaries WHERE started_at >= ? ORDER BY started_at',
    )
    .all(w.fetchFrom)
    .map((r) => ({ ...r, day: localDate(new Date(r.at)), value: 1 }));
}

/** The connected sources that have recorded any workout: whether workout figures exist at all. */
export function workoutSources(db: Database, connected: readonly SourceId[]): SourceId[] {
  const recorded = new Set(
    db
      .query<{ source: string }, []>('SELECT DISTINCT source FROM workout_summaries')
      .all()
      .map((r) => r.source),
  );
  return connected.filter((s) => recorded.has(s));
}

const sum = (vs: number[]) => vs.reduce((a, b) => a + b, 0);
const AGGREGATE = {
  mean: (vs: number[]) => sum(vs) / vs.length,
  latest: (vs: number[]) => vs[vs.length - 1] ?? 0,
  sum,
  count: (vs: number[]) => vs.length,
};

/** A window's figure; an empty window has none, which shows as a dash. */
const aggregate = (vs: number[], agg: keyof typeof AGGREGATE): number | null => (vs.length ? AGGREGATE[agg](vs) : null);

const storageOf = (id: MeasureId) => MEASURES.find((m) => m.id === id)?.storage ?? null;

/**
 * The Overview's KPI bar: one tile per measure a connected source reports, each with its value over
 * the last WINDOW_DAYS days and its change against the WINDOW_DAYS before. A measure's value comes
 * from the best-ranked connected source with data in the current window, and its change compares
 * that same source's previous window, so scales are never mixed. Workout tiles add up every
 * connected source's records.
 */
export function kpiTiles(db: Database, connected: readonly SourceId[], now: Date): KpiTile[] {
  const overrides = overridesIn(db);
  const daysBack = (n: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - n);
  const w: Windows = {
    since: localDate(daysBack(2 * WINDOW_DAYS - 1)),
    current: localDate(daysBack(WINDOW_DAYS - 1)),
    today: localDate(now),
    fetchFrom: daysBack(2 * WINDOW_DAYS).toISOString(),
  };
  const isConnected = (source: string) => (connected as readonly string[]).includes(source);
  const split = (rs: Reading[]) => {
    const out = { current: [] as number[], previous: [] as number[] };
    for (const r of rs) {
      const win = windowOf(r.day, w);
      if (win) out[win].push(r.value);
    }
    return out;
  };

  const tiles: KpiTile[] = [];
  for (const spec of KPI_TILES) {
    const f: Figure = spec.figure;
    let label: string | undefined = 'label' in spec ? spec.label : undefined;
    let figures: { current: number | null; previous: number | null };
    let source: KpiTile['source'] = null;
    if (f.kind === 'measure') {
      const sources = reportingSources(db, f.measure, connected, overrides);
      const storage = storageOf(f.measure);
      if (sources.length === 0 || !storage) continue;
      label ??= MEASURES.find((m) => m.id === f.measure)?.label;
      const bySource: Record<string, Reading[]> = {};
      for (const r of measureReadings(db, storage, w)) (bySource[r.source] ??= []).push(r);
      const current = Object.fromEntries(
        Object.entries(bySource).map(([s, rs]) => [s, aggregate(split(rs).current, f.agg)]),
      );
      const won = resolve(sources, current);
      figures = {
        current: won?.value ?? null,
        previous: won ? aggregate(split(bySource[won.source] ?? []).previous, f.agg) : null,
      };
      if (won && sources.length >= 2) source = { id: won.source, label: sourceLabel(won.source) };
    } else {
      const storage = f.agg === 'sum' ? storageOf(f.measure) : null;
      const reported =
        f.agg === 'sum'
          ? reportingSources(db, f.measure, connected, overrides).length > 0
          : workoutSources(db, connected).length > 0;
      if (!reported) continue;
      const readings = storage ? measureReadings(db, storage, w) : workoutReadings(db, w);
      const { current, previous } = split(readings.filter((r) => isConnected(r.source)));
      figures = { current: aggregate(current, f.agg), previous: aggregate(previous, f.agg) };
    }
    const { current, previous } = figures;
    tiles.push({
      id: spec.id,
      group: spec.group,
      label: label ?? spec.id,
      unit: spec.unit,
      value: current,
      source,
      change:
        current === null || previous === null || previous === 0
          ? null
          : Math.round(((current - previous) / previous) * 100),
      neutral: 'neutral' in spec && spec.neutral,
    });
  }
  return tiles;
}
