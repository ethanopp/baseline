import { type KeyboardEvent, useRef, useState } from 'react';
import type { KpiTile } from '../server/analytics/overview';
import { type CardRange, inRange, type RangeId } from '../server/analytics/ranges';
import type { MuscleRow, RegionId, ScorePoint, StrengthPage } from '../server/analytics/strength';
import type { Units } from '../server/settings';
import { ChartTip, type TipPoint, tipLabel, useAnchoredTip } from './ChartTip';
import { changeSuffix, periodLabel } from './DateFilter';
import { changeTone, formatChange, KpiTiles } from './KpiBar';
import { seriesTone } from './chart';
import { SeriesPills, toggleShown } from './SeriesPills';
import { TrendChart } from './TrendChart';
import { formatTrainingTime, formatWeightCompact } from './units';

const whole = (n: number) => String(Math.round(n));

/** A figure and its small unit, as the KPI bar shows them; a missing one is a dash. */
function Figure({ value, unit }: { value: string; unit?: string }) {
  return (
    <p className="kpi-value">
      {value}
      {unit && <span className="unit"> {unit}</span>}
    </p>
  );
}

/**
 * One horizontal bar, as long as `value` is of `max`, with a thin mark at `mark` of `max` when given;
 * SVG in pixels, so its ends stay round at any width.
 */
function Bar({ value, max, mark = null }: { value: number; max: number; mark?: number | null }) {
  const pct = (n: number) => `${max > 0 ? Math.max(0, Math.min(100, (n / max) * 100)) : 0}%`;
  return (
    <svg className="strength-bar" aria-hidden="true">
      <rect className="track" width="100%" height={8} rx={4} />
      <rect className="fill" width={pct(value)} height={8} rx={4} />
      {mark !== null && <rect className="mark" x={pct(mark)} y={-3} width={2} height={14} />}
    </svg>
  );
}

const COLUMNS = ['time', 'volume'] as const;
type Column = (typeof COLUMNS)[number];

/** A weight as the list prints it: "2K kg". */
function weightText(kg: number, units: Units): string {
  const { value, unit } = formatWeightCompact(kg, units);
  return `${value} ${unit}`;
}

/** A muscle's figure in a column, as the row prints it; a missing one is a dash. */
function measureText(m: MuscleRow, column: Column, units: Units): string {
  if (column === 'time') return m.timePct === null ? '—' : `${formatTrainingTime(m.timeS)} · ${m.timePct}%`;
  return m.volumeKg === null ? '—' : weightText(m.volumeKg, units);
}

/** A muscle's figure in a column in the period of the same length before; null when it had none, and for all time. */
const previousOf = (m: MuscleRow, column: Column) => (column === 'time' ? m.previousTimeS : m.previousVolumeKg);

/** A column has a bar when there is a figure now, or one before to mark. */
const hasBar = (m: MuscleRow, column: Column) =>
  (column === 'time' ? m.timePct !== null : m.volumeKg !== null) || previousOf(m, column) !== null;

/**
 * A bar's tip, which is also its button's name: the figure over the range, the one over the period
 * before (not for all time, which has none) and, where it is drawn, what the mark is.
 */
function barTip(m: MuscleRow, column: Column, range: CardRange, units: Units): Pick<TipPoint, 'title' | 'lines'> {
  const previous = previousOf(m, column);
  const before = previous === null ? '—' : column === 'time' ? formatTrainingTime(previous) : weightText(previous, units);
  return {
    title: `${m.label} · ${column === 'time' ? 'Time' : 'Volume'}`,
    lines: [
      `${periodLabel(range)}: ${measureText(m, column, units)}`,
      ...(range.since === null ? [] : [`${range.label} before: ${before}`]),
      ...(previous === null ? [] : [`The mark is the ${range.label.toLowerCase()} before`]),
    ],
  };
}

