import type { WeightReading } from '../server/analytics/measures';
import type { Units } from '../server/settings';
import type { SourceStatus } from '../server/sources';
import { hoursSince } from '../server/sources/hours';
import { formatWeight } from './units';

type Props = {
  sources: SourceStatus[];
  weights?: WeightReading[];
  /** Required, so the default unit lives only on the server. */
  units: Units;
  onSync?: (id: SourceStatus['id']) => void;
  now?: Date;
};

/** The first screen: every source's state, then the latest weights once there are any. */
export function Dashboard({ sources, weights = [], units, onSync, now = new Date() }: Props) {
  return (
    <>
      <SourcesCard sources={sources} onSync={onSync} now={now} />
      <WeightsCard weights={weights} units={units} />
    </>
  );
}

/** Every source's state, with its Connect or Sync control. */
export function SourcesCard({ sources, onSync, now = new Date() }: Pick<Props, 'sources' | 'onSync' | 'now'>) {
  const anyConnected = sources.some((s) => s.connected);
  return (
    <section className="card">
      <h2 className="label">{anyConnected ? 'Sources' : 'Connect a source'}</h2>
      <ul className="sources">
        {sources.map((s) => (
          <li key={s.id}>
            <span>{s.label}</span>
            <SourceControls source={s} now={now} onSync={onSync} />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The latest weights; absent until there are any. */
export function WeightsCard({ weights, units }: { weights: WeightReading[]; units: Units }) {
  if (weights.length === 0) return null;
  return (
    <section className="card">
      <h2 className="label">Weight</h2>
      <ol className="readings">
        {weights.map((w) => {
          const { value, unit } = formatWeight(w.kg, units);
          return (
            <li key={`${w.source}:${w.measuredAt}`}>
              <time dateTime={w.measuredAt}>{formatDate(w.measuredAt)}</time>
              <span className="reading">
                {value} <span className="unit">{unit}</span>
              </span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function SourceControls({
  source: s,
  now,
  onSync,
}: {
  source: SourceStatus;
  now: Date;
  onSync?: Props['onSync'];
}) {
  if (!s.available) {
    return (
      <span className="controls">
        <span className="note">Available in a later version</span>
        <button type="button" disabled>
          Connect
        </button>
      </span>
    );
  }
  if (s.missingEnv.length > 0) {
    return (
      <span className="controls">
        <span className="note">
          Add {listNames(s.missingEnv)} to turn on {s.label}
        </span>
        <button type="button" disabled>
          Connect
        </button>
      </span>
    );
  }
  // A source that signs in with a password connects from its form in Settings.
  const connectHref = s.connect?.kind === 'credentials' ? '#settings' : `/api/sources/${s.id}/connect`;
  if (!s.connected) {
    return (
      <span className="controls">
        <a className="button" href={connectHref}>
          Connect
        </a>
      </span>
    );
  }
  return (
    <span className="controls">
      {s.lastError ? (
        <span className="note failed" role="alert">
          {s.lastError}
        </span>
      ) : (
        <span className="note">{freshness(s.lastSuccessfulSyncAt, now)}</span>
      )}
      {/* Connecting again replaces the saved tokens, e.g. after the vendor rejects them. */}
      <a className="link" href={connectHref}>
        Reconnect
      </a>
      <button type="button" disabled={s.syncing} onClick={() => onSync?.(s.id)}>
        {s.syncing ? 'Syncing…' : 'Sync'}
      </button>
    </span>
  );
}

function freshness(lastSuccessfulSyncAt: string | null, now: Date): string {
  if (lastSuccessfulSyncAt === null) return 'never synced';
  const hours = hoursSince(lastSuccessfulSyncAt, now);
  if (hours < 1) return 'synced less than an hour ago';
  return `synced ${hours} ${hours === 1 ? 'hour' : 'hours'} ago`;
}

/** "A", "A and B", "A, B and C". */
function listNames(names: string[]): string {
  return names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
}
