import { useEffect, useState } from 'react';
import type { SourceStatus } from '../server/sources';
import { Dashboard } from './Dashboard';

type Load = { state: 'loading' } | { state: 'ready'; sources: SourceStatus[] } | { state: 'failed'; message: string };

export function App() {
  const [load, setLoad] = useState<Load>({ state: 'loading' });

  useEffect(() => {
    // A day of use for the bet. Failing to record it never breaks the page.
    fetch('/api/opened', { method: 'POST' })
      .then((res) => {
        if (!res.ok) console.warn(`recording the open failed: ${res.status}`);
      })
      .catch((err) => console.warn('recording the open failed', err));

    fetch('/api/sources')
      .then(async (res) => {
        if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
        setLoad({ state: 'ready', sources: (await res.json()) as SourceStatus[] });
      })
      .catch((err: unknown) => setLoad({ state: 'failed', message: String(err) }));
  }, []);

  return (
    <main className="page">
      <header className="top">
        <h1>Baseline</h1>
        <p className="label">Your training, in one place</p>
      </header>
      {load.state === 'ready' && <Dashboard sources={load.sources} />}
      {load.state === 'failed' && (
        <section className="card error" role="alert">
          <h2 className="label">Could not load</h2>
          <p>The sources could not be loaded: {load.message}</p>
        </section>
      )}
    </main>
  );
}