/**
 * A range's muscles in the server's order, most time first, each with its time (and its share of all
 * muscles' time) and its volume, each bar marked at its figure in the period before. A missing figure
 * is a dash; it has a bar only to carry a mark. A bar is a button whose tip (hover, tap or focus) says
 * what its figures and mark are; the bars are one Tab stop, and the arrow keys move between them.
 */
function MuscleList({ muscles, units, range }: { muscles: MuscleRow[]; units: Units; range: CardRange }) {
  const period = range.label.toLowerCase();
  const topTime = Math.max(...muscles.flatMap((m) => [m.timeS, m.previousTimeS ?? 0]));
  const topVolume = Math.max(...muscles.flatMap((m) => [m.volumeKg ?? 0, m.previousVolumeKg ?? 0]));
  const { box, tip, anchorProps, hide } = useAnchoredTip();
  // The one bar in the Tab order (a roving tabindex): the last one focused, else the first.
  const [focused, setFocused] = useState<{ key: string; column: Column } | null>(null);
  const bars = useRef(new Map<string, HTMLButtonElement>());
  const first = muscles.flatMap((m) => COLUMNS.filter((c) => hasBar(m, c)).map((column) => ({ key: m.key, column })))[0];
  const tabbable = focused ?? first;

  // Up/Down go to the next row up or down with a bar in the same column, Left/Right to the row's other bar.
  const move = (e: KeyboardEvent<HTMLOListElement>) => {
    const step = { ArrowUp: -1, ArrowDown: 1, ArrowLeft: 0, ArrowRight: 0 }[e.key];
    if (step === undefined || !tabbable) return;
    e.preventDefault();
    const at = muscles.findIndex((m) => m.key === tabbable.key);
    const column = step !== 0 ? tabbable.column : e.key === 'ArrowLeft' ? 'time' : 'volume';
    const rows = step === 0 ? muscles.slice(at, at + 1) : step < 0 ? muscles.slice(0, at).reverse() : muscles.slice(at + 1);
    const row = rows.find((m) => hasBar(m, column));
    const to = row && { key: row.key, column };
    if (!to) return;
    setFocused(to);
    const button = bars.current.get(`${to.key}/${to.column}`);
    button?.focus();
    button?.scrollIntoView({ block: 'nearest' });
  };

  const measure = (m: MuscleRow, column: Column) => {
    const name = column === 'time' ? 'Time' : 'Volume';
    const text = measureText(m, column, units);
    if (!hasBar(m, column)) {
      return (
        <span className="muscle-measure">
          <span className="strength-value">
            <span className="visually-hidden">{`${name} `}</span>
            {text}
          </span>
        </span>
      );
    }
    const id = `${m.key}/${column}`;
    const content = barTip(m, column, range, units);
    const anchor = anchorProps(content);
    return (
      <button
        type="button"
        className="muscle-measure"
        aria-label={tipLabel(content)}
        tabIndex={tabbable?.key === m.key && tabbable.column === column ? 0 : -1}
        ref={(el) => {
          if (el) bars.current.set(id, el);
          else bars.current.delete(id);
        }}
        {...anchor}
        onFocus={(e) => {
          setFocused({ key: m.key, column });
          anchor.onFocus(e);
        }}
      >
        {column === 'time' ? (
          <Bar value={m.timeS} max={topTime} mark={m.previousTimeS} />
        ) : (
          <Bar value={m.volumeKg ?? 0} max={topVolume} mark={m.previousVolumeKg} />
        )}
        <span className="strength-value">{text}</span>
      </button>
    );
  };

  return (
    <div className="muscle-list-box" ref={box}>
      <div
        className="muscle-list fill-scroll"
        role="group"
        aria-label={`Muscles over ${period}, most time first`}
        tabIndex={0}
        onScroll={hide}
      >
        <div className="muscle-row muscle-list-head label" aria-hidden="true">
          <span className="strength-name" />
          <span>Time</span>
          <span>Volume</span>
        </div>
        <ol onKeyDown={move}>
          {muscles.map((m) => (
            <li key={m.key} className="muscle-row">
              <span className="strength-name">{m.label}</span>
              {measure(m, 'time')}
              {measure(m, 'volume')}
            </li>
          ))}
        </ol>
      </div>
      <ChartTip point={tip?.point ?? null} width={tip?.width ?? 0} />
    </div>
  );
}

