import { useId, useState } from 'react';
import type { RangeId } from '../server/analytics/ranges';
import type {
  RankedMuscle,
  RegionId,
  ScorePoint,
  ScoreTile,
  StrengthPage,
  StrengthWorkout,
  TrainingFigures,
} from '../server/analytics/strength';
import { MUSCLES } from '../server/muscles';
import type { Units } from '../server/settings';
import { niceStep, smoothPath } from './chart';
import { changeTone, formatChange } from './KpiBar';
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
              <h3 className="label">{by.by === 'muscle' ? 'Volume by muscle group' : 'Volume by movement'}</h3>
              <ul className="strength-bars">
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
      <ul className="workout-list">
        {workouts.map((w) => (
          <li key={w.id} className="workout-row">
            <div className="workout-main">
              <p className="workout-name">{w.name ?? w.kind}</p>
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

/** A score line over the points, oldest first, with a soft fill and faint gridlines. */
function ScoreChart({ points, label, small = false }: { points: { day: string; value: number }[]; label: string; small?: boolean }) {
  // React's ids carry characters a url(#…) reference may not survive.
  const fillId = `strength-fill-${useId().replace(/[^\w-]/g, '')}`;
  const W = 320;
  const H = small ? 100 : 160;
  const PAD = { left: 8, right: 36, top: 10, bottom: 10 };
  if (points.length === 0) return <p className="note">No readings in this range</p>;
  const values = points.map((p) => p.value);
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const step = niceStep(Math.max(1, (hi - lo) / 3));
  const yMin = Math.floor(lo / step) * step - (hi === lo ? step : 0);
  const yMax = Math.ceil(hi / step) * step + (hi === lo ? step : 0);
  const ticks = Array.from({ length: Math.round((yMax - yMin) / step) + 1 }, (_, i) => yMin + i * step);
  const times = points.map((p) => Date.parse(p.day));
  const t0 = times[0] ?? 0;
  const span = (times.at(-1) ?? t0) - t0;
  const x = (t: number) => PAD.left + (span > 0 ? ((t - t0) / span) * (W - PAD.left - PAD.right) : (W - PAD.left - PAD.right) / 2);
  const y = (v: number) => PAD.top + (H - PAD.top - PAD.bottom) * (1 - (v - yMin) / (yMax - yMin));
  const pts = points.map((p, i): [number, number] => [x(times[i] ?? t0), y(p.value)]);
  const line = smoothPath(pts);
  const [first, last] = [pts[0] ?? [0, 0], pts.at(-1) ?? [0, 0]];
  const bottom = H - PAD.bottom;
  return (
    <svg className="strength-chart" viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={label}>
      <defs>
        <linearGradient id={fillId} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopOpacity="0.35" />
          <stop offset="1" stopOpacity="0" />
        </linearGradient>
      </defs>
      {ticks.map((t) => (
        <g key={t}>
          <line className="grid" x1={PAD.left} x2={W - PAD.right} y1={y(t)} y2={y(t)} />
          <text className="axis" x={W - PAD.right + 6} y={y(t)} dominantBaseline="middle">
            {whole(t)}
          </text>
        </g>
      ))}
      {line && (
        <>
          <path className="area" fill={`url(#${fillId})`} d={`${line} L${last[0]},${bottom} L${first[0]},${bottom} Z`} />
          <path className="line" d={line} />
        </>
      )}
      <circle className="dot" cx={last[0]} cy={last[1]} r={3.5} />
    </svg>
  );
}

/** A series' readings within the range, oldest first. */
function readings(history: ScorePoint[], series: RegionId, range: Range) {
  return history.flatMap((p) => {
    const value = p[series];
    return value === null || (range.since !== null && p.day < range.since) ? [] : [{ day: p.day, value }];
  });
}

function summary(points: { value: number }[], tile: ScoreTile, range: Range): string {
  if (points.length === 0) return '';
  const values = points.map((p) => p.value);
  const count = `${points.length} ${points.length === 1 ? 'reading' : 'readings'}`;
  return `${count} · ${whole(Math.min(...values))}–${whole(Math.max(...values))} · ${formatChange(tile.change[range.id], changeSuffix(range))}`;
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
  series: RegionId;
  onRange: (id: RangeId) => void;
  onSeries: (id: RegionId) => void;
};

/**
 * The Strength page: every connected source's strength training, then, when the server sends
 * scores, the score tiles, the progress chart with its series toggle, a small chart per region and
 * the muscle ranking, then the newest strength workouts from every source. One range governs every ranged figure. Every number comes from the server.
 */
export function StrengthView({ data, units, range: rangeId, series, onRange, onSeries }: StrengthViewProps) {
  const range = data.ranges.find((r) => r.id === rangeId) ?? data.ranges[0];
  if (!range) return null;
  const scores = data.scores;
  const tile = scores?.tiles.find((t) => t.region === series) ?? scores?.tiles[0];
  const shown = scores && tile ? readings(scores.history, tile.region, range) : [];
  const regionTiles = scores?.tiles.filter((t) => t.region !== 'overall') ?? [];
  const muscles = scores?.muscles;
  const top = muscles?.strongest[0]?.score ?? 0;
  return (
    <>
      <TrainingCard
        figures={data.training?.[range.id] ?? null}
        units={units}
        range={range}
        ranges={data.ranges}
        onRange={onRange}
      />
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
        </section>
      )}
      {scores && tile && (
        <section className="card strength-card" aria-label="Progress">
          <h2 className="label">Progress</h2>
          <div className="strength-pills" role="group" aria-label="Series">
            {scores.tiles.map((t) => (
              <button key={t.region} type="button" aria-pressed={t.region === tile.region} onClick={() => onSeries(t.region)}>
                <span className="strength-dot" aria-hidden="true" />
                {t.label}
              </button>
            ))}
          </div>
          <ScoreChart points={shown} label={`${tile.label} strength score over ${range.label.toLowerCase()}`} />
          <p className="note strength-summary">{summary(shown, tile, range)}</p>
        </section>
      )}
      {regionTiles.length > 0 && scores && (
        <div className="strength-regions">
          {regionTiles.map((t) => (
            <section key={t.region} className="card strength-card" aria-label={`${t.label} score`}>
              <h2 className="label">{t.label}</h2>
              <ScoreChart small points={readings(scores.history, t.region, range)} label={`${t.label} strength score`} />
            </section>
          ))}
        </div>
      )}
      {muscles && (
        <section className="card strength-card" aria-label="Muscle ranking">
          <h2 className="label">Muscle ranking</h2>
          <div className="strength-lists">
            <RankList title="Strongest" muscles={muscles.strongest} />
            <RankList title="Weakest" muscles={muscles.weakest} />
          </div>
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
        </section>
      )}
      {data.workouts && <WorkoutsCard workouts={data.workouts} />}
    </>
  );
}

/** The Strength page with its chosen range and series, which only change what is shown. */
export function Strength({ data, units }: { data: StrengthPage; units: Units }) {
  const [range, setRange] = useState<RangeId>('90d');
  const [series, setSeries] = useState<RegionId>('overall');
  return <StrengthView data={data} units={units} range={range} series={series} onRange={setRange} onSeries={setSeries} />;
}
