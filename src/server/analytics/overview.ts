import type { Database } from 'bun:sqlite';
import { localDate } from '../db';
import { SOURCES, type SourceId, sourceLabel } from '../sources';
import {
  type ChangeTone,
  MEASURES,
  type MeasureId,
  overridesIn,
  reportingSources,
  resolve,
  type Storage,
  toneOf,
} from './measures';
import { connectedWorkouts, countedWorkouts } from './workout-records';

/**
 * The KPI bar's window: Latest compares a score with its mean over the last this-many days, today
 * included, and Last 30 days compares a total with the same span before it.
 */
export const WINDOW_DAYS = 30;

/** The KPI bar's sections, in display order, with their headings. */
export const KPI_SECTIONS = [
  { id: 'latest', label: 'Latest' },
  { id: 'last30', label: 'Last 30 days' },
] as const;

export type KpiSectionId = (typeof KPI_SECTIONS)[number]['id'];

export type KpiUnit = 'count' | 'seconds' | 'kg' | 'percent' | 'score' | 'metres' | 'kj' | 'bpm';

/**
 * What a tile's change is measured against: `average` is the current window's mean from the same
 * source, `previous` is the same figure over the WINDOW_DAYS before.
 */
export type KpiAgainst = 'average' | 'previous';

type Figure =
  /** The connected sources' counted workouts (workout-records.ts), a session two sources recorded once. */
  | { kind: 'workouts'; agg: 'count' }
  /** One workout measure summed over the connected sources' counted workouts. */
  | { kind: 'workouts'; agg: 'sum'; measure: 'duration' | 'volume' }
  /** One measure's newest reading in the current window, from the winning source. */
  | { kind: 'measure'; measure: MeasureId; agg: 'latest' };

/** How a window's readings become its figure: the mean, the newest, the sum or how many. */
export type Agg = keyof typeof AGGREGATE;

type TileSpec = {
  id: string;
  section: KpiSectionId;
  /** A measure tile without one takes the measure's own label. */
  label?: string;
  figure: Figure;
  unit: KpiUnit;
  against: KpiAgainst;
};

/**
 * The KPI bar's tiles, in display order within their section. A tile appears only when a connected
 * source reports what it reads.
 */
const KPI_TILES = [
  {
    id: 'sleepScore',
    section: 'latest',
    figure: { kind: 'measure', measure: 'sleepScore', agg: 'latest' },
    unit: 'score',
    against: 'average',
  },
  {
    id: 'readiness',
    section: 'latest',
    figure: { kind: 'measure', measure: 'readiness', agg: 'latest' },
    unit: 'score',
    against: 'average',
  },
  {
    id: 'activityScore',
    section: 'latest',
    figure: { kind: 'measure', measure: 'activityScore', agg: 'latest' },
    unit: 'score',
    against: 'average',
  },
  {
    id: 'weight',
    section: 'latest',
    figure: { kind: 'measure', measure: 'weight', agg: 'latest' },
    unit: 'kg',
    against: 'previous',
  },
  {
    id: 'bodyFat',
    section: 'latest',
    figure: { kind: 'measure', measure: 'bodyFat', agg: 'latest' },
    unit: 'percent',
    against: 'previous',
  },
  {
    id: 'muscleMass',
    section: 'latest',
    figure: { kind: 'measure', measure: 'muscleMass', agg: 'latest' },
    unit: 'kg',
    against: 'previous',
  },
  {
    id: 'boneMass',
    section: 'latest',
    figure: { kind: 'measure', measure: 'boneMass', agg: 'latest' },
    unit: 'kg',
    against: 'previous',
  },
  {
    id: 'strengthScore',
    section: 'latest',
    figure: { kind: 'measure', measure: 'strengthScore', agg: 'latest' },
    unit: 'score',
    against: 'previous',
  },
  {
    id: 'workouts',
    section: 'last30',
    label: 'Workouts',
    figure: { kind: 'workouts', agg: 'count' },
    unit: 'count',
    against: 'previous',
  },
  {
    id: 'trainingTime',
    section: 'last30',
    label: 'Training time',
    figure: { kind: 'workouts', agg: 'sum', measure: 'duration' },
    unit: 'seconds',
    against: 'previous',
  },
  {
    id: 'volume',
    section: 'last30',
    label: 'Volume',
    figure: { kind: 'workouts', agg: 'sum', measure: 'volume' },
    unit: 'kg',
    against: 'previous',
  },
] as const satisfies readonly TileSpec[];

