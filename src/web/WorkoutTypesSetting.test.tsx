import { expect, test } from 'bun:test';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import type { Settings } from '../server/settings';
import { WARM_UP_KEY } from '../server/workout-types';
import { WorkoutTypesSetting } from './WorkoutTypesSetting';

const KINDS = [
  { key: 'running', label: 'Running' },
  { key: 'walking', label: 'Walking' },
];

type Box = ReactElement<{ value: string; checked: boolean; onChange: (e: { target: { checked: boolean } }) => void }>;

/** Every input element in a rendered tree, found without a DOM. */
function inputs(node: ReactNode): Box[] {
  if (Array.isArray(node)) return node.flatMap(inputs);
  if (!isValidElement<{ children?: ReactNode }>(node)) return [];
  const own = node.type === 'input' ? [node as Box] : [];
  return [...own, ...inputs(node.props.children)];
}

const saved = (excludedKinds: string[] = [], countedKinds: string[] = []) => ({ excludedKinds, countedKinds, minWorkoutMinutes: 3 });

test('unticking an ordinary type adds it to excludedKinds; ticking removes it', () => {
  const calls: Partial<Settings>[] = [];
  const onSave = (patch: Partial<Settings>) => calls.push(patch);
  inputs(WorkoutTypesSetting({ kinds: KINDS, settings: saved(), saving: false, onSave }))[1]?.props.onChange({
    target: { checked: false },
  });
  inputs(WorkoutTypesSetting({ kinds: KINDS, settings: saved(['walking']), saving: false, onSave }))[1]?.props.onChange({
    target: { checked: true },
  });
  expect(calls).toEqual([{ excludedKinds: ['walking'] }, { excludedKinds: [] }]);
});

test('warm-ups start unticked; ticking them adds them to countedKinds', () => {
  const calls: Partial<Settings>[] = [];
  const kinds = [...KINDS, { key: WARM_UP_KEY, label: 'Warm-up & cool-down' }];
  const boxes = inputs(WorkoutTypesSetting({ kinds, settings: saved(), saving: false, onSave: (p) => calls.push(p) }));
  expect(boxes.map((b) => b.props.checked)).toEqual([true, true, false]);
  boxes[2]?.props.onChange({ target: { checked: true } });
  expect(calls).toEqual([{ countedKinds: [WARM_UP_KEY] }]);
});

test('the boxes show what the server saved, and wait while saving', () => {
  const html = renderToString(
    <WorkoutTypesSetting kinds={KINDS} settings={saved(['walking'])} saving={true} onSave={() => {}} />,
  );
  const checked = [...html.matchAll(/<input[^>]*type="checkbox"[^>]*>/g)]
    .filter((m) => / checked/.test(m[0]))
    .map((m) => /value="(\w+)"/.exec(m[0])?.[1]);
  expect(checked).toEqual(['running']);
  expect(html).toMatch(/<fieldset[^>]*disabled/);
  expect(html).toContain('Workout types');
});

test('the minimum length field shows the saved minutes, bounded 0 to 60, with a label, and only there', () => {
  const html = renderToString(<WorkoutTypesSetting kinds={[]} settings={saved()} saving={false} onSave={() => {}} />);
  expect(html).toContain('<label for="min-workout-minutes">');
  expect(html).toMatch(/<input id="min-workout-minutes" type="number"[^>]*min="0" max="60"[^>]*value="3"/);
  expect(html).not.toContain('Saved');
  // It saves itself when left or on Enter (SettingField): no form and no Save.
  expect(html).not.toMatch(/<form|<button|form-actions/);
});

test('with no workouts it says so, and offers no boxes', () => {
  const html = renderToString(<WorkoutTypesSetting kinds={[]} settings={saved()} saving={false} onSave={() => {}} />);
  expect(html).toContain('No workouts yet');
  expect(html).not.toContain('type="checkbox"');
});
