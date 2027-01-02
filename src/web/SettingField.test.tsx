import { expect, test } from 'bun:test';
import { isSettingValue, type MaxHeartRate } from '../server/settings';
import { type Commit, commitOf } from './SettingField';

const bpm = (t: string): MaxHeartRate => ({ kind: 'max', bpm: Number(t) });
const birthday = (t: string): MaxHeartRate => ({ kind: 'birthday', date: t });
const heartRate = (v: MaxHeartRate) => isSettingValue('maxHeartRate', v);
const minutes = (v: number) => isSettingValue('minWorkoutMinutes', v);

test.each<[string | null, Commit<MaxHeartRate>]>([
  ['182', { kind: 'none' }],
  // What the browser cannot read ("-", "1e"), which it reports as empty: refused, not a clear.
  [null, { kind: 'invalid' }],
  [' 182 ', { kind: 'none' }],
  ['', { kind: 'clear' }],
  ['   ', { kind: 'clear' }],
  ['190', { kind: 'save', value: { kind: 'max', bpm: 190 } }],
  ['100', { kind: 'save', value: { kind: 'max', bpm: 100 } }],
  ['99', { kind: 'invalid' }],
  ['231', { kind: 'invalid' }],
  ['182.5', { kind: 'invalid' }],
  ['abc', { kind: 'invalid' }],
])('max heart rate %p, with 182 saved, is %p', (text, expected) => {
  expect(commitOf(text, '182', bpm, heartRate)).toEqual(expected);
});

test.each<[string | null, string, Commit<MaxHeartRate>]>([
  ['1985-03-02', '1985-03-02', { kind: 'none' }],
  // A saved birthday with part of it erased: the browser reads it as empty, and it is refused.
  [null, '1985-03-02', { kind: 'invalid' }],
  [null, '', { kind: 'invalid' }],
  ['1990-01-31', '1985-03-02', { kind: 'save', value: { kind: 'birthday', date: '1990-01-31' } }],
  ['', '1985-03-02', { kind: 'clear' }],
  // A max heart rate is saved: the birthday field shows nothing, so leaving it empty (or half typed,
  // which a date field reads as empty) changes nothing.
  ['', '', { kind: 'none' }],
  ['1899-12-31', '', { kind: 'invalid' }],
  ['2999-01-01', '', { kind: 'invalid' }],
  ['1985-02-30', '', { kind: 'invalid' }],
])('birthday %p, with %p shown as saved, is %p', (text, saved, expected) => {
  expect(commitOf(text, saved, birthday, heartRate)).toEqual(expected);
});

test.each<[string | null, Commit<number>]>([
  ['3', { kind: 'none' }],
  [null, { kind: 'invalid' }],
  ['0', { kind: 'save', value: 0 }],
  ['60', { kind: 'save', value: 60 }],
  ['61', { kind: 'invalid' }],
  ['-1', { kind: 'invalid' }],
  ['2.5', { kind: 'invalid' }],
  ['', { kind: 'clear' }],
])('minimum length %p, with 3 saved, is %p', (text, expected) => {
  expect(commitOf(text, '3', Number, minutes)).toEqual(expected);
});
