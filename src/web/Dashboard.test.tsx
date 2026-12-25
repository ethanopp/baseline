import { describe, expect, test } from 'bun:test';
import { renderToString } from 'react-dom/server';
import type { WeightReading } from '../server/analytics/measures';
import { SOURCES, type SourceStatus } from '../server/sources';
import { Dashboard } from './Dashboard';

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

test('with nothing connected the dashboard offers to connect every source', () => {
  const html = renderToString(<Dashboard units="lb" sources={statuses()} now={NOW} />);
  expect(html).toContain('Connect a source');
  for (const { label } of SOURCES) expect(html).toContain(label);
  expect(html).not.toMatch(/error|could not/i);
  expect(html).toContain('href="/api/sources/withings/connect"');
});

describe('the Withings row', () => {
  test('without credentials it names the variables to add and offers no working Connect', () => {
    const missingEnv = ['WITHINGS_CLIENT_ID', 'WITHINGS_CLIENT_SECRET', 'WITHINGS_REDIRECT_URI'];
    const html = renderToString(<Dashboard units="lb" sources={statuses({ missingEnv })} now={NOW} />);
    expect(text(html)).toContain(
      'Add WITHINGS_CLIENT_ID, WITHINGS_CLIENT_SECRET and WITHINGS_REDIRECT_URI to turn on Withings',
    );
    expect(html).not.toContain('/api/sources/withings/connect');
  });

  test('connected and synced it says how long ago, in whole hours', () => {
    const at = (h: number) => new Date(NOW.getTime() - h * 3_600_000 - 60_000).toISOString();
    const row = (h: number) =>
      text(renderToString(<Dashboard units="lb" sources={statuses({ connected: true, lastSuccessfulSyncAt: at(h) })} now={NOW} />));
    expect(row(3)).toContain('synced 3 hours ago');
    expect(row(1)).toContain('synced 1 hour ago');
    expect(row(0)).toContain('synced less than an hour ago');
    expect(row(3)).toContain('Sources');
    expect(text(renderToString(<Dashboard units="lb" sources={statuses({ connected: true })} now={NOW} />))).toContain(
      'never synced',
    );
  });

  test('when the last sync failed it shows the error instead', () => {
    const html = renderToString(
      <Dashboard
        units="lb"
        sources={statuses({
          connected: true,
          lastSuccessfulSyncAt: '2026-06-15T09:00:00Z',
          lastError: 'Withings rate limit reached; the sync resumes where it stopped next time',
        })}
        now={NOW}
      />,
    );
    expect(html).toContain('role="alert"');
    expect(html).toContain('Withings rate limit reached');
    expect(html).not.toContain('synced 3 hours ago');
  });

  test('while a sync runs it says so, keeps the freshness and shows no error', () => {
    const row = (syncing: boolean) =>
      renderToString(
        <Dashboard
        units="lb"
          sources={statuses({ connected: true, syncing, lastSuccessfulSyncAt: '2026-06-15T09:00:00Z' })}
          now={NOW}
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
      <Dashboard
        units="lb"
        sources={statuses({ connected: true, lastError: 'Withings rejected the saved token; connect again (status 503)' })}
        now={NOW}
      />,
    );
    expect(html).toMatch(/<a[^>]*href="\/api\/sources\/withings\/connect"[^>]*>Reconnect<\/a>/);
  });
});

describe('a source that signs in with a password (Tonal)', () => {
  test('its Connect goes to the form in Settings, not to a vendor', () => {
    const html = renderToString(<Dashboard units="lb" sources={statuses()} now={NOW} />);
    expect(html).toMatch(/<a[^>]*href="#settings"[^>]*>Connect<\/a>/);
    expect(html).not.toContain('/api/sources/tonal/connect');
  });

  test('connected, it says how long ago it synced and Reconnect goes to Settings', () => {
    const at = new Date(NOW.getTime() - 5 * 3_600_000 - 60_000).toISOString();
    const html = renderToString(
      <Dashboard units="lb" sources={statuses({}, { connected: true, lastSuccessfulSyncAt: at })} now={NOW} />,
    );
    expect(text(html)).toContain('synced 5 hours ago');
    expect(html).toMatch(/<a[^>]*href="#settings"[^>]*>Reconnect<\/a>/);
  });

  test('when Tonal stops accepting the sign-in, the row asks to reconnect beside the Reconnect link', () => {
    const lastError = 'Tonal no longer accepts the saved sign-in; reconnect Tonal in Settings';
    const html = renderToString(<Dashboard units="lb" sources={statuses({}, { connected: true, lastError })} now={NOW} />);
    expect(text(html)).toContain(`${lastError} Reconnect`);
    expect(html).toMatch(/<a[^>]*href="#settings"[^>]*>Reconnect<\/a>/);
  });
});

describe('the weight card', () => {
  test('lists readings in pounds, newest first, as given', () => {
    const weights: WeightReading[] = [
      { source: 'withings', measuredAt: '2026-06-01T08:00:00.000Z', kg: 80 },
      { source: 'withings', measuredAt: '2026-05-31T08:00:00.000Z', kg: 79.9 },
    ];
    const html = text(renderToString(<Dashboard units="lb" sources={statuses({ connected: true })} weights={weights} now={NOW} />));
    expect(html).toContain('Weight');
    expect(html).toMatch(/Jun 1, 2026 176\.4 lb .*May 31, 2026 176\.1 lb/);
  });

  test('lists the same readings in kilograms when that is the chosen unit', () => {
    const weights: WeightReading[] = [{ source: 'withings', measuredAt: '2026-06-01T08:00:00.000Z', kg: 80 }];
    const html = text(
      renderToString(<Dashboard units="kg" sources={statuses({ connected: true })} weights={weights} now={NOW} />),
    );
    expect(html).toContain('Jun 1, 2026 80.0 kg');
    expect(html).not.toContain('lb');
  });

  test('is absent until there are readings', () => {
    const html = text(renderToString(<Dashboard units="lb" sources={statuses({ connected: true })} now={NOW} />));
    expect(html).not.toContain('Weight');
  });
});