/** The totals over the page's range from every connected source, and its muscles. */
function MusclesCard({ figures, muscles, units, range }: {
  figures: KpiTile[] | null;
  muscles: MuscleRow[];
  units: Units;
  range: CardRange;
}) {
  return (
    <section className="card strength-card" aria-label="Muscles">
      <h2 className="label">Muscles</h2>
      {figures === null ? (
        <p className="note">No strength workouts yet</p>
      ) : (
        <KpiTiles tiles={figures} range={range} units={units} />
      )}
      {/* Keyed by the range, so a changed list opens at its top. */}
      {muscles.length > 0 && <MuscleList key={range.id} muscles={muscles} units={units} range={range} />}
    </section>
  );
}

/** A series' readings within the range, oldest first. */
function readings(history: ScorePoint[], series: RegionId, range: CardRange) {
  return inRange(history, range.since).flatMap((p) => {
    const value = p[series];
    return value === null ? [] : [{ day: p.day, value }];
  });
}

export type StrengthViewProps = {
  data: StrengthPage;
  units: Units;
  range: RangeId;
  shown: readonly RegionId[];
  onToggle: (id: RegionId) => void;
};

/**
 * The Strength page's top row: when the server sends scores, one card with the score tiles over the
 * progress chart, a line per score and a pill to show or hide each (the axis fits the lines shown);
 * beside it the Muscles card, always. The page's range governs every ranged figure of both. Every number
 * comes from the server. The movements row below is PageView's.
 */
export function StrengthView({ data, units, range: rangeId, shown, onToggle }: StrengthViewProps) {
  const range = data.ranges.find((r) => r.id === rangeId);
  if (!range) return null;
  const scores = data.scores;
  // The one list that gives each score its line, colour and value; the tiles, the pills and the chart all read it.
  const lines =
    scores?.tiles.map((t, i) => ({
      key: t.region,
      label: t.label,
      tone: seriesTone(i),
      points: readings(scores.history, t.region, range),
      change: t.change[range.id],
    })) ?? [];
  const visible = lines.filter((l) => shown.includes(l.key));
  return (
    <div className="strength-top fill-height">
      {scores && (
        <section className="card strength-card" aria-label="Strength score">
          <h2 className="label">Strength score</h2>
          <ul className="strength-tiles">
            {lines.map((l) => {
              const latest = l.points.at(-1);
              const { change, against } = l.change;
              return (
                <li key={l.key} className="kpi">
                  <h3 className="label">{l.label}</h3>
                  <Figure value={latest ? whole(latest.value) : '—'} />
                  <p className={changeTone(change)}>{formatChange(change, changeSuffix(range, against))}</p>
                </li>
              );
            })}
          </ul>
          <SeriesPills label="Lines" lines={lines} shown={shown} onToggle={onToggle} />
          <TrendChart
            lines={visible}
            height="fill"
            label={`Strength scores over ${range.label.toLowerCase()}: ${visible.map((l) => l.label).join(', ')}`}
          />
        </section>
      )}
      <MusclesCard
        figures={data.training?.[range.id] ?? null}
        muscles={data.muscles[range.id]}
        units={units}
        range={range}
      />
    </div>
  );
}

/** Every score's line is shown until the person hides it. */
const ALL_LINES: readonly RegionId[] = ['overall', 'upper', 'lower', 'core'];

/** The Strength page's top row over `range`, with its shown lines, which only change what is shown. */
export function Strength({ data, units, range }: { data: StrengthPage; units: Units; range: RangeId }) {
  const [shown, setShown] = useState<readonly RegionId[]>(ALL_LINES);
  return (
    <StrengthView
      data={data}
      units={units}
      range={range}
      shown={shown}
      onToggle={(id) => setShown((s) => toggleShown(s, id))}
    />
  );
}
