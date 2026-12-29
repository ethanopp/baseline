import type { SourceId } from '../server/sources';
import type { WorkoutType } from '../server/workout-types';

export type PageId = 'overview' | 'body' | 'movements' | 'strength' | 'cardio' | 'workouts';
export type IconName = 'overview' | 'body' | 'settings' | 'cardio' | 'workouts' | 'movements' | 'strength';

/**
 * When a page has a tab, its one rule: none means always; `anyOf` when one of those sources is
 * connected; `workouts` when a connected source has workouts of that type (`'any'`: any workout).
 */
type Shown = { anyOf?: readonly SourceId[]; workouts?: never } | { workouts: WorkoutType | 'any'; anyOf?: never };

/**
 * A page of the app. Every page's frame is the whole window (`main.page.wide`): on a computer its rows
 * fill the height and a long list scrolls inside its card (design.md, Layout). Settings is not a page
 * in this list and keeps the narrow frame.
 */
export type Page = { id: PageId; label: string; icon: IconName } & Shown;

/** The one list of pages, in tab order. */
export const PAGES: readonly Page[] = [
  { id: 'overview', label: 'Overview', icon: 'overview' },
  { id: 'body', label: 'Body', icon: 'body', anyOf: ['withings'] },
  { id: 'movements', label: 'Movements', icon: 'movements', anyOf: ['tonal'] },
  { id: 'strength', label: 'Strength', icon: 'strength', workouts: 'strength' },
  { id: 'cardio', label: 'Cardio', icon: 'cardio', workouts: 'cardio' },
  { id: 'workouts', label: 'Workout History', icon: 'workouts', workouts: 'any' },
];

/**
 * The tabs, in table order, for the connected sources and the workout types they have records of
 * (before unticking, so unticking a kind never hides a tab). `pages` is a parameter for the tests only.
 */
export function tabsFor(
  connected: readonly SourceId[],
  types: readonly WorkoutType[],
  pages: readonly Page[] = PAGES,
): Page[] {
  return pages.filter((p) => {
    if (p.anyOf) return p.anyOf.some((id) => connected.includes(id));
    if (p.workouts) return p.workouts === 'any' ? types.length > 0 : types.includes(p.workouts);
    return true;
  });
}

export type View = PageId | 'settings';

/**
 * The view the address names. Anything that is not Settings or a current tab gives the Overview;
 * the address is left as it is, so a page comes back when it has a tab again.
 */
export function viewFor(hash: string, tabs: readonly Page[]): View {
  const name = hash.replace(/^#/, '');
  if (name === 'settings') return 'settings';
  return tabs.find((t) => t.id === name)?.id ?? 'overview';
}
