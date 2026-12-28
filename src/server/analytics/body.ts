import type { Database } from 'bun:sqlite';
import { localDate } from '../db';
import { type SourceId, sourceLabel } from '../sources';
import {
  type BodyMeasureId,
  type ChangeTone,
  MEASURES,
  overridesIn,
  reportingSources,
  resolvedBodyReadings,
  toneOf,
} from './measures';
import { type ChangeUnit, changeUnitOf } from './overview';
import { RANGES, type RangeId, rangeSince } from './ranges';
import { changeOver } from './strength';

/** The body measures the Body page charts, in display order, with their unit. */
const BODY_CHARTS = [
  { measure: 'weight', unit: 'kg' },
  { measure: 'bodyFat', unit: 'percent' },
  { measure: 'muscleMass', unit: 'kg' },
  { measure: 'boneMass', unit: 'kg' },
] as const satisfies readonly { measure: BodyMeasureId; unit: 'kg' | 'percent' }[];

export type BodyMeasure = {
  id: BodyMeasureId;
  label: string;
  unit: 'kg' | 'percent';
  /** The source the readings come from, named only when two or more connected sources report it. */
  source: { id: SourceId; label: string } | null;
  /** One reading per server-local day, that day's newest from the day's winning source, oldest first. */
  points: { day: string; value: number }[];
  /** Whole percent, or percentage points when changeUnit is 'points', per range (see changeOver); null when there is nothing to compare. */
  change: Record<RangeId, number | null>;
  changeUnit: ChangeUnit;
  tone: ChangeTone;
};

export type BodyPage = {
  /** The range choices, each with its server-local first day (null for all time). */
  ranges: { id: RangeId; label: string; since: string | null }[];
  /** One per charted measure a connected source reports, weight first; empty with no scale connected. */
  measures: BodyMeasure[];
};

/** The Body page: weight's and each body-composition measure's history, resolved per day through the measure ranking. */
export function bodyPage(db: Database, connected: readonly SourceId[], now: Date): BodyPage {
  const today = localDate(now);
  const ranges = RANGES.map((r) => ({ id: r.id, label: r.label, since: rangeSince(today, r) }));
  const overrides = overridesIn(db);
  const measures = BODY_CHARTS.flatMap(({ measure, unit }): BodyMeasure[] => {
    const order = reportingSources(db, measure, connected, overrides);
    if (order.length === 0) return [];
    const newestFirst = resolvedBodyReadings(db, measure, order);
    const points = newestFirst.filter((r, i) => newestFirst[i - 1]?.day !== r.day).map((r) => ({ day: r.day, value: r.value }));
    points.reverse();
    const winner = newestFirst[0]?.source;
    const changeUnit = changeUnitOf(unit);
    return [
      {
        id: measure,
        label: MEASURES.find((m) => m.id === measure)?.label ?? measure,
        unit,
        source: winner && order.length >= 2 ? { id: winner, label: sourceLabel(winner) } : null,
        points,
        change: Object.fromEntries(ranges.map((r) => [r.id, changeOver(points, r.since, changeUnit)])) as BodyMeasure['change'],
        changeUnit,
        tone: toneOf(measure),
      },
    ];
  });
  return { ranges, measures };
}
