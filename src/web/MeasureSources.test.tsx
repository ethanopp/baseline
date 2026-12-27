import { afterEach, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { type MeasureSources as Section, measureSourcesSection } from '../server/analytics/measures';
import { openDb, upsertDailyScores } from '../server/db';
import type { SourceId } from '../server/sources';
import { type Drag, indexAt, MeasureSources, MeasureSourcesView, moved, movedTo } from './MeasureSources';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** The section the server would send with these sources connected, both having sleep data. */
function sectionFor(connected: SourceId[]): Section[] {
  const dir = mkdtempSync(join(tmpdir(), 'baseline-web-measures-'));
  dirs.push(dir);
  const db = openDb(dir);
  upsertDailyScores(db, { source: 'oura', day: '2026-06-01', sleep: 85 });
  upsertDailyScores(db, { source: 'withings', day: '2026-06-01', sleep: 70 });
  const section = measureSourcesSection(db, connected);
  db.close();
  return section;
}

test.each([
  ['none', [], false],
  ['Withings', ['withings'], false],
  ['Oura', ['oura'], false],
  ['Oura and Withings', ['oura', 'withings'], true],
] as const)('connected: %s', (_, connected, shown) => {
  const html = renderToString(<MeasureSources section={sectionFor([...connected])} saving={false} onReorder={() => {}} />);
  expect(html.includes('Measure sources')).toBe(shown);
  if (shown) {
    expect(html.indexOf('Oura')).toBeLessThan(html.indexOf('Withings'));
    expect(html).toContain('Sleep score');
  } else {
    expect(html).toBe('');
  }
});

type Handle = ReactElement<{
  'aria-label': string;
  'aria-disabled'?: boolean;
  onKeyDown: (e: { key: string; preventDefault: () => void }) => void;
  onPointerDown: (e: unknown) => void;
  onPointerMove: (e: { clientY: number }) => void;
  onPointerUp: () => void;
}>;

/** Every element in a rendered tree, found without a DOM. */
function elements(node: ReactNode): ReactElement<{ children?: ReactNode; className?: string }>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement<{ children?: ReactNode }>(node)) return [];
  return [node as ReturnType<typeof elements>[number], ...elements(node.props.children)];
}

const text = (node: ReactNode): string =>
  Array.isArray(node) ? node.map(text).join('') : typeof node === 'string' || typeof node === 'number' ? String(node) : '';

/** The view as Settings shows it with Oura and Withings both reporting sleep, and what it reported back. */
function view(over: { drag?: Drag | null; saving?: boolean } = {}) {
  const calls = { reorder: [] as [string, SourceId[]][], drag: [] as (Drag | null)[], announce: [] as string[] };
  const tree = MeasureSourcesView({
    section: sectionFor(['oura', 'withings']),
    saving: over.saving ?? false,
    onReorder: (id, order) => calls.reorder.push([id, order]),
    drag: over.drag ?? null,
    onDrag: (d) => calls.drag.push(d),
    announcement: '',
    onAnnounce: (t) => calls.announce.push(t),
  });
  const all = elements(tree);
  const handles = all.filter((e) => e.type === 'button') as Handle[];
  return { all, handles, calls };
}
const key = (k: string) => ({ key: k, preventDefault: () => {} });

test('rows show their position and a drag handle, with no up and down buttons', () => {
  const { all, handles } = view();
  expect(all.filter((e) => e.props.className === 'rank-number').map((e) => text(e.props.children))).toEqual(['1', '2']);
  handles.forEach((h, i) => {
    expect(h.props['aria-label']).toContain(['Oura', 'Withings'][i] ?? '');
    expect(h.props['aria-label']).toContain(String(i + 1));
  });
  expect(handles.every((h) => (h.props as { className?: string }).className === 'drag-handle')).toBe(true);
  expect(all.some((e) => /^(Up|Down)$/.test(text(e.props.children)))).toBe(false);
});

