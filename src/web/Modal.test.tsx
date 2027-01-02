import { expect, test } from 'bun:test';
import { renderToString } from 'react-dom/server';
import { lockPage, Modal, tabTo } from './Modal';

test('the page behind is locked while it is open, then put back as it was', () => {
  const root = (clientWidth: number) => ({ clientWidth, style: { overflow: 'clip', scrollbarGutter: 'auto' } });
  // A scrollbar takes 15 px: its room stays reserved, so the page does not shift.
  const withBar = root(1265);
  const unlock = lockPage(withBar, 1280);
  expect(withBar.style).toEqual({ overflow: 'hidden', scrollbarGutter: 'stable' });
  unlock();
  expect(withBar.style).toEqual({ overflow: 'clip', scrollbarGutter: 'auto' });
  // None shown (a phone, or a page that fits): no room is made for one.
  const without = root(1280);
  lockPage(without, 1280);
  expect(without.style).toEqual({ overflow: 'hidden', scrollbarGutter: 'auto' });
});

test('Tab past the last control goes to the first and Shift+Tab before the first to the last; between them the browser moves', () => {
  expect(tabTo({ before: 2, after: 0 }, false)).toBe('first');
  expect(tabTo({ before: 0, after: 2 }, true)).toBe('last');
  expect(tabTo({ before: 1, after: 1 }, false)).toBeNull();
  expect(tabTo({ before: 1, after: 1 }, true)).toBeNull();
  // The dialog itself has focus as it opens: every control lies after it.
  expect(tabTo({ before: 0, after: 3 }, false)).toBeNull();
  expect(tabTo({ before: 0, after: 3 }, true)).toBe('last');
  // Focus fell outside: a focused button was disabled, or the backdrop was clicked.
  expect(tabTo(null, false)).toBe('first');
  expect(tabTo(null, true)).toBe('last');
});

test('it is a named modal dialog that can take focus itself, with its X to close it first inside it', () => {
  const html = renderToString(
    <Modal label="Tonal settings" onClose={() => {}}>
      <p>Inside</p>
    </Modal>,
  );
  expect(html).toBe(
    '<div class="sheet-backdrop"><section class="card sheet" tabindex="-1" role="dialog" aria-modal="true" aria-label="Tonal settings">' +
      '<button type="button" class="icon-button sheet-close" aria-label="Close" title="Close">' +
      '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"></path></svg>' +
      '</button><p>Inside</p></section></div>',
  );
});
