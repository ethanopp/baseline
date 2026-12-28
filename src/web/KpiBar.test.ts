import { expect, test } from 'bun:test';
import type { KpiTile } from '../server/analytics/overview';
import { changeTone, formatChange, formatKpi, partsText } from './KpiBar';

const kg = (value: number): KpiTile => ({
  id: 'volume',
  label: 'Volume',
  unit: 'kg',
  value,
  source: null,
  change: null,
  changeUnit: 'percent',
  against: 'previous',
  tone: 'normal',
  parts: [],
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

test("a workout tile's per-source split is one line, each value in the tile's unit; none without parts", () => {
  const tonal = { id: 'tonal', label: 'Tonal' } as const;
  const peloton = { id: 'peloton', label: 'Peloton' } as const;
  const time: KpiTile = { ...kg(0), unit: 'seconds', parts: [{ source: tonal, value: 4 * 3600 }, { source: peloton, value: 9 * 3600 }] };
  expect(partsText(time, 'kg')).toBe('Tonal 4.0 h · Peloton 9.0 h');
  const count: KpiTile = { ...kg(0), unit: 'count', parts: [{ source: tonal, value: 4 }, { source: peloton, value: 9 }] };
  expect(partsText(count, 'kg')).toBe('Tonal 4 · Peloton 9');
  expect(partsText(kg(10), 'kg')).toBe('');
});

test('a change is a whole percent, or percentage points with one decimal', () => {
  expect(formatChange(-2, 'vs prior 30d')).toBe('▼ 2% vs prior 30d');
  expect(formatChange(-0.5, 'vs prior 30d', 'points')).toBe('▼ 0.5 pts vs prior 30d');
  expect(formatChange(0, 'vs prior 30d', 'points')).toBe('0.0 pts vs prior 30d');
  expect(formatChange(null, 'vs prior 30d', 'points')).toBe('—');
});

test("a change's class follows its direction and the measure's tone", () => {
  expect(changeTone(-1)).toBe('change down');
  expect(changeTone(1, 'normal')).toBe('change up');
  expect(changeTone(-0.5, 'inverted')).toBe('change down inverted');
  expect(changeTone(1, 'inverted')).toBe('change up inverted');
  expect(changeTone(0, 'inverted')).toBe('change flat');
  expect(changeTone(-5, 'neutral')).toBe('change neutral');
  expect(changeTone(null, 'neutral')).toBe('change neutral');
});

test('a distance shows in km, or miles with lb; output in whole kJ; heart rate in whole bpm', () => {
  expect(formatKpi({ ...kg(0), unit: 'metres', value: 42_195 }, 'kg')).toEqual({ value: '42.20', unit: 'km' });
  expect(formatKpi({ ...kg(0), unit: 'metres', value: 1609.344 }, 'lb')).toEqual({ value: '1.00', unit: 'mi' });
  expect(formatKpi({ ...kg(0), unit: 'kj', value: 1234.6 }, 'kg')).toEqual({ value: '1235', unit: 'kJ' });
  expect(formatKpi({ ...kg(0), unit: 'bpm', value: 141.4 }, 'lb')).toEqual({ value: '141', unit: 'bpm' });
});
