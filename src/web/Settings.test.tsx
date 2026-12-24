import { expect, test } from 'bun:test';
import { renderToString } from 'react-dom/server';
import { SettingsScreen } from './Settings';

/** The value of every checked radio. */
const checked = (html: string) =>
  [...html.matchAll(/<input[^>]*>/g)].filter((m) => / checked/.test(m[0])).map((m) => /value="(\w+)"/.exec(m[0])?.[1]);

test('the units radios show the saved choice, and both are offered', () => {
  const lb = renderToString(<SettingsScreen units="lb" saving={false} onChoose={() => {}} />);
  expect(lb).toContain('Pounds (lb)');
  expect(lb).toContain('Kilograms (kg)');
  expect(checked(lb)).toEqual(['lb']);
  const kg = renderToString(<SettingsScreen units="kg" saving={false} onChoose={() => {}} />);
  expect(checked(kg)).toEqual(['kg']);
});
