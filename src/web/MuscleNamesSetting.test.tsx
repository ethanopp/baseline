import { expect, test } from 'bun:test';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { MUSCLES, type MuscleId, type MuscleNames } from '../server/muscles';
import { MuscleNamesSetting, MuscleNamesView, namesByChoice } from './MuscleNamesSetting';

const NAMES = [
  { key: 'core', label: 'Core', sourceLabels: ['Tonal', 'Peloton'] },
  { key: 'adductors', label: 'Adductors', sourceLabels: ['Tonal'] },
  { key: 'serratus', label: 'Serratus', sourceLabels: ['Peloton'] },
  { key: 'calf', label: 'Calf', sourceLabels: ['Peloton'] },
];

type Props = {
  className?: string;
  role?: string;
  'aria-label'?: string;
  disabled?: boolean;
  children?: ReactNode;
  onClick?: () => void;
  onDrop?: (e: unknown) => void;
};
type El = ReactElement<Props>;

/** Every element in a rendered tree, found without a DOM. Function components are called. */
function elements(node: ReactNode): El[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement<Props>(node)) return [];
  if (typeof node.type === 'function') return elements((node.type as (p: Props) => ReactNode)(node.props));
  return [node as El, ...elements(node.props.children)];
}
const textOf = (node: ReactNode): string =>
  Array.isArray(node) ? node.map(textOf).join('') : isValidElement<Props>(node) ? textOf(node.props.children) : node == null || typeof node === 'boolean' ? '' : String(node);
const group = (all: El[], label: string) => {
  const g = all.find((e) => e.props.role === 'group' && e.props['aria-label'] === label);
  if (!g) throw new Error(`no group ${label}`);
  return elements(g.props.children);
};
const buttons = (all: El[]) => all.filter((e) => e.type === 'button');
const pill = (all: El[], label: string) => {
  const p = all.find((e) => e.props.className === 'muscle-pill' && textOf(e.props.children).startsWith(label));
  if (!p) throw new Error(`no pill ${label}`);
  return p;
};

function view(over: { muscleNames?: MuscleNames; chosen?: MuscleId; moving?: string | null; saving?: boolean } = {}) {
  const calls = { save: [] as MuscleNames[], choose: [] as MuscleId[], moving: [] as (string | null)[] };
  const tree = MuscleNamesView({
    names: NAMES,
    muscleNames: over.muscleNames ?? {},
    saving: over.saving ?? false,
    onSave: (m) => calls.save.push(m),
    chosen: over.chosen ?? 'abs',
    onChoose: (id) => calls.choose.push(id),
    moving: over.moving ?? null,
    onMoving: (k) => calls.moving.push(k),
  });
  return { all: elements(tree), calls };
}
const drop = (key: string) => ({ preventDefault: () => {}, dataTransfer: { getData: () => key } });

test('names are grouped by what they count toward: shipped muscle, owner choice, ignored or unknown', () => {
  const g = namesByChoice(NAMES, {});
  expect(g.muscles.abs.map((n) => n.key)).toEqual(['core']);
  expect(g.muscles.glutes.map((n) => n.key)).toEqual(['adductors']);
  expect(g.muscles.calves.map((n) => n.key)).toEqual(['calf']);
  expect(g.unknown.map((n) => n.key)).toEqual(['serratus']);
  expect(Object.keys(g.muscles)).toEqual(MUSCLES.map((m) => m.id));
  const ignored = namesByChoice(NAMES, { core: 'ignore' });
  expect(ignored.ignored.map((n) => n.key)).toEqual(['core']);
  expect(ignored.muscles.abs).toEqual([]);
});