export type KpiTile = {
  id: string;
  label: string;
  unit: KpiUnit;
  /** Null when no source has data in the window: shown as a dash, never zero. */
  value: number | null;
  /** The source the value came from, named only when two or more connected sources report it. */
  source: { id: SourceId; label: string } | null;
  /**
   * Whole percent, or percentage points with one decimal when changeUnit is 'points', against
   * `against`; null when there is nothing to compare.
   */
  change: number | null;
  changeUnit: ChangeUnit;
  against: KpiAgainst;
  tone: ChangeTone;
  /**
   * A workout tile's value per source, in SOURCES order, when two or more sources have workouts in
   * the current window; otherwise empty, as it is for measure tiles.
   */
  parts: { source: { id: SourceId; label: string }; value: number }[];
};

/** One labelled section of the KPI bar; a section with no tiles is left out. */
export type KpiSection = { id: KpiSectionId; label: string; tiles: KpiTile[] };

/** A reading on a server-local day; `at` sorts in time order within a source. */
export type Reading = { source: string; day: string; at: string; value: number };

/**
 * Server-local days: the previous window starts on `since`, the current one on `current`, and
 * both end before or on `today`. `fetchFrom` is an instant a day before `since`, so a DST shift
 * never drops a timed reading; the day filter is exact.
 */
export type Windows = { since: string; current: string; today: string; fetchFrom: string };

/** The last WINDOW_DAYS days to `now`, today included, and the WINDOW_DAYS before them. */
export function last30Windows(now: Date): Windows {
  const daysBack = (n: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - n);
  return {
    since: localDate(daysBack(2 * WINDOW_DAYS - 1)),
    current: localDate(daysBack(WINDOW_DAYS - 1)),
    today: localDate(now),
    fetchFrom: daysBack(2 * WINDOW_DAYS).toISOString(),
  };
}

/** Which window a server-local day falls in, if either. */
function windowOf(day: string, w: Windows): 'current' | 'previous' | null {
  if (day > w.today || day < w.since) return null;
  return day >= w.current ? 'current' : 'previous';
}

/** The span a reader covers: server-local days `since` to `today`, timed rows from `fetchFrom`. */
type Span = Pick<Windows, 'since' | 'today' | 'fetchFrom'>;

/**
 * Every stored reading of a measure in the span, oldest first. Workout measures come from the
 * connected sources' counted workouts only. Read by the KPI bar and the Weekly view.
 */
export function measureReadings(db: Database, storage: Storage, connected: readonly SourceId[], w: Span): Reading[] {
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
      : workoutRows(db, connected, storage.column, w);
  return rows.map((r) => ({ ...r, day: localDate(new Date(r.at)) }));
}

/** One column of the connected sources' counted workouts in the span where it has a value, oldest first. */
function workoutRows(db: Database, connected: readonly SourceId[], column: string, w: Span) {
  const c = countedWorkouts(db, connected);
  return db
    .query<{ source: string; at: string; value: number }, string[]>(
      `SELECT source, started_at AS at, ${column} AS value FROM ${c.sql} w
       WHERE ${column} IS NOT NULL AND started_at >= ? ORDER BY started_at`,
    )
    .all(...c.params, w.fetchFrom);
}

