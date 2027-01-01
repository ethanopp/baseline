import { expect, test } from 'bun:test';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { MUSCLES, type MuscleId, type MuscleNames } from '../server/muscles';
import { MuscleNamesSetting, MuscleNamesView } from './MuscleNamesSetting';

const NAMES = [
  { key: 'core', label: 'Core', sourceLabels: ['Tonal', 'Peloton'] },
  { key: 'serratus', label: 'Serratus', sourceLabels: ['Peloton'] },
];

type Props = {
  className?: string;
  role?: string;
  'aria-label'?: string;
  disabled?: boolean;
  children?: ReactNode;
  onClick?: () => void;
  draggable?: boolean;
  onDragStart?: (e: unknown) => void;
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
/** A drag's data, as the browser carries it from a pill's drag start to the drop. */
const drag = () => {
  const store = new Map<string, string>();
  return {
    preventDefault: () => {},
    dataTransfer: { setData: (t: string, v: string) => store.set(t, v), getData: (t: string) => store.get(t) ?? '' },
  };
};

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

test('every one of the eleven can be chosen, from the tags and from the figures', () => {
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

test('forearms are not a muscle: the figures draw them as body, and a forearm name is ignored', () => {
  const names = [...NAMES, { key: 'forearms', label: 'Forearms', sourceLabels: ['Peloton'] }];
  const html = renderToString(<MuscleNamesSetting names={names} muscleNames={{}} saving={false} onSave={() => {}} />);
  expect(html).not.toMatch(/aria-label="Forearm/);
  // The forearm path, mirrored, on each figure, in the plain body colour: no muscle, so no level and nothing to pick.
  const forearm = /<path class="body" d="M19,67 [^"]*"[^>]*>/g;
  expect(html.match(forearm)).toHaveLength(4);
  const all = elements(
    MuscleNamesView({ names, muscleNames: {}, saving: false, onSave: () => {}, chosen: 'biceps', onChoose: () => {}, moving: null, onMoving: () => {} }),
  );
  expect(group(all, 'Ignored').some((e) => e.props.className === 'muscle-pill' && textOf(e.props.children).startsWith('Forearms'))).toBe(true);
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

test('a pill dragged onto a muscle or onto Ignored moves it', () => {
  const { all, calls } = view();
  const tag = (label: string) => buttons(group(all, 'Muscles')).find((b) => textOf(b.props.children).startsWith(label));
  const ignored = all.find((e) => e.props['aria-label'] === 'Ignored');
  const from = (label: string) => {
    const p = pill(all, label);
    expect(p.props.draggable).toBe(true);
    const e = drag();
    p.props.onDragStart?.(e);
    return e;
  };
  tag('Chest')?.props.onDrop?.(from('Serratus'));
  ignored?.props.onDrop?.(from('Core'));
  tag('Abs')?.props.onDrop?.(from('Core'));
  tag('Chest')?.props.onDrop?.(drag());
  expect(calls.save).toEqual([{ serratus: 'chest' }, { core: 'ignore' }]);
});

test('while saving, pills and the chooser are disabled and nothing moves', () => {
  const { all, calls } = view({ moving: 'core', saving: true });
  expect(pill(all, 'Core').props.disabled).toBe(true);
  expect(buttons(group(all, 'Move Core to')).every((b) => b.props.disabled)).toBe(true);
  const e = drag();
  e.dataTransfer.setData('text/plain', 'serratus');
  buttons(group(all, 'Muscles'))[0]?.props.onDrop?.(e);
  expect(calls.save).toEqual([]);
});

test('with no names it says so and draws no figure', () => {
  const html = renderToString(<MuscleNamesSetting names={[]} muscleNames={{}} saving={false} onSave={() => {}} />);
  expect(html).toContain('No muscle names yet');
  expect(html).not.toContain('muscle-figure');
});
