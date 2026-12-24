import { useCallback, useEffect, useState } from 'react';
import type { WeightReading } from '../server/measures';
import type { SourceId, SourceStatus } from '../server/sources';
import { Dashboard } from './Dashboard';

/** How often the screen re-reads the server, so a scheduled sync shows up without a click. */
const REFRESH_MS = 60_000;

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
  const [syncing, setSyncing] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState<{ title: string; message: string } | null>(null);
  // Shown once: read from the address, then removed from it so a reload does not repeat it.
  const [connectError] = useState(() => new URL(window.location.href).searchParams.get(CONNECT_ERROR));

  // Failures keep what is on screen and say what went wrong.
  const load = useCallback(async () => {
    try {
      const [s, w] = await Promise.all([
        getJson<SourceStatus[]>('/api/sources'),
        getJson<WeightReading[]>('/api/weights'),
      ]);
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
    const timer = setInterval(() => void load(), REFRESH_MS);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void load();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [load]);

  const sync = async (id: SourceId) => {
    setSyncing((prev) => new Set(prev).add(id));
    try {
      setSources(await getJson<SourceStatus[]>(`/api/sources/${id}/sync`, { method: 'POST' }));
      setWeights(await getJson<WeightReading[]>('/api/weights'));
    } catch (err) {
      setError({ title: 'Sync failed', message: `The sync could not run: ${String(err)}` });
    } finally {
      setSyncing((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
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
      {sources && <Dashboard sources={sources} weights={weights} onSync={sync} syncing={syncing} />}
    </main>
  );
}