/** Every counted workout of the connected sources in either window, one reading each. */
function workoutReadings(db: Database, connected: readonly SourceId[], w: Windows): Reading[] {
  return workoutRows(db, connected, '1', w).map((r) => ({ ...r, day: localDate(new Date(r.at)) }));
}

/**
 * The connected sources that have recorded any workout: whether workout figures exist at all.
 * Unticked kinds still count here, so a source whose workouts are all excluded shows zero, not nothing.
 */
export function workoutSources(db: Database, connected: readonly SourceId[]): SourceId[] {
  const all = connectedWorkouts(db, connected);
  const recorded = new Set(
    db
      .query<{ source: string }, string[]>(`SELECT DISTINCT source FROM ${all.sql} w`)
      .all(...all.params)
      .map((r) => r.source),
  );
  return connected.filter((s) => recorded.has(s));
}

/** Whole percent from `baseline` to `value`; null when either is missing or the baseline is zero. */
export function percentChange(value: number | null, baseline: number | null): number | null {
  return value === null || baseline === null || baseline === 0 ? null : Math.round(((value - baseline) / baseline) * 100);
}

/** How a change is measured: a measure that is itself a percentage changes in percentage points. */
export type ChangeUnit = 'percent' | 'points';

/** The change unit for a figure in `unit`. */
export const changeUnitOf = (unit: KpiUnit): ChangeUnit => (unit === 'percent' ? 'points' : 'percent');

/**
 * The change from `baseline` to `value`: whole percent (percentChange), or percentage points
 * rounded to one decimal. Null when either is missing.
 */
export function changeBetween(value: number | null, baseline: number | null, changeUnit: ChangeUnit): number | null {
  if (changeUnit === 'percent') return percentChange(value, baseline);
  return value === null || baseline === null ? null : Math.round((value - baseline) * 10) / 10 || 0;
}

const sum = (vs: number[]) => vs.reduce((a, b) => a + b, 0);
const AGGREGATE = {
  mean: (vs: number[]) => sum(vs) / vs.length,
  latest: (vs: number[]) => vs[vs.length - 1] ?? 0,
  sum,
  count: (vs: number[]) => vs.length,
};

/** A window's figure; an empty window has none, which shows as a dash. */
const aggregate = (vs: number[], agg: Agg): number | null => (vs.length ? AGGREGATE[agg](vs) : null);

/** Readings' values by the window their day falls in; a reading outside both is left out. */
export function splitByWindow(readings: readonly Reading[], w: Windows): { current: number[]; previous: number[] } {
  const out = { current: [] as number[], previous: [] as number[] };
  for (const r of readings) {
    const win = windowOf(r.day, w);
    if (win) out[win].push(r.value);
  }
  return out;
}

/** A figure and what its change is measured from, before it becomes a tile. */
type Figures = { value: number | null; baseline: number | null; source?: KpiTile['source']; parts?: KpiTile['parts'] };

/**
 * A workout figure over the current window against the previous one, from readings of every
 * source's counted workouts, with its value per source when two or more have one in the current window.
 */
export function workoutFigure(readings: readonly Reading[], agg: Agg, w: Windows): Figures & { parts: KpiTile['parts'] } {
  const { current, previous } = splitByWindow(readings, w);
  const perSource = SOURCES.flatMap(({ id, label }): KpiTile['parts'] => {
    const v = aggregate(splitByWindow(readings.filter((r) => r.source === id), w).current, agg);
    return v === null ? [] : [{ source: { id, label }, value: v }];
  });
  return { value: aggregate(current, agg), baseline: aggregate(previous, agg), parts: perSource.length >= 2 ? perSource : [] };
}

/**
 * A measure's figure in the current window from the best-ranked connected source with data there
 * (Settings' order, `resolve`), and its change baseline from that same source: its current mean
 * (`average`) or the previous window's figure (`previous`), so scales are never mixed. The source
 * is named only when two or more connected sources report the measure. Null when none does.
 */
