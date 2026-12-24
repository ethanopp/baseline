import { useCallback, useEffect, useState } from 'react';
import type { WeightReading } from '../server/measures';
import type { SourceId, SourceStatus } from '../server/sources';
import { Dashboard } from './Dashboard';

/** How often the screen re-reads the server, so a scheduled sync shows up without a click. */
const REFRESH_MS = 60_000;
/** How often it re-reads while a sync is under way, so the result shows soon after it ends. */
const SYNCING_REFRESH_MS = 2_000;

/** The refresh delay for what is on screen: quicker while any source is syncing. */
export function refreshMs(sources: SourceStatus[] | null): number {
  return sources?.some((s) => s.syncing) ? SYNCING_REFRESH_MS : REFRESH_MS;
}

async function getJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, init);
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  return (await res.json()) as T;
}

/** A connect failure the server sent back in the address (`?connect_error=`). */
const CONNECT_ERROR = 'connect_error';

export function App() {
  const [sources, setSources] = useState<SourceStatus[] | null>(null);
  const [weights, setWeights] = useState<WeightReading[]>([]);
  const [error, setError] = useState<{ title: string; message: string } | null>(null);
  // Shown once: read from the address, then removed from it so a reload does not repeat it.
  const [connectError] = useState(() => new URL(window.location.href).searchParams.get(CONNECT_ERROR));

  // Failures keep what is on screen and say what went wrong. Statuses are read before weights,
  // so the weights shown are never older than a status saying a sync has ended.
  const load = useCallback(async () => {
    try {
      const s = await getJson<SourceStatus[]>('/api/sources');
      const w = await getJson<WeightReading[]>('/api/weights');
      setSources(s);
      setWeights(w);
      setError(null);
    } catch (err) {
      setError({ title: 'Could not load', message: `The data could not be loaded: ${String(err)}` });
    }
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

    void load();
    const onVisible = () => {
      if (document.visibilityState === 'visible') void load();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [load]);

  // Re-read on a timer, so any sync (scheduled, after connecting, from another tab) shows up.
  const delay = refreshMs(sources);
  useEffect(() => {
    const timer = setInterval(() => void load(), delay);
    return () => clearInterval(timer);
  }, [delay, load]);

  // Starts the run (or joins the one under way); the timer above picks up its result.
  const sync = async (id: SourceId) => {
    try {
      setSources(await getJson<SourceStatus[]>(`/api/sources/${id}/sync`, { method: 'POST' }));
    } catch (err) {
      setError({ title: 'Sync failed', message: `The sync could not start: ${String(err)}` });
    }
  };

  return (
    <main className="page">
      <header className="top">
        <h1>Baseline</h1>
        <p className="label">Your training, in one place</p>
      </header>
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
      {sources && <Dashboard sources={sources} weights={weights} onSync={sync} />}
    </main>
  );
}
