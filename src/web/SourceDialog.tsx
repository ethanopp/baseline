import type { Credentials, SourceId, SourceStatus } from '../server/sources';
import { ConnectForm } from './ConnectForm';
import { Modal } from './Modal';
import { SourceState, setupNote } from './Sources';

/** The one connect or disconnect under way, and the source it is for. */
export type UnderWay = { id: SourceId; action: 'connect' | 'disconnect' };

type Props = {
  source: SourceStatus;
  /** Whatever source it is for, the dialog's own actions wait for it. */
  underWay: UnderWay | null;
  /** Why the last action failed. */
  error: string | null;
  /** Resolves once the server has answered, whatever it said. */
  onConnect: (creds: Credentials) => Promise<unknown>;
  onDisconnect: () => void;
  onClose: () => void;
  now?: Date;
};

/**
 * A source's dialog in Settings: its state, connecting or reconnecting the way the source does it (a
 * link to the vendor or a sign-in form) once it is set up, and disconnecting while it is connected.
 */
export function SourceDialog({ source: s, underWay, error, onConnect, onDisconnect, onClose, now = new Date() }: Props) {
  const doing = underWay?.id === s.id ? underWay.action : null;
  return (
    <Modal label={`${s.label} settings`} onClose={onClose}>
      <h2 className="sheet-title">{s.label}</h2>
      <SourceState source={s} now={now} />
      {setupNote(s) === null && s.connect?.kind === 'oauth' && (
        <a className="button sheet-connect" href={`/api/sources/${s.id}/connect`}>
          {s.connected ? 'Reconnect' : 'Connect'}
        </a>
      )}
      {setupNote(s) === null && s.connect?.kind === 'credentials' && (
        <ConnectForm
          source={s}
          notice={s.connect.notice}
          connecting={doing === 'connect'}
          disabled={underWay !== null}
          onConnect={onConnect}
        />
      )}
      {s.connected && (
        <div className="sheet-disconnect">
          <p className="note">
            {`Disconnecting stops syncing and hides ${s.label}'s data. What is already stored is kept and shows again when you reconnect.`}
          </p>
          <button type="button" disabled={underWay !== null} onClick={onDisconnect}>
            {doing === 'disconnect' ? 'Disconnecting…' : 'Disconnect'}
          </button>
        </div>
      )}
      {error && (
        <p className="note failed" role="alert">
          {error}
        </p>
      )}
      <button type="button" className="sheet-close" onClick={onClose}>
        Close
      </button>
    </Modal>
  );
}
