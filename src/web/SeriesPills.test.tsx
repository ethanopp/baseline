import { expect, test } from 'bun:test';
import { isValidElement, type ReactNode } from 'react';
import { SeriesPills, toggleShown } from './SeriesPills';

type Props = { children?: ReactNode; [k: string]: unknown };
type El = { type: unknown; props: Props };
function elements(node: ReactNode): El[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement<Props>(node)) return [];
  if (typeof node.type === 'function') return elements((node.type as (p: Props) => ReactNode)(node.props));
  return [node as El, ...elements(node.props.children)];
}
const textOf = (node: ReactNode): string =>
  Array.isArray(node) ? node.map(textOf).join('') : isValidElement<Props>(node) ? textOf(node.props.children) : node == null || typeof node === 'boolean' ? '' : String(node);

const LINES = [
  { key: 'overall', label: 'Overall', tone: 'tone-1' },
  { key: 'core', label: 'Core', tone: 'tone-2' },
] as const;

test('each pill is a native button, focusable, saying whether its line is shown, and a click or key press toggles it', () => {
  const calls: string[] = [];
  const all = elements(
    <SeriesPills label="Lines" lines={[...LINES]} shown={['core']} onToggle={(k: 'overall' | 'core') => calls.push(k)} />,
  );
  const group = all.find((e) => e.props.role === 'group');
  expect(group?.props['aria-label']).toBe('Lines');
  const pills = all.filter((e) => e.type === 'button');
  expect(pills.map((p) => [textOf(p.props.children), p.props.type, p.props['aria-pressed'], p.props.tabIndex])).toEqual([
    ['Overall', 'button', false, undefined],
    ['Core', 'button', true, undefined],
  ]);
  // A native button fires onClick for a mouse click, a tap, and Enter or Space, so no key handler is needed.
  for (const p of pills) expect(p.props.onKeyDown).toBeUndefined();
  for (const p of pills) (p.props.onClick as () => void)();
  expect(calls).toEqual(['overall', 'core']);
  expect(all.filter((e) => typeof e.props.className === 'string' && e.props.className.startsWith('series-dot')).map((e) => e.props.className)).toEqual([
    'series-dot tone-1',
    'series-dot tone-2',
  ]);
});

test('toggling adds a hidden line, removes a shown one, and may remove the last', () => {
  expect(toggleShown(['a'], 'b')).toEqual(['a', 'b']);
  expect(toggleShown(['a', 'b'], 'a')).toEqual(['b']);
  expect(toggleShown(['a'], 'a')).toEqual([]);
});
