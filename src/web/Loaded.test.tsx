import { expect, test } from 'bun:test';
import { renderToString } from 'react-dom/server';
import { Loaded, type Read, shownData } from './Loaded';

const refetch = (async () => ({})) as unknown as Read<number>['refetch'];
const pending: Read<number> = { data: undefined, error: null, refetch };
const answered = (n: number): Read<number> => ({ data: n, error: null, refetch });
const failed = (data?: number): Read<number> => ({ data, error: new Error('500 Internal Server Error: disk full'), refetch });

const card = (...results: Read<number>[]) =>
  renderToString(
    <Loaded label="Key figures" results={results}>
      {(...n) => <p className="figure">{n.join('+')}</p>}
    </Loaded>,
  );

test('until every read has answered, the card shows its title and that it is loading', () => {
  for (const html of [card(pending), card(answered(1), pending)]) {
    expect(html).toBe('<section class="card" aria-busy="true"><h2 class="label">Key figures</h2><p class="note">Loading…</p></section>');
  }
});

test('once every read has answered, the card is what it shows', () => {
  expect(card(answered(1), answered(2))).toBe('<p class="figure">1+2</p>');
});

test('a failed read with nothing to show says what went wrong and offers Retry, on this card only', () => {
  const html = card(answered(1), failed());
  expect(html).toContain('<section class="card error" role="alert"><h2 class="label">Key figures</h2>');
  expect(html).toContain('Could not load: <!-- -->500 Internal Server Error: disk full');
  expect(html).toContain('<button type="button">Retry</button>');
  expect(html).not.toContain('class="figure"');
  expect(html).not.toContain('Loading');
});

test('a failed re-read keeps the figures shown before, below the failure', () => {
  const html = card(answered(1), failed(2));
  expect(html).toContain('role="alert"');
  expect(html).toContain('Retry');
  expect(html).toMatch(/<\/section><p class="figure">1\+2<\/p>$/);
});

test('a new filter or movement that could not be read keeps what the card showed last; until then nothing is kept', () => {
  const before: [number, number] = [1, 2];
  // The history read for the new filter failed with no answer: the earlier list and its controls stay.
  expect(shownData([answered(1), failed()], before)).toEqual(before);
  // Still loading the new one is not a failure: the card waits as usual.
  expect(shownData([answered(1), pending], before)).toBeUndefined();
  expect(shownData([answered(1), failed()], undefined)).toBeUndefined();
  expect(shownData([answered(3), answered(4)], before)).toEqual([3, 4]);
});
