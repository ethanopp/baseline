import { expect, test } from 'bun:test';
import { renderToString } from 'react-dom/server';
import { SettingsScreen } from './Settings';

/** The value of every checked radio. */
const checked = (html: string) =>
  [...html.matchAll(/<input[^>]*>/g)].filter((m) => / checked/.test(m[0])).map((m) => /value="(\w+)"/.exec(m[0])?.[1]);

const screen = (units: 'lb' | 'kg') =>
  renderToString(
    <SettingsScreen units={units} saving={false} onChoose={() => {}} measureSources={[]} onReorder={() => {}} />,
  );

test('the units radios show the saved choice, and both are offered', () => {
  const lb = screen('lb');
  expect(lb).toContain('Pounds (lb)');
  expect(lb).toContain('Kilograms (kg)');
  expect(checked(lb)).toEqual(['lb']);
  expect(checked(screen('kg'))).toEqual(['kg']);
});
