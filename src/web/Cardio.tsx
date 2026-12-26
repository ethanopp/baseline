import { useState } from 'react';
import type { CardioPage, CardioRangeId, CardioWeek, RecentCardio } from '../server/analytics/cardio';
import { niceStep } from './chart';
import { Bar } from './Strength';
import { formatDay, formatMinutes } from './units';

// The bar charts' drawing box; the SVG scales to the card's width.
const W = 320;
const H = 150;
const PAD = { left: 8, right: 8, top: 16, bottom: 18 };

const whole = (n: number) => String(Math.round(n));

/** A time as "3 h 20 min", or "45 min" under an hour. */
const hoursMinutes = (s: number) => {
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
};

/** The browser-local day a workout started, as "Jun 8". */
const workoutDay = (iso: string) => {
  const d = new Date(iso);
  return formatDay(`${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`);
};

/**
 * One bar per week, its value above it and every other week's start date below; a week with a
 * null value has no bar and no label. The last week is the one in progress, drawn faded.
 */
function WeekBars({ weeks, value, label }: { weeks: CardioWeek[]; value: (w: CardioWeek) => number | null; label: string }) {
  const top = Math.max(1, ...weeks.map((w) => value(w) ?? 0));
  const step = niceStep(top / 3);
  const yMax = Math.ceil(top / step) * step;
  const slot = (W - PAD.left - PAD.right) / weeks.length;
  const plotH = H - PAD.top - PAD.bottom;
  const y = (v: number) => PAD.top + plotH * (1 - v / yMax);
  return (
    <svg className="cardio-chart" viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={label}>
      <line className="grid" x1={PAD.left} x2={W - PAD.right} y1={H - PAD.bottom} y2={H - PAD.bottom} />
      {weeks.map((w, i) => {
        const v = value(w);
        const x = PAD.left + slot * i;
        const current = i === weeks.length - 1;
        return (
          <g key={w.start}>
            {v !== null && (
              <>
                <rect
                  className={current ? 'bar current' : 'bar'}
                  x={x + slot * 0.15}
                  y={y(v)}
                  width={slot * 0.7}
                  height={H - PAD.bottom - y(v)}
                  rx={2}
                />
                <text className="value" x={x + slot / 2} y={y(v) - 4} textAnchor="middle">
                  {whole(v)}
                </text>
              </>
            )}
            {(weeks.length - 1 - i) % 2 === 0 && (
              <text className="axis" x={x + slot / 2} y={H - 4} textAnchor="middle">
                {current ? 'This wk' : formatDay(w.start)}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}

function RecentRow({ w }: { w: RecentCardio }) {
  return (
    <li className="workout-row">
      <div className="workout-main">
        <p className="workout-name">{w.name}</p>
        <p className="workout-facts">
          <span className="chip">{w.discipline}</span>
          {w.durationS !== null && <span>{formatMinutes(w.durationS)}</span>}
          {w.distanceM !== null && <span>{`${(w.distanceM / 1000).toFixed(1)} km`}</span>}
          {w.avgHr !== null && <span>{`${Math.round(w.avgHr)} bpm`}</span>}
          {w.output !== null && <span>{`${whole(w.output)} kJ`}</span>}
        </p>
      </div>
      <div className="workout-when">
        <p>{workoutDay(w.startedAt)}</p>
        <span className="workout-source">{w.sourceLabel}</span>
      </div>
    </li>
  );
}

type CardioViewProps = { data: CardioPage; range: CardioRangeId; onRange: (id: CardioRangeId) => void };

/** The Cardio page for a chosen range; every figure comes from the server as given. */
export function CardioView({ data, range: rangeId, onRange }: CardioViewProps) {
  const range = data.ranges.find((r) => r.id === rangeId) ?? data.ranges[0];
  if (!range) return null;
  const disciplines = data.disciplines[range.id];
  const longest = disciplines[0]?.durationS ?? 0;
  return (
    <>
      <section className="card cardio" aria-label="Workouts per week">
        <h2 className="label">Workouts per week</h2>
        <WeekBars weeks={data.weeks} value={(w) => w.workouts} label={`Cardio workouts per week over the last ${data.weeks.length} weeks`} />
      </section>
      {data.hasOutput && (
        <section className="card cardio" aria-label="Output per week">
          <h2 className="label">Output per week (kJ)</h2>
          <WeekBars weeks={data.weeks} value={(w) => w.output} label={`Cardio output per week over the last ${data.weeks.length} weeks`} />
        </section>
      )}
      <section className="card cardio" aria-label="Time by discipline">
        <div className="strength-head">
          <h2 className="label">Time by discipline</h2>
          <select aria-label="Range" value={range.id} onChange={(e) => onRange(e.target.value as CardioRangeId)}>
            {data.ranges.map((r) => (
              <option key={r.id} value={r.id}>
                {r.label}
              </option>
            ))}
          </select>
        </div>
        {disciplines.length === 0 ? (
          <p className="note">No cardio workouts in this range</p>
        ) : (
          <ul className="strength-bars">
            {disciplines.map((d) => (
              <li key={d.key} className="strength-bar-row">
                <span className="strength-name">{d.label}</span>
                <Bar value={d.durationS} max={longest} />
                <span className="strength-value">{hoursMinutes(d.durationS)}</span>
                <span className="note">{`${d.workouts} workout${d.workouts === 1 ? '' : 's'}`}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="card cardio" aria-label="Recent cardio workouts">
        <h2 className="label">Recent cardio workouts</h2>
        {data.recent.length === 0 ? (
          <p className="note">No cardio workouts yet</p>
        ) : (
          <ul className="workout-list">
            {data.recent.map((w) => (
              <RecentRow key={w.id} w={w} />
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

export function Cardio({ data }: { data: CardioPage }) {
  const [range, setRange] = useState<CardioRangeId>('90d');
  return <CardioView data={data} range={range} onRange={setRange} />;
}
