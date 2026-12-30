import { describe, expect, test } from 'bun:test';
import { renderToString } from 'react-dom/server';
import type { CardioEffort, EffortWeek } from '../server/analytics/cardio';
import { cardRanges, type RangeId } from '../server/analytics/ranges';
import { CardioEffortCard, weekTip } from './CardioEffort';
import { tipLabel } from './ChartTip';

/** Server-local date `n` days after 2026-01-04 (a Sunday). */
const day = (n: number) => {
  const d = new Date(2026, 0, 4 + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** The ranges as seen on Jul 4, the last of the 26 weeks' days. */
const ranges = cardRanges(day(7 * 25 + 6));

function weeks(count: number): EffortWeek[] {
  return Array.from({ length: count }, (_, i) => ({
    start: day(7 * i),
    end: day(7 * i + 6),
    effort: 100 + i,
    range: i >= 12 ? { low: 210, high: 340 } : null,
    status: i >= 12 ? 'above' : null,
    inProgress: false,
    workouts: [],
  }));
}

function data(): CardioEffort {
  const all = weeks(26);
  const latest = all[25] as EffortWeek;
  all[25] = {
    ...latest,
    effort: 412.4,
    workouts: [
      {
        id: 'peloton:1',
        source: 'peloton',
        sourceLabel: 'Peloton',
        name: '45 min Ride',
        kind: 'cycling',
        startedAt: new Date(`${latest.start}T12:00:00`).toISOString(),
        workoutType: 'cardio',
        durationS: 2700,
        avgHr: 132,
        effort: 412.4,
        estimated: false,
      },
      {
        id: 'tonal:3',
        source: 'tonal',
        sourceLabel: 'Tonal',
        name: 'Full Body',
        kind: 'Strength',
        startedAt: new Date(`${latest.end}T09:00:00`).toISOString(),
        workoutType: 'strength',
        durationS: 1800,
        avgHr: null,
        effort: 19.5,
        estimated: true,
      },
      {
        id: 'oura:2',
        source: 'oura',
        sourceLabel: 'Oura',
        name: 'Walking',
        kind: 'walking',
        startedAt: new Date(`${latest.end}T12:00:00`).toISOString(),
        workoutType: 'cardio',
        durationS: 1800,
        avgHr: null,
        effort: null,
        estimated: false,
      },
    ],
  };
  return { ranges, weeks: all, needsMaxHeartRate: false };
}

describe('the cardio effort card', () => {
  const html = renderToString(<CardioEffortCard range="30d" data={data()} />);

  test("the latest week's value and dates, the usual range and the word", () => {
    expect(html).toContain('>412<');
    expect(html).toContain('Jun 28 – Jul 4');
    expect(html).toContain('Usual 210–340');
    expect(html).toContain('Above your usual range');
    expect(html).not.toContain('Settings');
    // No week's workouts are listed until a week is chosen.
    expect(html).not.toContain('cardio-workouts');
    expect(html).not.toContain('No workouts this week');
  });

  test('the week in progress reads "so far", with its usual range and workouts but no word', () => {
    const { weeks } = data();
    const current: EffortWeek = { ...(weeks[25] as EffortWeek), inProgress: true, status: null };
    const text = renderToString(
      <CardioEffortCard range="30d" data={{ ranges, weeks: [...weeks.slice(0, -1), current], needsMaxHeartRate: false }} initialWeek={current.start} />,
    );
    expect(text).toContain('<p class="note">Jun 28 – Jul 4 · so far</p>');
    expect(text).toContain('<p class="note">Usual 210–340</p>');
    expect(text).not.toMatch(/your usual range/);
    expect(text).toContain('45 min Ride');
    const targets = [...text.matchAll(/class="week-target"[^>]*aria-label="([^"]*)"/g)].map((m) => m[1]?.includes('so far'));
    expect(targets).toEqual([false, false, false, false, true]);
  });

  /** The week targets a range shows. */
  const targets = (range: RangeId, initialWeek?: string) =>
    renderToString(<CardioEffortCard data={data()} range={range} initialWeek={initialWeek} />).match(/<rect[^>]*class="week-target"[^>]*>/g) ?? [];

  test("the page's range chooses the weeks: every week with a day in it, all of them at all time; no control here", () => {
    // 30 days to Jul 4 start on Jun 5, in the week of May 31; 90 days on Apr 6, in that of Apr 5.
    expect((['30d', '90d', '1y', 'all'] as const).map((r) => targets(r).length)).toEqual([5, 13, 26, 26]);
    expect(targets('30d')[0]).toContain('May 31 – Jun 6');
    expect(html).not.toContain('aria-label="Range"');
    expect(html).not.toContain('segmented');
    expect(html).toMatch(/class="axis axis-date"[^>]*>Jun 28</);
  });

  test('the weeks are one Tab stop, the selected one; a week chosen out of the range falls back to the latest', () => {
    const stops = (ts: string[]) => ts.flatMap((t, i) => (t.includes('tabindex="0"') ? [i] : []));
    const pressed = (ts: string[]) => ts.flatMap((t, i) => (t.includes('aria-pressed="true"') ? [i] : []));
    for (const [ts, at] of [[targets('all'), 25], [targets('all', day(7 * 3)), 3], [targets('30d', day(7 * 3)), 4]] as const) {
      expect([stops(ts), pressed(ts)]).toEqual([[at], [at]]);
      expect(ts.filter((t) => t.includes('tabindex="-1"'))).toHaveLength(ts.length - 1);
      for (const t of ts) expect(t).toContain('role="button"');
    }
  });

  test("each week's target is labelled with the text its tip shows: dates, effort and usual range", () => {
    const latest = data().weeks[25] as EffortWeek;
    expect(weekTip(latest)).toEqual({ title: 'Jun 28 – Jul 4', lines: ['Effort 412', 'Usual 210–340'] });
    const targets = [...html.matchAll(/class="week-target"[^>]*aria-label="([^"]*)"/g)].map((m) => m[1]);
    expect(targets.at(-1)).toBe(tipLabel(weekTip(latest)));
    // Before 12 weeks a week has no usual range to show.
    expect(weekTip(weeks(1)[0] as EffortWeek).lines).toEqual(['Effort 100']);
  });

  test("a chosen week's workouts: icon, duration, heart rate, effort; another source's has none", () => {
    const html = renderToString(<CardioEffortCard range="30d" data={data()} initialWeek={day(7 * 25)} />);
    expect(html).toContain('45 min');
    expect(html).toContain('132 bpm');
    expect(html).toContain('<span class="chip">412</span>');
    expect(html).toContain('<span class="chip empty">—</span>');
    expect(html.match(/<span class="cardio-workout-icon"><svg/g)).toHaveLength(3);
  });

  test('a strength workout estimated from its length reads "Est." beside its score, with its own icon', () => {
    const html = renderToString(<CardioEffortCard range="30d" data={data()} initialWeek={day(7 * 25)} />);
    const chips = [...html.matchAll(/<span class="chip[^"]*">(.*?)<\/span>/g)].map((m) => m[1]?.replace(/<[^>]+>/g, ''));
    expect(chips).toEqual(['412', '20 Est.', '—']);
    const icons = [...html.matchAll(/<span class="cardio-workout-icon">(<svg.*?<\/svg>)<\/span>/g)].map((m) => m[1]);
    expect(icons[1]).not.toBe(icons[0]);
  });

  test('before 12 weeks there is no band and no word; an empty week says so', () => {
    const short: CardioEffort = { ranges: cardRanges(day(20)), weeks: weeks(3), needsMaxHeartRate: false };
    const text = renderToString(<CardioEffortCard range="30d" data={short} initialWeek={day(14)} />);
    expect(text).toContain('Usual range after 12 weeks');
    expect(text).not.toMatch(/your usual range/);
    expect(text).not.toContain('class="band"');
    expect(text).toContain('No workouts this week');
  });

  const MAX_HR_NOTE = 'Set your max heart rate or birthday in Settings to score workouts from heart rate.';

  test('without a max heart rate the chart says what to set', () => {
    const text = renderToString(<CardioEffortCard range="30d" data={{ ...data(), needsMaxHeartRate: true }} />);
    expect(text).toContain(MAX_HR_NOTE);
    expect(text).toContain('class="cardio-chart"');
  });

  test('nothing scored yet: the heading and the note, no chart', () => {
    const text = renderToString(<CardioEffortCard range="30d" data={{ ranges, weeks: [], needsMaxHeartRate: true }} />);
    expect(text).toContain('Cardio effort');
    expect(text).toContain(MAX_HR_NOTE);
    expect(text).not.toContain('<svg');
  });
});
