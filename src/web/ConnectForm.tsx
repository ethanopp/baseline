import { type FormEvent, useState } from 'react';
import type { Credentials, SourceStatus } from '../server/sources';

type Props = {
  source: SourceStatus;
  /** The notice the source's adapter gives; an unofficial source says so here. */
  notice: string;
  /** Its sign-in is under way. */
  connecting: boolean;
  /** An action is under way, this one or another, so it cannot be sent. */
  disabled: boolean;
  /** Resolves once the server has answered, whatever it said. */
  onConnect: (creds: Credentials) => Promise<unknown>;
};

/**
 * The sign-in of a source that connects with a password, in its dialog. The password lives only in
 * this form's state and is cleared once the request is answered, whatever the outcome.
 */
export function ConnectForm({ source, notice, connecting, disabled, onConnect }: Props) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const id = `connect-${source.id}`;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await onConnect({ username, password });
    } finally {
      setPassword('');
    }
  };

  return (
    <>
      <p className="note">{notice}</p>
      <form className="credentials" onSubmit={submit}>
        <label htmlFor={`${id}-username`}>Email</label>
        <input
          id={`${id}-username`}
          type="email"
          autoComplete="username"
          required
          value={username}
          onChange={(e) => setUsername(e.target.value)}
        />
        <label htmlFor={`${id}-password`}>Password</label>
        <input
          id={`${id}-password`}
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        <div className="form-actions">
          <button type="submit" disabled={disabled}>
            {connecting ? 'Connecting…' : source.connected ? 'Reconnect' : 'Connect'}
          </button>
        </div>
      </form>
    </>
  );
}
