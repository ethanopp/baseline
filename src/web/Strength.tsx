import { useState } from 'react';
import type { RangeId } from '../server/analytics/ranges';
import type {
  RankedMuscle,
  RegionId,
  ScorePoint,
  StrengthPage,
  StrengthWorkout,
  TrainingFigures,
} from '../server/analytics/strength';
import { MUSCLES } from '../server/muscles';
import type { Units } from '../server/settings';
import { changeTone, formatChange } from './KpiBar';
import { seriesTone } from './chart';
import { SeriesPills, toggleShown } from './SeriesPills';
import { TrendChart } from './TrendChart';
import { formatDay, formatHours, formatMinutes, formatWeightCompact } from './units';

type Range = StrengthPage['ranges'][number];

const whole = (n: number) => String(Math.round(n));

/** What a score's change is measured over, for the chosen range. */
const changeSuffix = (r: Range) => (r.since === null ? 'since first reading' : `over ${r.label.toLowerCase()}`);

/** A figure and its small unit, as the KPI bar shows them; a missing one is a dash. */
function Figure({ value, unit }: { value: string; unit?: string }) {
  return (
    <p className="kpi-value">
      {value}
      {unit && <span className="unit"> {unit}</span>}
    </p>
  );
}

/** One horizontal bar, as long as `value` is of `max`; drawn in SVG so it needs no inline style. */
export function Bar({ value, max }: { value: number; max: number }) {
  const pct = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  return (
    <svg className="strength-bar" viewBox="0 0 100 8" preserveAspectRatio="none" aria-hidden="true">
      <rect className="track" x={0} y={0} width={100} height={8} rx={4} />
      <rect className="fill" x={0} y={0} width={pct} height={8} rx={4} />
    </svg>
  );
}

