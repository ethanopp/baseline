import type { SourceStatus } from '../server/sources';

/** The first screen. With nothing connected it offers to connect a source. */
export function Dashboard({ sources }: { sources: SourceStatus[] }) {
  if (sources.some((s) => s.connected)) return null;
  return (
    <section className="card">
      <h2 className="label">Connect a source</h2>
      <ul className="sources">
        {sources.map((s) => (
          <li key={s.id}>
            <span>{s.label}</span>
            <span className="later">
              <span className="note">Available in a later version</span>
              <button type="button" disabled>
                Connect
              </button>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
