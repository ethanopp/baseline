import { type KeyboardEvent, useRef, useState } from 'react';
import type { CardioEffort, EffortStatus, EffortWeek } from '../server/analytics/cardio';
import { niceStep, smoothPath } from './chart';
import { Icon } from './Icon';
import { ShowAllButton, useShortList } from './ShortList';
import { formatDay, formatMinutes } from './units';

/** The range choices: how many of the latest weeks each shows. 6 months is every week the server sends. */
const RANGES = [
  { id: '1m', label: '1 month', weeks: 4 },
  { id: '3m', label: '3 months', weeks: 13 },
  { id: '6m', label: '6 months', weeks: Number.POSITIVE_INFINITY },
] as const;
type RangeId = (typeof RANGES)[number]['id'];

const STATUS_TEXT: Record<EffortStatus, string> = {
  above: 'Above your usual range',
  within: 'Within your usual range',
  below: 'Below your usual range',
};

const weekText = (w: EffortWeek) => `${formatDay(w.start)} – ${formatDay(w.end)}`;
const whole = (n: number) => String(Math.round(n));

// The chart's drawing box; the SVG scales to the card's width.
const W = 320;
const H = 150;
const PAD = { left: 8, right: 36, top: 10, bottom: 10 };

const bpm = (hr: number | null) => (hr === null ? '—' : `${Math.round(hr)} bpm`);
/** The browser-local day a workout started, as "Jun 8". */
const workoutDay = (iso: string) => {
  const d = new Date(iso);
  return formatDay(`${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`);
};

/**
 * The weekly cardio effort trend: a line over the person's usual range and a week chosen by click
 * or keyboard, the latest at first. Choosing a week opens its cardio workouts; choosing it again
 * closes them (`initialWeek`, a week's start, opens one). Every figure comes from the server as given.
 */
