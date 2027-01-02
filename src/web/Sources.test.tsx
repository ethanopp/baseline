import { describe, expect, test } from 'bun:test';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { SOURCES, type SourceStatus } from '../server/sources';
import { SourcesCard } from './Sources';

const NOW = new Date('2026-06-15T12:00:00Z');

function statuses(withings: Partial<SourceStatus> = {}, tonal: Partial<SourceStatus> = {}): SourceStatus[] {
  return SOURCES.map(({ id, label }): SourceStatus => ({
    id,
    label,
    available: id === 'withings' || id === 'tonal',
    missingEnv: [],
    connect: id === 'withings' ? { kind: 'oauth' } : id === 'tonal' ? { kind: 'credentials', notice: 'Unofficial.' } : null,
    connected: false,
    lastSuccessfulSyncAt: null,
    lastError: null,
    syncing: false,
    ...(id === 'withings' ? withings : id === 'tonal' ? tonal : {}),
  }));
}

/** Text only, so assertions read what a person sees. */
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

const card = (sources: SourceStatus[]) =>
  renderToString(<SourcesCard sources={sources} now={NOW} onSync={() => {}} onSettings={() => {}} />);

/** One source's row. */
const row = (html: string, label: string) => {
  const at = html.indexOf(`<span>${label}</span>`);
  return html.slice(at, html.indexOf('</li>', at));
};

test('with nothing connected the card asks to connect a source, and each row says so', () => {
  const html = card(statuses());
  expect(html).toContain('Connect a source');
  expect(text(row(html, 'Withings')).trim()).toBe('Withings Not connected');
  expect(text(row(html, 'Tonal')).trim()).toBe('Tonal Not connected');
  expect(html).not.toMatch(/error|could not/i);
});

const lastError = 'Tonal no longer accepts the saved sign-in; reconnect Tonal in Settings';
const missingEnv = ['WITHINGS_CLIENT_ID', 'WITHINGS_CLIENT_SECRET', 'WITHINGS_REDIRECT_URI'];

test.each<[string, Partial<SourceStatus>]>([
  ['not available', { available: false }],
  ['variables missing', { missingEnv }],
  ['variables missing, connected', { missingEnv, connected: true }],
  ['not connected', {}],
  ['connected', { connected: true }],
  ['syncing', { connected: true, syncing: true }],
  ['failing', { connected: true, lastError }],
])('%s: the row has its settings button, and no connect link or form of its own', (_, state) => {
  const html = card(statuses(state, state));
  for (const { label } of SOURCES) {
    expect(row(html, label)).toMatch(
      new RegExp(`<button type="button" class="icon-button" aria-label="${label} settings" aria-haspopup="dialog">`),
    );
  }
  expect(html).not.toMatch(/<a |<input/);
});

describe("a row's state", () => {
  test('without its variables it names those to add, and has no Sync even when connected', () => {
    for (const connected of [false, true]) {
      const html = row(card(statuses({ missingEnv, connected })), 'Withings');
      expect(text(html)).toContain(
        'Add WITHINGS_CLIENT_ID, WITHINGS_CLIENT_SECRET and WITHINGS_REDIRECT_URI to turn on Withings',
      );
      expect(html).not.toContain('Sync');
    }
  });

  test('connected and synced it says how long ago, in whole hours', () => {
    const at = (h: number) => new Date(NOW.getTime() - h * 3_600_000 - 60_000).toISOString();
    const synced = (h: number) => text(card(statuses({ connected: true, lastSuccessfulSyncAt: at(h) })));
    expect(synced(3)).toContain('synced 3 hours ago');
    expect(synced(1)).toContain('synced 1 hour ago');
    expect(synced(0)).toContain('synced less than an hour ago');
    expect(synced(3)).toContain('Sources');
    expect(text(card(statuses({ connected: true })))).toContain('never synced');
  });

  test('connected, its last error shows instead of the freshness: how it says it needs reconnecting', () => {
    const html = row(card(statuses({}, { connected: true, lastSuccessfulSyncAt: '2026-06-15T09:00:00Z', lastError })), 'Tonal');
    expect(html).toContain('role="alert"');
    expect(text(html)).toContain(lastError);
    expect(html).toContain('aria-label="Sync Tonal"');
    expect(html).not.toContain('synced 3 hours ago');
  });

  test('once disconnected, an error from before is not shown', () => {
    const html = row(card(statuses({}, { lastError })), 'Tonal');
    expect(text(html).trim()).toBe('Tonal Not connected');
    expect(html).not.toContain('role="alert"');
  });

  test('Sync is an icon button like the settings one, named and with a tip, with no words of its own', () => {
    const html = row(card(statuses({ connected: true })), 'Withings');
    expect(html).toMatch(/<button type="button" class="icon-button" aria-label="Sync Withings" title="Sync Withings"><svg/);
    expect(text(html)).not.toContain('Sync');
    expect(html).not.toMatch(/aria-busy|aria-disabled|disabled=""/);
  });

  test('while a sync runs it says so, keeps the freshness and shows no error', () => {
    const at = (syncing: boolean) => card(statuses({ connected: true, syncing, lastSuccessfulSyncAt: '2026-06-15T09:00:00Z' }));
    expect(at(true)).toMatch(/<button[^>]*aria-label="Syncing Withings" title="Syncing Withings" aria-busy="true" aria-disabled="true"/);
    expect(at(true)).not.toContain('role="alert"');
    expect(text(at(true))).toContain('synced 3 hours ago');
    expect(at(false)).toContain('aria-label="Sync Withings"');
  });
});

type Props = { children?: ReactNode; onClick?: () => void };

/** Every element in a rendered tree, found without a DOM. Function components are called. */
function elements(node: ReactNode): ReactElement<Props>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement<Props>(node)) return [];
  if (typeof node.type === 'function') return elements((node.type as (p: Props) => ReactNode)(node.props));
  return [node, ...elements(node.props.children)];
}

test("each connected row's Sync syncs that source, and each row's settings button opens that source's dialog", () => {
  const synced: string[] = [];
  const opened: string[] = [];
  const tree = SourcesCard({
    sources: statuses({ connected: true }, { connected: true }),
    onSync: (id) => synced.push(id),
    onSettings: (id) => opened.push(id),
    now: NOW,
  });
  for (const b of elements(tree)) if (b.type === 'button') b.props.onClick?.();
  expect(synced).toEqual(['withings', 'tonal']);
  expect(opened).toEqual(SOURCES.map((s) => s.id));
});

test('a Sync already under way cannot be pressed again', () => {
  const synced: string[] = [];
  const tree = SourcesCard({
    sources: statuses({ connected: true, syncing: true }, { connected: true }),
    onSync: (id) => synced.push(id),
    onSettings: () => {},
    now: NOW,
  });
  for (const b of elements(tree)) if (b.type === 'button') b.props.onClick?.();
  expect(synced).toEqual(['tonal']);
});