test("the chosen muscle shows its names as pills labelled with their sources; unknown names sit under the figure", () => {
  const { all } = view({ chosen: 'abs' });
  const detail = group(all, 'Abs');
  expect(detail.filter((e) => e.props.className === 'muscle-pill').map((e) => textOf(e.props.children))).toEqual([
    'CoreTonal, Peloton',
  ]);
  expect(textOf(group(all, 'Not counted').map((e) => e))).toContain('Serratus');
  expect(detail.some((e) => textOf(e.props.children).includes('Serratus'))).toBe(false);
  const ignored = view({ chosen: 'abs', muscleNames: { core: 'ignore' } }).all;
  expect(group(ignored, 'Abs').some((e) => e.props.className === 'muscle-pill')).toBe(false);
  expect(group(ignored, 'Ignored').some((e) => e.props.className === 'muscle-pill' && textOf(e.props.children).startsWith('Core'))).toBe(true);
});

test('every one of the twelve can be chosen, from the tags and from the figures', () => {
  const { all, calls } = view();
  const tags = buttons(group(all, 'Muscles'));
  expect(tags.map((t) => textOf(t.props.children).split(' ')[0])).toEqual(MUSCLES.map((m) => m.label));
  for (const t of tags) t.props.onClick?.();
  expect(calls.choose).toEqual(MUSCLES.map((m) => m.id));
  const html = renderToString(<MuscleNamesSetting names={NAMES} muscleNames={{}} saving={false} onSave={() => {}} />);
  const regions = [...html.matchAll(/<g class="muscle"[^>]*role="button"[^>]*aria-label="([^"]+)"/g)].map((m) => m[1] ?? '');
  for (const m of MUSCLES) expect(regions.some((r) => r.startsWith(`${m.label}:`))).toBe(true);
  expect(regions).toContain('Abs: 1 name');
});

test('tapping a pill opens the chooser; choosing a muscle saves through withChoice', () => {
  const tapped = view();
  pill(tapped.all, 'Core').props.onClick?.();
  expect(tapped.calls.moving).toEqual(['core']);

  const { all, calls } = view({ moving: 'core' });
  const chooser = buttons(group(all, 'Move Core to'));
  expect(chooser.map((b) => textOf(b.props.children))).toEqual([...MUSCLES.map((m) => m.label), 'Ignore', 'Cancel']);
  expect(chooser.filter((b) => b.props.disabled).map((b) => textOf(b.props.children))).toEqual(['Abs']);
  chooser.find((b) => textOf(b.props.children) === 'Obliques')?.props.onClick?.();
  expect(calls.save).toEqual([{ core: 'obliques' }]);
  expect(calls.moving).toEqual([null]);

  const back = view({ moving: 'core', chosen: 'obliques', muscleNames: { core: 'obliques' } });
  buttons(group(back.all, 'Move Core to')).find((b) => textOf(b.props.children) === 'Abs')?.props.onClick?.();
  expect(back.calls.save).toEqual([{}]);
});

test('dropping a dragged pill on a muscle or on Ignored moves it', () => {
  const { all, calls } = view();
  buttons(group(all, 'Muscles'))[0]?.props.onDrop?.(drop('serratus'));
  all.find((e) => e.props['aria-label'] === 'Ignored')?.props.onDrop?.(drop('core'));
  buttons(group(all, 'Muscles')).find((b) => textOf(b.props.children).startsWith('Calves'))?.props.onDrop?.(drop('calf'));
  expect(calls.save).toEqual([{ serratus: 'chest' }, { core: 'ignore' }]);
});

test('while saving, pills and the chooser are disabled and nothing moves', () => {
  const { all, calls } = view({ moving: 'core', saving: true });
  expect(pill(all, 'Core').props.disabled).toBe(true);
  expect(buttons(group(all, 'Move Core to')).every((b) => b.props.disabled)).toBe(true);
  buttons(group(all, 'Muscles'))[0]?.props.onDrop?.(drop('serratus'));
  expect(calls.save).toEqual([]);
});

test('with no names it says so and draws no figure', () => {
  const html = renderToString(<MuscleNamesSetting names={[]} muscleNames={{}} saving={false} onSave={() => {}} />);
  expect(html).toContain('No muscle names yet');
  expect(html).not.toContain('muscle-figure');
});
