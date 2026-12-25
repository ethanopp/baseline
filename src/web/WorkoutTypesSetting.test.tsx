import { expect, test } from 'bun:test';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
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

test('every kind is ticked when nothing is excluded', () => {
  const boxes = inputs(WorkoutTypesSetting({ kinds: KINDS, excludedKinds: [], saving: false, onSave: () => {} }));
  expect(boxes.map((b) => [b.props.value, b.props.checked])).toEqual([
    ['running', true],
    ['walking', true],
  ]);
});

test('unticking sends the key added; ticking sends it removed', () => {
  const calls: string[][] = [];
  const onSave = (next: string[]) => calls.push(next);
  inputs(WorkoutTypesSetting({ kinds: KINDS, excludedKinds: [], saving: false, onSave }))[1]?.props.onChange({
    target: { checked: false },
  });
  inputs(WorkoutTypesSetting({ kinds: KINDS, excludedKinds: ['walking'], saving: false, onSave }))[1]?.props.onChange({
    target: { checked: true },
  });
  expect(calls).toEqual([['walking'], []]);
});

test('the boxes show what the server saved, and wait while saving', () => {
  const html = renderToString(
    <WorkoutTypesSetting kinds={KINDS} excludedKinds={['walking']} saving={true} onSave={() => {}} />,
  );
  const checked = [...html.matchAll(/<input[^>]*>/g)].filter((m) => / checked/.test(m[0])).map((m) => /value="(\w+)"/.exec(m[0])?.[1]);
  expect(checked).toEqual(['running']);
  expect(html).toMatch(/<fieldset[^>]*disabled/);
  expect(html).toContain('Workout types');
});

test('with no workouts it says so', () => {
  const html = renderToString(<WorkoutTypesSetting kinds={[]} excludedKinds={[]} saving={false} onSave={() => {}} />);
  expect(html).toContain('No workouts yet');
  expect(html).not.toContain('<input');
});
