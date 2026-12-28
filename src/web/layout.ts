/**
 * What one screen is on a computer: the Overview fits this viewport without scrolling down. A page
 * that cannot fit it without clutter raises the element with the owner rather than shrinking it
 * (design.md, Layout). On a phone the page scrolls down and cards stack.
 */
export const ONE_SCREEN = { width: 1440, height: 900 } as const;

/**
 * The owner's large window (PRD, Screen use and chart fixes): the Overview fills it, as wide and as
 * tall, with no empty bottom or sides.
 */
export const LARGE_SCREEN = { width: 2000, height: 1650 } as const;

/** Rows a long list shows before "Show all (n)". */
export const VISIBLE_ROWS = 5;

/** Rows Your workouts shows before "Show all (n)": what fits the Cardio page's bottom row in one screen. */
export const YOUR_WORKOUTS_VISIBLE_ROWS = 3;
