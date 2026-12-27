import type { SourceStatus } from '../server/sources';
import { hoursSince } from '../server/sources/hours';

type Props = {
  sources: SourceStatus[];
  onSync?: (id: SourceStatus['id']) => void;
  now?: Date;
};

/** Every source's state with its connect and sync controls; Settings shows it above the sign-in forms. */
export function SourcesCard({ sources, onSync, now = new Date() }: Props) {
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
  // A source that signs in with a password connects and reconnects from its form below this card.
  const signsIn = s.connect?.kind === 'credentials';
  const connectHref = `/api/sources/${s.id}/connect`;
  if (!s.connected) {
    return (
      <span className="controls">
        {signsIn ? (
          <span className="note">Sign in below</span>
        ) : (
          <a className="button" href={connectHref}>
            Connect
          </a>
        )}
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
      {!signsIn && (
        <a className="link" href={connectHref}>
          Reconnect
        </a>
      )}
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
