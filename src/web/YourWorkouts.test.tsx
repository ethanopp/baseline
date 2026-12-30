import { expect, test } from 'bun:test';
import { renderToString } from 'react-dom/server';
import type { Attempt, RepeatedWorkout } from '../server/analytics/cardio';
import { cardRanges, type RangeId } from '../server/analytics/ranges';
import type { Units } from '../server/settings';
import { YOUR_WORKOUTS_VISIBLE_ROWS as VISIBLE_ROWS } from './layout';
import { formatDay } from './units';
import { YourWorkoutsCard } from './YourWorkouts';

const attempt = (over: Partial<Attempt>): Attempt => ({
  id: 'peloton:p1',
  name: '30 min Climb Ride',
  day: '2026-12-03',
  startedAt: '2026-12-03T12:00:00.000Z',
  durationS: 1800,
  avgHr: 140,
  value: 300,
  opens: true,
  ...over,
});
const A1 = attempt({ id: 'p1', day: '2026-11-01', value: 280, avgHr: 138 });
const A2 = attempt({ id: 'p2', day: '2026-11-20', value: 412.4, avgHr: 145 });
const A3 = attempt({ id: 'p3', day: '2026-12-10', value: null, avgHr: 150 });
const RIDE: RepeatedWorkout = {
  key: 'cycling 30',
  type: 'cycling',
  label: 'Cycling',
  minutes: 30,
  lengthLabel: '30 min',
  measure: 'output',
  times: 3,
  avgHr: 144,
  attempts: [A1, A2, A3],
  latest: A3,
  best: A2,
  previousBest: A1,
  trend: { change: 47, direction: 'better' },
};
const RUN: RepeatedWorkout = {
  ...RIDE,
  key: 'running 30',
  type: 'running',
  label: 'Running',
  measure: 'pace',
  times: 2,
  attempts: [attempt({ id: 'u1', value: 0.3121, opens: false, name: 'Running' }), attempt({ id: 'u2', value: 0.31, opens: false, name: 'Running' })],
  latest: attempt({ id: 'u2', value: 0.31, opens: false, name: 'Running' }),
  best: attempt({ id: 'u2', value: 0.31, opens: false, name: 'Running' }),
  previousBest: attempt({ id: 'u1', value: 0.3121 }),
  trend: { change: -1, direction: 'steady' },
};
const WALK: RepeatedWorkout = {
  ...RIDE,
  key: 'walking 30',
  type: 'walking',
  label: 'Walking',
  measure: null,
  times: 2,
  avgHr: 104,
  attempts: [attempt({ id: 'w1', value: null, avgHr: 100 }), attempt({ id: 'w2', value: null, avgHr: 108, durationS: 1860 })],
  latest: attempt({ id: 'w2', value: null, avgHr: 108, durationS: 1860 }),
  best: null,
  previousBest: null,
  trend: null,
};

const text = (html: string) => html.replace(/<!-- -->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const render = (workouts: RepeatedWorkout[], units: Units = 'kg', initialOpen?: string, range: RangeId = '90d') =>
  renderToString(<YourWorkoutsCard workouts={workouts} ranges={cardRanges('2026-12-27')} range={range} units={units} onOpen={() => {}} initialOpen={initialOpen} />);

test('each row: type and length, times done, latest, best, previous best, trend and average heart rate', () => {
  const t = text(render([RIDE]));
  expect(t).toContain('Your workouts');
  expect(t).toContain('Cycling · 30 min 3× Latest — Best 412 kJ Prev best 280 kJ Trend ▲ +47% Avg HR 144 bpm');
  expect(render([RIDE])).toContain('class="your-workouts-figure your-workouts-trend better"');
});

test('pace follows the units setting', () => {
  expect(text(render([RUN], 'kg'))).toContain('Best 5:10 /km Prev best 5:12 /km Trend ▼ -1%');
  expect(text(render([RUN], 'lb'))).toContain('Best 8:19 /mi');
});

test('a row without a measure shows its time and heart rate, and no best', () => {
  expect(text(render([WALK]))).toContain('Walking · 30 min 2× Latest 31 min · 108 bpm Best — Prev best — Trend — Avg HR 104 bpm');
});

test('rows start closed; an open row charts the attempts with a value, its best ringed, and names the best', () => {
  const closed = render([RIDE, RUN]);
  expect(closed).not.toContain('trend-chart');
  expect(closed.match(/aria-expanded="false"/g)).toHaveLength(2);

  const open = render([RIDE, RUN], 'kg', RIDE.key);
  expect(open.match(/aria-expanded="true"/g)).toHaveLength(1);
  expect(open.match(/class="trend-chart"/g)).toHaveLength(1);
  // Two of the three attempts have a value: a line through two points (one curve), and the best's ring.
  expect(open.match(/<path class="line" d="([^"]+)"/)?.[1]?.match(/C/g)).toHaveLength(1);
  expect(open.match(/class="mark"/g)).toHaveLength(1);
  expect(text(open)).toContain('Best: 412 kJ');
  expect(text(open)).toContain(`Best: 30 min Climb Ride · ${formatDay('2026-11-20')}`);
  expect(open).toContain('<button type="button" class="text-button">30 min Climb Ride</button>');
});

test("the page's range chooses the attempts charted, and whether the best is ringed; the row's figures stay all time", () => {
  const rides = [['2025-01-05', 500], ['2026-02-01', 280], ['2026-10-20', 290], ['2026-12-10', 300]] as const;
  const attempts = rides.map(([day, value], i) => attempt({ id: `a${i}`, day, value }));
  const best = attempts[0] as Attempt;
  const at = (range: RangeId) => render([{ ...RIDE, attempts, latest: attempts[3] as Attempt, best }], 'kg', RIDE.key, range);
  const points = (html: string) => (/class="line" d="([^"]*)"/.exec(html)?.[1]?.match(/C/g)?.length ?? 0) + 1;
  expect((['30d', '90d', '1y', 'all'] as const).map((r) => points(at(r)))).toEqual([1, 2, 3, 4]);
  expect((['1y', 'all'] as const).map((r) => at(r).includes('class="mark"'))).toEqual([false, true]);
  for (const r of ['30d', 'all'] as const) {
    expect(at(r)).toContain('class="axis axis-date"');
    expect(text(at(r))).toContain('Best 500 kJ');
    expect(text(at(r))).toContain('Best: 30 min Climb Ride');
  }
});

test("an open pace row says lower is faster; the best's name opens only when it has a sheet", () => {
  const open = render([RUN], 'lb', RUN.key);
  expect(text(open)).toContain('Lower is faster');
  expect(text(open)).toContain('8:19 /mi');
  expect(open).toContain('<span>Running</span>');
  expect(open).not.toContain('class="text-button"');
});

test('an open row without a measure charts heart rate, with no ring', () => {
  const open = render([WALK], 'kg', WALK.key);
  expect(open).toContain('class="trend-chart"');
  expect(open).toContain(' bpm</text>');
  expect(open).not.toContain('class="mark"');
});

test(`the first ${VISIBLE_ROWS} rows, then Show all`, () => {
  const many = Array.from({ length: VISIBLE_ROWS + 2 }, (_, i) => ({ ...RIDE, key: `k${i}`, label: `Type ${i}` }));
  const html = render(many);
  expect(html.match(/<li/g)).toHaveLength(VISIBLE_ROWS);
  expect(text(html)).toContain(`Show all (${many.length})`);
  expect(text(render(many.slice(0, VISIBLE_ROWS)))).not.toContain('Show all');
});
