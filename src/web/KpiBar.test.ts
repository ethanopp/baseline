import { expect, test } from 'bun:test';
import type { KpiTile } from '../server/analytics/overview';
import { formatKpi } from './KpiBar';

const kg = (value: number): KpiTile => ({
  id: 'volume',
  label: 'Volume',
  unit: 'kg',
  value,
  source: null,
  change: null,
  against: 'previous',
  neutral: false,
});

test('a large weight total is compact, in the chosen unit, with no trailing .0', () => {
  expect(formatKpi(kg(145_406 / 2.20462262), 'lb')).toEqual({ value: '145K', unit: 'lb' });
  expect(formatKpi(kg(1_100_000 / 2.20462262), 'lb')).toEqual({ value: '1.1M', unit: 'lb' });
  expect(formatKpi(kg(2400), 'kg')).toEqual({ value: '2.4K', unit: 'kg' });
  expect(formatKpi(kg(2000), 'kg')).toEqual({ value: '2K', unit: 'kg' });
});

test('a body weight keeps one decimal', () => {
  expect(formatKpi(kg(80), 'kg')).toEqual({ value: '80.0', unit: 'kg' });
  expect(formatKpi(kg(80), 'lb')).toEqual({ value: '176.4', unit: 'lb' });
});
