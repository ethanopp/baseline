import { type ReactNode, useState } from 'react';
import type { CardRange, RangeId } from '../server/analytics/ranges';
import type { MuscleBreakdown, RegionId, ScorePoint, StrengthPage, TrainingFigures } from '../server/analytics/strength';
import type { Units } from '../server/settings';
import { changeSuffix } from './DateFilter';
import { changeTone, formatChange } from './KpiBar';
import { seriesTone } from './chart';
import { SeriesPills, toggleShown } from './SeriesPills';
import { TrendChart } from './TrendChart';
import { formatHours, formatWeightCompact } from './units';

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

/** One horizontal bar, as long as `value` is of `max`; SVG in pixels, so its ends stay round at any width. */
function Bar({ value, max }: { value: number; max: number }) {
  const pct = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  return (
    <svg className="strength-bar" aria-hidden="true">
      <rect className="track" width="100%" height={8} rx={4} />
      <rect className="fill" width={`${pct}%`} height={8} rx={4} />
    </svg>
  );
}

/** One of a row's two figures behind its bar, named for screen readers; a missing one is a dash with no bar. */
function Measure({ name, value, max, text }: { name: string; value: number | null; max: number; text: string }) {
  return (
    <span className="muscle-measure">
      {value !== null && <Bar value={value} max={max} />}
      <span className="strength-value">
        <span className="visually-hidden">{`${name} `}</span>
        {value === null ? '—' : text}
      </span>
    </span>
  );
}

/** A range's muscles, strongest first, each with its score and volume, then the volume no muscle has. */
function MuscleList({ muscles: { rows, noMuscle }, units, label }: { muscles: MuscleBreakdown; units: Units; label: string }) {
  // Highest score first, so the first row's is the longest bar. With no scores there is no score column.
  const topScore = rows[0]?.scores[0] ?? null;
  const topVolume = Math.max(0, ...[...rows, ...noMuscle].map((r) => r.volumeKg ?? 0));
  const volume = (kg: number | null) => {
    const v = kg === null ? null : formatWeightCompact(kg, units);
    return <Measure name="Volume" value={kg} max={topVolume} text={v ? `${v.value} ${v.unit}` : ''} />;
  };
  /** A row's cells; `rank` and `score` are left blank where they do not apply. */
  const cells = (name: ReactNode, volumeCell: ReactNode, rank: ReactNode = <span />, score: ReactNode = <span />) => (
    <>
      {topScore !== null && rank}
      <span className="strength-name">{name}</span>
      {topScore !== null && score}
      {volumeCell}
    </>
  );
  return (
    <div className={topScore === null ? 'muscle-list no-scores fill-scroll' : 'muscle-list fill-scroll'} role="group" aria-label={label} tabIndex={0}>
      <div className="muscle-row muscle-list-head label" aria-hidden="true">
        {cells(null, <span>Volume</span>, undefined, <span>Score</span>)}
      </div>
      <ol>
        {rows.map((m, i) => (
          <li key={m.key} className="muscle-row">
            {cells(
              m.label,
              volume(m.volumeKg),
              m.scores.length > 0 ? (
                <span className="strength-rank" aria-label={`rank ${i + 1}`}>
                  {i + 1}
                </span>
              ) : undefined,
              <Measure name="Score" value={m.scores[0] ?? null} max={topScore ?? 0} text={m.scores.map(whole).join(' / ')} />,
            )}
          </li>
        ))}
      </ol>
      {noMuscle.length > 0 && (
        <>
          <h3 className="label">No muscle group</h3>
          <ul>
            {noMuscle.map((m) => (
              <li key={m.name} className="muscle-row">
                {cells(m.name, volume(m.volumeKg))}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

/** The totals over the page's range from every connected source, and its muscles. */
function MusclesCard({ figures, muscles, units, range }: {
  figures: TrainingFigures | null;
  muscles: MuscleBreakdown;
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
      {(muscles.rows.length > 0 || muscles.noMuscle.length > 0) && (
        // Keyed by the range, so a changed list opens at its top.
        <MuscleList key={range.id} muscles={muscles} units={units} label={`Muscles over ${range.label.toLowerCase()}, strongest first`} />
      )}
    </section>
  );
}

/** A series' readings within the range, oldest first. */
function readings(history: ScorePoint[], series: RegionId, range: CardRange) {
  return history.flatMap((p) => {
    const value = p[series];
    return value === null || (range.since !== null && p.day < range.since) ? [] : [{ day: p.day, value }];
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
  // The one list that gives each score its line and colour; the pills and the chart both read it.
  const lines =
    scores?.tiles.map((t, i) => ({
      key: t.region,
      label: t.label,
      tone: seriesTone(i),
      points: readings(scores.history, t.region, range),
    })) ?? [];
  const visible = lines.filter((l) => shown.includes(l.key));
  return (
    <div className="strength-top fill-height">
      {scores && (
        <section className="card strength-card" aria-label="Strength score">
          <h2 className="label">Strength score</h2>
          <ul className="strength-tiles">
            {scores.tiles.map((t) => (
              <li key={t.region} className="kpi">
                <h3 className="label">{t.label}</h3>
                <Figure value={whole(t.current)} />
                <p className={changeTone(t.change[range.id])}>{formatChange(t.change[range.id], changeSuffix(range))}</p>
              </li>
            ))}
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
