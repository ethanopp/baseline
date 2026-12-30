import { useState } from 'react';
import type { Attempt, RepeatedWorkout } from '../server/analytics/cardio';
import type { CardRange, RangeId } from '../server/analytics/ranges';
import type { Units } from '../server/settings';
import { seriesTone } from './chart';
import { YOUR_WORKOUTS_VISIBLE_ROWS } from './layout';
import { ShowAllButton, useShortList } from './ShortList';
import { TrendChart } from './TrendChart';
import { formatDay, formatMinutes, formatPace } from './units';

type Measure = RepeatedWorkout['measure'];

/** A value at a row's measure: output as History shows it, pace in the person's units, heart rate without a measure. */
const shown = (v: number, measure: Measure, units: Units) =>
  measure === 'output' ? `${Math.round(v)} kJ` : measure === 'pace' ? formatPace(v, units) : `${Math.round(v)} bpm`;

/** An attempt's figure: its value, or without a measure its time and heart rate; a dash when it has none. */
const figure = (a: Attempt | null, measure: Measure, units: Units) => {
  if (!a) return '—';
  if (measure === null) return a.avgHr === null ? formatMinutes(a.durationS) : `${formatMinutes(a.durationS)} · ${a.avgHr} bpm`;
  return a.value === null ? '—' : shown(a.value, measure, units);
};

const trendText = (t: RepeatedWorkout['trend']) =>
  t === null ? '—' : `${t.change > 0 ? '▲ ' : t.change < 0 ? '▼ ' : ''}${t.change > 0 ? '+' : ''}${t.change}%`;

function Figure({ label, value, className }: { label: string; value: string; className?: string }) {
  return (
    <span className={className ? `your-workouts-figure ${className}` : 'your-workouts-figure'}>
      <span className="note">{label}</span>
      <span>{value}</span>
    </span>
  );
}

/**
 * The open row: the attempts in the page's range on the shared chart, the best ringed when it is one
 * of them, and the best's name, which opens its sheet when it has one. Without a measure it charts average heart rate.
 */
function Attempts({ w, units, range, onOpen }: { w: RepeatedWorkout; units: Units; range: CardRange; onOpen: (id: string) => void }) {
  const points = w.attempts.flatMap((a) => {
    const value = w.measure === null ? a.avgHr : a.value;
    return value === null ? [] : [{ day: a.day, value }];
  });
  const inRange = (day: string) => range.since === null || day >= range.since;
  const { best } = w;
  return (
    <div className="your-workouts-open">
      {points.length === 0 ? (
        <p className="note">No attempt has a value to chart</p>
      ) : (
        <TrendChart
          lines={[{ key: w.key, label: `${w.label} · ${w.lengthLabel}`, tone: seriesTone(0), points: points.filter((p) => inRange(p.day)) }]}
          label={`${w.label} · ${w.lengthLabel} attempts over ${range.label.toLowerCase()}`}
          format={(v) => shown(v, w.measure, units)}
          minStep={w.measure === 'pace' ? 0.001 : 1}
          marks={best && best.value !== null && inRange(best.day) ? [{ day: best.day, value: best.value, label: `Best: ${shown(best.value, w.measure, units)}` }] : []}
        />
      )}
      {w.measure === 'pace' && <p className="note">Lower is faster</p>}
      {best && (
        <p className="note">
          {'Best: '}
          {best.opens ? (
            <button type="button" className="text-button" onClick={() => onOpen(best.id)}>
              {best.name}
            </button>
          ) : (
            <span>{best.name}</span>
          )}
          {` · ${formatDay(best.day)}`}
        </p>
      )}
    </div>
  );
}

/**
 * Your workouts: one row per repeated workout (a type at one length), as the server built them,
 * with how often it was done, the latest, the best and the best before it, the trend and the
 * average heart rate, over all time. A row opens to chart its attempts in the page's range; one is
 * open at a time (`initialOpen`, a row's key, at first). A long list is cut (`useShortList`).
 */
export function YourWorkoutsCard({
  workouts,
  ranges,
  range: rangeId,
  units,
  onOpen,
  initialOpen,
}: {
  workouts: readonly RepeatedWorkout[];
  ranges: readonly CardRange[];
  range: RangeId;
  units: Units;
  onOpen: (id: string) => void;
  initialOpen?: string;
}) {
  const { rows, hidden, showAll } = useShortList(workouts, 'your-workouts', YOUR_WORKOUTS_VISIBLE_ROWS);
  const [open, setOpen] = useState<string | null>(initialOpen ?? null);
  const range = ranges.find((r) => r.id === rangeId);
  return (
    <section className="card cardio" aria-label="Your workouts">
      <h2 className="label">Your workouts</h2>
      <ul className="your-workouts">
        {rows.map((w) => (
          <li key={w.key}>
            <button
              type="button"
              className="your-workouts-row"
              aria-expanded={open === w.key}
              onClick={() => setOpen((o) => (o === w.key ? null : w.key))}
            >
              <span className="your-workouts-what">{`${w.label} · ${w.lengthLabel}`}</span>
              <span className="your-workouts-times">{`${w.times}×`}</span>
              <span className="your-workouts-figures">
                <Figure label="Latest" value={figure(w.latest, w.measure, units)} />
                <Figure label="Best" value={figure(w.best, w.measure, units)} />
                <Figure label="Prev best" value={figure(w.previousBest, w.measure, units)} />
                <Figure label="Trend" value={trendText(w.trend)} className={w.trend ? `your-workouts-trend ${w.trend.direction}` : undefined} />
                <Figure label="Avg HR" value={w.avgHr === null ? '—' : `${w.avgHr} bpm`} />
              </span>
            </button>
            {open === w.key && range && <Attempts w={w} units={units} range={range} onOpen={onOpen} />}
          </li>
        ))}
      </ul>
      <ShowAllButton hidden={hidden} count={workouts.length} onClick={showAll} />
    </section>
  );
}
