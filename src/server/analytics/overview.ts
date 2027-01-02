import type { Database } from 'bun:sqlite';
import { addDays, localDate } from '../db';
import { SOURCES, type SourceId, sourceLabel } from '../sources';
import {
  type ChangeTone,
  MEASURES,
  type MeasureId,
  overridesIn,
  reportingSources,
  type Storage,
  toneOf,
} from './measures';
import { type CardRange, cardRanges, perRange, previousSince, type RangeId } from './ranges';
import { connectedWorkouts, countedWorkouts } from './workout-records';

/** A source with a reading in the last this-many days, today included, still reports the measure (`supplierOf`). */
const FRESH_DAYS = 30;

/**
 * The KPI bar's sections, in display order: each reading's newest value, then the workout totals.
 * The screen words the period.
 */
const KPI_SECTIONS = ['latest', 'totals'] as const;

export type KpiSectionId = (typeof KPI_SECTIONS)[number];

export type KpiUnit = 'count' | 'seconds' | 'kg' | 'percent' | 'score' | 'metres' | 'kj' | 'bpm';

/**
 * What a figure's change is measured against. A score's (`changeOver`): `start` is its last reading
 * before the range, `first` its first reading of all, used when none is before the range and so always
 * for all time. A total's or an average's: `previous` is the same figure over the period of the same
 * length before the range, which all time does not have.
 */
export type KpiAgainst = 'start' | 'first' | 'previous';

type Figure =
  /** The connected sources' counted workouts (workout-records.ts), a session two sources recorded once. */
  | { kind: 'workouts'; agg: 'count' }
  /** One workout measure summed over the connected sources' counted workouts. */
  | { kind: 'workouts'; agg: 'sum'; measure: 'duration' | 'volume' }
  /** One measure's newest reading. */
  | { kind: 'measure'; measure: MeasureId };

/** How a period's readings become its figure: the mean, the newest, the sum or how many. */
export type Agg = keyof typeof AGGREGATE;

type TileSpec = {
  id: string;
  section: KpiSectionId;
  /** A measure tile without one takes the measure's own label. */
  label?: string;
  figure: Figure;
  unit: KpiUnit;
};

/**
 * The KPI bar's tiles, in display order within their section. A tile appears only when a connected
 * source reports what it reads.
 */
const KPI_TILES = [
  {
    id: 'sleepScore',
    section: 'latest',
    figure: { kind: 'measure', measure: 'sleepScore' },
    unit: 'score',
  },
  {
    id: 'readiness',
    section: 'latest',
    figure: { kind: 'measure', measure: 'readiness' },
    unit: 'score',
  },
  {
    id: 'activityScore',
    section: 'latest',
    figure: { kind: 'measure', measure: 'activityScore' },
    unit: 'score',
  },
  {
    id: 'weight',
    section: 'latest',
    figure: { kind: 'measure', measure: 'weight' },
    unit: 'kg',
  },
  {
    id: 'bodyFat',
    section: 'latest',
    figure: { kind: 'measure', measure: 'bodyFat' },
    unit: 'percent',
  },
  {
    id: 'muscleMass',
    section: 'latest',
    figure: { kind: 'measure', measure: 'muscleMass' },
    unit: 'kg',
  },
  {
    id: 'boneMass',
    section: 'latest',
    figure: { kind: 'measure', measure: 'boneMass' },
    unit: 'kg',
  },
  {
    id: 'strengthScore',
    section: 'latest',
    figure: { kind: 'measure', measure: 'strengthScore' },
    unit: 'score',
  },
  {
    id: 'workouts',
    section: 'totals',
    label: 'Workouts',
    figure: { kind: 'workouts', agg: 'count' },
    unit: 'count',
  },
  {
    id: 'trainingTime',
    section: 'totals',
    label: 'Training time',
    figure: { kind: 'workouts', agg: 'sum', measure: 'duration' },
    unit: 'seconds',
  },
  {
    id: 'volume',
    section: 'totals',
    label: 'Volume',
    figure: { kind: 'workouts', agg: 'sum', measure: 'volume' },
    unit: 'kg',
  },
] as const satisfies readonly TileSpec[];

export type KpiTile = {
  id: string;
  label: string;
  unit: KpiUnit;
  /** Null when there is no data in the range: shown as a dash, never zero. */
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
   * the range; otherwise empty, as it is for measure tiles.
   */
  parts: { source: { id: SourceId; label: string }; value: number }[];
};

/** One section of the KPI bar; a section with no tiles is left out. */
export type KpiSection = { id: KpiSectionId; tiles: KpiTile[] };

/** The Overview's key figures over every range; which sections and tiles there are is the same in each. */
export type KpiFigures = { ranges: CardRange[]; sections: Record<RangeId, KpiSection[]> };

/** A reading on a server-local day; `at` sorts in time order within a source. */
export type Reading = { source: string; day: string; at: string; value: number };

