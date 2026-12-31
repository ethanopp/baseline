import { type ReactNode, useState } from 'react';
import { type CardRange, inRange, type RangeId } from '../server/analytics/ranges';
import type { MuscleRow, RegionId, ScorePoint, StrengthPage, TrainingFigures } from '../server/analytics/strength';
import type { Units } from '../server/settings';
import { changeSuffix } from './DateFilter';
import { changeTone, formatChange } from './KpiBar';
import { seriesTone } from './chart';
import { SeriesPills, toggleShown } from './SeriesPills';
import { TrendChart } from './TrendChart';
import { formatHours, formatTrainingTime, formatWeightCompact } from './units';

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

/** One of a row's two figures behind its bar, named for screen readers. */
function Measure({ name, bar, children }: { name: string; bar: ReactNode; children: ReactNode }) {
  return (
    <span className="muscle-measure">
      {bar}
      <span className="strength-value">
        <span className="visually-hidden">{`${name} `}</span>
        {children}
      </span>
    </span>
  );
}

/**
 * A range's muscles in the server's order, most time first, each with its time (and its share of all
 * muscles' time) and its volume, marked at its volume in the period before. A missing figure is a
 * dash; it has a bar only to carry a mark.
 */
function MuscleList({ muscles, units, range }: { muscles: MuscleRow[]; units: Units; range: CardRange }) {
  const period = range.label.toLowerCase();
  const topTime = Math.max(...muscles.map((m) => m.timeS));
  const topVolume = Math.max(...muscles.flatMap((m) => [m.volumeKg ?? 0, m.previousVolumeKg ?? 0]));
  const weight = (kg: number) => {
    const { value, unit } = formatWeightCompact(kg, units);
    return `${value} ${unit}`;
  };
  return (
    <>
      {muscles.some((m) => m.previousVolumeKg !== null) && <p className="note">{`Mark: volume in the ${period} before`}</p>}
      <div className="muscle-list fill-scroll" role="group" aria-label={`Muscles over ${period}, most time first`} tabIndex={0}>
        <div className="muscle-row muscle-list-head label" aria-hidden="true">
          <span className="strength-name" />
          <span>Time</span>
          <span>Volume</span>
        </div>
        <ol>
          {muscles.map((m) => (
            <li key={m.key} className="muscle-row">
              <span className="strength-name">{m.label}</span>
              <Measure name="Time" bar={m.timePct !== null && <Bar value={m.timeS} max={topTime} />}>
                {m.timePct === null ? '—' : `${formatTrainingTime(m.timeS)} · ${m.timePct}%`}
              </Measure>
              <Measure
                name="Volume"
                bar={(m.volumeKg !== null || m.previousVolumeKg !== null) && <Bar value={m.volumeKg ?? 0} max={topVolume} mark={m.previousVolumeKg} />}
              >
                {m.volumeKg === null ? '—' : weight(m.volumeKg)}
                {m.previousVolumeKg !== null && <span className="visually-hidden">{`, previous ${period} ${weight(m.previousVolumeKg)}`}</span>}
              </Measure>
            </li>
          ))}
        </ol>
      </div>
    </>
  );
}

/** The totals over the page's range from every connected source, and its muscles. */
function MusclesCard({ figures, muscles, units, range }: {
  figures: TrainingFigures | null;
  muscles: MuscleRow[];
  units: Units;
  range: CardRange;
}) {
  const volume = figures?.volumeKg == null ? null : formatWeightCompact(figures.volumeKg, units);
  const hours = figures?.trainingS == null ? null : formatHours(figures.trainingS);
  return (
    <section className="card strength-card" aria-label="Muscles">
      <h2 className="label">Muscles</h2>
      {figures === null ? (
        <p className="note">No strength workouts yet</p>
      ) : (
        <ul className="strength-tiles">
          <li className="kpi">
            <h3 className="label">Sessions</h3>
            <Figure value={String(figures.sessions)} />
          </li>
          <li className="kpi">
            <h3 className="label">Training time</h3>
            <Figure value={hours?.value ?? '—'} unit={hours?.unit} />
          </li>
          <li className="kpi">
            <h3 className="label">Volume</h3>
            <Figure value={volume?.value ?? '—'} unit={volume?.unit} />
          </li>
        </ul>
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
