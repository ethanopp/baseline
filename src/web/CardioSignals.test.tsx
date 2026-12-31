import { describe, expect, test } from 'bun:test';
import { renderToString } from 'react-dom/server';
import { type CardioSignal, cardioSignalFigures, type CardioSignals } from '../server/analytics/cardio';
import type { RangeId } from '../server/analytics/ranges';
import { CardioSignalsCard } from './CardioSignals';

const ranges: CardioSignals['ranges'] = [
  { id: '30d', label: '30 days', since: '2026-11-28' },
  { id: '90d', label: '90 days', since: '2026-09-29' },
  { id: '1y', label: '1 year', since: '2025-12-28' },
  { id: 'all', label: 'All time', since: null },
];

const signal = ({ latest, ...s }: Partial<CardioSignal> & Pick<CardioSignal, 'id' | 'label' | 'unit' | 'tone'> & { latest: number }): CardioSignal => ({
  source: null,
  points: [
    { day: '2025-02-01', value: 4, range: null },
    { day: '2026-03-01', value: 3, range: { low: 1, high: 5 } },
    { day: '2026-11-01', value: 1, range: null },
    { day: '2026-12-27', value: latest, range: null },
  ],
  change: { '30d': null, '90d': null, '1y': null, all: null },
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
      change: { '30d': -2, '90d': -5, '1y': -8, all: -9 },
    }),
    signal({ id: 'hrv', label: 'HRV', unit: 'ms', tone: 'normal', latest: 44.6, change: { '30d': 3, '90d': 6, '1y': 12, all: 15 } }),
  ],
  vo2Max,
});

const render = (d: CardioSignals, range: RangeId = '90d') => renderToString(<CardioSignalsCard data={d} range={range} />);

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
    expect(render(data(null), 'all')).toContain('▼ 9% since first reading');
  });

  test('the range chooses the points of both charts, and there is no control here', () => {
    // A line's curves, one fewer than its points; one point has no line.
    const points = (range: RangeId) => {
      const html = render(data(null), range);
      expect(html).not.toMatch(/<select|<button/);
      return html.split('class="trend-chart"').slice(1).map((c) => (/class="line" d="([^"]*)"/.exec(c)?.[1]?.match(/C/g)?.length ?? 0) + 1);
    };
    expect((['30d', '90d', '1y', 'all'] as const).map(points)).toEqual([[1, 1], [2, 2], [3, 3], [4, 4]]);
  });

  test('each chart has its usual range as a band, which the note names only while one is in view', () => {
    const year = render(data(null), '1y');
    expect(year.match(/class="band"/g)).toHaveLength(2);
    expect(year).toContain('4-week average · band: your usual range');
    const month = render(data(null), '30d');
    expect(month).not.toContain('class="band"');
    expect(month).toContain('4-week average');
    expect(month).not.toContain('usual range');
  });

  test('with readings only before the range every figure stays, a dash with no unit', () => {
    const old = (value: number) => ({
      values: [
        { day: '2026-10-15', source: 'oura' as const, value },
        { day: '2026-11-10', source: 'oura' as const, value },
      ],
      sources: ['oura' as const],
    });
    const d = cardioSignalFigures({ restingHeartRate: old(58), hrv: old(41), vo2Max: old(44) }, '2026-12-27');
    const figures = (range: RangeId) =>
      [...render(d, range).matchAll(/aria-label="(VO2 max|Resting heart rate|HRV)">.*?<p class="kpi-value">(.*?)<\/p>/g)].map((m) => [
        m[1],
        m[2]?.replace(/<[^>]+>/g, ''),
      ]);
    expect(figures('30d')).toEqual([['VO2 max', '—'], ['Resting heart rate', '—'], ['HRV', '—']]);
    expect(figures('90d')).toEqual([['VO2 max', '44.0 ml/kg/min'], ['Resting heart rate', '58 bpm'], ['HRV', '41 ms']]);
  });

  test('VO2 max shows with readings, and leaves no trace without them', () => {
    const vo2 = { latest: { day: '2026-12-20', value: 44.25 }, change: { '30d': null, '90d': 4, '1y': null, all: null }, source: null };
    const html = render(data(vo2));
    expect(html).toContain('aria-label="VO2 max"');
    expect(html).toMatch(/>44\.3<span class="unit"> ml\/kg\/min/);
    expect(html).toContain('<p class="change up">▲ 4% over 90 days</p>');
    expect(render(data(null))).not.toContain('VO2');
  });
});
