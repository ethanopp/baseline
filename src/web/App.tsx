import { type QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { DEFAULT_RANGE, type RangeId } from '../server/analytics/ranges';
import type { Region } from '../server/muscles';
import type { CardioFamily } from '../server/workout-types';
import { queries } from './api';
import { PageFilters } from './PageFilters';
import { PAGES, tabsFor, viewFor } from './pages';
import { type PageError, PageView, useDateFilter } from './PageView';
import { SettingsView } from './Settings';
import { Shell } from './Shell';

/** A connect failure the server sent back in the address (`?connect_error=`). */
const CONNECT_ERROR = 'connect_error';

/** The app, reading through one cache (`createQueryClient` in `api.ts`). */
export function App({ client }: { client: QueryClient }) {
  return (
    <QueryClientProvider client={client}>
      <Screen />
    </QueryClientProvider>
  );
}

/** The frame shows at once; each card of the current view loads, and fails, on its own. */
function Screen() {
  const sources = useQuery(queries.sources);
  const workoutTypes = useQuery(queries.workoutTypes);
  // A sync, save or connect that failed; load failures are shown on their own cards.
  const [error, setError] = useState<PageError | null>(null);
  // Shown once: read from the address, then removed from it so a reload does not repeat it.
  const [connectError] = useState(() => new URL(window.location.href).searchParams.get(CONNECT_ERROR));
  // The current view lives in the address hash, so it survives a reload.
  const [hash, setHash] = useState(() => window.location.hash);
  // The one date filter's choice, for every page; it stays when the page changes.
  const [range, setRange] = useState<RangeId>(DEFAULT_RANGE);
  // The Cardio page's chosen workout type (null: every type), kept the same way.
  const [cardioType, setCardioType] = useState<CardioFamily | null>(null);
  // The Strength page's chosen body region (null: every region), kept the same way.
  const [strengthRegion, setStrengthRegion] = useState<Region | null>(null);

  useEffect(() => {
    const onHash = () => setHash(window.location.hash);
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.has(CONNECT_ERROR)) {
      url.searchParams.delete(CONNECT_ERROR);
      window.history.replaceState(null, '', url);
    }
  }, []);

  useEffect(() => {
    // A day of use for the bet. Failing to record it never breaks the page.
    fetch('/api/opened', { method: 'POST' })
      .then((res) => {
        if (!res.ok) console.warn(`recording the open failed: ${res.status}`);
      })
      .catch((err) => console.warn('recording the open failed', err));
  }, []);

  // Until the statuses and workout types arrive, the tabs are those every setup has.
  const connected = sources.data?.filter((s) => s.connected).map((s) => s.id) ?? [];
  const tabs = tabsFor(connected, workoutTypes.data ?? []);
  // Until then the address's page is taken at its word, so a reload asks only for that page's data.
  const known = sources.data !== undefined && workoutTypes.data !== undefined;
  const view = viewFor(hash, known ? tabs : PAGES);
  const filtered = useDateFilter(view);

  return (
    <main className="page wide">
      <Shell
        tabs={tabs}
        view={view}
        filter={filtered && <PageFilters view={view} range={range} onRange={setRange} type={cardioType} onType={setCardioType} region={strengthRegion} onRegion={setStrengthRegion} />}
      >
        {connectError !== null && (
          <section className="card error" role="alert">
            <h2 className="label">Could not connect</h2>
            <p>{connectError}</p>
          </section>
        )}
        {error && (
          <section className="card error" role="alert">
            <h2 className="label">{error.title}</h2>
            <p>{error.message}</p>
          </section>
        )}
        {view === 'settings' ? <SettingsView report={setError} /> : <PageView id={view} range={range} cardioType={cardioType} strengthRegion={strengthRegion} report={setError} />}
      </Shell>
    </main>
  );
}
