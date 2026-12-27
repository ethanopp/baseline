import { expect, test } from 'bun:test';
import { renderToString } from 'react-dom/server';
import { PERSONAL_BESTS, type PersonalBest } from '../server/analytics/cardio';
import type { Units } from '../server/settings';
import { PersonalBestsCard } from './CardioBests';
import { formatDay } from './units';

const best = (over: Partial<PersonalBest>): PersonalBest => ({
  key: 'cycling',
  label: 'Cycling',
  length: { by: 'minutes', value: 30, label: '30 min' },
  measure: 'output',
  value: 412.4,
  id: 'peloton:p1',
  name: '30 min Climb Ride',
  day: '2026-12-03',
  opens: true,
  ...over,
});
const RIDE = best({});
const RUN = best({
  key: 'running',
  label: 'Running',
  length: { by: 'km', value: 5, label: '5 km' },
  measure: 'pace',
  value: 0.3121,
  id: 'oura:o1',
  name: 'Running',
  day: '2026-11-20',
  opens: false,
});

const text = (html: string) => html.replace(/<!-- -->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const render = (bests: PersonalBest[], units: Units = 'kg') =>
  renderToString(<PersonalBestsCard bests={bests} units={units} onOpen={() => {}} />);

test('each best: its type and length, its value, its date and its name', () => {
  const t = text(render([RIDE, RUN]));
  expect(t).toContain(`Personal bests`);
  expect(t).toContain(`Cycling · 30 min 412 kJ 30 min Climb Ride ${formatDay('2026-12-03')}`);
  expect(t).toContain(`Running · 5 km 5:12 /km Running ${formatDay('2026-11-20')}`);
});

test('pace follows the units setting; the length keeps its name', () => {
  const t = text(render([RUN], 'lb'));
  expect(t).toContain('Running · 5 km 8:22 /mi');
});

test('a name is a button only when its workout has a sheet', () => {
  const html = render([RIDE, RUN]);
  expect(html).toContain('<button type="button" class="text-button">30 min Climb Ride</button>');
  expect(html).toContain('<span>Running</span>');
  expect(html.match(/<button/g)).toHaveLength(1);
});

test(`the first ${PERSONAL_BESTS.visibleRows} rows, then Show all`, () => {
  const many = Array.from({ length: PERSONAL_BESTS.visibleRows + 2 }, (_, i) => best({ key: `k${i}`, label: `Type ${i}` }));
  const html = render(many);
  expect(html.match(/<li/g)).toHaveLength(PERSONAL_BESTS.visibleRows);
  expect(text(html)).toContain(`Show all (${many.length})`);
  expect(text(render(many.slice(0, PERSONAL_BESTS.visibleRows)))).not.toContain('Show all');
});
