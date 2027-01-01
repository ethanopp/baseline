import { expect, test } from 'bun:test';
import { renderToString } from 'react-dom/server';
import { heartRateZones } from '../server/analytics/cardio';
import type { ZoneTime } from '../server/analytics/cardio-zones';
import { cardRanges, perRange, type RangeId } from '../server/analytics/ranges';
import { HeartRateZonesCard } from './CardioZones';

const text = (html: string) => html.replace(/<!-- -->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const ranges = cardRanges('2026-12-27');
const render = (z: ZoneTime, range: RangeId = '30d') =>
  renderToString(<HeartRateZonesCard data={{ ranges, heartRateZones: perRange(ranges, () => z) }} range={range} />);
// Made-up bounds in bpm, as the server sends them (a max heart rate of 183).
const BOUNDS = [0, 91, 109, 128, 146, 164];
const zones = (seconds: number[]) => BOUNDS.map((from, i) => ({ from, seconds: seconds[i] ?? 0 }));

test('six zones, highest first, each named with its bpm range, with its time and share of the zoned time; then the time without heart rate', () => {
  const html = render({ zones: zones([600, 1200, 1800, 2400, 0, 0]), noHeartRateS: 900, totalS: 6900 });
  expect(text(html)).toContain(
    'Heart rate zones Last 30 days Zone 5 164+ 0 min 0% Zone 4 146–163 0 min 0% Zone 3 128–145 40 min 40% Zone 2 109–127 30 min 30% Zone 1 91–108 20 min 20% Zone 0 under 91 10 min 10% 15 min of 115 min without heart rate',
  );
  // Bars in the accent's blues by zone, against the largest zone.
  expect(html).toContain('class="cardio-zone-bar zone-3" style="width:100%"');
  expect(html).toContain('class="cardio-zone-bar zone-0" style="width:25%"');
  expect(html).toContain('class="cardio-zone-bar zone-5" style="width:0%"');
});

test('no max heart rate: a link to Settings instead of zones', () => {
  const html = render({ zones: null, noHeartRateS: 1800, totalS: 1800 });
  expect(html).toContain('href="#settings"');
  expect(text(html)).toContain('Set your max heart rate or birthday in Settings');
  expect(html).not.toContain('cardio-zone');
});

test.each([
  ['30d', 'Last 30 days', 'No cardio workouts in the last 30 days'],
  ['90d', 'Last 90 days', 'No cardio workouts in the last 90 days'],
  ['all', 'All time', 'No cardio workouts yet'],
] as const)('no cardio workouts over %s: a note naming the period, no rows', (range, period, note) => {
  const none = heartRateZones([], { kind: 'max', bpm: 190 }, ranges, '2026-12-27');
  const html = renderToString(<HeartRateZonesCard data={{ ranges, heartRateZones: none }} range={range} />);
  expect(text(html)).toContain(`Heart rate zones ${period} ${note}`);
  expect(html).not.toContain('cardio-zone');
});
