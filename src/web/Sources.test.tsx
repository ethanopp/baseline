import { describe, expect, test } from 'bun:test';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { SOURCES, type SourceStatus } from '../server/sources';
import { SourcesCard } from './Sources';

const NOW = new Date('2026-06-15T12:00:00Z');
const noSync = () => {};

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

test('with nothing connected the card offers to connect every source', () => {
  const html = renderToString(<SourcesCard sources={statuses()} now={NOW} onSync={noSync} />);
  expect(html).toContain('Connect a source');
  for (const { label } of SOURCES) expect(html).toContain(label);
  expect(html).not.toMatch(/error|could not/i);
  expect(html).toContain('href="/api/sources/withings/connect"');
});

describe('the Withings row', () => {
  test('without credentials it names the variables to add and offers no working Connect', () => {
    const missingEnv = ['WITHINGS_CLIENT_ID', 'WITHINGS_CLIENT_SECRET', 'WITHINGS_REDIRECT_URI'];
    const html = renderToString(<SourcesCard sources={statuses({ missingEnv })} now={NOW} onSync={noSync} />);
    expect(text(html)).toContain(
      'Add WITHINGS_CLIENT_ID, WITHINGS_CLIENT_SECRET and WITHINGS_REDIRECT_URI to turn on Withings',
    );
    expect(html).not.toContain('/api/sources/withings/connect');
  });

  test('connected and synced it says how long ago, in whole hours', () => {
    const at = (h: number) => new Date(NOW.getTime() - h * 3_600_000 - 60_000).toISOString();
    const row = (h: number) =>
      text(renderToString(<SourcesCard sources={statuses({ connected: true, lastSuccessfulSyncAt: at(h) })} now={NOW} onSync={noSync} />));
    expect(row(3)).toContain('synced 3 hours ago');
    expect(row(1)).toContain('synced 1 hour ago');
    expect(row(0)).toContain('synced less than an hour ago');
    expect(row(3)).toContain('Sources');
    expect(text(renderToString(<SourcesCard sources={statuses({ connected: true })} now={NOW} onSync={noSync} />))).toContain(
      'never synced',
    );
  });

  test('when the last sync failed it shows the error instead', () => {
    const html = renderToString(
      <SourcesCard
        sources={statuses({
          connected: true,
          lastSuccessfulSyncAt: '2026-06-15T09:00:00Z',
          lastError: 'Withings rate limit reached; the sync resumes where it stopped next time',
        })}
        now={NOW}
        onSync={noSync}
      />,
    );
    expect(html).toContain('role="alert"');
    expect(html).toContain('Withings rate limit reached');
    expect(html).not.toContain('synced 3 hours ago');
  });

  test('while a sync runs it says so, keeps the freshness and shows no error', () => {
    const row = (syncing: boolean) =>
      renderToString(
        <SourcesCard
          sources={statuses({ connected: true, syncing, lastSuccessfulSyncAt: '2026-06-15T09:00:00Z' })}
          now={NOW}
          onSync={noSync}
        />,
      );
    expect(row(true)).toMatch(/<button[^>]*disabled[^>]*>Syncing…<\/button>/);
    expect(row(true)).not.toContain('role="alert"');
    expect(text(row(true))).not.toMatch(/could not/i);
    expect(text(row(true))).toContain('synced 3 hours ago');
    expect(row(false)).toContain('<button type="button">Sync</button>');
  });

  test('a connected source can be connected again, to replace a token Withings rejected', () => {
    const html = renderToString(
      <SourcesCard
        sources={statuses({ connected: true, lastError: 'Withings rejected the saved token; connect again (status 503)' })}
        now={NOW}
        onSync={noSync}
      />,
    );
    expect(html).toMatch(/<a[^>]*href="\/api\/sources\/withings\/connect"[^>]*>Reconnect<\/a>/);
  });
});

/** The Tonal row's HTML. */
const tonalRow = (html: string) => {
  const at = html.indexOf('<span>Tonal</span>');
  return html.slice(at, html.indexOf('</li>', at));
};

describe('a source that signs in with a password (Tonal)', () => {
  test('its row points to the sign-in form below, with no link to a vendor or to Settings', () => {
    const html = renderToString(<SourcesCard sources={statuses()} now={NOW} onSync={noSync} />);
    const row = tonalRow(html);
    expect(text(row).trim()).toBe('Tonal Sign in below');
    expect(html).not.toContain('#settings');
    expect(html).not.toContain('/api/sources/tonal/connect');
  });

  test('connected, it shows its status and Sync; reconnecting is the form below, so there is no Reconnect link', () => {
    const lastError = 'Tonal no longer accepts the saved sign-in; reconnect Tonal in Settings';
    const html = renderToString(<SourcesCard sources={statuses({}, { connected: true, lastError })} now={NOW} onSync={noSync} />);
    const row = tonalRow(html);
    expect(text(row)).toContain(`${lastError} Sync`);
    expect(row).not.toContain('Reconnect');
    expect(html).not.toContain('#settings');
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

test("each connected row's Sync syncs that source", () => {
  const synced: string[] = [];
  const tree = SourcesCard({ sources: statuses({ connected: true }, { connected: true }), onSync: (id) => synced.push(id), now: NOW });
  for (const b of elements(tree)) if (b.type === 'button' && b.props.children === 'Sync') b.props.onClick?.();
  expect(synced).toEqual(['withings', 'tonal']);
});