function TrainingCard({ figures, units, range, ranges, onRange }: {
  figures: TrainingFigures | null;
  units: Units;
  range: Range;
  ranges: Range[];
  onRange: (id: RangeId) => void;
}) {
  const volume = figures?.volumeKg == null ? null : formatWeightCompact(figures.volumeKg, units);
  const hours = figures?.trainingS == null ? null : formatHours(figures.trainingS);
  const by = figures?.volumeBy;
  const top = by?.groups[0]?.volumeKg ?? 0;
  const volumeTitle = by?.by === 'muscle' ? 'Volume by muscle group' : 'Volume by movement';
  return (
    <section className="card strength-card" aria-label="Strength training">
      <div className="strength-head">
        <h2 className="label">Strength training</h2>
        <select aria-label="Range" value={range.id} onChange={(e) => onRange(e.target.value as RangeId)}>
          {ranges.map((r) => (
            <option key={r.id} value={r.id}>
              {r.label}
            </option>
          ))}
        </select>
      </div>
      {figures === null ? (
        <p className="note">No strength workouts yet</p>
      ) : (
        <>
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
          {by && (
            <>
              <h3 className="label">{volumeTitle}</h3>
              {/* Keyed by the range, so a changed list opens at its top. */}
              <ul key={range.id} className="strength-bars fill-scroll" aria-label={volumeTitle} tabIndex={0}>
                {by.groups.map((g) => {
                  const v = formatWeightCompact(g.volumeKg, units);
                  return (
                    <li key={g.name} className="strength-bar-row">
                      <span className="strength-name">{g.name}</span>
                      <Bar value={g.volumeKg} max={top} />
                      <span className="strength-value">{`${v.value} ${v.unit}`}</span>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </>
      )}
    </section>
  );
}

const MUSCLE_LABEL = new Map<string, string>(MUSCLES.map((m) => [m.id, m.label]));

/** The newest strength workouts from every connected source, each with the muscles it worked when known. */
function WorkoutsCard({ workouts }: { workouts: StrengthWorkout[] }) {
  return (
    <section className="card strength-card" aria-label="Strength workouts">
      <h2 className="label">Workouts</h2>
      <ul className="workout-list fill-scroll" aria-label="Workouts" tabIndex={0}>
        {workouts.map((w) => (
          <li key={w.id} className="workout-row">
            <div className="workout-main">
              <p className="workout-name">{w.name}</p>
              <p className="workout-facts">
                {w.durationS !== null && <span className="workout-duration">{formatMinutes(w.durationS)}</span>}
                {w.muscles.length > 0 && (
                  <span className="workout-muscles">{w.muscles.map((m) => MUSCLE_LABEL.get(m)).join(', ')}</span>
                )}
              </p>
            </div>
            <div className="workout-when">
              <p>{formatDay(w.day)}</p>
              <span className="workout-source">{w.sourceLabel}</span>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** A series' readings within the range, oldest first. */
function readings(history: ScorePoint[], series: RegionId, range: Range) {
  return history.flatMap((p) => {
    const value = p[series];
    return value === null || (range.since !== null && p.day < range.since) ? [] : [{ day: p.day, value }];
  });
}

function RankList({ title, muscles }: { title: string; muscles: RankedMuscle[] }) {
  return (
    <div className="strength-list">
      <h3 className="label">{title}</h3>
      <ol>
        {muscles.map((m) => (
          <li key={m.muscle}>
            <span className="strength-name">{m.muscle}</span>
            <span className="strength-value">{whole(m.score)}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

export type StrengthViewProps = {
  data: StrengthPage;
  units: Units;
  range: RangeId;
  shown: readonly RegionId[];
  onRange: (id: RangeId) => void;
  onToggle: (id: RegionId) => void;
};

/**
 * The Strength page: every connected source's strength training, then, when the server sends
 * scores, the score tiles, the progress chart with a line per score and a pill to show or hide each
 * (the axis fits the lines shown), and the muscle ranking, then the newest strength workouts from every source.
 * On a computer the cards sit side by side and the bars, the ranking and the workouts scroll inside theirs, each
 * a Tab stop as its rows have nothing to focus. One range governs every ranged figure. Every number comes from the server.
 */
export function StrengthView({ data, units, range: rangeId, shown, onRange, onToggle }: StrengthViewProps) {
  const range = data.ranges.find((r) => r.id === rangeId) ?? data.ranges[0];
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
  const muscles = scores?.muscles;
  const top = muscles?.strongest[0]?.score ?? 0;
  return (
    <div className="strength-page fill-height">
      <TrainingCard
        figures={data.training?.[range.id] ?? null}
        units={units}
        range={range}
        ranges={data.ranges}
        onRange={onRange}
      />
      {scores && (
        <div className="strength-scores">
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
          </section>
          {lines.length > 0 && (
            <section className="card strength-card" aria-label="Progress">
              <h2 className="label">Progress</h2>
              <SeriesPills label="Lines" lines={lines} shown={shown} onToggle={onToggle} />
              <TrendChart
                lines={visible}
                height="fill"
                label={`Strength scores over ${range.label.toLowerCase()}: ${visible.map((l) => l.label).join(', ')}`}
              />
            </section>
          )}
        </div>
      )}
      {muscles && (
        <section className="card strength-card" aria-label="Muscle ranking">
          <h2 className="label">Muscle ranking</h2>
          <div className="strength-lists">
            <RankList title="Strongest" muscles={muscles.strongest} />
            <RankList title="Weakest" muscles={muscles.weakest} />
          </div>
          <div className="strength-groups fill-scroll" role="group" aria-label="Every muscle, ranked by region" tabIndex={0}>
            {muscles.groups.map((g) => (
              <div key={g.region} className="strength-group">
                <h3 className="label">{g.label}</h3>
                <ul className="strength-bars">
                  {g.muscles.map((m) => (
                    <li key={m.muscle} className="strength-bar-row">
                      <span className="strength-rank" aria-label={`rank ${m.rank}`}>
                        {m.rank}
                      </span>
                      <span className="strength-name">{m.muscle}</span>
                      <Bar value={m.score} max={top} />
                      <span className="strength-value">{whole(m.score)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </section>
      )}
      {data.workouts && <WorkoutsCard workouts={data.workouts} />}
    </div>
  );
}

/** Every score's line is shown until the person hides it. */
const ALL_LINES: readonly RegionId[] = ['overall', 'upper', 'lower', 'core'];

/** The Strength page with its chosen range and shown lines, which only change what is shown. */
export function Strength({ data, units }: { data: StrengthPage; units: Units }) {
  const [range, setRange] = useState<RangeId>('90d');
  const [shown, setShown] = useState<readonly RegionId[]>(ALL_LINES);
  return (
    <StrengthView
      data={data}
      units={units}
      range={range}
      shown={shown}
      onRange={setRange}
      onToggle={(id) => setShown((s) => toggleShown(s, id))}
    />
  );
}
