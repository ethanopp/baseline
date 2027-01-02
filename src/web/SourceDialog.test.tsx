import { describe, expect, test } from 'bun:test';
import type { ComponentProps } from 'react';
import { renderToString } from 'react-dom/server';
import type { SourceStatus } from '../server/sources';
import { SourceDialog } from './SourceDialog';

const NOW = new Date('2026-06-15T12:00:00Z');
const NOTICE = 'Tonal has no public API; this is unofficial and may stop working.';

const OAUTH: SourceStatus = {
  id: 'withings',
  label: 'Withings',
  available: true,
  missingEnv: [],
  connect: { kind: 'oauth' },
  connected: false,
  lastSuccessfulSyncAt: null,
  lastError: null,
  syncing: false,
};
const PASSWORD: SourceStatus = { ...OAUTH, id: 'tonal', label: 'Tonal', connect: { kind: 'credentials', notice: NOTICE } };

const dialog = (source: SourceStatus, props: Partial<ComponentProps<typeof SourceDialog>> = {}) =>
  renderToString(
    <SourceDialog
      source={source}
      underWay={null}
      error={null}
      onConnect={async () => {}}
      onDisconnect={() => {}}
      onClose={() => {}}
      now={NOW}
      {...props}
    />,
  );

/**
 * What the dialog offers: its links and buttons by their words (an icon button by its name), and
 * whether it asks for a password.
 */
const offers = (html: string) => ({
  links: [...html.matchAll(/<a [^>]*href="([^"]*)"[^>]*>([^<]*)</g)].map((m) => `${m[2]} ${m[1]}`),
  buttons: [...html.matchAll(/<button([^>]*)>([^<]*)</g)].map((m) => m[2] || /aria-label="([^"]*)"/.exec(m[1] ?? '')?.[1]),
  password: html.includes('type="password"'),
});

describe('what the dialog offers', () => {
  const missing = { missingEnv: ['A_CLIENT_ID', 'A_CLIENT_SECRET'] };
  const later = { available: false, connect: null };
  test.each<[string, SourceStatus, string, ReturnType<typeof offers>]>([
    ['oauth', OAUTH, 'Not connected', { links: ['Connect /api/sources/withings/connect'], buttons: ['Close'], password: false }],
    [
      'oauth, connected',
      { ...OAUTH, connected: true },
      'never synced',
      { links: ['Reconnect /api/sources/withings/connect'], buttons: ['Close', 'Disconnect'], password: false },
    ],
    ['oauth, variables missing', { ...OAUTH, ...missing }, 'Add A_CLIENT_ID and A_CLIENT_SECRET to turn on Withings', { links: [], buttons: ['Close'], password: false }],
    [
      'oauth, variables missing, connected',
      { ...OAUTH, ...missing, connected: true },
      'Add A_CLIENT_ID and A_CLIENT_SECRET to turn on Withings',
      { links: [], buttons: ['Close', 'Disconnect'], password: false },
    ],
    ['password', PASSWORD, 'Not connected', { links: [], buttons: ['Close', 'Connect'], password: true }],
    ['password, connected', { ...PASSWORD, connected: true }, 'never synced', { links: [], buttons: ['Close', 'Reconnect', 'Disconnect'], password: true }],
    [
      'password, needs reconnecting',
      { ...PASSWORD, connected: true, lastError: 'Tonal no longer accepts the saved sign-in' },
      'Tonal no longer accepts the saved sign-in',
      { links: [], buttons: ['Close', 'Reconnect', 'Disconnect'], password: true },
    ],
    ['password, variables missing', { ...PASSWORD, ...missing }, 'Add A_CLIENT_ID and A_CLIENT_SECRET to turn on Tonal', { links: [], buttons: ['Close'], password: false }],
    ['not available', { ...OAUTH, ...later }, 'Available in a later version', { links: [], buttons: ['Close'], password: false }],
  ])('%s', (_, source, state, expected) => {
    const html = dialog(source);
    expect(html).toContain(`aria-label="${source.label} settings"`);
    expect(html).toContain(state);
    expect(offers(html)).toEqual(expected);
    expect(html.includes('What is already stored is kept')).toBe(source.connected);
  });
});

test('the sign-in form has its notice and fields a password manager can fill', () => {
  const html = dialog(PASSWORD);
  expect(html).toContain(NOTICE);
  expect(html).toMatch(/<input[^>]*type="password"[^>]*autoComplete="current-password"/);
  expect(html).toMatch(/<input[^>]*autoComplete="username"/);
});

test('the last action\'s error shows in the dialog, which can still be closed', () => {
  const html = dialog(PASSWORD, { error: 'Could not connect: Tonal could not be reached' });
  expect(html).toMatch(/role="alert">Could not connect: Tonal could not be reached</);
  expect(offers(html).buttons[0]).toBe('Close');
});

test('while an action is under way every action waits, and only the one under way says so', () => {
  const connected = { ...PASSWORD, connected: true };
  const connecting = dialog(connected, { underWay: { id: 'tonal', action: 'connect' } });
  expect(offers(connecting).buttons).toEqual(['Close', 'Connecting…', 'Disconnect']);
  const disconnecting = dialog(connected, { underWay: { id: 'tonal', action: 'disconnect' } });
  expect(offers(disconnecting).buttons).toEqual(['Close', 'Reconnect', 'Disconnecting…']);
  const another = dialog(connected, { underWay: { id: 'peloton', action: 'connect' } });
  expect(offers(another).buttons).toEqual(['Close', 'Reconnect', 'Disconnect']);
  for (const html of [connecting, disconnecting, another]) expect(html.match(/<button[^>]* disabled=""/g)).toHaveLength(2);
});