export function CardioEffortCard({ data, initialWeek }: { data: CardioEffort; initialWeek?: string }) {
  const [rangeId, setRangeId] = useState<RangeId>('1m');
  const [picked, setPicked] = useState(() => {
    const i = data.weeks.findIndex((w) => w.start === initialWeek);
    return i === -1 ? data.weeks.length - 1 : i;
  });
  // The week whose workouts are listed; none until one is chosen.
  const [openWeek, setOpenWeek] = useState<string | null>(initialWeek ?? null);
  const targets = useRef<(SVGRectElement | null)[]>([]);

  const count = Math.min(RANGES.find((r) => r.id === rangeId)?.weeks ?? data.weeks.length, data.weeks.length);
  const offset = data.weeks.length - count;
  const weeks = data.weeks.slice(offset);
  // A choice outside the range falls back to the latest week.
  const selected = picked >= offset && picked < data.weeks.length ? picked - offset : count - 1;
  const week = weeks[selected];
  const workouts = useShortList(week?.workouts ?? [], week?.start ?? '');
  const maxHrNote = data.needsMaxHeartRate && (
    <p className="note">Set your max heart rate or birthday in Settings to score workouts from heart rate.</p>
  );
  if (!week)
    return (
      <section className="card cardio" aria-label="Cardio effort">
        <h2 className="label">Cardio effort</h2>
        {maxHrNote}
      </section>
    );

  const top = Math.max(1, ...weeks.flatMap((w) => [w.effort, w.range?.high ?? 0]));
  const step = niceStep(top / 3);
  const yMax = Math.ceil(top / step) * step;
  const ticks = Array.from({ length: Math.round(yMax / step) + 1 }, (_, i) => i * step);
  const plotW = W - PAD.left - PAD.right;
  const slot = plotW / count;
  const x = (i: number) => PAD.left + slot * (i + 0.5);
  const y = (v: number) => PAD.top + (H - PAD.top - PAD.bottom) * (1 - v / yMax);

  // The band breaks where a week has no usual range yet.
  const bands: number[][] = [];
  weeks.forEach((w, i) => {
    const last = bands.at(-1);
    if (!w.range) return;
    if (last && last.at(-1) === i - 1) last.push(i);
    else bands.push([i]);
  });
  const bandPoints = (b: number[]) => {
    const edge = (side: 'low' | 'high') => (i: number) => `${x(i)},${y(weeks[i]?.range?.[side] ?? 0)}`;
    return [...b.map(edge('high')), ...[...b].reverse().map(edge('low'))].join(' ');
  };

  // Choosing a week opens its list, or closes it when it is the one open.
  const choose = (i: number) => {
    const start = weeks[i]?.start ?? null;
    setPicked(offset + i);
    setOpenWeek((open) => (open === start ? null : start));
  };
  // Moving to a week keeps the list open, now on that week, if it was open.
  const move = (i: number) => {
    const start = weeks[i]?.start ?? null;
    setPicked(offset + i);
    setOpenWeek((open) => (open === null ? null : start));
  };
  const onKey = (i: number) => (e: KeyboardEvent<SVGRectElement>) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      choose(i);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      const next = Math.min(count - 1, Math.max(0, i + (e.key === 'ArrowLeft' ? -1 : 1)));
      move(next);
      targets.current[next]?.focus();
    }
  };

  return (
    <section className="card cardio" aria-label="Cardio effort">
      <div className="cardio-top">
        <h2 className="label">Cardio effort</h2>
        <div className="segmented" role="group" aria-label="Range">
          {RANGES.map((r) => (
            <button key={r.id} type="button" aria-pressed={r.id === rangeId} onClick={() => setRangeId(r.id)}>
              {r.label}
            </button>
          ))}
        </div>
      </div>
      {maxHrNote}
      <div className="cardio-head">
        <div>
          <p className="cardio-value">{whole(week.effort)}</p>
          <p className="note">{weekText(week)}</p>
        </div>
        <div className="cardio-usual">
          <p className="note">
            {week.range ? `Usual ${whole(week.range.low)}–${whole(week.range.high)}` : 'Usual range after 12 weeks'}
          </p>
          {week.status && <p className="cardio-status">{STATUS_TEXT[week.status]}</p>}
        </div>
      </div>
      <svg
        className="cardio-chart"
        viewBox={`0 0 ${W} ${H}`}
        width="100%"
        role="group"
        aria-label={`Weekly cardio effort over the last ${count} weeks`}
      >
        {ticks.map((t) => (
          <g key={t}>
            <line className="grid" x1={PAD.left} x2={W - PAD.right} y1={y(t)} y2={y(t)} />
            <text className="axis" x={W - PAD.right + 6} y={y(t)} dominantBaseline="middle">
              {whole(t)}
            </text>
          </g>
        ))}
        {bands.map((b) => (
          <polygon key={b[0]} className="band" points={bandPoints(b)} />
        ))}
        <path className="line" d={smoothPath(weeks.map((w, i) => [x(i), y(w.effort)]))} />
        <line className="marker" x1={x(selected)} x2={x(selected)} y1={PAD.top} y2={H - PAD.bottom} />
        <circle className="dot" cx={x(selected)} cy={y(week.effort)} r={4} />
        {weeks.map((w, i) => (
          <rect
            key={w.start}
            ref={(el) => {
              targets.current[i] = el;
            }}
            className="week-target"
            x={x(i) - slot / 2}
            y={0}
            width={slot}
            height={H}
            tabIndex={0}
            role="button"
            aria-pressed={i === selected}
            aria-label={`${weekText(w)}: ${whole(w.effort)}`}
            onClick={() => choose(i)}
            onKeyDown={onKey(i)}
          />
        ))}
      </svg>
      {openWeek === week.start && (
        <>
          {week.workouts.length === 0 ? (
            <p className="note">No cardio workouts this week</p>
          ) : (
            <ul className="cardio-workouts">
              {workouts.rows.map((w) => (
                <li key={w.id}>
                  <span className="cardio-workout-icon">
                    <Icon name="cardio" />
                  </span>
                  <div className="cardio-workout-name">
                    <span>{w.name}</span>
                    <span className="note">{`${workoutDay(w.startedAt)} · ${w.sourceLabel}`}</span>
                  </div>
                  <span className="note">{formatMinutes(w.durationS)}</span>
                  <span className="note">{bpm(w.avgHr)}</span>
                  <span className={w.effort === null ? 'chip empty' : 'chip'}>
                    {w.effort === null ? '—' : whole(w.effort)}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <ShowAllButton hidden={workouts.hidden} count={week.workouts.length} onClick={workouts.showAll} />
        </>
      )}
    </section>
  );
}
