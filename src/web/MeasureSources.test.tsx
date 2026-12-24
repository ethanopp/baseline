import { afterEach, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { type MeasureSources as Section, measureSourcesSection } from '../server/analytics/measures';
import { openDb, upsertDailyScores } from '../server/db';
import type { SourceId } from '../server/sources';
import { MeasureSources, moved } from './MeasureSources';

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

/** Every button element in a rendered tree, found without a DOM. */
function buttons(node: ReactNode): ReactElement<{ 'aria-label': string; disabled: boolean; onClick: () => void }>[] {
  if (Array.isArray(node)) return node.flatMap(buttons);
  if (!isValidElement<{ children?: ReactNode }>(node)) return [];
  const own = node.type === 'button' ? [node as ReturnType<typeof buttons>[number]] : [];
  return [...own, ...buttons(node.props.children)];
}

test('Up and Down are buttons; the ends are disabled; each sends the reordered list', () => {
  const calls: [string, SourceId[]][] = [];
  const tree = MeasureSources({
    section: sectionFor(['oura', 'withings']),
    saving: false,
    onReorder: (id, order) => calls.push([id, order]),
  });
  const found = buttons(tree);
  expect(found.map((b) => [b.props['aria-label'], b.props.disabled])).toEqual([
    ['Move Oura up for Sleep score', true],
    ['Move Oura down for Sleep score', false],
    ['Move Withings up for Sleep score', false],
    ['Move Withings down for Sleep score', true],
  ]);
  found[1]?.props.onClick();
  found[2]?.props.onClick();
  expect(calls).toEqual([
    ['sleepScore', ['withings', 'oura']],
    ['sleepScore', ['withings', 'oura']],
  ]);
});

test('moved swaps a source with its neighbour', () => {
  expect(moved(['oura', 'withings', 'tonal'], 2, -1)).toEqual(['oura', 'tonal', 'withings']);
  expect(moved(['oura', 'withings', 'tonal'], 0, 1)).toEqual(['withings', 'oura', 'tonal']);
});
