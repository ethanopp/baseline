import { describe, expect, test } from 'bun:test';
import { renderToString } from 'react-dom/server';
import type { CardioRangeId, CardioSignal, CardioSignals } from '../server/analytics/cardio';
import { CardioSignalsView } from './CardioSignals';

const ranges: CardioSignals['ranges'] = [
  { id: '30d', label: '30 days', since: '2026-11-28' },
  { id: '90d', label: '90 days', since: '2026-09-29' },
  { id: '1y', label: '1 year', since: '2025-12-28' },
];

const signal = (s: Partial<CardioSignal> & Pick<CardioSignal, 'id' | 'label' | 'unit' | 'tone'>): CardioSignal => ({
  source: null,
  latest: 0,
  points: [
    { day: '2026-11-01', value: 1 },
    { day: '2026-12-27', value: 2 },
  ],
  change: { '30d': null, '90d': null, '1y': null },
  ...s,
});

const data = (vo2Max: CardioSignals['vo2Max']): CardioSignals => ({
  ranges,
  signals: [
    signal({
      id: 'restingHeartRate',
      label: 'Resting heart rate',
      unit: 'bpm',
      tone: 'inverted',
      latest: 52.4,
      source: { id: 'oura', label: 'Oura' },
      change: { '30d': -2, '90d': -5, '1y': -8 },
    }),
    signal({ id: 'hrv', label: 'HRV', unit: 'ms', tone: 'normal', latest: 44.6, change: { '30d': 3, '90d': 6, '1y': 12 } }),
  ],
  vo2Max,
});

const render = (d: CardioSignals, range: CardioRangeId = '90d') =>
  renderToString(<CardioSignalsView data={d} range={range} onRange={() => {}} />);

describe('the body signals card', () => {
  test('a chart per signal, its smoothed latest value and the source when named', () => {
    const html = render(data(null));
    expect(html).toContain('aria-label="Resting heart rate 4-week average over 90 days"');
    expect(html).toContain('aria-label="HRV 4-week average over 90 days"');
    expect(html).toMatch(/>52<span class="unit"> <!-- -->bpm/);
    expect(html).toMatch(/>45<span class="unit"> <!-- -->ms/);
    expect(html).toContain('from <!-- -->Oura');
  });

  test('a falling resting heart rate and a rising HRV both read as improvements', () => {
    const html = render(data(null));
    expect(html).toContain('<p class="change down inverted">▼ 5% over 90 days</p>');
    expect(html).toContain('<p class="change up">▲ 6% over 90 days</p>');
  });

  test('the range chooses the change shown', () => {
    const html = render(data(null), '1y');
    expect(html).toContain('▼ 8% over 1 year');
    expect(html).not.toContain('over 90 days');
  });

  test('VO2 max shows with readings, and leaves no trace without them', () => {
    const vo2 = { latest: { day: '2026-12-20', value: 44.25 }, change: { '30d': null, '90d': 4, '1y': null }, source: null };
    const html = render(data(vo2));
    expect(html).toContain('aria-label="VO2 max"');
    expect(html).toMatch(/>44\.3<span class="unit"> ml\/kg\/min/);
    expect(html).toContain('<p class="change up">▲ 4% over 90 days</p>');
    expect(render(data(null))).not.toContain('VO2');
  });
});
