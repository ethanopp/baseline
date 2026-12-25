import { expect, test } from 'bun:test';
import { renderToString } from 'react-dom/server';
import { SOURCES, type SourceStatus } from '../server/sources';
import { SettingsScreen } from './Settings';

/** The value of every checked radio. */
const checked = (html: string) =>
  [...html.matchAll(/<input[^>]*>/g)].filter((m) => / checked/.test(m[0])).map((m) => /value="(\w+)"/.exec(m[0])?.[1]);

/** Text only, so assertions read what a person sees. */
const text = (html: string) => html.replace(/<!-- -->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

const NOTICE = 'Tonal has no public API; this is unofficial and may stop working.';

const statuses = (tonal: Partial<SourceStatus> = {}): SourceStatus[] =>
  SOURCES.map(({ id, label }): SourceStatus => ({
    id,
    label,
    available: id !== 'peloton',
    missingEnv: [],
    connect: id === 'tonal' ? { kind: 'credentials', notice: NOTICE } : id === 'peloton' ? null : { kind: 'oauth' },
    connected: false,
    lastSuccessfulSyncAt: null,
    lastError: null,
    syncing: false,
    ...(id === 'tonal' ? tonal : {}),
  }));

const screen = (units: 'lb' | 'kg', sources: SourceStatus[] = []) =>
  renderToString(
    <SettingsScreen
      units={units}
      saving={false}
      onChoose={() => {}}
      measureSources={[]}
      onReorder={() => {}}
      sources={sources}
      connecting={false}
      onConnect={async () => {}}
    />,
  );

test('the units radios show the saved choice, and both are offered', () => {
  const lb = screen('lb');
  expect(lb).toContain('Pounds (lb)');
  expect(lb).toContain('Kilograms (kg)');
  expect(checked(lb)).toEqual(['lb']);
  expect(checked(screen('kg'))).toEqual(['kg']);
});

test('a source that signs in with a password gets a form with its notice; OAuth sources get none', () => {
  const html = screen('lb', statuses());
  expect(text(html)).toContain('Connect Tonal');
  expect(html).toContain(NOTICE);
  expect(html).toMatch(/<input[^>]*type="password"[^>]*autoComplete="current-password"/);
  expect(html).toMatch(/<input[^>]*autoComplete="username"/);
  expect(html).not.toMatch(/Withings|Oura|Peloton/);
});

test('once connected the form offers to reconnect', () => {
  expect(text(screen('lb', statuses({ connected: true })))).toContain('Reconnect Tonal');
});
