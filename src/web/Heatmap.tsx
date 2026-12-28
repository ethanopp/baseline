import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import type { ActivityDay, ActivityYear } from '../server/analytics/activity';
import { ShowAllButton, useShortList } from './ShortList';

const WEEKDAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

/** A server-local YYYY-MM-DD as a calendar date, read the same way in any browser time zone. */
function calendarDate(day: string): Date {
  const [y = 0, m = 1, d = 1] = day.split('-').map(Number);
  return new Date(y, m - 1, d);
}

const dayName = (day: string) =>
  calendarDate(day).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
const monthName = (day: string) => calendarDate(day).toLocaleDateString('en-GB', { month: 'short' });
const time = (at: string) => new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** Weeks as columns of seven days, Sunday first; the newest week may be short. */
function weeksOf(days: ActivityDay[]): ActivityDay[][] {
  const weeks: ActivityDay[][] = [];
  for (let i = 0; i < days.length; i += 7) weeks.push(days.slice(i, i + 7));
  return weeks;
}

/**
 * The trailing 52 weeks of training, one square per day shaded by its minutes, with `figures` (the
 * Overview gives the last 30 days' tiles) beside the grid, or above it when the card is narrow.
 * Choosing a day lists its workouts. Absent with no workout source.
 */
export function Heatmap({
  activity,
  figures,
  initialDay,
}: {
  activity: ActivityYear | null;
  figures?: ReactNode;
  initialDay?: string;
}) {
  const [selected, setSelected] = useState<string | null>(initialDay ?? null);
  // The one day in the Tab order (a roving tabindex): the last one chosen or moved to, else today.
  const [focused, setFocused] = useState<string | null>(initialDay ?? null);
  const scroller = useRef<HTMLDivElement>(null);
  // Show the newest weeks first when the grid is wider than the card (a phone).
  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, []);
  const chosen = activity?.days.find((d) => d.day === selected);
  const workouts = useShortList(chosen?.workouts ?? [], selected ?? '');
  if (!activity) return null;

  const all = activity.days;
  const weeks = weeksOf(all);
  const at = all.findIndex((d) => d.day === focused);
  const tabbable = at === -1 ? all.length - 1 : at;

  // Left/Right move a week, Up/Down a weekday within the week; the moved-to day takes focus.
  const move = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = { ArrowLeft: -7, ArrowRight: 7, ArrowUp: -1, ArrowDown: 1 }[e.key];
    if (step === undefined) return;
    e.preventDefault();
    const to = tabbable + step;
    const sameWeek = Math.abs(step) === 7 || Math.floor(to / 7) === Math.floor(tabbable / 7);
    const target = all[to];
    if (!target || !sameWeek) return;
    setFocused(target.day);
    const button = scroller.current?.querySelectorAll<HTMLButtonElement>('button.day')[to];
    button?.focus();
    button?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };
  return (
    <section className="card heatmap" aria-label="Activity">
      <div className="heatmap-head">
        <h2 className="label">Activity</h2>
      </div>
      <div className="heatmap-body">
        <div className="heatmap-scroll" ref={scroller}>
          <div className="heatmap-grid" onKeyDown={move}>
            <div className="heatmap-week" aria-hidden="true">
              <span className="heatmap-month" />
              {WEEKDAYS.map((d, i) => (
                <span key={i} className="day-label">
                  {d}
                </span>
              ))}
            </div>
            {weeks.map((days, i) => {
              const first = days[0]?.day ?? '';
              const prev = weeks[i - 1]?.[0]?.day;
              return (
                <div key={first} className="heatmap-week">
                  <span className="heatmap-month" aria-hidden="true">
                    {prev && monthName(prev) !== monthName(first) ? monthName(first) : ''}
                  </span>
                  {days.map((d, j) => (
                    <button
                      key={d.day}
                      type="button"
                      className={`day l${d.level}`}
                      aria-label={`${dayName(d.day)}: ${d.minutes} min, ${plural(d.workouts.length, 'workout')}`}
                      aria-pressed={selected === d.day}
                      tabIndex={i * 7 + j === tabbable ? 0 : -1}
                      onClick={() => {
                        setFocused(d.day);
                        setSelected((s) => (s === d.day ? null : d.day));
                      }}
                    />
                  ))}
                </div>
              );
            })}
          </div>
        </div>
        {figures && <div className="heatmap-side">{figures}</div>}
      </div>
      {chosen && (
        <div className="heatmap-chosen">
          <h3 className="label">{dayName(chosen.day)}</h3>
          {chosen.workouts.length === 0 ? (
            <p className="tag">No workouts</p>
          ) : (
            <ul className="heatmap-day">
              {workouts.rows.map((w) => (
                <li key={`${w.source.id}-${w.startedAt}`}>
                  <span className="heatmap-workout">{w.label}</span>
                  <span className="tag">{w.source.label}</span>
                  <span className="tag">{`${time(w.startedAt)} · ${w.minutes} min`}</span>
                </li>
              ))}
            </ul>
          )}
          <ShowAllButton hidden={workouts.hidden} count={chosen.workouts.length} onClick={workouts.showAll} />
        </div>
      )}
    </section>
  );
}
