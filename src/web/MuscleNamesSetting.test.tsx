import { expect, test } from 'bun:test';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import type { MuscleNames } from '../server/muscles';
import { MuscleNamesSetting } from './MuscleNamesSetting';

const NAMES = [
  { key: 'core', label: 'Core', sourceLabels: ['Tonal', 'Peloton'] },
  { key: 'serratus', label: 'Serratus', sourceLabels: ['Peloton'] },
];

type Select = ReactElement<{ id: string; onChange: (e: { target: { value: string } }) => void }>;

/** Every select element in a rendered tree, found without a DOM. */
function selects(node: ReactNode): Select[] {
  if (Array.isArray(node)) return node.flatMap(selects);
  if (!isValidElement<{ children?: ReactNode }>(node)) return [];
  const own = node.type === 'select' ? [node as Select] : [];
  return [...own, ...selects(node.props.children)];
}

const render = (muscleNames: MuscleNames) =>
  renderToString(<MuscleNamesSetting names={NAMES} muscleNames={muscleNames} saving={false} onSave={() => {}} />);
/** The rendered row of one name: its label up to its select's end. */
const row = (html: string, key: string) => /<li[^>]*>(?:(?!<\/li>).)*/s.exec(html.slice(html.indexOf(`muscle-name-${key}`) - 60))?.[0] ?? '';
const selected = (html: string) => /<option[^>]*value="(\w*)"[^>]*selected/.exec(html)?.[1];

test('a known name starts on its shipped muscle; an unknown one is flagged as not counted, with no choice', () => {
  const html = render({});
  expect(selected(row(html, 'core'))).toBe('abs');
  expect(row(html, 'core')).not.toContain('Not counted');
  expect(row(html, 'serratus')).toContain('Not counted</span>');
  expect(selected(row(html, 'serratus'))).toBe('');
  expect(row(html, 'core')).toContain('Tonal, Peloton');
});

test("the twelve muscles and Ignore are offered; a saved choice shows, and ignored names stay listed", () => {
  const html = render({ serratus: 'chest', core: 'ignore' });
  expect(selected(row(html, 'serratus'))).toBe('chest');
  expect(selected(row(html, 'core'))).toBe('ignore');
  expect(row(html, 'serratus')).not.toContain('Not counted');
  const options = [...row(html, 'core').matchAll(/<option[^>]*>([^<]*)</g)].map((m) => m[1]);
  expect(options).toEqual([
    'Chest', 'Shoulders', 'Biceps', 'Triceps', 'Forearms', 'Abs', 'Obliques', 'Quads', 'Back', 'Glutes', 'Hamstrings', 'Calves', 'Ignore',
  ]);
});

test('choosing a muscle saves it by name key; choosing the shipped muscle again removes the choice', () => {
  const calls: MuscleNames[] = [];
  const onSave = (next: MuscleNames) => calls.push(next);
  const owner: MuscleNames = { core: 'obliques' };
  const [core, serratus] = selects(MuscleNamesSetting({ names: NAMES, muscleNames: owner, saving: false, onSave }));
  serratus?.props.onChange({ target: { value: 'chest' } });
  core?.props.onChange({ target: { value: 'abs' } });
  core?.props.onChange({ target: { value: 'ignore' } });
  expect(calls).toEqual([{ core: 'obliques', serratus: 'chest' }, {}, { core: 'ignore' }]);
});

test('with no names it says so', () => {
  const html = renderToString(<MuscleNamesSetting names={[]} muscleNames={{}} saving={false} onSave={() => {}} />);
  expect(html).toContain('No muscle names yet');
  expect(html).not.toContain('<select');
});
