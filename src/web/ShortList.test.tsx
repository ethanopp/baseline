import { expect, test } from 'bun:test';
import { renderToString } from 'react-dom/server';
import { VISIBLE_ROWS } from './layout';
import { ShowAllButton, shortList } from './ShortList';

const ITEMS = Array.from({ length: VISIBLE_ROWS + 3 }, (_, i) => i);

test(`a long list shows its first ${VISIBLE_ROWS} rows until opened`, () => {
  expect(shortList(ITEMS, null, 'week-1')).toEqual({ rows: ITEMS.slice(0, VISIBLE_ROWS), hidden: 3 });
  expect(shortList(ITEMS.slice(0, 2), null, 'week-1')).toEqual({ rows: [0, 1], hidden: 0 });
});

test('opened, it shows every row; choosing another key collapses it again', () => {
  expect(shortList(ITEMS, 'week-1', 'week-1')).toEqual({ rows: ITEMS, hidden: 0 });
  expect(shortList(ITEMS, 'week-1', 'week-2').rows).toHaveLength(VISIBLE_ROWS);
});

test('"Show all (n)" counts every row, and is absent when nothing is hidden', () => {
  expect(renderToString(<ShowAllButton hidden={3} count={8} onClick={() => {}} />)).toContain('Show all (8)');
  expect(renderToString(<ShowAllButton hidden={0} count={2} onClick={() => {}} />)).toBe('');
});
