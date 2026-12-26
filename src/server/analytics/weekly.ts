import type { Database } from 'bun:sqlite';
import { addDays, localDate, weekStart } from '../db';
import type { SourceId } from '../sources';
import { MEASURES, overridesIn, reportingSources, resolve, SESSION_ORDER } from './measures';
import { measureReadings, type Reading, workoutSources } from './overview';
import { countedWorkouts, oneRecordPerSession } from './workout-records';

/** The Weekly view shows this many Sunday-started weeks: the current one and the full weeks before it. */
export const WEEKLY_WEEKS = 12;

/**
 * The Weekly view's columns, in display order. A workout column appears when a connected source
 * records workouts; a measure column when a connected source reports that measure.
 */
const WEEKLY_COLUMNS = [
  { id: 'workouts', label: 'Workouts', figure: { kind: 'workouts', agg: 'count' } },
  // Seconds, shown in minutes.
  { id: 'trainingS', label: 'Training', figure: { kind: 'workouts', agg: 'duration' } },
  { id: 'sleepScore', label: 'Sleep', figure: { kind: 'measure', measure: 'sleepScore', agg: 'mean' } },
  { id: 'readiness', label: 'Readiness', figure: { kind: 'measure', measure: 'readiness', agg: 'mean' } },
  // Kilograms, unrounded.
  { id: 'weightChange', label: 'Weight', figure: { kind: 'measure', measure: 'weight', agg: 'change' } },
] as const;

type Column = (typeof WEEKLY_COLUMNS)[number];
type ColumnId = Column['id'];
type WeeklyMeasureId = Extract<Column['figure'], { kind: 'measure' }>['measure'];

/**
 * One workout as the Weekly view reads it. A plain record, so merged workouts (Phase 6) can be
 * passed in place of the raw common records without changing anything here.
 */
export type WeeklyWorkout = { source: SourceId; startedAt: string; endedAt: string; durationS: number | null };

/** One measure's connected reporting sources, best first, and its readings oldest first. */
export type WeeklyMeasure = { sources: readonly SourceId[]; readings: readonly Reading[] };

export type WeeklyInput = {
  /** Server-local day, YYYY-MM-DD. */
  today: string;
  /** Null when no connected source records workouts: no workout columns. */
  workouts: readonly WeeklyWorkout[] | null;
  /** Which source's record stands for a session two sources recorded. */
  sessionOrder: readonly SourceId[];
  /** A measure left out has no column. */
  measures: Partial<Record<WeeklyMeasureId, WeeklyMeasure>>;
};

export type WeeklyWeek = {
  /** The Sunday the week starts on. */
  start: string;
  /** The Saturday it ends on, or today for the current week. */
  end: string;
  /** One value per column; null shows as a dash. */
  values: Partial<Record<ColumnId, number | null>>;
};

export type Weekly = { columns: { id: ColumnId; label: string }[]; weeks: WeeklyWeek[] };

/** The Sunday the oldest week starts on. */
const firstWeek = (today: string) => addDays(weekStart(today), -7 * (WEEKLY_WEEKS - 1));

const byKey = <T>(items: readonly T[], key: (t: T) => string) => {
  const out = new Map<string, T[]>();
  for (const t of items) out.set(key(t), [...(out.get(key(t)) ?? []), t]);
  return out;
};

const mean = (vs: number[]) => vs.reduce((a, b) => a + b, 0) / vs.length;

/**
 * A measure's figure for one week, the KPI bar's rule with the week as the window: the best-ranked
 * source with a reading that week supplies it, and only its values are used. A mean is rounded to a
 * whole number; a change is that source's last reading of the week less its last one before it.
 */
function measureFigure(agg: 'mean' | 'change', m: WeeklyMeasure, start: string, end: string): number | null {
  const week = byKey(
    m.readings.filter((r) => r.day >= start && r.day <= end),
    (r) => r.source,
  );
  const perSource = (f: (vs: number[]) => number) =>
    Object.fromEntries([...week].map(([s, rs]) => [s, f(rs.map((r) => r.value))]));
  if (agg === 'mean') {
    const won = resolve(m.sources, perSource(mean));
    return won && Math.round(won.value);
  }
  const won = resolve(m.sources, perSource((vs) => vs[vs.length - 1] ?? 0));
  if (!won) return null;
  const before = m.readings.filter((r) => r.source === won.source && r.day < start).at(-1);
  return before ? won.value - before.value : null;
}