test('an arrow key on a handle saves the new order and announces it; at the ends it only announces', () => {
  const { handles, calls } = view();
  handles[1]?.props.onKeyDown(key('ArrowUp'));
  expect(calls.reorder).toEqual([['sleepScore', ['withings', 'oura']]]);
  expect(calls.announce).toHaveLength(1);
  expect(calls.announce[0]).toContain('Withings');
  expect(calls.announce[0]).toContain('1');
  handles[0]?.props.onKeyDown(key('ArrowUp'));
  handles[1]?.props.onKeyDown(key('ArrowDown'));
  handles[0]?.props.onKeyDown(key('Enter'));
  expect(calls.reorder).toHaveLength(1);
  expect(calls.announce).toHaveLength(3);
  handles[0]?.props.onKeyDown(key('ArrowDown'));
  expect(calls.reorder[1]).toEqual(['sleepScore', ['withings', 'oura']]);
});

test('dragging a handle with a pointer saves the new order', () => {
  const rows = [
    { getBoundingClientRect: () => ({ top: 0, height: 40 }) },
    { getBoundingClientRect: () => ({ top: 40, height: 40 }) },
  ];
  const captured: number[] = [];
  const down = view();
  down.handles[0]?.props.onPointerDown({
    button: 0,
    pointerId: 7,
    preventDefault: () => {},
    currentTarget: { setPointerCapture: (id: number) => captured.push(id), closest: () => ({ children: rows }) },
  });
  expect(captured).toEqual([7]);
  expect(down.calls.drag).toEqual([{ measure: 'sleepScore', from: 0, over: 0, mids: [20, 60] }]);

  const held = { measure: 'sleepScore', from: 0, over: 0, mids: [20, 60] } as const satisfies Drag;
  const move = view({ drag: { ...held, mids: [...held.mids] } });
  move.handles[0]?.props.onPointerMove({ clientY: 70 });
  expect(move.calls.drag).toEqual([{ ...held, over: 1 }]);

  const up = view({ drag: { ...held, mids: [...held.mids], over: 1 } });
  expect(up.all.map((e) => e.props.className).filter((c) => c === 'dragging' || c === 'drop-target')).toEqual([
    'dragging',
    'drop-target',
  ]);
  up.handles[0]?.props.onPointerUp();
  expect(up.calls.reorder).toEqual([['sleepScore', ['withings', 'oura']]]);
  expect(up.calls.drag).toEqual([null]);
});

test('while a save is under way the handles say so and neither keys nor pointers reorder', () => {
  const { handles, calls } = view({ saving: true });
  expect(handles.map((h) => h.props['aria-disabled'])).toEqual([true, true]);
  handles[1]?.props.onKeyDown(key('ArrowUp'));
  handles[0]?.props.onPointerDown({ button: 0, pointerId: 1, preventDefault: () => {}, currentTarget: {} });
  expect(calls.reorder).toEqual([]);
  expect(calls.drag).toEqual([]);
});

test('moved swaps a source with its neighbour', () => {
  expect(moved(['oura', 'withings', 'tonal'], 2, -1)).toEqual(['oura', 'tonal', 'withings']);
  expect(moved(['oura', 'withings', 'tonal'], 0, 1)).toEqual(['withings', 'oura', 'tonal']);
});

test('movedTo puts a source at the given place', () => {
  const ids: SourceId[] = ['oura', 'withings', 'tonal'];
  expect(movedTo(ids, 0, 2)).toEqual(['withings', 'tonal', 'oura']);
  expect(movedTo(ids, 2, 0)).toEqual(['tonal', 'oura', 'withings']);
  expect(movedTo(ids, 1, 1)).toEqual(ids);
});

test("indexAt lands the held row on the row under the pointer, whichever way it is dragged", () => {
  const mids = [20, 60, 100, 140];
  // Held row 0, pointer in the lower half of row 2: it lands at 2, not one row past it.
  expect(indexAt(mids, 0, 110)).toBe(2);
  expect(indexAt(mids, 0, 10)).toBe(0);
  expect(indexAt(mids, 0, 500)).toBe(3);
  // Held row 3, dragged up into the upper half of row 1.
  expect(indexAt(mids, 3, 50)).toBe(1);
  expect(indexAt(mids, 3, -50)).toBe(0);
  expect(indexAt(mids, 1, 60)).toBe(1);
});
