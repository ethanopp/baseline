import { useSyncExternalStore } from 'react';

/**
 * What one screen is on a computer: every page fits this viewport without scrolling down. A page
 * that cannot fit it without clutter raises the element with the owner rather than shrinking it
 * (design.md, Layout). On a phone the page scrolls down and cards stack.
 */
export const ONE_SCREEN = { width: 1440, height: 900 } as const;

/**
 * The owner's large window (PRD, Screen use and chart fixes): every page is as wide
 * as it and fits its height; a page with something to fill it with leaves no empty bottom.
 */
export const LARGE_SCREEN = { width: 2000, height: 1650 } as const;

/** Rows a list opened by a click shows before "Show all (n)"; a page's own long list scrolls in its card. */
export const VISIBLE_ROWS = 5;

/** Rows Your workouts shows before "Show all (n)": what fits the Cardio page's bottom row in one screen. */
export const YOUR_WORKOUTS_VISIBLE_ROWS = 3;

/**
 * From this width cards sit side by side; below it they stack, as on a phone. `.movements` in
 * styles.css uses the same query, which CSS cannot read from here (Movements.test.tsx holds them together).
 */
export const SIDE_BY_SIDE = '(min-width: 600px)';

const onSideBySide = (changed: () => void) => {
  const query = matchMedia(SIDE_BY_SIDE);
  query.addEventListener('change', changed);
  return () => query.removeEventListener('change', changed);
};

/** Whether cards sit side by side now, for what changes place with it; true where there is no window (server rendering, tests). */
export const useSideBySide = (): boolean =>
  useSyncExternalStore(onSideBySide, () => matchMedia(SIDE_BY_SIDE).matches, () => true);
