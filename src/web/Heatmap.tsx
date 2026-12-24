import { useEffect, useRef, useState } from 'react';
import type { ActivityDay, ActivityYear } from '../server/analytics/activity';

const WEEKDAYS = ['M', '', 'W', '', 'F', '', ''];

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

/** Weeks as columns of seven days, Monday first; the newest week may be short. */
function weeksOf(days: ActivityDay[]): ActivityDay[][] {
  const weeks: ActivityDay[][] = [];
  for (let i = 0; i < days.length; i += 7) weeks.push(days.slice(i, i + 7));
  return weeks;
}

/**
 * The trailing 52 weeks of training, one square per day shaded by its minutes, with this week's,
 * month's and year's workout counts. Choosing a day lists its workouts. Absent with no workout source.
 */
export function Heatmap({ activity, initialDay }: { activity: ActivityYear | null; initialDay?: string }) {
  const [selected, setSelected] = useState<string | null>(initialDay ?? null);
  const scroller = useRef<HTMLDivElement>(null);
  // Show the newest weeks first when the grid is wider than the card (a phone).
  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, []);
  if (!activity) return null;

  const weeks = weeksOf(activity.days);
  const chosen = activity.days.find((d) => d.day === selected);
  const { week, month, year } = activity.counts;
  return (
    <section className="card heatmap" aria-label="Activity">
      <div className="heatmap-head">
        <h2 className="label">Activity</h2>
        <p className="heatmap-counts">{`${week} this week · ${month} this month · ${year} this year`}</p>
      </div>
      <div className="heatmap-scroll" ref={scroller}>
        <div className="heatmap-grid">
          <div className="heatmap-week heatmap-weekdays" aria-hidden="true">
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
                {days.map((d) => (
                  <button
                    key={d.day}
                    type="button"
                    className={`day l${d.level}`}
                    aria-label={`${dayName(d.day)}: ${d.minutes} min, ${plural(d.workouts.length, 'workout')}`}
                    aria-pressed={selected === d.day}
                    onClick={() => setSelected((s) => (s === d.day ? null : d.day))}
                  />
                ))}
              </div>
            );
          })}
        </div>
      </div>
      {chosen && (
        <div className="heatmap-chosen">
          <h3 className="label">{dayName(chosen.day)}</h3>
          {chosen.workouts.length === 0 ? (
            <p className="tag">No workouts</p>
          ) : (
            <ul className="heatmap-day">
              {chosen.workouts.map((w) => (
                <li key={`${w.source.id}-${w.startedAt}`}>
                  <span className="heatmap-workout">{w.label}</span>
                  <span className="tag">{w.source.label}</span>
                  <span className="tag">{`${time(w.startedAt)} · ${w.minutes} min`}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