export function measureFigure(
  db: Database,
  measure: MeasureId,
  connected: readonly SourceId[],
  overrides: ReturnType<typeof overridesIn>,
  w: Windows,
  agg: 'latest' | 'mean',
  against: KpiAgainst,
): Figures | null {
  const sources = reportingSources(db, measure, connected, overrides);
  const storage = storageOf(measure);
  if (sources.length === 0 || !storage) return null;
  const bySource: Record<string, Reading[]> = {};
  for (const r of measureReadings(db, storage, connected, w)) (bySource[r.source] ??= []).push(r);
  const current = Object.fromEntries(
    Object.entries(bySource).map(([s, rs]) => [s, aggregate(splitByWindow(rs, w).current, agg)]),
  );
  const won = resolve(sources, current);
  const winner = splitByWindow(won ? (bySource[won.source] ?? []) : [], w);
  return {
    value: won?.value ?? null,
    baseline: against === 'average' ? aggregate(winner.current, 'mean') : aggregate(winner.previous, agg),
    source: won && sources.length >= 2 ? { id: won.source, label: sourceLabel(won.source) } : null,
  };
}

/** A tile from its figures: the change from baseline to value, in the unit's change unit. */
export function kpiTile(
  spec: { id: string; label: string; unit: KpiUnit; against: KpiAgainst; tone: ChangeTone },
  { value, baseline, source = null, parts = [] }: Figures,
): KpiTile {
  const changeUnit = changeUnitOf(spec.unit);
  return {
    id: spec.id,
    label: spec.label,
    unit: spec.unit,
    value,
    source,
    change: changeBetween(value, baseline, changeUnit),
    changeUnit,
    against: spec.against,
    tone: spec.tone,
    parts,
  };
}

const storageOf = (id: MeasureId) => MEASURES.find((m) => m.id === id)?.storage ?? null;

/**
 * The Overview's KPI bar, in sections: one tile per measure a connected source reports. A measure
 * tile shows the newest reading in the last WINDOW_DAYS days from the best-ranked connected source
 * with data there, and its change compares that same source's mean over those days (`average`) or
 * its last reading of the WINDOW_DAYS before (`previous`), so scales are never mixed. Workout tiles
 * add up the connected sources' counted workouts over the last WINDOW_DAYS days against the span before.
 */
export function kpiTiles(db: Database, connected: readonly SourceId[], now: Date): KpiSection[] {
  const overrides = overridesIn(db);
  const w = last30Windows(now);
  const tiles: { section: KpiSectionId; tile: KpiTile }[] = [];
  for (const spec of KPI_TILES) {
    const f: Figure = spec.figure;
    const label: string | undefined = 'label' in spec ? spec.label : undefined;
    const tile = (figures: Figures, tone: ChangeTone = 'normal', fallback?: string) =>
      tiles.push({
        section: spec.section,
        tile: kpiTile({ id: spec.id, label: label ?? fallback ?? spec.id, unit: spec.unit, against: spec.against, tone }, figures),
      });
    if (f.kind === 'measure') {
      const figures = measureFigure(db, f.measure, connected, overrides, w, f.agg, spec.against);
      if (figures) tile(figures, toneOf(f.measure), MEASURES.find((m) => m.id === f.measure)?.label);
    } else {
      const storage = f.agg === 'sum' ? storageOf(f.measure) : null;
      const reported =
        f.agg === 'sum'
          ? reportingSources(db, f.measure, connected, overrides).length > 0
          : workoutSources(db, connected).length > 0;
      if (!reported) continue;
      const readings = storage ? measureReadings(db, storage, connected, w) : workoutReadings(db, connected, w);
      tile(workoutFigure(readings, f.agg, w));
    }
  }
  return KPI_SECTIONS.map((s) => ({
    ...s,
    tiles: tiles.filter((t) => t.section === s.id).map((t) => t.tile),
  })).filter((s) => s.tiles.length > 0);
}
