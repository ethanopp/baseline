import type { SourceStatus } from '../server/sources';
import { hoursSince } from '../server/sources/hours';
import { Icon } from './Icon';

type Props = {
  sources: SourceStatus[];
  onSync: (id: SourceStatus['id']) => void;
  /** Open the source's dialog, where it connects, reconnects and disconnects. */
  onSettings: (id: SourceStatus['id']) => void;
  now?: Date;
};

/** Every source's state, with its Sync icon once it is connected and the icon that opens its dialog. */
export function SourcesCard({ sources, onSync, onSettings, now = new Date() }: Props) {
  const anyConnected = sources.some((s) => s.connected);
  return (
    <section className="card">
      <h2 className="label">{anyConnected ? 'Sources' : 'Connect a source'}</h2>
      <ul className="sources">
        {sources.map((s) => (
          <li key={s.id}>
            <span>{s.label}</span>
            <span className="controls">
              <SourceState source={s} now={now} />
              {s.connected && setupNote(s) === null && <SyncButton source={s} onSync={onSync} />}
              <button
                type="button"
                className="icon-button"
                aria-label={`${s.label} settings`}
                aria-haspopup="dialog"
                onClick={() => onSettings(s.id)}
              >
                <Icon name="settings" />
              </button>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * A source's Sync, an icon like its settings button. While it syncs the icon turns and a press does
 * nothing; it stays focusable (`aria-disabled`, not `disabled`), so focus is not dropped and its tip
 * still shows.
 */
function SyncButton({ source: s, onSync }: { source: SourceStatus; onSync: Props['onSync'] }) {
  const name = `${s.syncing ? 'Syncing' : 'Sync'} ${s.label}`;
  return (
    <button
      type="button"
      className="icon-button"
      aria-label={name}
      title={name}
      aria-busy={s.syncing || undefined}
      aria-disabled={s.syncing || undefined}
      onClick={() => !s.syncing && onSync(s.id)}
    >
      <Icon name="sync" />
    </button>
  );
}

/** Why a source cannot be connected yet (a later version, missing variables); null when it can. */
export function setupNote(s: SourceStatus): string | null {
  if (!s.available) return 'Available in a later version';
  return s.missingEnv.length > 0 ? `Add ${listNames(s.missingEnv)} to turn on ${s.label}` : null;
}

/**
 * A source's state in one note, in its row and its dialog. An error, which is how a source says it
 * needs reconnecting, shows only while it is connected: one from before a disconnect asks for nothing.
 */
export function SourceState({ source: s, now }: { source: SourceStatus; now: Date }) {
  const setup = setupNote(s);
  if (setup === null && s.connected && s.lastError) {
    return (
      <span className="note failed" role="alert">
        {s.lastError}
      </span>
    );
  }
  return <span className="note">{setup ?? (s.connected ? freshness(s.lastSuccessfulSyncAt, now) : 'Not connected')}</span>;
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
