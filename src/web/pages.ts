import type { SourceId } from '../server/sources';

export type PageId = 'overview' | 'weekly' | 'movements' | 'strength' | 'workouts';
export type IconName = 'overview' | 'weekly' | 'settings' | 'cardio' | 'workouts' | 'movements' | 'strength';

/** A page of the app. Without `anyOf` it is always shown; with it, when any listed source is connected. */
export type Page = { id: PageId; label: string; icon: IconName; anyOf?: readonly SourceId[] };

/** The sources that record training workouts. */
const TRAINING_SOURCES = ['oura', 'tonal', 'peloton'] as const satisfies readonly SourceId[];

/** The one list of pages, in tab order. A page whose sources are all unconnected has no tab. */
export const PAGES: readonly Page[] = [
  { id: 'overview', label: 'Overview', icon: 'overview' },
  // Every source provides at least one of its columns.
  { id: 'weekly', label: 'Weekly', icon: 'weekly', anyOf: ['oura', 'tonal', 'peloton', 'withings'] },
  { id: 'movements', label: 'Movements', icon: 'movements', anyOf: ['tonal'] },
  { id: 'strength', label: 'Strength', icon: 'strength', anyOf: TRAINING_SOURCES },
  { id: 'workouts', label: 'Workout History', icon: 'workouts', anyOf: TRAINING_SOURCES },
];

/** The tabs for the connected sources, in table order. `pages` is a parameter for the tests only. */
export function tabsFor(connected: readonly SourceId[], pages: readonly Page[] = PAGES): Page[] {
  return pages.filter((p) => !p.anyOf || p.anyOf.some((id) => connected.includes(id)));
}

export type View = PageId | 'settings';

/**
 * The view the address names. Anything that is not Settings or a current tab gives the Overview;
 * the address is left as it is, so a page comes back when its source is connected again.
 */
export function viewFor(hash: string, tabs: readonly Page[]): View {
  const name = hash.replace(/^#/, '');
  if (name === 'settings') return 'settings';
  return tabs.find((t) => t.id === name)?.id ?? 'overview';
}
