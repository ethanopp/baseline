import { expect, test } from 'bun:test';
import { renderToString } from 'react-dom/server';
import { type HeartRateZones, heartRateZones } from '../server/analytics/cardio';
import { CARDIO_ZONES } from '../server/analytics/cardio-zones';
import { HeartRateZonesCard } from './CardioZones';

const text = (html: string) => html.replace(/<!-- -->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const render = (data: HeartRateZones) => renderToString(<HeartRateZonesCard data={data} />);
const zones = (seconds: number[]) => CARDIO_ZONES.map((z, i) => ({ from: z.from, seconds: seconds[i] ?? 0 }));

test('five zones, highest first, each with its time and share of the zoned time; then the time without heart rate', () => {
  const html = render({ since: '2026-11-28', zones: zones([600, 1200, 1800, 2400, 0]), noHeartRateS: 900, totalS: 6900 });
  expect(text(html)).toContain(
    'Heart rate zones Last 30 days 95%+ 0 min 0% 85–95% 40 min 40% 75–85% 30 min 30% 65–75% 20 min 20% Under 65% 10 min 10% 15 min of 115 min without heart rate',
  );
  // Bars in the accent's blues by zone, against the largest zone.
  expect(html).toContain('class="cardio-zone-bar zone-3" style="width:100%"');
  expect(html).toContain('class="cardio-zone-bar zone-0" style="width:25%"');
});

test('every minute covered says so', () => {
  expect(text(render({ since: '2026-11-28', zones: zones([60, 0, 0, 0, 0]), noHeartRateS: 0, totalS: 60 }))).toContain(
    'Every workout minute has heart rate',
  );
});

test('no max heart rate: a link to Settings instead of zones', () => {
  const html = render({ since: '2026-11-28', zones: null, noHeartRateS: 1800, totalS: 1800 });
  expect(html).toContain('href="#settings"');
  expect(text(html)).toContain('Set your max heart rate or birthday in Settings');
  expect(html).not.toContain('cardio-zone');
});

test('no cardio workouts in the 30 days: a note, no rows', () => {
  const html = render(heartRateZones([], { kind: 'max', bpm: 190 }, '2026-12-27'));
  expect(text(html)).toContain('No cardio workouts in the last 30 days');
  expect(html).not.toContain('cardio-zone');
});
