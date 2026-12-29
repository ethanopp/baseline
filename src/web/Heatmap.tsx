import { type FocusEvent, type KeyboardEvent, type PointerEvent, type ReactNode, useCallback, useRef, useState } from 'react';
import type { ActivityDay, ActivityYear } from '../server/analytics/activity';
import { ChartTip, type TipPoint, tipLabel } from './ChartTip';

const WEEKDAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

/** A server-local YYYY-MM-DD as a calendar date, read the same way in any browser time zone. */
function calendarDate(day: string): Date {
  const [y = 0, m = 1, d = 1] = day.split('-').map(Number);
  return new Date(y, m - 1, d);
}

const dayName = (day: string) =>
  calendarDate(day).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
const monthName = (day: string) => calendarDate(day).toLocaleDateString('en-GB', { month: 'short' });
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** A day's values, as its tip shows them and its button is labelled: the day, minutes and workouts. */
const dayTip = (d: ActivityDay): Pick<TipPoint, 'title' | 'lines'> => ({
  title: dayName(d.day),
  lines: [`${d.minutes} min`, plural(d.workouts.length, 'workout')],
});

/**
 * Each week column's month label: the first column's month, then a month wherever a column's first
 * day is in a different month from the column before. When the second column already starts a new
 * month, the first column's month has a single week in view and its name would run into the next
 * one, so it stays blank.
 */
export function monthLabels(weeks: readonly ActivityDay[][]): string[] {
  const months = weeks.map((w) => (w[0] ? monthName(w[0].day) : ''));
  return months.map((m, i) => {
    if (i === 0) return months[1] !== undefined && months[1] !== m ? '' : m;
    return m !== months[i - 1] ? m : '';
  });
}

/** A day's pages in the workout sheet: its workouts that have a sheet, earliest first. */
export function dayPages(day: ActivityDay | undefined): { id: string; name: string }[] {
  return (day?.workouts ?? []).filter((w) => w.opens).map((w) => ({ id: w.id, name: w.label }));
}

/**
 * Keeps the newest weeks in view when the grid is wider than the card (a phone): pinned to the right
 * end now, and again whenever the scroller or its grid is resized, while the person is still at that
 * end. Once they scroll or move back, a resize leaves them where they are. On a card wide enough for
 * every week there is nothing to scroll, and nothing changes.
 */
function pinNewest(el: HTMLDivElement): () => void {
  let atEnd = true;
  const pin = () => {
    if (atEnd) el.scrollLeft = el.scrollWidth;
  };
  const onScroll = () => {
    atEnd = el.scrollLeft + el.clientWidth >= el.scrollWidth - 1;
  };
  pin();
  el.addEventListener('scroll', onScroll, { passive: true });
  const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(pin);
  observer?.observe(el);
  if (el.firstElementChild) observer?.observe(el.firstElementChild);
  return () => {
    observer?.disconnect();
    el.removeEventListener('scroll', onScroll);
  };
}

/** Weeks as columns of seven days, Sunday first; the newest week may be short. */
function weeksOf(days: ActivityDay[]): ActivityDay[][] {
  const weeks: ActivityDay[][] = [];
  for (let i = 0; i < days.length; i += 7) weeks.push(days.slice(i, i + 7));
  return weeks;
}

/**
 * The trailing 52 weeks of training, one square per day shaded by its minutes, with `figures` (the
 * Overview gives the last 30 days' tiles) beside the grid, or above it when the card is narrow.
 * Choosing a day with a workout that has a sheet opens it (`onOpenDay`), paging through that day's
 * workouts (`dayPages`); a day without one opens nothing. On a card narrower than the 52 weeks it
 * scrolls, kept at the newest week (`pinNewest`), and the weekday labels stay at the card's left
 * edge while it scrolls. Absent with no workout source.
 */
export function Heatmap({
  activity,
  figures,
  onOpenDay,
}: {
  activity: ActivityYear | null;
  figures?: ReactNode;
  /** A day with pages was chosen. */
  onOpenDay?: (day: string) => void;
}) {
  // The one day in the Tab order (a roving tabindex): the last one chosen or moved to, else today.
  const [focused, setFocused] = useState<string | null>(null);
  // The scroller, which `move` scrolls and `pinNewest` keeps at the newest weeks.
  const scroller = useRef<HTMLDivElement | null>(null);
  const scrollerRef = useCallback((el: HTMLDivElement | null) => {
    scroller.current = el;
    if (!el) return undefined;
    const unpin = pinNewest(el);
    return () => {
      scroller.current = null;
      unpin();
    };
  }, []);
  // The day whose values show, placed over the grid from its button's position in the card.
  const body = useRef<HTMLDivElement>(null);
  const [tip, setTip] = useState<{ point: TipPoint; width: number } | null>(null);
  if (!activity) return null;

  const all = activity.days;
  const weeks = weeksOf(all);
  const months = monthLabels(weeks);
  const showTip = (d: ActivityDay) => (e: PointerEvent<HTMLButtonElement> | FocusEvent<HTMLButtonElement>) => {
    const box = body.current?.getBoundingClientRect();
    if (!box) return;
    const r = e.currentTarget.getBoundingClientRect();
    setTip({ point: { x: r.left + r.width / 2 - box.left, y: r.top - box.top, ...dayTip(d) }, width: box.width });
  };
  const hideTip = () => setTip(null);
  // A finger lifting also leaves; only a mouse leaving hides the tip (a tap's stays until focus moves).
  const leave = (e: PointerEvent<HTMLButtonElement>) => {
    if (e.pointerType === 'mouse') hideTip();
  };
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
      <div className="heatmap-body" ref={body}>
        <div className="heatmap-scroll" ref={scrollerRef}>
          <div className="heatmap-grid" onKeyDown={move}>
            <div className="heatmap-week heatmap-labels" aria-hidden="true">
              <span className="heatmap-month" />
              {WEEKDAYS.map((d, i) => (
                <span key={i} className="day-label">
                  {d}
                </span>
              ))}
            </div>
            {weeks.map((days, i) => {
              const first = days[0]?.day ?? '';
              return (
                <div key={first} className="heatmap-week">
                  <span className="heatmap-month" aria-hidden="true">
                    {months[i]}
                  </span>
                  {days.map((d, j) => (
                    <button
                      key={d.day}
                      type="button"
                      className={`day l${d.level}`}
                      aria-label={tipLabel(dayTip(d))}
                      tabIndex={i * 7 + j === tabbable ? 0 : -1}
                      onClick={() => {
                        setFocused(d.day);
                        if (dayPages(d).length > 0) onOpenDay?.(d.day);
                      }}
                      onPointerEnter={showTip(d)}
                      onPointerLeave={leave}
                      onFocus={showTip(d)}
                      onBlur={hideTip}
                    />
                  ))}
                </div>
              );
            })}
          </div>
        </div>
        {figures && <div className="heatmap-side">{figures}</div>}
        <ChartTip point={tip?.point ?? null} width={tip?.width ?? 0} />
      </div>
    </section>
  );
}
