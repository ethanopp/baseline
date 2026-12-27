import { expect, test } from 'bun:test';
import { VISIBLE_ROWS } from './layout';
import { shortList } from './ShortList';

// The cut and the "Show all (n)" button are proved where they are used (Movements, the heatmap day).
const ITEMS = Array.from({ length: VISIBLE_ROWS + 3 }, (_, i) => i);

test('opened, it shows every row; choosing another key collapses it again', () => {
  expect(shortList(ITEMS, 'week-1', 'week-1')).toEqual({ rows: ITEMS, hidden: 0 });
  expect(shortList(ITEMS, 'week-1', 'week-2').rows).toHaveLength(VISIBLE_ROWS);
});