/**
 * The last WEEKLY_WEEKS Sunday-started weeks, newest first, with a column for each figure the
 * connected sources provide. Workouts count each session once (`oneRecordPerSession`) and add up
 * each kept record's own duration; a week with nothing for a column has null, never zero.
 */
export function weeklyTable(input: WeeklyInput): Weekly {
  const { today, workouts, measures } = input;
  const first = firstWeek(today);
  const kept = workouts ? oneRecordPerSession(workouts, input.sessionOrder) : [];
  const workoutWeeks = byKey(kept, (w) => {
    const day = localDate(new Date(w.startedAt));
    return day > today ? '' : weekStart(day);
  });
  const columns = WEEKLY_COLUMNS.filter((c) =>
    c.figure.kind === 'workouts' ? workouts !== null : measures[c.figure.measure] !== undefined,
  );

  const weeks: WeeklyWeek[] = [];
  // Stepped by calendar day, never by adding hours, so a DST change cannot shift a week.
  for (let start = first; start <= today; start = addDays(start, 7)) {
    const saturday = addDays(start, 6);
    const end = saturday < today ? saturday : today;
    const ws = workoutWeeks.get(start) ?? [];
    const durations = ws.flatMap((w) => (w.durationS === null ? [] : [w.durationS]));
    const value = (c: Column): number | null => {
      const f = c.figure;
      if (f.kind === 'workouts') {
        if (f.agg === 'count') return ws.length || null;
        return durations.length ? durations.reduce((a, b) => a + b, 0) : null;
      }
      const m = measures[f.measure];
      return m ? measureFigure(f.agg, m, start, end) : null;
    };
    weeks.push({ start, end, values: Object.fromEntries(columns.map((c) => [c.id, value(c)])) });
  }
  return { columns: columns.map(({ id, label }) => ({ id, label })), weeks: weeks.reverse() };
}

/**
 * The Weekly view from the connected sources' counted workouts and the measures they report;
 * null when there is nothing to show.
 */
export function weekly(db: Database, connected: readonly SourceId[], now: Date): Weekly | null {
  const today = localDate(now);
  const first = firstWeek(today);
  // A day early, so a DST shift never drops a row; weeklyTable's day filter is exact.
  // A date-time with no zone parses as server-local time.
  const fetchFrom = new Date(`${addDays(first, -1)}T00:00`).toISOString();

  let workouts: WeeklyWorkout[] | null = null;
  if (workoutSources(db, connected).length > 0) {
    const w = countedWorkouts(db, connected);
    workouts = db
      .query<WeeklyWorkout, string[]>(
        `SELECT source, started_at AS startedAt, ended_at AS endedAt, duration_s AS durationS FROM ${w.sql} w
         WHERE started_at >= ?`,
      )
      .all(...w.params, fetchFrom);
  }

  const overrides = overridesIn(db);
  const measures: WeeklyInput['measures'] = {};
  for (const { figure: f } of WEEKLY_COLUMNS) {
    if (f.kind !== 'measure') continue;
    const sources = reportingSources(db, f.measure, connected, overrides);
    const storage = MEASURES.find((m) => m.id === f.measure)?.storage;
    if (sources.length === 0 || !storage) continue;
    // A change compares with the reading before the week, however long ago, so it reads all of them.
    const span =
      f.agg === 'change' ? { since: '0000-01-01', today, fetchFrom: new Date(0).toISOString() } : { since: first, today, fetchFrom };
    measures[f.measure] = { sources, readings: measureReadings(db, storage, connected, span) };
  }

  const table = weeklyTable({ today, workouts, sessionOrder: SESSION_ORDER, measures });
  return table.columns.length ? table : null;
}
