import { describe, expect, test } from 'bun:test';
import { renderToString } from 'react-dom/server';
import { type CardioSignal, type CardioSignals, cardioSignalFigures } from '../server/analytics/cardio';
import type { RangeId } from '../server/analytics/ranges';
import { addDays } from '../server/db';
import { CardioSignalsCard } from './CardioSignals';

const ranges: CardioSignals['ranges'] = [
  { id: '30d', label: '30 days', since: '2026-11-28' },
  { id: '90d', label: '90 days', since: '2026-09-29' },
  { id: '1y', label: '1 year', since: '2025-12-28' },
  { id: 'all', label: 'All time', since: null },
];

/** Changes as the server sends them for points that start before the year: only all time is against the first reading. */
const change = (month: number | null, quarter: number | null, year: number | null, all: number | null): CardioSignal['change'] => ({
  '30d': { change: month, against: 'start' },
  '90d': { change: quarter, against: 'start' },
  '1y': { change: year, against: 'start' },
  all: { change: all, against: 'first' },
});

const signal = ({ latest, ...s }: Partial<CardioSignal> & Pick<CardioSignal, 'id' | 'label' | 'unit' | 'tone'> & { latest: number }): CardioSignal => ({
  source: null,
  points: [
    { day: '2025-02-01', value: 4, range: null },
    { day: '2026-03-01', value: 3, range: { low: 1, high: 5 } },
    { day: '2026-11-01', value: 1, range: null },
    { day: '2026-12-27', value: latest, range: null },
  ],
  change: change(null, null, null, null),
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
      change: change(-2, -5, -8, -9),
    }),
    signal({ id: 'hrv', label: 'HRV', unit: 'ms', tone: 'normal', latest: 44.6, change: change(3, 6, 12, 15) }),
  ],
  vo2Max,
});

const render = (d: CardioSignals, range: RangeId = '90d') => renderToString(<CardioSignalsCard data={d} range={range} />);

describe('the body signals card', () => {
  test('a chart per signal, its smoothed latest value and the source when named', () => {
    const html = render(data(null));
    expect(html).toContain('aria-label="Resting heart rate 4-week average over 90 days"');
    expect(html).toContain('aria-label="HRV 4-week average over 90 days"');
    // Both as tall as the card has room for, not a height of their own.
    expect(html.match(/<div class="chart-box fill">/g)).toHaveLength(2);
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

  // Readings 40, 20 and 0 days ago: only the 30 days have one before them.
  test.each([
    ['30d', 'over 30 days'],
    ['90d', 'since first reading'],
    ['1y', 'since first reading'],
    ['all', 'since first reading'],
  ] as const)('%s: a signal and VO2 max each say what their change is measured from, %s', (range, over) => {
    const today = '2026-12-27';
    const series = (values: number[]) => ({
      values: values.map((value, i) => ({ day: addDays(today, 20 * i - 40), source: 'oura' as const, value })),
      sources: ['oura' as const],
    });
    // HRV's 4-week averages are 50, 50 and 55.
    const figures = cardioSignalFigures({ restingHeartRate: null, hrv: series([50, 50, 60]), vo2Max: series([40, 44, 48]) }, today);
    const html = render(figures, range);
    expect(html).toContain(`<p class="change up">▲ 10% ${over}</p>`);
    expect(html).toContain(`<p class="change up">▲ 20% ${over}</p>`);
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
    const vo2 = { latest: { day: '2026-12-20', value: 44.25 }, change: change(null, 4, null, null), source: null };
    const html = render(data(vo2));
    expect(html).toContain('aria-label="VO2 max"');
    expect(html).toMatch(/>44\.3<span class="unit"> ml\/kg\/min/);
    expect(html).toContain('<p class="change up">▲ 4% over 90 days</p>');
    expect(render(data(null))).not.toContain('VO2');
  });

  test('VO2 max is a row of the signals, first, with no chart of its own', () => {
    const vo2 = { latest: { day: '2026-12-20', value: 44.25 }, change: change(null, 4, null, null), source: null };
    const html = render(data(vo2));
    expect(html).toMatch(/<div class="cardio-signals"><section class="body-card vo2" aria-label="VO2 max">.*?<\/section><section class="body-card" aria-label="Resting heart rate">/);
    expect(html.match(/<div class="chart-box fill">/g)).toHaveLength(2);
  });

  test('with a type chosen, the title carries the tag and the note keeps to what the charts show', () => {
    const html = renderToString(<CardioSignalsCard data={data(null)} range="90d" unfiltered />);
    expect(html).toContain('<div class="card-head"><h2 class="label">Body signals</h2><span class="tag">Not filtered by type</span></div>');
    expect(html).toContain('<p class="note">4-week average</p>');
    expect(render(data(null))).not.toContain('Not filtered by type');
  });
});