/**
 * A range and the period before it, in server-local days: the range runs from `since` (null: from
 * the first reading) to `today`, the period before it from `previous` to the day before `since`
 * (null: there is none).
 */
type Windows = { since: string | null; previous: string | null; today: string };

/** A range's windows. */
export const windowsOf = (range: CardRange, today: string): Windows => ({
  since: range.since,
  previous: previousSince(today, range.id),
  today,
});

/** Which window a server-local day falls in, if either. */
export function windowOf(day: string, w: Windows): 'current' | 'previous' | null {
  if (day > w.today) return null;
  if (w.since === null || day >= w.since) return 'current';
  return w.previous !== null && day >= w.previous ? 'previous' : null;
}

/**
 * The span a reader covers: server-local days `since` to `today`. `fetchFrom` is an instant a day
 * before `since`, so a DST shift never drops a timed reading, which may also be dated after today:
 * the caller's day filter is exact.
 */
type Span = { since: string; today: string; fetchFrom: string };

/** The span of everything stored up to `today`. */
const allTime = (today: string): Span => ({ since: '', today, fetchFrom: '' });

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

/** Every counted workout of the connected sources in the span, one reading each. */
function workoutReadings(db: Database, connected: readonly SourceId[], w: Span): Reading[] {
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

/** A score's change over a range and the reading it is against, which the screen words. */
export type ScoreChange = {
  /** Null when there is nothing to compare. */
  change: number | null;
  against: Exclude<KpiAgainst, 'previous'>;
};

/**
 * The readings a change over a range compares: the latest, and the baseline, which is the last
 * reading on a day before `since` (`start`), else the first reading (`first`; always for all time,
 * whose `since` is null). `readings` are oldest first.
 */
export function changeReadings<R extends Pick<Reading, 'day' | 'value'>>(
  readings: readonly R[],
  since: string | null,
): { latest: R | undefined; baseline: R | undefined; against: ScoreChange['against'] } {
  const before = since === null ? undefined : readings.findLast((r) => r.day < since);
  return { latest: readings.at(-1), baseline: before ?? readings[0], against: before ? 'start' : 'first' };
}

/**
 * A score's change over a range: its latest reading against its baseline (`changeReadings`), in
 * whole percent or percentage points (changeBetween). The change is null when the baseline is the
 * latest reading itself, or there is no reading.
 */
export function changeOver(
  readings: readonly Pick<Reading, 'day' | 'value'>[],
  since: string | null,
  changeUnit: ChangeUnit = 'percent',
): ScoreChange {
  const { latest, baseline, against } = changeReadings(readings, since);
  return {
    change: !latest || !baseline || baseline === latest ? null : changeBetween(latest.value, baseline.value, changeUnit),
    against,
  };
}

const sum = (vs: number[]) => vs.reduce((a, b) => a + b, 0);
const AGGREGATE = {
  mean: (vs: number[]) => sum(vs) / vs.length,
  sum,
  count: (vs: number[]) => vs.length,
};

/** A period's figure; an empty window has none, which shows as a dash. */
const aggregate = (vs: number[], agg: Agg): number | null => (vs.length ? AGGREGATE[agg](vs) : null);

/** Readings' values by the window their day falls in; a reading outside both is left out. */
function splitByWindow(readings: readonly Reading[], w: Windows): { current: number[]; previous: number[] } {
  const out = { current: [] as number[], previous: [] as number[] };
  for (const r of readings) {
    const win = windowOf(r.day, w);
    if (win) out[win].push(r.value);
  }
  return out;
}

/** A figure and its change over one range, before it becomes a tile. */
type Figures = Pick<KpiTile, 'value' | 'change' | 'against'> & Partial<Pick<KpiTile, 'source' | 'parts'>>;

/**
 * A workout figure over the range against the period before it, from readings of every source's
 * counted workouts, with its value per source when two or more have one in the range.
 */
export function workoutFigure(readings: readonly Reading[], agg: Agg, w: Windows): Figures {
  const { current, previous } = splitByWindow(readings, w);
  const value = aggregate(current, agg);
  const perSource = SOURCES.flatMap(({ id, label }): KpiTile['parts'] => {
    const v = aggregate(splitByWindow(readings.filter((r) => r.source === id), w).current, agg);
    return v === null ? [] : [{ source: { id, label }, value: v }];
  });
  return {
    value,
    change: percentChange(value, aggregate(previous, agg)),
    against: 'previous',
    parts: perSource.length >= 2 ? perSource : [],
  };
}

/**
 * The source that supplies a measure's figures: the best ranked with a reading in the last
 * FRESH_DAYS days, else the one with the newest reading (ties by rank). It does not depend on the
 * range, so a source that stopped long ago never takes over because the range is long.
 */
function supplierOf(sources: readonly SourceId[], newestDay: (s: SourceId) => string, today: string): SourceId | undefined {
  const fresh = addDays(today, -(FRESH_DAYS - 1));
  return (
    sources.find((s) => newestDay(s) >= fresh) ??
    [...sources].sort((a, b) => newestDay(b).localeCompare(newestDay(a)))[0]
  );
}

/**
 * A measure's figure per range, all from one connected source (`supplierOf`, in Settings' order), so
 * scales are never mixed: its newest reading, when the range holds it, with its change over the range
 * (`changeOver`), or its mean over the range against the mean of the period before. A day counts
 * once, by its newest reading, as on the Body page. The source is named only when two or more
 * connected sources report the measure. Null when none does.
 */
export function measureFigures(
  db: Database,
  { measure, unit, agg }: { measure: MeasureId; unit: KpiUnit; agg: 'latest' | 'mean' },
  connected: readonly SourceId[],
  overrides: ReturnType<typeof overridesIn>,
  ranges: readonly CardRange[],
  today: string,
): Record<RangeId, Figures> | null {
  const sources = reportingSources(db, measure, connected, overrides);
  const storage = storageOf(measure);
  if (sources.length === 0 || !storage) return null;
  const bySource: Record<string, Reading[]> = {};
  for (const r of measureReadings(db, storage, connected, allTime(today))) {
    if (r.day <= today) (bySource[r.source] ??= []).push(r);
  }
  const supplier = supplierOf(sources, (s) => bySource[s]?.at(-1)?.day ?? '', today);
  const readings = ((supplier && bySource[supplier]) ?? []).filter((r, i, all) => all[i + 1]?.day !== r.day);
  const changeUnit = changeUnitOf(unit);
  return perRange(ranges, (range) => {
    const { current, previous } = splitByWindow(readings, windowsOf(range, today));
    const value = agg === 'latest' ? (current.at(-1) ?? null) : aggregate(current, agg);
    const { change, against } =
      agg === 'latest'
        ? changeOver(readings, range.since, changeUnit)
        : { change: changeBetween(value, aggregate(previous, agg), changeUnit), against: 'previous' as const };
    return {
      value,
      change: value === null ? null : change,
      against,
      source: value !== null && supplier && sources.length >= 2 ? { id: supplier, label: sourceLabel(supplier) } : null,
    };
  });
}

/** A tile from its figures. */
export function kpiTile(
  spec: { id: string; label: string; unit: KpiUnit; tone: ChangeTone },
  { value, change, against, source = null, parts = [] }: Figures,
): KpiTile {
  return {
    id: spec.id,
    label: spec.label,
    unit: spec.unit,
    value,
    source,
    change,
    changeUnit: changeUnitOf(spec.unit),
    against,
    tone: spec.tone,
    parts,
  };
}

const storageOf = (id: MeasureId) => MEASURES.find((m) => m.id === id)?.storage ?? null;

/**
 * The Overview's key figures, in sections, for every range at once: one tile per measure a connected
 * source reports, with its newest reading and its change over the range (`measureFigures`), then the
 * connected sources' counted workouts added up over the range against the period before it
 * (`workoutFigure`). Everything is read once and split per range.
 */
export function kpiTiles(db: Database, connected: readonly SourceId[], now: Date): KpiFigures {
  const overrides = overridesIn(db);
  const today = localDate(now);
  const ranges = cardRanges(today);
  const tiles = KPI_TILES.flatMap((spec): { section: KpiSectionId; byRange: Record<RangeId, KpiTile> }[] => {
    const f: Figure = spec.figure;
    const { id, section, unit } = spec;
    if (f.kind === 'measure') {
      const figures = measureFigures(db, { measure: f.measure, unit, agg: 'latest' }, connected, overrides, ranges, today);
      if (!figures) return [];
      const label = MEASURES.find((m) => m.id === f.measure)?.label ?? id;
      const tile = { id, label, unit, tone: toneOf(f.measure) } as const;
      return [{ section, byRange: perRange(ranges, (r) => kpiTile(tile, figures[r.id])) }];
    }
    const storage = f.agg === 'sum' ? storageOf(f.measure) : null;
    const reported =
      f.agg === 'sum'
        ? reportingSources(db, f.measure, connected, overrides).length > 0
        : workoutSources(db, connected).length > 0;
    if (!reported) return [];
    const span = allTime(today);
    const readings = storage ? measureReadings(db, storage, connected, span) : workoutReadings(db, connected, span);
    const tile = { id, label: 'label' in spec ? spec.label : id, unit, tone: 'normal' } as const;
    return [{ section, byRange: perRange(ranges, (r) => kpiTile(tile, workoutFigure(readings, f.agg, windowsOf(r, today)))) }];
  });
  const sections = perRange(ranges, (r) =>
    KPI_SECTIONS.map((id) => ({ id, tiles: tiles.filter((t) => t.section === id).map((t) => t.byRange[r.id]) })).filter(
      (s) => s.tiles.length > 0,
    ),
  );
  return { ranges, sections };
}
